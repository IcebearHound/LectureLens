"""Lossless, read-only course handoff. No prompts, application settings or database dump."""

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import gzip
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

import pymupdf as pdf

from . import atlas_routes, atlas_store, render, store, storyboard, studio
from .config import ASSETS
from .indexer import Matcher
from .kinds import SUPPORTED

VERSION = 1
PERSONAL = re.compile(
    r"(?:last|lastLecture|trail)$|"
    r"(?:read|note|time:note|star|bookmark|quiz|done|wrong|due|task|practice|offset|step|outline-mark|selection|ink):"
)
CHANGED = "课程在打包期间已更新，请重新导出。"


def _course(db, cid):
    row = db.execute(
        """SELECT c.id,c.gid,c.name,c.archived,c.revision,g.name AS groupName
           FROM courses c JOIN groups g ON c.gid=g.id WHERE c.id=? AND c.archived=0""",
        (cid,),
    ).fetchone()
    if not row:
        raise ValueError("找不到正在使用的课程。")
    if db.execute(
        """SELECT 1 FROM jobs WHERE course=? AND status IN ('waiting','active','staged')
        UNION ALL SELECT 1 FROM studio_jobs WHERE course=? AND status IN ('queued','running','stopping')""",
        (cid, cid),
    ).fetchone():
        raise ValueError("这门课正在导入或生成内容。请等任务完成或暂停后再导出。")
    return dict(row)


def _snapshot(cid, personal, drafts=None):
    atlas = atlas_routes._with_frames(atlas_store.load(cid))
    with store.database() as db:
        db.execute("BEGIN")
        course = _course(db, cid)
        if atlas["stamp"] != atlas_store._stamp(db, cid, True):
            raise ValueError(CHANGED)
        book = studio.decorated_snapshot(db, cid)
        if drafts:
            from . import author

            author.overlay(db, cid, book, drafts)
        book["archived"] = []
        decks = book["decks"]
        if not decks:
            raise ValueError("课程还是空的，请先导入资料。")
        course.update(decks=len(decks), pages=sum(d["count"] for d in decks))
        active = {d["id"] for d in decks}
        if active != {r[0] for r in db.execute("SELECT id FROM decks WHERE course=? AND archived=0", (cid,))}:
            raise ValueError(CHANGED)
        translations = {
            d["id"]: studio.translations(db, cid, d["id"])
            for d in decks
            if d.get("translation", {}).get("total")
        }
        # pageMarks are course-level corrections used both by the atlas and the task list.
        edits, marks = atlas_store._corrections(db, cid)
        study = {
            "pageMarks": {
                k: {n: {"kind": v["kind"], "title": v.get("title", "")} for n, v in choices.items()}
                for k, choices in marks.items()
                if k in active
            }
        }
        if personal:
            for key, value in db.execute("SELECT key,value FROM study WHERE course=?", (cid,)):
                if PERSONAL.match(key):
                    study[key] = json.loads(value)
        indexes = {"edits": edits, "features": {}}
        row = db.execute(
            "SELECT revision,discovered,reading_order FROM index_inputs WHERE course=?", (cid,)
        ).fetchone()
        if row:
            indexes.update(
                revision=row["revision"],
                discovered=json.loads(row["discovered"]),
                readingOrder={k: v for k, v in json.loads(row["reading_order"]).items() if k in active},
            )
        for did, fmt, payload in db.execute(
            """SELECT a.deck,a.format,a.payload FROM atlas_features a JOIN decks d ON a.deck=d.id
            WHERE d.course=? AND d.archived=0""",
            (cid,),
        ):
            indexes["features"][did] = {"format": fmt, "pages": json.loads(payload)}
    return course, book, atlas, translations, study, indexes


def _json(z, path, obj):
    z.writestr(path, store.dumps(obj).encode("utf-8"), compress_type=ZIP_DEFLATED, compresslevel=9)


