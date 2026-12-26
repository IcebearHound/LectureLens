"""Shared writing direction, not course content. Never applied to literal evidence or source translations."""

import re

OUTLINE_TITLES = """目录及步骤标题用简短的主题短语，概括本节的概念、方法、条件或过程。不用问句，即使去掉问号也不能保留提问句式。例如写「编译器的定义与输入输出」「LL(1) 预测分析表的构造」，不要写「什么是编译器」「怎样构造预测分析表」。
标题中的短公式用行内 $...$，如「表达式 $i*i+i$ 的归约顺序」，不换行，不用独立公式。长公式放在正文。
"""

VOICE = """用自然、准确的中文讲解。通常直接说明条件、依据、推导和结果，用上一步的结果引出下一步。
读者很容易得出错误结论、忽略关键前提，或结果与直觉相反时，可以用反问点破矛盾。先让读者看到具体情境，问后紧接着用事实、反例或计算讲清原因。删掉这句反问仍然同样清楚，就直接讲。不要为引入话题而发问、连续追问、每步都先问再答，或用“猜一猜”代替推导。不要求每节都有反问，也不规定次数。
例如：“两次访问的地址相同，缓存就一定命中吗？如果两次访问之间那一页已被替换，地址虽然没变，第二次仍需重新读取。”这里的反问针对把地址相同当成充分条件的误解。引文、代码和公式保持原样。回答读者时先给出答案，再解释依据。
普通计算直接展开，例如：“前后两排共有 20 个座位。由 $a+b=20$ 得 $b=20-a$，所以前排增加一个座位，后排就要减少一个。”讲规则或程序时，代入具体输入，指出哪条规则改变了结果。不同条件下结果不同，就并排说明。
别用“看公式就知道”“存在关联”跳过关键一步。接着上一页的结果往下讲，换题时说清换了什么。少用“首先其次最后、核心在于、深入理解、综上所述、让我们一起”。保留完整推导、成立条件和反例。数学用 $...$ 或 $$...$$。
"""


# Explicitly select teaching prose, never quiz prompts, evidence, formulas,
# data cells or code. A question mark in a literal is not a writing error.
_LITERAL = re.compile(
    r'~~~.*?~~~|```.*?```|\x60[^\x60\n]*\x60|\$\$.*?\$\$|\$[^$\n]*\$|“[^”]*”|「[^」]*」|"[^"\n]*"|https?://\S+',
    re.S,
)
_QUESTION = re.compile(r"(?<!\s)？|(?<=[一-龥])\?|(?<!\s)\?\s*$")
_CHAIN = re.compile(r"(?:[？]|(?<=[一-龥])\?)[^。！；.!?？]+(?:？|(?<=[一-龥])\?)")
_PROSE = {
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


def voice_issues(value, path=""):
    """Check headings and consecutive prompts, not the presence of a question."""
    if isinstance(value, list):
        for i, item in enumerate(value, 1):
            yield from voice_issues(item, f"{path}[{i}]")
    elif isinstance(value, dict):
        for key, item in value.items():
            if key in ("quiz", "example", "doubts"):
                continue
            name = f"{path}.{key}" if path else key
            if isinstance(item, (list, dict)):
                yield from voice_issues(item, name)
            elif key in _PROSE and isinstance(item, str):
                text = _LITERAL.sub("…", item)
                if key == "title" and (
                    _QUESTION.search(text)
                    or re.search(r"为什么|怎么办|^(?:如何|怎样|怎么|能否|难道)|[吗呢]$", text)
                ):
                    yield name, item
                elif _CHAIN.search(text):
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
