"""One durable import queue so large sets of decks don't compete for Office and RAM."""

import filecmp
import logging
from pathlib import Path
import re
import shutil
import threading

from .config import ASSETS, INBOX
from . import atlas_store
from .kinds import SUPPORTED, preference, folder_hint, recognize
from .store import database, index_lock, add_deck, deck_file, rebuild, uid, classify
from .render import render

log = logging.getLogger(__name__)


def ingest(course: str, filename: str, fileobj, choice="", parent="") -> str:
    name = Path(filename.replace("\\", "/")).name
    ext = Path(name).suffix.lower()
    if ext not in SUPPORTED or name.startswith("~$"):
        raise ValueError("请选用 PPT、PDF、Word、EPUB、图片、文本或实验源码。")
    choice = preference(choice)
    hint = folder_hint(parent)
    detected, reason = recognize(name, hint)
    with database() as db:
        if not db.execute("SELECT 1 FROM courses WHERE id=? AND archived=0", (course,)).fetchone():
            raise ValueError("请先选择一门正在使用的课程。")
        ident = uid()
        path = INBOX / (ident + ext)
        try:
            with path.open("xb") as out:
                shutil.copyfileobj(fileobj, out)
            if not path.stat().st_size:
                raise ValueError("文件为空，请重新选择。")
            db.execute(
                """INSERT INTO jobs(id,course,filename,status,message)
                          VALUES (?,?,?,'waiting','等待导入')""",
                (ident, course, name),
            )
            db.execute(
                "INSERT INTO materials(id, hint, choice, detected, reason) VALUES (?,?,?,?,?)",
                (ident, hint, choice, detected, reason),
            )
        except Exception:
            path.unlink(missing_ok=True)
            raise
    return ident


def status(ident, state, message, current=0, total=0):
    with database() as db:
        db.execute(
            "UPDATE jobs SET status=?,message=?,current=?,total=? WHERE id=?",
            (state, message, current, total, ident),
        )


def discard_partial(ident):
    """Only discard generated files of our failed, unregistered import."""
    folder = (ASSETS / ident).resolve()
    if not re.fullmatch("[0-9a-f]{20}", ident) or folder.parent != ASSETS.resolve() or folder.name != ident:
        return
    with database() as db:
        if db.execute("SELECT id FROM decks WHERE id=?", (ident,)).fetchone():
            return
    if not folder.is_dir():
        return
    try:
        for file in folder.iterdir():
            if (file.stem == "source" and file.suffix in SUPPORTED) or re.fullmatch(
                r"document\.pdf|on-demand|(?:raw|scan)(?:\.part)?\.json\.gz|"
                r"[1-9]\d*(?:\.part)?\.(?:png|webp)",
                file.name,
            ):
                file.unlink(missing_ok=True)
        folder.rmdir()
    except OSError:
        log.warning("Some files from %s are still in use.", ident)


def publish(course):
    """Commit a burst of converted files and their joint term index as one snapshot."""
    with index_lock, database() as db:
        rows = db.execute(
            "SELECT * FROM jobs WHERE course=? AND status='staged' ORDER BY rowid", (course,)
        ).fetchall()
        if not rows:
            return
        for row in rows:
            name = row["filename"]
            title = re.sub(r"^\s*[\d]+[、. _-]+\s*", "", Path(name).stem).strip() or Path(name).stem
            add_deck(db, course, row["id"], title, name, row["total"])
        rebuild(course, db, change="materials")
        db.execute(
            """UPDATE jobs SET status='done', message='已导入 '||total||' 页'
                      WHERE course=? AND status='staged'""",
            (course,),
        )


def publish_ready():
    with database() as db:
        due = db.execute("""SELECT DISTINCT course FROM jobs j WHERE status='staged'
            AND NOT EXISTS (SELECT 1 FROM jobs WHERE course=j.course AND status IN ('active','waiting'))""").fetchall()
    for row in due:
        course = row["course"]
        try:
            publish(course)
        except Exception:
            log.exception("Could not index converted decks for %s", course)
            with database() as db:
                db.execute(
                    """UPDATE jobs SET status='error', message='构建课程索引失败，请检查磁盘空间后重新导入。'
                              WHERE course=? AND status='staged'""",
                    (course,),
                )
        else:
            # The original and glossary are usable even if the optional layout
            # pass is interrupted. A later atlas read resumes at the missing deck.
            try:
                atlas_store.load(course)
            except Exception:
                log.exception("Course atlas will retry on demand for %s", course)


def process(job):
    ident, course, name = job["id"], job["course"], job["filename"]
    source = INBOX / (ident + Path(name).suffix.lower())
    folder = ASSETS / ident
    try:
        status(ident, "active", "检查文件")
        if not source.exists():
            raise ValueError("上传未完成，请重新导入此文件。")
        with database() as db:
            meta = db.execute("SELECT * FROM materials WHERE id=?", (ident,)).fetchone()
            book = bool(meta and (meta["choice"] or meta["detected"]) == "textbook")
            for d in db.execute(
                """SELECT id,filename FROM decks WHERE course=? AND size=? AND archived=0
                                   UNION ALL SELECT id,filename FROM jobs WHERE course=? AND status='staged'""",
                (course, source.stat().st_size, course),
            ):
                existing = deck_file(ASSETS / d["id"], d["filename"])
                if existing.is_file() and filecmp.cmp(source, existing, shallow=False):
                    status(ident, "duplicate", f"已跳过重复资料：{d['filename']}")
                    return
        folder.mkdir(exist_ok=True)
        target = deck_file(folder, name)
        if target.suffix != ".pdf":
            # Remove only the unfinished converter output when resuming after a crash.
            (folder / "document.pdf").unlink(missing_ok=True)
        shutil.copyfile(source, target)
        pages = render(folder, lambda msg, n, count: status(ident, "active", msg, n, count), name, book)
        with database() as db:
            classify(db, ident, name, pages, meta["hint"] if meta else "")
        status(ident, "staged", "已转换，等待合并术语索引", len(pages), len(pages))
    except Exception as exc:
        if isinstance(exc, ValueError):
            message = str(exc)
            log.warning("Skipped %s: %s", ident, message)
        else:
            message = "无法解析这份资料，请检查文件或先将其导出为 PDF。"
            log.exception("Import failed for %s", ident)
        status(ident, "error", message)
        discard_partial(ident)
    finally:
        # Inbox contains only our own uploaded copy, never a path supplied by a client.
        source.unlink(missing_ok=True)


class ImportQueue:
    def __init__(self):
        self.ready = threading.Event()
        self.stopping = False
        self.thread = threading.Thread(target=self._work, name="local-import", daemon=True)

    def start(self):
        with database() as db:
            db.execute("UPDATE jobs SET status='waiting' WHERE status='active'")
        self.thread.start()
        self.ready.set()

    def stop(self):
        self.stopping = True
        self.ready.set()
        self.thread.join(timeout=2)

    def _work(self):
        while not self.stopping:
            self.ready.wait()
            self.ready.clear()
            while not self.stopping:
                publish_ready()
                with database() as db:
                    job = db.execute(
                        "SELECT * FROM jobs WHERE status='waiting' ORDER BY rowid LIMIT 1"
                    ).fetchone()
                if not job:
                    break
                process(job)
