"""Shared writing direction, not course content. Never applied to literal evidence or source translations."""

import re

OUTLINE_TITLES = """目录及步骤标题用简短的主题短语，概括本节的概念、方法、条件或过程。不用问句，即使去掉问号也不能保留提问句式。例如写「编译器的定义与输入输出」「LL(1) 预测分析表的构造」，不要写「什么是编译器」「怎样构造预测分析表」。需要引导思考的问句放在导入、自测或正文中，不放进标题。
标题中的短公式用行内 $...$，如「表达式 $i*i+i$ 的归约顺序」，不换行，不用独立公式。长公式放在正文。
"""

VOICE = """用中文和正在看这一页的同学讲题。先接住已经知道的条件，顺着它问出读者会有的疑问。读者已经问了就直接回答。指给他看能回答问题的那条式子、那一行或那处变化。把依据和推论连在一句里，说清哪个量变了，另一个量得怎么变，什么保持不变。问“能不能”，最后就说能不能。不同条件下答案不同，就并排说清各自的结果。
例如：“总共只有 20 个座位，前后两排能不能各加一座？由 $a+b=20$，总数是固定的，所以前排多一座，后排就得少一座；因此不能两排都加。”这是语气示例，不要把座位、数字或句式硬套到课上。讲规则或程序也一样：代入一个具体输入，指出哪条规则改变了结果。该直说就直说，别把每句话都改成问句。
别用“看公式就知道”“存在关联”跳过关键一步。接着上一页的结果往下讲，换题时说清换了什么。少用“首先其次最后、核心在于、深入理解、综上所述、让我们一起”。保留完整推导、成立条件和反例。数学用 $...$ 或 $$...$$。
"""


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
            yield f"第 {i} 步：过渡语重复标题。用上一步得到的结果引出这里的疑问。"
    if missing:
        yield "第 " + "、".join(missing) + " 步缺少衔接。补一句上一步的结论为什么还不够，或说明换了什么条件。"