def _file(z, path, name):
    if not path.is_file() or path.is_symlink() or not path.stat().st_size:
        raise ValueError(f"缺少课程文件 {name}，请检查本机资料后再导出。")
    z.write(path, name, compress_type=ZIP_STORED if name.endswith(".gz") else ZIP_DEFLATED)


@contextmanager
def _pdf(path=None):
    with render.PDF_LOCK:
        doc = pdf.open(path)
    try:
        yield doc
    finally:
        with render.PDF_LOCK:
            doc.close()


def _frame_hits(path, n, matcher, revision, doc, count, advance):
    # Raster-based visibility tests are the slow part on decks with thousands
    # of builds. Only reuse hits for the exact slide, timeline and vocabulary.
    stat = path.stat()
    stamp = [1, revision, stat.st_mtime_ns, stat.st_size, count]
    cache = path.with_suffix(".lens-hits.gz")
    if cache.is_file():
        try:
            with gzip.open(cache, "rt", encoding="utf8") as f:
                data = json.load(f)
            if data["stamp"] == stamp and len(data["hits"]) == count:
                advance(count)
                return data["hits"]
        except (KeyError, ValueError, TypeError, OSError, EOFError):
            pass
    hits = []
    for i in range(count):
        with render.PDF_LOCK:
            hits.append(storyboard.page_hits(doc[i], n, matcher))
        advance(1)
    pending = cache.with_suffix("." + store.uid() + ".part")
    try:
        with gzip.open(pending, "wt", encoding="utf8", compresslevel=3) as f:
            f.write(store.dumps({"stamp": stamp, "hits": hits}))
        pending.replace(cache)
    except OSError:
        # Caching is optional; the package itself is still complete on a read-only library.
        pending.unlink(missing_ok=True)
    return hits


def _animation(z, deck, folder, prefix, scratch, matcher, revision, advance):
    timelines = {}
    total = 0
    with _pdf() as merged:
        for page in deck["pages"]:
            if not page["metrics"]["steps"]:
                continue
            n = page["n"]
            data = atlas_store.steps(deck, n)
            timelines[n] = data
            if not page.get("frames"):
                continue
            source = storyboard.location(folder, n)
            count = len(data["frames"])
            with _pdf(source) as original:
                with render.PDF_LOCK:
                    if len(original) != count or count != page["metrics"]["steps"]:
                        raise ValueError(f"第 {n} 页的分步记录与画面不一致，请先重新还原。")
                    merged.insert_pdf(original)
                data.update(
                    images=storyboard.VERSION,
                    offset=total,
                    hits=_frame_hits(source, n, matcher, revision, original, count, advance),
                )
            total += count
        if total:
            # Remap pages into one PDF per deck, sharing identical resources.
            # No downsampling or transcoding. Embedded originals remain untouched.
            out = scratch / "frames.pdf"
            with render.PDF_LOCK:
                merged.save(out, garbage=4, deflate=True, use_objstms=1)
            _file(z, out, prefix + "frames.pdf")
            out.unlink()
    if timelines:
        _json(z, prefix + "steps.json", timelines)
    return len(timelines), total


