"""Local-only HTTP interface used by both the bundled app and the dev server."""

from contextlib import asynccontextmanager
import re
import sqlite3
from urllib.parse import urlsplit

from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.middleware import Middleware
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, FileResponse, RedirectResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from . import store, tutor, atlas_routes, studio, studio_routes, lens_routes, author_routes, control
from .config import STATIC, ASSETS
from .render import page_layer, page_png
from .importer import ImportQueue, ingest
from .kinds import preference, folder_hint, recognize
from .documents import project_archive

# Only the reader document may contact the account service and public catalog.
SYNC_ENDPOINT = "https://lecturelens-sync.campuslink-pairing.workers.dev"
READER = control.PAGES + "/LectureLens/"
PUBLIC_COURSES = READER + "courses/"


@asynccontextmanager
async def lifespan(app):
    store.init()
    app.state.links = control.Links()
    queue = ImportQueue()
    queue.start()
    app.state.imports = queue
    app.state.studio = studio.Studio()
    app.state.studio.start()
    app.state.exports = lens_routes.Exports()
    try:
        yield
    finally:
        await run_in_threadpool(app.state.exports.close)
        app.state.studio.stop()
        queue.stop()


class LocalOnly:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request = Request(scope)
        activity = getattr(scope["app"].state, "activity", None)
        if activity and activity.closing:
            return await JSONResponse(
                {"error": "本机服务正在退出。"}, status_code=503, headers={"X-LectureLens-Idle": "1"}
            )(scope, receive, send)
        cors = {}
        if request.url.path == "/probe" and request.method == "GET":
            links = getattr(scope["app"].state, "links", None)
            if links and request.headers.get("origin") == links.origin:
                cors = {"Access-Control-Allow-Origin": links.origin, "Vary": "Origin"}
        if request.url.path.startswith("/api/"):
            origin = request.headers.get("origin")
            links = getattr(scope["app"].state, "links", None)
            if links and origin == links.origin and request.url.path not in (control.ADMIN, control.UPDATE):
                cors = {
                    "Access-Control-Allow-Origin": links.origin,
                    "Access-Control-Allow-Methods": "GET, HEAD, POST",
                    "Access-Control-Allow-Headers": "Content-Type, X-LectureLens, X-LectureLens-Link",
                    "Access-Control-Expose-Headers": "Content-Disposition",
                    "Vary": "Origin",
                }
                if request.method == "OPTIONS":
                    return await Response(status_code=204, headers=cors)(scope, receive, send)
                permission = links.permission(request.headers.get("x-lecturelens-link", ""))
                if request.url.path != control.JOIN and not permission:
                    return await JSONResponse(
                        {"error": "本机授权已失效，请重新连接。"}, status_code=401, headers=cors
                    )(scope, receive, send)
                scope["lens.remote"] = True
                scope["lens.permission"] = permission
            elif (
                request.headers.get("sec-fetch-site") == "cross-site"
                or origin
                and urlsplit(origin).netloc != request.headers.get("host")
            ):
                return await JSONResponse({"error": "请从本机学习平台打开。"}, status_code=403)(
                    scope, receive, send
                )
            if request.method not in ("GET", "HEAD") and request.headers.get("x-lecturelens") != "1":
                return await JSONResponse({"error": "请从学习平台提交。"}, status_code=403, headers=cors)(
                    scope, receive, send
                )

        async def reply(message):
            if message["type"] == "http.response.start":
                connect = "connect-src 'self'"
                if activity and activity.launcher:
                    connect += f" http://127.0.0.1:{activity.launcher}"
                if request.url.path in ("/", "/index.html"):
                    connect += " " + SYNC_ENDPOINT + "/v2/ " + SYNC_ENDPOINT + "/v1/course " + PUBLIC_COURSES
                    connect += " " + READER + "index.html " + READER + "assets/"
                headers = message["headers"]
                headers.extend((k.lower().encode(), v.encode()) for k, v in cors.items())
                headers.extend(
                    [
                        (b"x-content-type-options", b"nosniff"),
                        (b"referrer-policy", b"no-referrer"),
                        (b"cross-origin-resource-policy", b"same-origin"),
                        (
                            b"content-security-policy",
                            b"default-src 'self'; object-src 'none'; img-src 'self' data: blob:; "
                            b"font-src 'self' data:; style-src 'self' 'unsafe-inline'; "
                            b"script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; "
                            b"frame-ancestors 'none'; base-uri 'none'; form-action 'self'; "
                            + connect.encode(),
                        ),
                    ]
                )
                if not any(key == b"cache-control" for key, _ in headers):
                    headers.append((b"cache-control", b"no-store"))
            await send(message)

        if activity and request.url.path != control.UPDATE:
            with activity.request(request.method, request.url.path):
                return await self.app(scope, receive, reply)
        await self.app(scope, receive, reply)


