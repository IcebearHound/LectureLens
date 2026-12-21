"""A single local packing worker, with cancellable jobs and short-lived downloads."""

from dataclasses import dataclass, field
import logging
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Event, Lock, Thread, Timer

from starlette.concurrency import run_in_threadpool
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Route

from . import lens, store
from .config import HOME

log = logging.getLogger(__name__)


@dataclass
class Job:
    course: str
    personal: bool
    drafts: list[str] | None = None
    token: str = field(default_factory=store.uid)
    stop: Event = field(default_factory=Event)
    info: dict = field(default_factory=lambda: dict(state="running", label="准备课程文件", done=0, total=0))
    expiry: Timer | None = None

    def status(self):
        return dict(token=self.token, personal=self.personal, **self.info)


class Exports:
    def __init__(self):
        self.jobs = {}
        self.lock = Lock()
        self.temp = TemporaryDirectory(dir=HOME, prefix=".downloads-", ignore_cleanup_errors=True)
        self.thread = None

    def path(self, job):
        return Path(self.temp.name) / (job.token + ".lens")

    def close(self):
        with self.lock:
            for job in self.jobs.values():
                job.stop.set()
        if self.thread:
            self.thread.join()
        with self.lock:
            for job in self.jobs.values():
                if job.expiry:
                    job.expiry.cancel()
        self.temp.cleanup()

    def begin(self, cid, personal, drafts=None):
        if not isinstance(personal, bool):
            raise ValueError("请选择是否包含学习记录。")
        with store.database() as db:
            lens._course(db, cid)
        with self.lock:
            if self.thread and self.thread.is_alive():
                raise ValueError("本机正在打包，请稍后再试。")
            job = Job(cid, personal, drafts)
            self.jobs[job.token] = job
            self.thread = Thread(target=self._run, args=(job,), daemon=True, name="lens-export")
            self.thread.start()
            return job.status()

    def _run(self, job):
        def report(label, done, total):
            if job.stop.is_set():
                raise InterruptedError()
            with self.lock:
                job.info.update(label=label, done=done, total=total)

        try:
            kwargs = {"drafts": job.drafts} if job.drafts else {}
            manifest = lens.write_course(
                job.course, self.path(job), personal=job.personal, progress=report, **kwargs
            )
            name = (
                re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", manifest["course"]["name"])[:64].strip(". ")
                or "LectureLens"
            )
            info = dict(
                state="ready",
                label="打包完成",
                size=self.path(job).stat().st_size,
                filename=name + (" · 含个人记录" if job.personal else "") + ".lens",
                counts=manifest["counts"],
            )
        except InterruptedError:
            info = dict(state="cancelled", label="已取消打包")
        except ValueError as error:
            info = dict(state="failed", label=str(error))
        except Exception:
            log.exception("Could not create a course package")
            info = dict(state="failed", label="打包失败，请检查本机课程文件和可用磁盘空间。")
        with self.lock:
            if job.stop.is_set():
                self.path(job).unlink(missing_ok=True)
                info = dict(state="cancelled", label="已取消打包")
            job.info.update(info)
            job.expiry = Timer(1800, self.expire, args=(job,))
            job.expiry.daemon = True
            job.expiry.start()

    def expire(self, job):
        with self.lock:
            try:
                self.path(job).unlink(missing_ok=True)
            except PermissionError:  # Windows download still open
                job.expiry = Timer(60, self.expire, args=(job,))
                job.expiry.daemon = True
                job.expiry.start()
                return
            self.jobs.pop(job.token, None)

    def find(self, cid, token):
        job = self.jobs.get(token)
        if not job or job.course != cid:
            raise ValueError("下载已过期，请重新导出。")
        return job


async def begin(req):
    body = await req.json()
    if not isinstance(body, dict):
        raise ValueError("导出参数无效。")
    drafts = body.get("drafts")
    if drafts is not None and (
        not isinstance(drafts, list) or not all(isinstance(d, str) for d in drafts) or body.get("personal")
    ):
        raise ValueError("草稿预览包不能含个人学习记录。")
    info = await run_in_threadpool(
        req.app.state.exports.begin, req.path_params["cid"], body.get("personal", False), drafts
    )
    return JSONResponse(info, status_code=202)


def status(req):
    pool = req.app.state.exports
    with pool.lock:
        job = pool.find(**req.path_params)
        if req.method == "POST" and job.info["state"] == "running":
            job.stop.set()
            job.info["label"] = "正在取消"
        return JSONResponse(job.status())


def download(req):
    pool = req.app.state.exports
    with pool.lock:
        job = pool.find(**req.path_params)
        if job.info["state"] != "ready":
            raise ValueError("打包未完成。")
        return FileResponse(
            pool.path(job),
            filename=job.info["filename"],
            media_type="application/octet-stream",
            headers={"Content-Encoding": "identity", "Cache-Control": "private, no-store"},
        )


BASE = "/api/course/{cid}/lens"
routes = [
    Route(BASE, begin, methods=["POST"]),
    Route(BASE + "/{token}", status, methods=["GET", "POST"]),
    Route(BASE + "/{token}/download", download),
]
