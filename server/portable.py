"""Manual ZIP lifecycle. The console stays in charge of the same port and venv."""

import asyncio
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Event
from time import monotonic
from zipfile import BadZipFile

from . import updates
from .managed import Activity, snapshot

RESTART = 75
WORKER = "LECTURELENS_PORTABLE_WORKER"


def supported(root):
    return (
        (root / "PREBUILT").is_file()
        and (root / updates.RELEASE).is_file()
        and not (root / ".git").exists()
        and not (root / "package.json").exists()
    )


def _lock(path):
    handle = path.open("a+b")
    try:
        if os.name == "nt":
            import msvcrt

            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return handle
    except OSError as exc:
        handle.close()
        raise RuntimeError("这个后端目录正在运行或升级，请使用原来的启动窗口。") from exc


def launch(cmd, root, env, pending):
    child = subprocess.Popen(cmd, cwd=root, env=env)
    try:
        deadline = monotonic() + 120
        while pending.exists():
            try:
                return child.wait(timeout=0.25)
            except subprocess.TimeoutExpired:
                if monotonic() > deadline and pending.exists():
                    child.terminate()
                    return child.wait(timeout=15)
        return child.wait()
    except KeyboardInterrupt:
        # The foreground worker receives Ctrl+C too; let uvicorn drain it.
        child.wait()
        raise


def supervise(root, port, no_open):
    area = updates.program(root, ".updates")
    try:
        area.mkdir(exist_ok=True)
        lock = _lock(updates.program(area, "lock"))
    except PermissionError:
        # An existing read-only installation can still run without an updater.
        return False
    with lock:
        current = updates.program(area, "next")
        notice = ""
        if (current / "pending").exists():
            updates.restore(root, current)
            notice = "上次升级中断，已恢复原版本。"
        while True:
            cmd = [sys.executable, "-X", "utf8", "start.py", "--port", str(port)]
            if no_open:
                cmd.append("--no-open")
            env = {**os.environ, WORKER: notice or "1"}
            try:
                code = launch(cmd, root, env, current / "pending")
            except OSError:
                if not (current / "pending").exists():
                    raise
                code = 1
            no_open = True
            if (current / "pending").exists():
                updates.restore(root, current)
                notice = "新版启动失败，已恢复原版本。请检查启动窗口的报错。"
                print(notice, flush=True)
                continue
            if code != RESTART:
                if code:
                    raise SystemExit(code)
                return True
            try:
                updates.switch(root, current)
                notice = "已原地升级，课程和学习记录已保留。"
            except (OSError, ValueError) as exc:
                if (current / "pending").exists():
                    updates.restore(root, current)
                notice = "替换程序文件失败，已保留原版本。请检查权限、磁盘空间和文件占用。"
                print(notice, exc, flush=True)


def finish(root):
    """Commit only after binding the port. Cleanup cannot fail a healthy boot."""
    area = root / ".updates"
    job = updates.program(area, "next")
    if not (job / "prepared").is_file():
        return
    pending = job / "pending"
    activated = pending.exists()
    pending.unlink(missing_ok=True)
    try:
        if activated:
            previous = updates.program(area, "previous")
            if (previous / "prepared").is_file():
                shutil.rmtree(previous)
            job.rename(previous)
        else:
            shutil.rmtree(job)
    except (OSError, ValueError):
        print("服务已启动，更新临时文件仍被占用。请检查 .updates 目录。", flush=True)


class Updater:
    def __init__(self, root, state, server, notice):
        self.root = root
        self.state = state
        self.server = server
        self.current, self.build = updates.identity(json.loads((root / updates.RELEASE).read_bytes()))
        self.info = None
        self.task = None
        self.cancel = Event()
        self.phase = ""
        self.message = "" if notice == "1" else notice
        self.done = 0
        self.restart = False

    def status(self):
        info = self.info
        return dict(
            version=info.version if info else "",
            size=info.size if info else 0,
            summary=info.summary if info else "",
            phase=self.phase,
            message=self.message,
            done=self.done,
        )

    def idle(self):
        busy = self.state.activity.busy(self.state)
        if busy:
            raise ValueError("正在" + "、".join(busy) + "，请等任务完成后再升级。")

    def command(self, body):
        if body == {"action": "cancel"} and self.phase == "download":
            self.cancel.set()
            return
        if self.phase:
            raise ValueError("更新操作尚未结束。")
        if body == {"action": "check"}:
            self.phase = "check"
            self.info = None
        elif self.info and body == {"action": "install", "version": self.info.version}:
            self.idle()
            self.phase = "download"
            self.cancel.clear()
        else:
            raise ValueError("请先检查更新，再确认要安装的版本。")
        self.message = ""
        self.done = 0
        self.task = asyncio.create_task(self.run())

    def progress(self, done):
        if self.cancel.is_set():
            raise InterruptedError()
        self.done = done

    def stage(self, job):
        if updates.latest() != self.info:
            self.info = None
            raise ValueError("发布版本已变化，请重新检查更新。")
        path = job / "backend.zip"
        updates.download(self.info, path, self.progress)
        self.progress(self.info.size)
        self.phase = "verify"
        stage = job / "new"
        updates.unpack(path, stage, self.info)
        path.unlink()
        updates.plan(self.root, stage)
        # Smoke-test imports and database setup without touching the live library.
        with TemporaryDirectory(dir=job) as home:
            subprocess.run(
                [sys.executable, "-X", "utf8", "-c", "from server import api, store; store.init()"],
                cwd=stage,
                env={**os.environ, "LECTURELENS_HOME": home},
                check=True,
                timeout=60,
            )

    async def run(self):
        try:
            if self.phase == "check":
                info = await asyncio.to_thread(updates.latest)
                if info.version == self.current:
                    self.message = "已是最新版本。"
                elif info.build <= self.build:
                    self.message = "发布清单没有更新的构建，已保留当前版本。"
                else:
                    self.info = info
                return
            area = self.root / ".updates"
            with TemporaryDirectory(dir=area) as folder:
                job = Path(folder)
                await asyncio.to_thread(self.stage, job)
                # Another tab can start work during download. Check again and
                # close admission on this same event-loop turn before snapshot.
                self.idle()
                self.phase = "backup"
                self.state.activity.closing = True
                from .config import DB

                await asyncio.to_thread(snapshot, DB)
                (job / "prepared").touch()
                job.rename(area / "next")
                self.restart = self.server.should_exit = True
        except InterruptedError:
            self.message = "已取消下载。"
        except (ValueError, BadZipFile) as exc:
            self.message = str(exc)
        except subprocess.SubprocessError:
            self.message = "新版运行检查失败，已保留原版本。请检查启动窗口。"
        except Exception:
            self.message = "更新失败，请检查 GitHub Pages 连接、磁盘空间和写入权限后重试。"
        finally:
            if not self.restart:
                self.state.activity.closing = False
                self.phase = ""


async def serve(root, app, server, notice):
    app.state.activity = Activity(0, None)
    updater = app.state.updater = Updater(root, app.state, server, notice)
    task = asyncio.create_task(server.serve())
    while not server.started and not task.done():
        await asyncio.sleep(0.05)
    if server.started:
        await asyncio.to_thread(finish, root)
    await task
    if updater.task:
        updater.cancel.set()
        await updater.task
    if updater.restart:
        raise SystemExit(RESTART)