def message(req, error):
    return JSONResponse({"error": str(error)}, status_code=400)


def invalid(req, error):
    return JSONResponse({"error": "请求内容不正确，请检查后重试。"}, status_code=400)


def conflict(req, error):
    return JSONResponse({"error": "名称重复或所属分组不存在，请更换名称。"}, status_code=409)


def library(req):
    body = {**store.catalog(), "usage": tutor.usage()}
    activity = getattr(req.app.state, "activity", None)
    if activity and activity.launcher and not req.scope.get("lens.remote"):
        body["launcher"] = activity.launcher
    return JSONResponse(body)


def health(req):
    with store.database() as db:
        db.execute("SELECT 1 FROM courses LIMIT 1").fetchone()
    return JSONResponse({"app": "LectureLens", "status": "ok"})


def data(req):
    return JSONResponse(studio.decorate(req.path_params["cid"]))


def study(req):
    return JSONResponse(store.study(req.path_params["cid"]))


def repair_text(req):
    from .repair_text import repair

    return JSONResponse(repair(req.path_params["cid"]))


async def change_study(req):
    values = await req.json()
    if not isinstance(values, dict):
        raise ValueError("学习记录格式无效。")
    await run_in_threadpool(store.save, req.path_params["cid"], values)
    return JSONResponse({"ok": True})


def text_value(body, key, optional=False):
    val = body.get(key, "")
    if not isinstance(val, str) or not (optional or val.strip()):
        raise ValueError("请填写完整信息。")
    return val.strip()


