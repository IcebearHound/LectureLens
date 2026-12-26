"""Shared writing direction, not course content. Never applied to literal evidence or source translations."""

import re

OUTLINE_TITLES = """目录及步骤标题用简短的主题短语，概括本节的概念、方法、条件或过程。不用问句，即使去掉问号也不能保留提问句式。例如写「编译器的定义与输入输出」「LL(1) 预测分析表的构造」，不要写「什么是编译器」「怎样构造预测分析表」。
标题中的短公式用行内 $...$，如「表达式 $i*i+i$ 的归约顺序」，不换行，不用独立公式。长公式放在正文。
"""

VOICE = """用自然、准确的中文直接讲解。导语陈述具体条件和关键现象，正文按条件、依据、推导、结果展开。承接上一步的结果，点明下一步的操作及理由。导语、过渡、正文、图注和总结都用陈述句，不用反问、设问、连串疑问或“猜一猜”。提问留给练习与自测；引文、代码和公式保持原样。回答读者时先给出答案，再解释依据。
例如：“前后两排共有 20 个座位。由 $a+b=20$ 得 $b=20-a$，所以前排增加一个座位，后排就要减少一个。”讲规则或程序时，代入具体输入，指出哪条规则改变了结果。不同条件下结果不同，就并排说明。
别用“看公式就知道”“存在关联”跳过关键一步。接着上一页的结果往下讲，换题时说清换了什么。少用“首先其次最后、核心在于、深入理解、综上所述、让我们一起”。保留完整推导、成立条件和反例。数学用 $...$ 或 $$...$$。
"""


# Explicitly select teaching prose, never quiz prompts, evidence, formulas,
# data cells or code. A question mark in a literal is not a writing error.
_LITERAL = re.compile(
    r'~~~.*?~~~|```.*?```|\x60[^\x60\n]*\x60|\$\$.*?\$\$|\$[^$\n]*\$|“[^”]*”|「[^」]*」|"[^"\n]*"|https?://\S+',
    re.S,
)
_QUESTION = re.compile(
    r"(?<!\s)？|(?<=[一-龥])\?|(?<!\s)\?\s*$"
    r"|(?:^|[。！\n])\s*(?:难道|为什么|怎么才能|能不能|你猜|先猜猜|试问|不妨问)"
    r"|[吗呢](?:[。！]|$)"
)


def questions(value, path=""):
    """Locate questions in a validated lesson or interactive extension."""
    if isinstance(value, list):
        for i, item in enumerate(value, 1):
            yield from questions(item, f"{path}[{i}]")
    elif isinstance(value, dict):
        for key, item in value.items():
            if key in ("quiz", "example", "doubts"):
                continue
            name = f"{path}.{key}" if path else key
            if isinstance(item, (list, dict)):
                yield from questions(item, name)
            elif (
                key
                in {
                    "question",
                    "bridge",
                    "takeaway",
                    "trap",
                    "gist",
                    "text",
                    "title",
                    "body",
                    "mark",
                    "why",
                    "caption",
                    "detail",
                    "insight",
                    "cue",
                    "note",
                    "reason",
                    "meaning",
                }
                and isinstance(item, str)
                and _QUESTION.search(_LITERAL.sub("…", item))
            ):
                yield name, item


def advice(article):
    """Give the writer precise places to improve without paying for a second pass."""
    thread = article.get("thread", {})
    links = {j["step"]: j["text"] for j in thread.get("joins", [])}
    missing = []
    for i, s in enumerate(article["steps"], 1):
        text = s["body"] + s["why"]
        if i > 1 and not links.get(i) and not re.search(r"上一步|刚才|前面|上式|代回|接着|已知|既然", text):
            missing.append(str(i))
        if re.search(
            r"(?:看|观察)(?:图|式子|公式|上式)就(?:知道|能看出)|(?:存在|具有)(?:一定的?)?(?:关联|联系|关系)[。，；]",
            text,
        ):
            yield f"第 {i} 步：具体是哪一项或哪条规则？说清条件改变后，结果怎么变。"
        if i in links and links[i].strip("？。") == s["title"].strip("？。"):
            yield f"第 {i} 步：过渡语重复标题。说明上一步的结果如何用于当前操作。"
    if missing:
        yield "第 " + "、".join(missing) + " 步缺少衔接。补一句上一步的结论为什么还不够，或说明换了什么条件。"
