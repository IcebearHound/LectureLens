"""Text-only questions from a browser-held package; never resolve IDs into the library."""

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