def manage(action, body):
    with store.index_lock, store.database() as db:
        if action == "folder-courses":
            # Resolve all destinations within a single transaction. An archived
            # destination must not silently receive new material or be restored.
            targets = []
            for entry in body["courses"]:
                group = text_value(entry, "group")
                name = text_value(entry, "course")
                row = db.execute("SELECT id FROM groups WHERE name=?", (group,)).fetchone()
                gid = row["id"] if row else store.uid()
                if not row:
                    db.execute("INSERT INTO groups VALUES (?,?)", (gid, group))
                current = db.execute(
                    "SELECT id,archived FROM courses WHERE gid=? AND name=?", (gid, name)
                ).fetchone()
                if entry.get("id") and (not current or entry["id"] != current["id"]):
                    raise ValueError(f"{group} / {name} 已变更。请重新核对导入课程。")
                if current and current["archived"]:
                    raise ValueError(f"请先在「我的课程」中恢复 {group} / {name}，或从本次导入中移出该课程。")
                cid = current["id"] if current else store.uid()
                if not current:
                    db.execute("INSERT INTO courses(id,gid,name) VALUES (?,?,?)", (cid, gid, name))
                targets.append(cid)
            return {"ids": targets}
        if action in ("group", "course"):
            table = "groups" if action == "group" else "courses"
            name = text_value(body, "name")
            key = body.get("id")
            if key:
                db.execute(f"UPDATE {table} SET name=? WHERE id=?", (name, key))
                if action == "course" and body.get("gid"):
                    db.execute("UPDATE courses SET gid=? WHERE id=?", (body["gid"], key))
            else:
                key = store.uid()
                if action == "group":
                    db.execute("INSERT INTO groups VALUES (?,?)", (key, name))
                else:
                    db.execute("INSERT INTO courses(id,gid,name) VALUES (?,?,?)", (key, body["gid"], name))
            return {"id": key}
        if action == "archive":
            status = int(bool(body["archived"]))
            key = body["id"]
            if body["type"] == "course":
                if db.execute(
                    "SELECT 1 FROM jobs WHERE course=? AND status IN ('active','waiting','staged')", (key,)
                ).fetchone():
                    raise ValueError("这门课正在导入文件，请在完成后归档。")
                db.execute("UPDATE courses SET archived=? WHERE id=?", (status, key))
            elif body["type"] == "deck":
                row = db.execute("SELECT course FROM decks WHERE id=?", (key,)).fetchone()
                if not row:
                    raise ValueError("没有找到这份课件。")
                db.execute("UPDATE decks SET archived=? WHERE id=?", (status, key))
                store.rebuild(row["course"], db, change="materials")
            else:
                raise ValueError("请选择课程或课件。")
        elif action == "category":
            key = text_value(body, "id")
            choice = preference(body["category"])
            row = db.execute("SELECT course FROM decks WHERE id=? AND archived=0", (key,)).fetchone()
            if not row:
                raise ValueError("未找到这份资料，请刷新后再试。")
            db.execute(
                """INSERT INTO materials(id,choice) VALUES (?,?)
                         ON CONFLICT(id) DO UPDATE SET choice=excluded.choice""",
                (key, choice),
            )
            store.rebuild(row["course"], db, change="materials")
        elif action == "clear-jobs":
            # Keep finished members of live batches: clearing older records
            # must not shrink the total or make a running progress bar regress.
            cleared = db.execute("""DELETE FROM jobs WHERE status IN ('done','duplicate','error')
                         AND id NOT IN (SELECT p.job FROM import_progress p WHERE p.batch IN (
                           SELECT a.batch FROM import_progress a JOIN jobs j ON j.id=a.job
                           WHERE j.status IN ('waiting','active','staged')))
                         RETURNING id, status""").fetchall()
            db.executemany(
                "DELETE FROM materials WHERE id=? AND id NOT IN (SELECT id FROM decks)",
                ((j["id"],) for j in cleared if j["status"] != "done"),
            )
        elif action == "clear-answers":
            db.execute("DELETE FROM answers WHERE course=?", (body["course"],))
        elif action == "order":
            ids = body["decks"]
            current = {
                r["id"]
                for r in db.execute("SELECT id FROM decks WHERE course=? AND archived=0", (body["course"],))
            }
            if len(current) != len(ids) or current != set(ids):
                raise ValueError("课件列表已更新，请刷新后再试。")
            for idx, did in enumerate(ids, 1):
                db.execute("UPDATE decks SET position=? WHERE id=?", (idx, did))
            store.rebuild(body["course"], db, change="materials")
        else:
            raise ValueError("无法识别这个操作。")
        return {"ok": True}


async def update(req):
    return JSONResponse(await run_in_threadpool(manage, req.path_params["action"], await req.json()))


async def define(req):
    body = await req.json()
    if isinstance(body.get("hidden"), bool):
        await run_in_threadpool(
            store.ignore, req.path_params["cid"], text_value(body, "name"), body["hidden"]
        )
        return JSONResponse({"ok": True})
    remove = bool(body.get("remove"))
    term = {
        k: text_value(body, k, remove or k not in ("name", "meaning"))
        for k in ("name", "meaning", "en", "example", "tip", "deck")
    }
    term.update(page=max(1, int(body.get("page", 1))), source="user", aliases=[])
    if not term["name"] or not re.search(r"\w", term["name"]):
        raise ValueError("请填写有效的术语名称。")
    await run_in_threadpool(store.define, req.path_params["cid"], term, remove)
    return JSONResponse({"ok": True})


