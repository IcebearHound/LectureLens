"""A durable queue: parallel document conversion, serialized Office and ordered publication."""

from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
import filecmp
import logging
import multiprocessing
import os
from pathlib import Path
import re
import shutil
import sys
import threading

from .config import ASSETS, DB, INBOX
from . import atlas_store, atlas_vision, thumbnail_gpu
from .kinds import IMAGES, SUPPORTED, preference, folder_hint, recognize
from .store import database, index_lock, add_deck, deck_file, rebuild, uid, classify
from .render import render

log = logging.getLogger(__name__)


def ingest(course: str, filename: str, fileobj, choice="", parent="", batch="", *, ppt_first=False) -> str:
    if not isinstance(batch, str) or (batch and not re.fullmatch("[a-zA-Z0-9_-]{1,64}", batch)):
        raise ValueError("导入批次无效，请重新选择资料。")
    name = Path(filename.replace("\\", "/")).name
    ext = Path(name).suffix.lower()
    if ext not in SUPPORTED or name.startswith("~$"):
        raise ValueError("请选用 PPT、PDF、Word、EPUB、图片、文本或实验源码。")
    if ppt_first:
        if ext not in {".ppt", ".pptx", ".pdf", *IMAGES}:
            raise ValueError("PPT 原稿模式只接受 PPT、PPTX、PDF 或图片。")
        choice = "lecture"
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
            size = path.stat().st_size
            if not size:
                raise ValueError("文件为空，请重新选择。")
            db.execute(
                """INSERT INTO jobs(id,course,filename,status,message)
                          VALUES (?,?,?,'waiting','等待导入')""",
                (ident, course, name),
            )
            db.execute(
                "INSERT INTO materials(id, hint, choice, detected, reason, ppt_first) VALUES (?,?,?,?,?,?)",
                (ident, hint, choice, detected, reason, int(ppt_first)),
            )
            db.execute(
                "INSERT INTO import_progress(job,batch,bytes) VALUES (?,?,?)",
                (ident, batch or ident, size),
            )
        except Exception:
            path.unlink(missing_ok=True)
            raise
    return ident


