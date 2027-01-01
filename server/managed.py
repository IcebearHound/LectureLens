"""Local Launcher child. Control travels over inherited pipes, never an HTTP kill route."""

import argparse
import asyncio
from contextlib import contextmanager
import os
import re
from time import monotonic

POLL = re.compile(
    r"^/(?:api/(?:health|library|control|studio/offline-models|course/[^/]+/(?:studio|lens/[^/]+))|wake\.js)$"
)
INTERVALS = (0, 5, 15, 30, 60)


class Activity:
    def __init__(self, minutes, launcher, clock=monotonic):
        self.minutes = minutes
        self.launcher = launcher
        self.clock = clock
        self.last = clock()
        self.requests = 0
        self.closing = False

    @contextmanager
    def request(self, method, path):
        if method in ("GET", "HEAD") and POLL.match(path):
            yield
            return
        self.requests += 1
        try:
            yield
        finally:
            self.requests -= 1
            self.last = self.clock()

    def busy(self, state):
        imports = state.imports
        studio = state.studio
        download = studio.downloads.thread
        export = state.exports.thread
        tasks = []
        if imports.working.is_set() or imports.ready.is_set():
            tasks.append("导入")
        if studio.events:
            tasks.append("生成或翻译")
        if download and download.is_alive():
            tasks.append("模型下载")
        if export and export.is_alive():
            tasks.append("导出")
        if self.requests:
            tasks.append("读写资料")
        if tasks:
            self.last = self.clock()
        return tasks

    def expired(self, state):
        if self.busy(state):
            return False
        # A finished .lens is a temporary, 30-minute download. Keep that
        # promise even if the idle preference is shorter than the link's TTL.
        with state.exports.lock:
            if any(job.info["state"] == "ready" for job in state.exports.jobs.values()):
                return False
        return bool(self.minutes and self.clock() - self.last >= self.minutes * 60)


def _pipe():
    """Nonblocking reads only: a pending Windows ReadFile on inherited stdin
    can suspend every newly spawned import process until a control message.
    """
    import _winapi
    import msvcrt

    handle = msvcrt.get_osfhandle(0)
    pending = b""
    try:
        while True:
            available, _ = _winapi.PeekNamedPipe(handle, 0)
            if available:
                data = os.read(0, min(256, available))
                if not data:
                    return
                pending += data
                while b"\n" in pending:
                    line, pending = pending.split(b"\n", 1)
                    yield line.strip().decode("ascii", errors="ignore")
            yield ""
    except OSError:  # Launcher exited: finish active work before detaching.
        return


def run_service(coro):
    # A browser closing tabs during restart can reset many keep-alive sockets.
    # On Windows the proactor's shutdown() may raise WSAECONNRESET before
    # detaching the transport, leaving uvicorn waiting forever for wait_closed().
    factory = asyncio.SelectorEventLoop if os.name == "nt" else None
    with asyncio.Runner(loop_factory=factory) as runner:
        runner.run(coro)


async def run(options):
    import uvicorn
    from .api import app

    activity = Activity(options.idle, options.launcher)
    app.state.pages_first = True
    app.state.activity = activity
    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=options.port, access_log=False, log_level="warning")
    )
    commands = _pipe()
    task = asyncio.create_task(server.serve())
    while not server.started and not task.done():
        await asyncio.sleep(0.05)
    if not server.started:
        return await task
    await supervise(server, task, commands, activity, app.state)
    await task


async def supervise(server, task, commands, activity, state):
    """A lost launcher should drain, not cancel, an active import or model call."""
    last = None
    detached = False

    def report(message):
        nonlocal detached
        if not detached:
            try:
                print("LL:" + message, flush=True)
            except OSError:
                detached = True

    report("ready")
    while not task.done():
        await asyncio.sleep(0.3)
        command = next(commands, "detached")
        if command == "detached":
            detached = True
        busy = activity.busy(state)
        if last != busy:
            report("busy " + "、".join(busy))
            last = busy
        if command.startswith("idle ") and command[5:].isdigit() and int(command[5:]) in INTERVALS:
            activity.minutes = int(command[5:])
            activity.last = activity.clock()
        if command == "stop" and busy:
            report("refused " + "、".join(busy))
        if not busy and (command == "stop" or detached or activity.expired(state)):
            activity.closing = True
            report("stopping" if command == "stop" else "idle")
            server.should_exit = True
            break


def smoke():
    import importlib
    import shutil
    import subprocess

    for name in (
        "PIL.Image",
        "pymupdf",
        "win32com.client",
        "pythoncom",
        "python_multipart",
        "httpx",
        "uvicorn",
    ):
        importlib.import_module(name)
    from . import api, config, store
    import pymupdf as pdf

    if not (config.STATIC / "index.html").is_file() or not api.app:
        raise ValueError("应用文件不完整。")
    # The managed distribution uses the core PDF engine, not the optional
    # machine-learning layout stack. Exercise the native reader and renderer.
    with pdf.open() as document:
        page = document.new_page()
        page.insert_text((30, 40), "LectureLens")
        if not page.get_pixmap().width or "LectureLens" not in page.get_text():
            raise ValueError("PDF 读取或渲染检查未通过。")
    store.init()
    subprocess.run([shutil.which("node"), "--version"], check=True, timeout=12)
    print("LL:checked", flush=True)


def snapshot(source):
    """Keep one consistent pre-upgrade database, including committed WAL pages."""
    from contextlib import closing
    import sqlite3
    from tempfile import NamedTemporaryFile

    if not source.exists():
        return
    with NamedTemporaryFile(dir=source.parent, suffix=".sqlite", delete=False) as tmp:
        backup = tmp.name
    try:
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as db:
            with closing(sqlite3.connect(backup)) as target:
                db.backup(target)
                if target.execute("PRAGMA quick_check").fetchone() != ("ok",):
                    raise ValueError("无法核对更新前的资料库副本。")
        os.replace(backup, source.with_name("before-update.sqlite"))
    finally:
        if os.path.exists(backup):
            os.remove(backup)


def main():
    from . import win_runtime

    args = argparse.ArgumentParser()
    args.add_argument("--check", action="store_true")
    args.add_argument("--snapshot", action="store_true")
    args.add_argument("--port", type=int, default=7316)
    args.add_argument("--launcher", type=int, default=7314)
    args.add_argument("--idle", type=int, choices=INTERVALS, default=15)
    options = args.parse_args()
    if not win_runtime.MANAGED or not (1 <= options.port <= 65535 and 1 <= options.launcher <= 65535):
        args.error("请从 Windows 启动器打开本机服务。")
    win_runtime.activate()
    if options.snapshot:
        from .config import DB

        snapshot(DB)
        print("LL:checked", flush=True)
    elif options.check:
        smoke()
    else:
        run_service(run(options))


if __name__ == "__main__":
    main()
