"""The local control panel and opt-in, revocable access from the published reader."""

from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import sys
from platform import python_version
from threading import Lock
from time import monotonic

from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse
from starlette.routing import Route

from . import store, tutor
from .config import HOME, ROOT

# One specific browser origin, never a reflected host, wildcard or URL parameter.
PAGES = "https://icebearhound.github.io"
CODE_LIFETIME = 120
SESSION_LIFETIME = 8 * 60 * 60
JOIN = "/api/control/join"
ADMIN = "/api/control/access"
UPDATE = "/api/control/update"
PAIRING = "desktop" if os.name == "nt" else "terminal"


def confirm_desktop(number):
    """Only a native, explicit Yes in the service user's Windows session grants access."""
    import ctypes

    title = "LectureLens · 连接本机服务"
    message = (
        f"网页核对数字：{number}\n\n"
        f"允许 {PAGES}/LectureLens/ 的当前标签页读写本机课程和笔记、调用模型、"
        "运行任务并用 PowerPoint 复制幻灯片吗？\n\n"
        "仅在你刚刚点击连接且网页数字一致时选「是」。否则请选「否」。"
    )
    response = ctypes.c_ulong()
    # WTS_CURRENT_SESSION; Yes/No, question, default No. Lengths are in bytes.
    ok = ctypes.windll.wtsapi32.WTSSendMessageW(
        None, -1, title, len(title.encode("utf-16-le")), message, len(message.encode("utf-16-le")),
        0x124, 90, ctypes.byref(response), True,
    )
    if not ok:
        raise ValueError("无法显示 Windows 确认窗口，请在本机桌面运行服务。")
    return response.value == 6


class Links:
    """One-time code shown locally; bearer grants live only in memory until expiry."""

    def __init__(self):
        self.origin = PAGES
        self.lock = Lock()
        self.started = monotonic()
        self.sessions: dict[str, tuple[float, str]] = {}
        self.prompting = False
        self.next_prompt = 0
        self.generation = 0
        self.method = "code"
        self.code = ""
        self.until = 0
        self.remaining = 0

    def issue(self, method="code"):
        with self.lock:
            if method == "terminal":
                self.throttle()
            self.method = method
            self.code = f"{secrets.randbelow(100_000_000):08d}"
            self.until = monotonic() + CODE_LIFETIME
            self.remaining = 5
            return dict(code=self.code, seconds=CODE_LIFETIME)

    def join(self, code):
        with self.lock:
            if self.remaining <= 0 or self.until <= monotonic():
                raise ValueError("连接码未生成、已失效或已用过，请在本机面板重新生成。")
            self.remaining -= 1
            if not isinstance(code, str) or not code.isascii() or not secrets.compare_digest(code, self.code):
                raise ValueError("连接码不正确，请核对本机服务面板。")
            self.code = ""
            self.remaining = 0
            return self.grant(self.method)

    def grant(self, method):
        token = secrets.token_urlsafe(32)
        self.sessions[token] = (monotonic() + SESSION_LIFETIME, method)
        return dict(token=token, seconds=SESSION_LIFETIME)

    def throttle(self):
        if self.prompting or monotonic() < self.next_prompt:
            raise ValueError("请先处理已有的连接请求，稍后重试。")
        self.next_prompt = monotonic() + 5

    async def confirm(self, req, number):
        if PAIRING != "desktop" or not isinstance(number, str) or not re.fullmatch(r"[0-9]{6}", number):
            raise ValueError("无效的本机确认请求。")
        with self.lock:
            self.throttle()
            self.prompting = True
            generation = self.generation
        try:
            approved = await run_in_threadpool(confirm_desktop, number)
            if not approved or await req.is_disconnected():
                raise ValueError("本机未确认或等待超时，请重新连接。")
            with self.lock:
                if generation != self.generation:
                    raise ValueError("授权已撤销，请重新连接。")
                return self.grant("desktop")
        finally:
            with self.lock:
                self.prompting = False

    def permission(self, token):
        with self.lock:
            until, method = self.sessions.get(token, (0, ""))
            return method if until > monotonic() else ""

    def valid(self, token):
        return bool(self.permission(token))

    def revoke(self, token=None):
        with self.lock:
            if token is None:
                self.generation += 1
                self.sessions.clear()
                self.remaining = 0
                self.code = ""
            else:
                self.sessions.pop(token, None)

    def count(self):
        with self.lock:
            now = monotonic()
            self.sessions = {k: v for k, v in self.sessions.items() if v[0] > now}
            return len(self.sessions)

    def pending(self):
        with self.lock:
            return self.prompting or (self.remaining > 0 and self.until > monotonic())


