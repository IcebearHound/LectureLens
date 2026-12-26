"""Build the browser reader from published teaching texts only.

Do not scan a local library or include private overlays. The allowlist below is
also used when the build runs on a workstation containing real courses.
"""

import json
from .content import MATERIALS, TITLES, guides_for, read_terms

CHAPTERS = ("01", "02", "03", "04", "07", "08", "11", "exam")
TERM_EDITS = {
    "同心项目集": ("tip", "合并可能引入新的归约/归约冲突。先看原表，再检查合并后的表，区分两种冲突的来源。"),
    "S-属性文法": ("tip", "只有综合属性也能工作。比如表达式的结果可以完全由子结点的值计算出来。"),
    "语义动作": ("tip", "{Action} 是要执行的操作。LR 分析表中的 ACTION 是选择移进或归约等动作的表项。"),
    "执行代价": ("meaning", "在简化模型中，每条指令的代价是 1 加上它访问主存单元的次数。"),
}
REVIEW = (
    "先把源程序到目标程序的每个阶段画出来，再把词法分析单独放大：如何从一条规则走到最小 DFA？",
    "检查预测表是否有冲突、开始符号的 FOLLOW 是否有结束符 #。用短串分别试一条成功路径和一条失败路径。",
    "比较 LR(0) 与 LR(1) 在何处填入归约动作。不要把翻译中的语义动作当成分析表的 ACTION 项。",
    "最后用一组具体输入，比较优化前后所有出口活跃变量的值是否一致。",
)


def rows(file):
    for line in file.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#"):
            yield line.split("|")


def build():
    chapters, terms = {}, {}
    for code in CHAPTERS:
        title = TITLES[code] if code != "exam" else "综合复习"
        guides = guides_for(code)
        for i, lesson in enumerate(guides):
            lesson["extras"] = []
            if code == "exam":
                lesson["summary" if not i else "tip"] = REVIEW[i]
            if code == "03" and i == 1:
                lesson["tip"] = "读到不能继续的字符时，退回最近一次成功匹配的末尾。多读的字符还要交给下一轮。"
        chapters[code] = dict(code=code, title=title, guides=guides)
        for term in read_terms(code, code):
            name = term["name"]
            if name in terms:
                raise ValueError(f"重复词条：{name}")
            if name in TERM_EDITS:
                key, text = TERM_EDITS[name]
                term[key] = text
            terms[name] = term

    changes = {}
    for key, title, body, question, answer in rows(MATERIALS.parent / "site" / "notes.tsv"):
        if key in changes:
            raise ValueError(f"重复补讲：{key}")
        changes[key] = [title, body, question, answer]
    for code, span, index, *fields in rows(MATERIALS / "compiler-notes.tsv"):
        # Keep shared links stable when the notes in a lesson are reordered.
        anchor = span.split("-")[0]
        key = code + ":" + anchor
        standalone = changes.pop(key, fields)
        title, body, question, answer = standalone
        # The standalone note on renumbering instructions belongs with basic blocks.
        number = 1 if key == "08:45" else int(index)
        if not 1 <= number <= len(chapters[code]["guides"]):
            raise ValueError(f"补讲没有对应的主题：{key}")
        extras = chapters[code]["guides"][number - 1]["extras"]
        if not anchor.isdecimal() or any(e["anchor"] == anchor for e in extras):
            raise ValueError(f"补讲链接无效或重复：{key}")
        extras.append(dict(anchor=anchor, title=title, body=body, question=question, answer=answer))
        if standalone != fields:
            # Keep the original numeric permalink. The worked slide variant
            # gets its own searchable, shareable destination at the same spot.
            title, body, question, answer = fields
            extras.append(dict(anchor="p" + anchor, sourcePage=int(anchor), title=title,
                               body=body, question=question, answer=answer))
    if changes:
        raise ValueError(f"找不到原主题：{list(changes)}")
    for chapter in chapters.values():
        for guide in chapter["guides"]:
            if not guide["steps"] or not guide["quiz"] or set(guide["terms"]) - terms.keys():
                raise ValueError(f"讲解、测验或词条缺失：{guide['title']}")
    return dict(chapters=list(chapters.values()), terms=list(terms.values()))


if __name__ == "__main__":
    print(json.dumps(build(), ensure_ascii=False, separators=(",", ":")))
