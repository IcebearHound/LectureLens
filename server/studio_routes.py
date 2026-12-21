"""Same-origin, loopback-only endpoints for explicit learning studio actions."""

from pathlib import Path
from tempfile import NamedTemporaryFile

from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse, FileResponse
from starlette.routing import Route

from . import parallel_pdf, providers, studio


async def connect(req):
    body = await req.json()
    if body["provider"] == "codex":
        data = await run_in_threadpool(providers.codex_status)
        if data["ready"]:
            data["models"] = await run_in_threadpool(providers.codex_models)
    elif body["provider"] == "api":
        data = await run_in_threadpool(providers.api_models, body)
    elif body["provider"] == "mcp":
        data = await run_in_threadpool(providers.mcp_request, body)
    else:
        raise ValueError("请选择 Codex、API 或 MCP。")
    return JSONResponse(data)


def status(req):
    return JSONResponse(studio.history(req.path_params["cid"]))


async def offline_models(req):
    pool = req.app.state.studio.downloads
    if req.method == "GET":
        return JSONResponse(await run_in_threadpool(pool.catalog))
    body = await req.json()
    if not isinstance(body, dict) or body.get("action") not in ("download", "cancel"):
        raise ValueError("请选择下载或取消。")
    task = pool.begin if body["action"] == "download" else pool.stop
    return JSONResponse(await run_in_threadpool(task, body.get("engine")), status_code=202)


async def action(req):
    cid = req.path_params["cid"]
    body = await req.json()
    queue = req.app.state.studio
    name = req.path_params["action"]

    def handle():
        if name == "preview":
            return queue.preview(cid, body)
        if name == "peek":
            return queue.get(cid, body["token"]).peek(body["key"])
        if name == "start":
            return queue.submit(cid, body)
        if name == "stop":
            return queue.cancel(cid, body["id"])
        if name in ("hide", "restore"):
            studio.hide(cid, body["id"], name == "hide")
            return dict(ok=True)
        raise ValueError("未知的精讲操作。")

    return JSONResponse(await run_in_threadpool(handle), status_code=202 if name == "start" else 200)


def translated(req):
    return JSONResponse(studio.translation_pages(req.path_params["cid"], req.path_params["did"]))


def export(req):
    did = req.path_params["did"]
    data = studio.translation_pages(req.path_params["cid"], did)
    with NamedTemporaryFile(prefix="lecture-translation-", suffix=".pdf", delete=False) as f:
        path = Path(f.name)
    try:
        parallel_pdf.build(did, data, path)
        return FileResponse(
            path,
            filename=data["title"] + " · 中英对照.pdf",
            media_type="application/pdf",
            background=BackgroundTask(path.unlink, missing_ok=True),
        )
    except Exception:
        path.unlink(missing_ok=True)
        raise


routes = [
    Route("/api/studio/connect", connect, methods=["POST"]),
    Route("/api/studio/offline-models", offline_models, methods=["GET", "POST"]),
    Route("/api/course/{cid}/studio", status),
    Route("/api/course/{cid}/studio/{action}", action, methods=["POST"]),
    Route("/api/course/{cid}/translations/{did}", translated),
    Route("/api/course/{cid}/translations/{did}/parallel.pdf", export),
]
