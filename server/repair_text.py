"""Upgrade damaged text layers without reimporting or renumbering a course."""

import gzip
import json
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

import pymupdf as pdf

from . import ocr, render, store
from .config import ASSETS


def _idle(db, course):
    row = db.execute("SELECT revision FROM courses WHERE id=? AND archived=0", (course,)).fetchone()
    if not row:
        raise ValueError("课程不存在或已归档。")
    if db.execute(
        """SELECT 1 FROM studio_jobs WHERE course=? AND status IN ('running','queued','stopping')
           UNION ALL SELECT 1 FROM jobs WHERE course=? AND status IN ('active','waiting','staged')""",
        (course, course),
    ).fetchone():
        raise ValueError("本课还有任务在运行。请先暂停生成或等导入结束，再修复文字。")
    return row[0]


def _damaged(p):
    return "\ufffd" in p["text"] + p["title"] + p["section"] or p.get("missingGlyphs")


def _prepare(deck, target):
    folder = ASSETS / deck["id"]
    target.mkdir()
    changed, pending = {}, []
    with render.PDF_LOCK:
        doc = pdf.open(folder / "document.pdf")
    try:
        with gzip.open(target / "raw.json.gz", "wt", encoding="utf-8", compresslevel=3) as out:
            out.write("[\n")
            count = 0
            for row in render.native_pages(folder):
                count += 1
                n = row["n"]
                if n != count:
                    raise ValueError("原稿页码与索引不一致，已保留旧索引。")
                if _damaged(row):
                    row.pop("missingGlyphs", None)
                    with render.PDF_LOCK:
                        row.update(render.extract(doc[n - 1], n))
                    changed[n] = row
                    if row.get("missingGlyphs"):
                        pending.append(dict(row, scan=True))
                if n > 1:
                    out.write(",\n")
                out.write(store.dumps(row))
            out.write("\n]")
            if count != deck["count"] or count != len(doc):
                raise ValueError("原稿页数与索引不一致，已保留旧索引。")
    finally:
        with render.PDF_LOCK:
            doc.close()
    if pending and os.name == "nt":
        # Keep every untouched OCR page. Revisit only unreadable runs on
        # damaged pages, rather than paying for a second pass over a book.
        extra = dict(ocr.recognize(folder, pending, lambda *_: None))
        if extra:
            ocr.save_layer(target, sorted((dict(ocr.scan_pages(folder)) | extra).items()))
            for n, lines in extra.items():
                ocr.merge_page(changed[n], lines)
    return changed


def _relabel(db, did, pages):
    row = db.execute("SELECT path FROM lesson_paths WHERE deck=?", (did,)).fetchone()
    if not row:
        return
    units = json.loads(row[0])
    for unit in units:
        anchor = pages.get(unit["anchor"]) or next(
            (p for n, p in pages.items() if unit["start"] <= n <= unit["end"]), None
        )
        if anchor:
            for key in ("title", "section"):
                if "\ufffd" in unit.get(key, ""):
                    unit[key] = anchor.get(key) or anchor["title"]
    db.execute("UPDATE lesson_paths SET path=? WHERE deck=?", (store.dumps(units), did))


def repair(course):
    with store.database() as db:
        revision = _idle(db, course)
        source = db.execute("SELECT payload FROM snapshots WHERE course=?", (course,)).fetchone()
    decks = json.loads(source[0])["decks"] if source else []
    affected = [d for d in decks if any(_damaged(p) for p in d["pages"])]
    if not affected:
        return dict(pages=0, unresolved=0)

    with TemporaryDirectory(dir=ASSETS, prefix="text-") as scratch:
        root = Path(scratch)
        fresh = {d["id"]: _prepare(d, root / d["id"]) for d in affected}
        with store.index_lock:
            backups = {}
            try:
                with store.database() as db:
                    db.execute("BEGIN IMMEDIATE")
                    if _idle(db, course) != revision:
                        raise ValueError("课程已更新，请刷新后再试。")
                    for did, pages in fresh.items():
                        if not pages:
                            continue
                        for staged in (root / did).iterdir():
                            dest = ASSETS / did / staged.name
                            old = root / (did + "." + staged.name)
                            if dest.is_file():
                                shutil.copyfile(dest, old)
                            staged.replace(dest)
                            backups[dest] = old
                        _relabel(db, did, pages)
                        db.execute("DELETE FROM atlas_features WHERE deck=?", (did,))
                    # Never reuse the old term hits, headings or reading order.
                    store.rebuild(course, db)
            except Exception:
                for dest, old in backups.items():
                    if old.exists():
                        old.replace(dest)
                    else:
                        dest.unlink(missing_ok=True)
                raise
    return dict(
        pages=sum(len(v) for v in fresh.values()),
        unresolved=sum(bool(row.get("missingGlyphs")) for v in fresh.values() for row in v.values()),
    )