def status(ident, state, message, current=0, total=0, *, percent=0, gpu=0):
    with database() as db:
        db.execute(
            "UPDATE jobs SET status=?,message=?,current=?,total=? WHERE id=?",
            (state, message, current, total, ident),
        )
        if percent:
            db.execute(
                """UPDATE import_progress SET percent=max(percent,?),gpu=?,gpu_pages=?
                   WHERE job=?""",
                (percent, thumbnail_gpu.device if gpu else "", gpu, ident),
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


def publish(course, prepared=None):
    """Commit a burst of converted files and their joint term index as one snapshot."""
    with database() as db:
        db.execute(
            "UPDATE jobs SET message='合并课程与术语索引' WHERE course=? AND status='staged'", (course,)
        )
        db.execute(
            """UPDATE import_progress SET percent=97 WHERE job IN
                     (SELECT id FROM jobs WHERE course=? AND status='staged')""",
            (course,),
        )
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
            if prepared and (geometry := prepared.get(row["id"])):
                atlas_store.features(
                    dict(id=row["id"], title=title, count=row["total"]), db, measured=geometry
                )
        rebuild(course, db, change="materials")
        db.execute(
            """UPDATE jobs SET status='done', message='已导入 '||total||' 页'
                      WHERE course=? AND status='staged'""",
            (course,),
        )


def publish_ready(prepared=None):
    with database() as db:
        due = db.execute("""SELECT DISTINCT course FROM jobs j WHERE status='staged'
            AND NOT EXISTS (SELECT 1 FROM jobs WHERE course=j.course AND status IN ('active','waiting'))""").fetchall()
    for row in due:
        course = row["course"]
        try:
            publish(course, prepared)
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


def _percent(message, current, total):
    # Equal document weights. A change in the unit (pages -> OCR candidates)
    # must not reset the overall percentage or reach 100 before publication.
    fraction = min(1, current / total) if total else 0
    if message == "渲染与定位文字":
        return 7 + int(69 * fraction)
    if message == "构建本地索引":
        return 76
    if message == "本机识别图片文字":
        return 76 + int(16 * fraction)
    if message == "核对分类与目录":
        return 93
    return 3


def process(job, gpu=False, measure=False):
    ident, course, name = job["id"], job["course"], job["filename"]
    source = INBOX / (ident + Path(name).suffix.lower())
    folder = ASSETS / ident
    failed = False
    try:
        status(ident, "active", "检查文件", percent=1)
        if not source.exists():
            raise ValueError("上传未完成，请重新导入此文件。")
        with database() as db:
            meta = db.execute("SELECT * FROM materials WHERE id=?", (ident,)).fetchone()
            kind = (meta["choice"] or meta["detected"]) if meta else ""
            book = kind == "textbook"
            size = source.stat().st_size
            for d in db.execute(
                """SELECT id,filename FROM decks WHERE course=? AND size=? AND archived=0
                   UNION ALL SELECT j.id,j.filename FROM jobs j LEFT JOIN import_progress p ON p.job=j.id
                   WHERE j.course=? AND j.status='staged' AND (p.bytes=? OR coalesce(p.bytes,0)=0)""",
                (course, size, course, size),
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
        start = thumbnail_gpu.pages

        def report(msg, n, count):
            status(
                ident,
                "active",
                msg,
                n,
                count,
                percent=_percent(msg, n, count),
                gpu=thumbnail_gpu.pages - start,
            )

        geometry = atlas_vision.Measurements() if measure and kind in ("", "lecture") else None
        pages = render(folder, report, name, book, gpu=gpu, measurements=geometry)
        with database() as db:
            classify(db, ident, name, pages, meta["hint"] if meta else "")
        status(
            ident,
            "staged",
            "已转换，等待合并术语索引",
            len(pages),
            len(pages),
            percent=94,
            gpu=thumbnail_gpu.pages - start,
        )
        if geometry is not None:
            return geometry.points
    except Exception as exc:
        if isinstance(exc, ValueError):
            message = str(exc)
            log.warning("Skipped %s: %s", ident, message)
        else:
            message = "无法解析这份资料，请检查文件或先将其导出为 PDF。"
            log.exception("Import failed for %s", ident)
        failed = True
    finally:
        # Inbox contains only our own uploaded copy, never a path supplied by a client.
        source.unlink(missing_ok=True)
    if failed:
        # On Windows a failed PDF open can hold its handle until the exception
        # traceback has left scope. Clean up before publishing the failure.
        discard_partial(ident)
        status(ident, "error", message)


def _init_converter(office_lock, path, cpu_only):
    from . import render as renderer

    if DB != path:
        raise RuntimeError("导入进程的课程目录不一致。")
    renderer.OFFICE_LOCK = office_lock
    if cpu_only:
        thumbnail_gpu.disable()


def worker_count():
    # A process owns each MuPDF document. Leave cores to the reader and bound
    # simultaneous image buffers on laptops even if many cores are available.
    cpus = getattr(os, "process_cpu_count", os.cpu_count)() or 1
    value = os.environ.get("LECTURELENS_IMPORT_WORKERS", "")
    if value in {"1", "2", "3", "4"}:
        return int(value)
    return min(4, max(1, cpus // 3))


def _waiting():
    with database() as db:
        return db.execute("""SELECT j.id,j.course,j.filename,coalesce(p.bytes,0) AS size
                    FROM jobs j LEFT JOIN import_progress p ON p.job=j.id
                    WHERE j.status='waiting' ORDER BY j.rowid""").fetchall()


class ImportQueue:
    def __init__(self):
        self.ready = threading.Event()
        self.working = threading.Event()
        self.stopping = False
        self.thread = threading.Thread(target=self._work, name="local-import", daemon=True)

    def start(self):
        with database() as db:
            db.execute("UPDATE jobs SET status='waiting',message='等待继续导入' WHERE status='active'")
            db.execute("""INSERT OR IGNORE INTO import_progress(job,batch)
                          SELECT id,id FROM jobs WHERE status IN ('waiting','staged')""")
        self.thread.start()
        self.ready.set()

    def stop(self):
        self.stopping = True
        self.ready.set()
        self.thread.join(timeout=2)

    def _work(self):
        while not self.stopping:
            self.ready.wait()
            self.working.set()
            self.ready.clear()
            if self.stopping:
                self.working.clear()
                return
            prepared = {}
            for retry in (False, True):
                if not _waiting() or self.stopping:
                    break
                try:
                    self._convert(prepared, retry)
                    break
                except Exception:
                    # A native decoder/driver can end a worker without a Python
                    # exception. Keep the queue alive and completed jobs intact.
                    log.exception("Document converter unexpectedly exited")
                    with database() as db:
                        if retry:
                            failed = db.execute("""UPDATE jobs SET status='error',message='转换进程异常，请检查文件后重试'
                                      WHERE status='active'""")
                            if not failed.rowcount:
                                # No child could even start. Do not spin on a
                                # waiting queue when the OS cannot spawn workers.
                                db.execute("""UPDATE jobs SET status='error',message='无法启动导入进程，请重启本机服务后重试'
                                          WHERE status='waiting'""")
                        else:
                            db.execute("""UPDATE jobs SET status='waiting',message='切换 CPU 重试'
                                      WHERE status='active'""")
            publish_ready(prepared)
            if _waiting():
                self.ready.set()
            self.working.clear()

    def _convert(self, prepared, retry):
        limit = worker_count()
        force_gpu = os.environ.get("LECTURELENS_GPU") == "1"
        # Interactive hosts without an importable main module cannot spawn.
        main = getattr(sys.modules["__main__"], "__file__", "")
        if limit == 1 or not main or main.startswith("<"):
            while not self.stopping and (rows := _waiting()):
                prepared[rows[0]["id"]] = process(rows[0], force_gpu or len(rows) >= 8, measure=True)
            return

        ctx = multiprocessing.get_context("spawn")
        active = {}
        gpu = force_gpu
        # Let all workers exit as soon as a burst drains; no idle GPU contexts.
        with ProcessPoolExecutor(
            max_workers=limit, mp_context=ctx, initializer=_init_converter, initargs=(ctx.Lock(), DB, retry)
        ) as pool:
            while not self.stopping:
                if len(active) < limit:
                    rows = _waiting()
                    gpu = gpu or len(rows) + len(active) >= 8
                    busy = {key for _, key in active.values()}
                    for job in rows:
                        # Only equal byte counts can be duplicate files. Do not
                        # let a later copy win before the first one is staged.
                        key = (job["course"], job["size"])
                        if key in busy:
                            continue
                        status(job["id"], "active", "准备读取")
                        future = pool.submit(process, dict(job), gpu, True)
                        active[future] = (job["id"], key)
                        busy.add(key)
                        if len(active) == limit:
                            break
                if not active:
                    return
                finished, _ = wait(active, timeout=0.2, return_when=FIRST_COMPLETED)
                for future in finished:
                    ident, _ = active.pop(future)
                    prepared[ident] = future.result()