def office_tools():
    if shutil.which("soffice") or shutil.which("libreoffice"):
        return "LibreOffice"
    if os.name == "nt":
        from pathlib import Path
        import winreg

        if (
            Path(os.getenv("ProgramFiles", r"C:\Program Files")) / "LibreOffice/program/soffice.exe"
        ).is_file():
            return "LibreOffice"
        installed = []
        for product in ("PowerPoint", "Word"):
            try:
                with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, product + r".Application\CLSID"):
                    installed.append(product)
            except OSError:
                pass
        return " · ".join(installed)
    return ""


def overview(req):
    links = req.app.state.links
    with store.database() as db:
        stats = dict(
            db.execute("""
            SELECT COUNT(*) AS documents,COALESCE(SUM(d.count),0) AS pages,
              COALESCE(SUM(d.size),0) AS sourceBytes,
              COALESCE(SUM((SELECT COUNT(*) FROM studio_lessons s WHERE s.deck=d.id AND s.hidden=0)),0) AS lessons,
              COALESCE(SUM((SELECT COUNT(*) FROM studio_translations t WHERE t.deck=d.id)),0) AS translated
            FROM decks d JOIN courses c ON c.id=d.course WHERE d.archived=0 AND c.archived=0""").fetchone()
        )
        jobs = [
            dict(json.loads(r["info"]), created=r["created"])
            for r in db.execute("""
                SELECT j.info,j.created FROM studio_jobs j JOIN courses c ON c.id=j.course WHERE c.archived=0
                ORDER BY j.status IN ('running','queued','stopping') DESC,j.rowid DESC LIMIT 30""")
        ]
    disk = shutil.disk_usage(HOME)
    updater = getattr(req.app.state, "updater", None)
    release = ROOT / "release.json"
    version = ""
    if not req.scope.get("lens.remote"):
        if updater:
            version = updater.current
        elif release.is_file() and (ROOT / "PREBUILT").is_file():
            version = json.loads(release.read_bytes())["version"]
    return JSONResponse(
        dict(
            **stats,
            usage=tutor.usage(),
            jobs=jobs,
            python=python_version(),
            office=office_tools(),
            node=bool(shutil.which("node")),
            uptime=int(monotonic() - links.started),
            free=disk.free,
            capacity=disk.total,
            clients=links.count(),
            pending=links.pending(),
            paired=req.scope.get("lens.remote", False),
            version=version,
            update=updater.status() if updater and not req.scope.get("lens.remote") else None,
            origin=links.origin,
            engines=req.app.state.studio.downloads.catalog(),
        )
    )


async def update(req):
    updater = getattr(req.app.state, "updater", None)
    if (
        req.scope.get("lens.remote")
        or not updater
        or req.headers.get("origin") != "http://" + req.headers.get("host", "")
        or req.headers.get("content-type") != "application/json"
    ):
        return JSONResponse({"error": "请在手动版的本机面板更新。"}, status_code=403)
    updater.command(await req.json())
    return JSONResponse(updater.status(), status_code=202)


async def access(req):
    if req.scope.get("lens.remote"):
        raise ValueError("请在本机服务面板管理授权。")
    body = await req.json()
    links = req.app.state.links
    if body == {"action": "issue"}:
        return JSONResponse(links.issue())
    if body == {"action": "revoke"}:
        links.revoke()
        return JSONResponse({"ok": True})
    raise ValueError("请生成一次性连接码或撤销授权。")


async def join(req):
    if not req.scope.get("lens.remote"):
        raise ValueError("本机无需连接码。")
    if req.headers.get("content-type") != "application/json" or not 0 < int(req.headers.get("content-length", 0)) <= 256:
        raise ValueError("无效的连接请求。")
    body = await req.json()
    if not isinstance(body, dict):
        raise ValueError("请填写连接码。")
    links = req.app.state.links
    if set(body) == {"confirm"}:
        return JSONResponse(await links.confirm(req, body["confirm"]))
    if body == {"terminal": True} and PAIRING == "terminal":
        if not sys.stderr.isatty():
            raise ValueError("请在交互式终端启动本机服务。")
        pin = links.issue("terminal")
        print(f"LectureLens · 仅在 {PAGES}/LectureLens/ 输入连接码 {pin['code']}，2 分钟内有效。"
              "此授权允许读写本机课程、笔记和调用模型。", file=sys.stderr, flush=True)
        return JSONResponse({"terminal": True})
    return JSONResponse(links.join(body.get("code")))


async def leave(req):
    req.app.state.links.revoke(req.headers.get("x-lecturelens-link", ""))
    return JSONResponse({"ok": True})


routes = [
    Route("/api/control", overview),
    Route(ADMIN, access, methods=["POST"]),
    Route(UPDATE, update, methods=["POST"]),
    Route(JOIN, join, methods=["POST"]),
    Route("/api/control/leave", leave, methods=["POST"]),
]