def write_course(cid, destination, *, personal=False, drafts=None, progress=lambda *args: None):
    """Publish atomically. A progress callback may raise InterruptedError to cancel."""
    target = Path(destination)
    if target.suffix.lower() != ".lens":
        raise ValueError("文件扩展名应为 .lens。")
    if target.exists():
        raise ValueError("已有同名文件，请换一个文件名。")
    progress("正在核对课程与知识地图", 0, 0)
    with store.database() as db:
        _course(db, cid)
    course, book, atlas, translations, study, indexes = _snapshot(cid, personal, drafts)
    atlas_decks = {d["id"]: d for d in atlas["decks"]}
    matcher = Matcher(book["terms"])
    lessons = [a for d in book["decks"] for a in d.get("lessons", [])]
    counts = dict(
        terms=len(book["terms"]),
        guides=sum(len(d["guides"]) for d in book["decks"]),
        lessons=len(lessons),
        lessonSteps=sum(len(a["steps"]) for a in lessons),
        tables=sum(len(a.get("tables", [])) for a in lessons),
        cards=atlas["stats"]["cards"],
        translatedPages=sum(len(t["pages"]) for t in translations.values()),
        timelines=0,
        frames=0,
    )
    docs = []
    manifest = dict(
        format="LectureLens",
        version=VERSION,
        createdAt=datetime.now(timezone.utc).isoformat(),
        course=course,
        personal=personal,
        counts=counts,
        documents=docs,
    )
    frames = sum(p["metrics"]["steps"] for d in atlas_decks.values() for p in d["pages"] if p.get("frames"))
    units = frames + 20 * course["decks"] + 10
    done = 0

    def advance(amount):
        nonlocal done
        done += amount
        progress(label, done, units)

    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent, prefix=".packing-") as temp:
        scratch = Path(temp)
        pending = scratch / "course.tmp"
        with ZipFile(pending, "x", compression=ZIP_DEFLATED, compresslevel=6, allowZip64=True) as z:
            _json(z, "book.json", book)
            _json(z, "atlas.json", atlas)
            _json(z, "study.json", study)
            _json(z, "indexes.json", indexes)
            for i, d in enumerate(book["decks"], 1):
                did = d["id"]
                if not re.fullmatch("[a-z0-9-]+", did) or Path(d["filename"]).suffix.lower() not in SUPPORTED:
                    raise ValueError("文件名或资料编号无效。")
                label = f"打包 {i} / {course['decks']} · {d['title']}"
                advance(0)
                folder = ASSETS / did
                prefix = f"docs/{did}/"
                original = store.deck_file(folder, d["filename"])
                if original.name != "document.pdf":
                    _file(z, original, prefix + original.name)
                _file(z, folder / "document.pdf", prefix + "document.pdf")
                _file(z, folder / "raw.json.gz", prefix + "raw.json.gz")
                scan = (folder / "scan.json.gz").is_file()
                if scan:
                    _file(z, folder / "scan.json.gz", prefix + "scan.json.gz")
                if did in translations:
                    _json(z, prefix + "translation.json", translations[did])
                timelines = images = 0
                if did in atlas_decks:
                    label = f"保留分步画面 · {d['title']}"
                    timelines, images = _animation(
                        z, atlas_decks[did], folder, prefix, scratch, matcher, course["revision"], advance
                    )
                docs.append(
                    dict(
                        id=did,
                        source=original.name,
                        scan=scan,
                        timelines=timelines,
                        frames=images,
                        translation=did in translations,
                    )
                )
                counts["frames"] += images
                counts["timelines"] += timelines
                advance(20)
            label = "校验目录与文件"
            advance(0)
            _json(z, "manifest.json", manifest)
        with ZipFile(pending) as check:
            if check.testzip() is not None:
                raise ValueError("打包校验未通过，请检查磁盘空间。")
        with store.database() as db:
            if (
                _course(db, cid)["name"] != course["name"]
                or atlas_store._stamp(db, cid, True) != atlas["stamp"]
            ):
                raise ValueError(CHANGED)
        advance(10)
        # Never replace the user's existing backup, even if created concurrently.
        if os.name == "nt":
            pending.rename(target)  # Also works on removable drives without hard links.
        else:
            os.link(pending, target)
    return manifest


def main():
    parser = argparse.ArgumentParser(description="导出完整课程包，不调用 AI。")
    parser.add_argument("course", help="课程 ID")
    parser.add_argument("output", type=Path, help="新的 .lens 文件")
    parser.add_argument("--personal", action="store_true", help="包含个人笔记与学习记录")
    args = parser.parse_args()
    last = ""

    def report(label, done, total):
        nonlocal last
        if label != last:
            print(label, flush=True)
            last = label

    store.init()
    manifest = write_course(args.course, args.output, personal=args.personal, progress=report)
    print(store.dumps(manifest["counts"]))
    print(args.output, args.output.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