async def classify(req: Request):
    body = await req.json()
    result = []
    for f in body["files"]:
        kind, basis = recognize(text_value(f, "name"), folder_hint(f.get("folder", "")))
        result.append(dict(kind=kind, basis=basis))
    return JSONResponse(result)


def receive_file(cid, form):
    file = form.get("file")
    parts = form.getlist("part")
    choice, folder = form.get("category", ""), form.get("folder", "")
    batch = form.get("batch", "")
    ppt_first = form.get("reading") == "ppt"
    if ppt_first and parts:
        raise ValueError("PPT 原稿模式不接受项目文件。")
    if parts and not file and all(getattr(p, "filename", None) for p in parts):
        name = text_value(form, "project")
        if not name.lower().endswith(".zip"):
            raise ValueError("请为实验项目指定 ZIP 名称。")
        with project_archive((p.filename, p.file) for p in parts) as z:
            return ingest(cid, name, z, choice, folder, batch)
    if not getattr(file, "filename", None) or parts:
        raise ValueError("请先选择一份资料。")
    return ingest(cid, file.filename, file.file, choice, folder, batch, ppt_first=ppt_first)


async def upload(req: Request):
    async with req.form() as form:
        ident = await run_in_threadpool(receive_file, req.path_params["cid"], form)
    req.app.state.imports.ready.set()
    return JSONResponse(dict(id=ident), status_code=202)


def active_deck(did):
    if not isinstance(did, str) or not re.fullmatch(r"[a-z0-9-]+", did):
        return None
    with store.database() as db:
        deck = db.execute(
            """SELECT d.* FROM decks d JOIN courses c ON c.id=d.course
                             WHERE d.id=? AND c.archived=0 AND d.archived=0""",
            (did,),
        ).fetchone()
    return deck


async def copy_slide(req):
    from .slide_clipboard import copy, MAX_BYTES

    if req.scope.get("lens.remote") and req.scope.get("lens.permission") != "desktop":
        return Response(status_code=403)
    n = req.path_params["n"]
    if not 1 <= n <= 100000:
        raise ValueError("页码超出范围。")
    if not 0 < int(req.headers.get("content-length", 0)) <= MAX_BYTES + 4096:
        return JSONResponse({"error": "原稿过大，请打开原文件复制。"}, status_code=413)
    async with req.form(max_files=1, max_fields=1) as form:
        slide = form.get("slide")
        if getattr(slide, "filename", None):
            # A .lens is self-contained: never resolve its IDs in the local library.
            await run_in_threadpool(copy, slide.filename, slide.file, n)
        else:
            did = form.get("deck")
            deck = await run_in_threadpool(active_deck, did)
            if not deck or n > deck["count"]:
                return Response(status_code=404)
            with store.deck_file(ASSETS / did, deck["filename"]).open("rb") as file:
                await run_in_threadpool(copy, deck["filename"], file, n)
    return JSONResponse({"copied": n})


def asset(req):
    did, file = req.path_params["did"], req.path_params["file"]
    deck = active_deck(did)
    if not deck:
        return Response(status_code=404)
    folder = ASSETS / did
    if file == "source":
        return FileResponse(
            store.deck_file(folder, deck["filename"]),
            filename=deck["filename"],
            media_type="application/octet-stream",
        )
    if (
        not re.fullmatch(r"[1-9]\d*\.(?:png|webp|lesson\.png|lines\.json)", file)
        or int(file.split(".")[0]) > deck["count"]
    ):
        return Response(status_code=404)
    headers = {"Cache-Control": "private,max-age=86400,immutable"}
    if file.endswith(".lines.json"):
        lines = page_layer(folder, int(file.split(".")[0]))
        if lines is None:
            return Response(status_code=404)
        return JSONResponse(lines, headers={"Cache-Control": "private, no-cache"})
    if file.endswith(".lesson.png"):
        from .studio_images import attachment

        return Response(attachment(folder, int(file.split(".")[0])), media_type="image/png")
    if (folder / file).is_file():
        return FileResponse(folder / file, headers=headers)
    if file.endswith(".png") and (folder / "on-demand").is_file():
        return Response(page_png(folder, int(file.split(".")[0])), media_type="image/png", headers=headers)
    return Response(status_code=404)


