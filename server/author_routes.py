"""Course-scoped workbench. The MCP bridge has no endpoint for publishing."""

from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from . import author

BASE = "/api/course/{cid}/author"


async def work(req):
    action = req.path_params["action"]
    body = await req.json()
    result = await run_in_threadpool(author.dispatch, req.path_params["cid"], action, body)
    if action == "image":
        return Response(result, media_type="image/png", headers={"Cache-Control": "private, no-store"})
    return JSONResponse(result)


def preview(req):
    return JSONResponse(author.preview(**req.path_params))


async def publish(req):
    if (await req.json()).get("confirm") is not True:
        raise ValueError("请在本机预览后确认加入课程。")
    return JSONResponse(await run_in_threadpool(author.publish, **req.path_params))


routes = [
    Route(BASE + "/draft/{ident}", preview),
    Route(BASE + "/draft/{ident}/publish", publish, methods=["POST"]),
    Route(BASE + "/{action}", work, methods=["POST"]),
]
