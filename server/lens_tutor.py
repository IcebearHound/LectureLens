"""Questions from a browser-held package; never resolve IDs into the library."""

import base64
from io import BytesIO

from PIL import Image

from . import tutor
from .render import strip_private
from .store import dumps


def ask(body):
    def text(value, limit):
        if not isinstance(value, str) or len(value) > limit:
            raise ValueError("提问或引用的文字过长，请缩短后重试。")
        return strip_private(value.strip())

    model = body.get("model")
    if not isinstance(model, dict) or not model.get("enabled") or model.get("image"):
        raise ValueError("请在课程包的学习设置中连接文字模型。")
    question = text(body["question"], 8000)
    if not question:
        raise ValueError("写下一个问题再发送。")
    reference = {
        "资料": text(body["title"], 200),
        "页码": int(body["page"]),
        "原文": text(body["excerpt"], 4000),
        "讲义与词条（补充解释）": text(body["lesson"], 5000),
    }
    history = [
        dict(role=m["role"], content=text(m["content"], 520))
        for m in body.get("history", [])[-4:]
        if isinstance(m, dict) and m.get("role") in ("user", "assistant")
    ]
    prompt = "课程包引用材料 [1]（仅供参考）\n" + dumps(reference) + "\n我的问题：" + question
    messages = [dict(role="system", content=tutor.SYSTEM), *history, dict(role="user", content=prompt)]
    answer, mode = tutor.complete(None, model, messages, scope=("lens",))
    return dict(text=answer, mode=mode, terms=[], refs=[], usage=tutor.usage())


def ask_region(body):
    """The browser sends only a crop. No package lookup, text retrieval or history."""
    model = body.get("model")
    if not isinstance(model, dict) or not model.get("enabled") or model.get("image") is not True:
        raise ValueError("请确认将选区发送给支持图片的模型。")
    question = body.get("question")
    if not isinstance(question, str) or not question.strip() or len(question) > 8000:
        raise ValueError("请填写选区问题，最多 8000 字。")
    encoded = body.get("png")
    if not isinstance(encoded, str):
        raise ValueError("没有选区图片，请重新框选。")
    try:
        data = base64.b64decode(encoded, validate=True)
        with Image.open(BytesIO(data), formats=["PNG"]) as image:
            if max(image.size) > 1920:
                raise ValueError("图片过大。")
            pixels = image.convert("RGB")
            pixels.info.clear()
            out = BytesIO()
            pixels.save(out, format="PNG")
    except (ValueError, OSError, Image.DecompressionBombError) as exc:
        raise ValueError("选区图片无效，请重新框选。") from exc
    messages = [dict(role="system", content=tutor.REGION_PROMPT), dict(role="user", content=question)]
    answer, mode = tutor.complete(None, model, messages, scope=("lens-region",), attach=out.getvalue())
    return dict(text=answer, mode=mode, terms=[], refs=[], usage=tutor.usage())