async def ask(req):
    return JSONResponse(await run_in_threadpool(tutor.ask, req.path_params["cid"], await req.json()))


async def lens_ask(req):
    from .lens_tutor import ask, ask_region

    if req.scope.get("lens.remote") and req.scope.get("lens.permission") not in ("desktop", "terminal"):
        return Response(status_code=403)
    crop = req.url.path == "/api/lens/region"
    limit = 20 * 1024 * 1024 if crop else 128 * 1024
    if not 0 < int(req.headers.get("content-length", 0)) <= limit:
        return Response(status_code=413)
    return JSONResponse(await run_in_threadpool(ask_region if crop else ask, await req.json()))


async def suggest(req):
    return JSONResponse(await run_in_threadpool(tutor.suggestions, req.path_params["cid"], await req.json()))


async def approve(req):
    body = await req.json()
    approved = [
        {
            key: text_value(entry, key, key in ("example", "tip"))
            for key in ("name", "meaning", "example", "tip")
        }
        for entry in body["items"]
    ]
    await run_in_threadpool(store.apply_batch, req.path_params["cid"], int(body["revision"]), approved)
    return JSONResponse({"ok": True})


def home(req):
    # Old shortcuts and launchers may still visit loopback. Never forward arbitrary
    # local parameters, file names, codes or fragments to the public site.
    q = req.query_params
    if (getattr(req.app.state, "pages_first", False) and "offline" not in q
            and "draft" not in q and q.get("backend") not in ("updates", "access")):
        target = "backend"
        if "new" in q:
            target = "new=ppt" if q["new"] == "ppt" else "new"
        elif "lens" in q:
            target = "lens"
        return RedirectResponse(f"{READER}?{target}#local={req.url.port or 80}")
    if not (STATIC / "index.html").is_file():
        return Response("Run npm run build to prepare the web interface.", status_code=503)
    return FileResponse(STATIC / "index.html")


app = Starlette(
    routes=[
        Route("/probe", lambda req: JSONResponse({"app": "LectureLens", "reader": True, "pairing": control.PAIRING})),
        Route("/api/lens/ask", lens_ask, methods=["POST"]),
        Route("/api/lens/region", lens_ask, methods=["POST"]),
        Route("/api/lens/usage", lambda req: JSONResponse(tutor.usage())),
        Route("/api/health", health),
        Route("/api/library", library),
        *control.routes,
        Route("/api/classify", classify, methods=["POST"]),
        Route("/api/manage/{action}", update, methods=["POST"]),
        Route("/api/course/{cid}", data),
        Route("/api/course/{cid}/study", study),
        Route("/api/course/{cid}/study", change_study, methods=["POST"]),
        Route("/api/course/{cid}/term", define, methods=["POST"]),
        Route("/api/course/{cid}/import", upload, methods=["POST"]),
        Route("/api/course/{cid}/repair-text", repair_text, methods=["POST"]),
        Route("/api/course/{cid}/ask", ask, methods=["POST"]),
        Route("/api/course/{cid}/suggest", suggest, methods=["POST"]),
        Route("/api/course/{cid}/approve", approve, methods=["POST"]),
        *atlas_routes.routes,
        *studio_routes.routes,
        *author_routes.routes,
        *lens_routes.routes,
        Route("/api/clipboard/slides/{n:int}", copy_slide, methods=["POST"]),
        Route("/api/files/{did}/{file}", asset),
        Route("/", home),
        Route("/index.html", home),
        Mount("/", app=StaticFiles(directory=STATIC, check_dir=False)),
    ],
    lifespan=lifespan,
    exception_handlers={
        ValueError: message,
        KeyError: invalid,
        TypeError: invalid,
        sqlite3.IntegrityError: conflict,
    },
    middleware=[
        Middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "[::1]"]),
        Middleware(LocalOnly),
        Middleware(GZipMiddleware, minimum_size=1024, compresslevel=4),
    ],
)
