"""A short first pass, distinct from the full searchable glossary.

Count independent teaching segments, not animation frames or directory
slides. The learner can inspect the reasons for a recommendation.
"""

from collections import defaultdict
import re

from .expressions import reading
from .indexer import clean_label, compact, named_sets
from .render import normalize

_WORD = re.compile(r"^[a-z_]{2,}$")
_SYMBOL = re.compile(r"[A-Z][A-Z0-9]{1,12}(?:\([0-9k]+\))?")
_WEAK = re.compile(
    r"^(?:程序|计算|结果|步骤|情况|当前|另外|其他|组成|所有|名字|输出|输入|中期|属性值|改变|特点|语句|符号|说明|初始化|"
    r"操作|系统|一个|方法|目标|任务|例子|检查|使用|类型|规则|阶段|注意|概念|策略|问题|例题|指令|过程|总结|"
    r"例|优化|语言|不同|工具|逻辑|简单|条件|分类|比较|空间|存储|数据|已知|方式|变量|第.{1,4}章|.{2,}的研究对象|"
    r"最[左右]|合并|附加|[左右]?括号|出口处|入口处|[一-龥]{2,}是一门.{1,8})$"
)
_BAD_LABEL = re.compile(r"如下|全体$|方式[一二三]$|的(?:区别|结果|示例)$|^.{0,2}中的|^如何|[，。、；]")


def _occurs(label, text):
    # LR and LR(1) are not substrings of SLR(1), nor is the bare
    # abbreviation attested by a page that only names its numbered form.
    if not label:
        return False
    left = r"(?<![a-z0-9_])" if label[0].isascii() and label[0].isalnum() else ""
    right = r"(?![a-z0-9_]|\s*\([\dk]+\))" if label[-1].isascii() and label[-1].isalnum() else ""
    if not left and not right:
        return compact(label) in text.replace(" ", "")
    return bool(re.search(left + r"\s*".join(map(re.escape, label.split())) + right, text))


def first_look(book, decks):
    terms = book.get("terms", [])
    if not terms:
        return {}
    index = {d["id"]: d for d in decks}
    terms_by_name = {t["name"]: t for t in terms}
    evidence = defaultdict(set)
    solo, section_leads, formulas = set(), set(), set()
    examples = defaultdict(dict)
    headers = set()
    named, task, exam = set(), set(), set()
    for source in book["decks"]:
        d = index.get(source["id"])
        if not d:
            continue
        for n, (p, raw) in enumerate(zip(d["pages"], source["pages"], strict=True), 1):
            if p["role"] in ("task", "exam"):
                body = normalize(raw["text"] + "\n" + raw.get("ocr", "")).casefold()
                for name in raw["terms"]:
                    t = terms_by_name.get(name)
                    if t and any(
                        _occurs(normalize(w).casefold(), body) for w in (name, t["en"], *t["aliases"]) if w
                    ):
                        (task if p["role"] == "task" else exam).add(name)
            if p["coverage"] in {"context", "meta"} or p["role"] == "exam":
                continue
            title = clean_label(raw["title"]).casefold()
            section = clean_label(raw["section"]).casefold()
            paired = {compact(k) for name, symbols, _ in named_sets(raw) for k in (name, *symbols)}
            headings = {compact(v) for v in [raw["title"], raw["section"], title, section]}
            lines = [
                " ".join(normalize(s).casefold().split())
                for s in reading(raw).splitlines()
                if s.strip() and compact(s) not in headings
            ]
            for word in raw["terms"]:
                t = terms_by_name.get(word)
                if not t:
                    continue
                key = normalize(word).casefold()
                if paired and compact(word) in paired and t["deck"] == d["id"]:
                    formulas.add(word)
                in_title = _occurs(key, title)
                titled = in_title or _occurs(key, section)
                if titled:
                    named.add(word)
                if compact(title) == compact(key) and (t["deck"], t["page"]) == (d["id"], n):
                    if t["source"] == "definition" and compact(t["meaning"]) in compact("".join(lines)):
                        solo.add(word)
                    # The course pack paraphrases the definition. Require an
                    # explicit naming clause in the native text instead.
                    if t["source"] == "course" and any(
                        re.search(
                            r"(?:称为|叫做)"
                            + re.escape(compact(key))
                            + r"[。;]|^"
                            + re.escape(compact(key))
                            + r":.{8,}",
                            compact(line),
                        )
                        for line in lines
                        if "?" not in line and not line.startswith("【例")
                    ):
                        solo.add(word)
                if _SYMBOL.fullmatch(word) and t["deck"] == d["id"]:
                    if section.startswith(key) and _occurs(key, section):
                        section_leads.add(word)
                    # Reprinting the same header or the same definition on
                    # another frame is not a second independent mention.
                    for line in lines:
                        if len(line) >= len(key) + 3 and _occurs(key, line):
                            examples[word].setdefault(compact(line), n)
                if titled and t["source"] == "excerpt" and not any(_occurs(key, s) for s in lines):
                    token = (d["id"], word, section, title if in_title else "")
                    if token in headers:
                        continue
                    headers.add(token)
                evidence[word].add((d["id"], p["segment"]))
    recommended = {}
    for t in terms:
        name = t["name"]
        d = index.get(t["deck"])
        if (
            not d
            or not 0 < t["page"] <= len(d["pages"])
            or t["source"] not in {"course", "definition", "excerpt"}
        ):
            continue
        if d["pages"][t["page"] - 1]["coverage"] in {"meta", "context"}:
            continue
        if t["source"] != "course" and d["pages"][t["page"] - 1].get("contrasts"):
            continue
        count = len(evidence[name])
        curated = t["source"] == "course"
        defined = t["source"] == "definition"
        titled = name in named
        section_term = name in section_leads and len(set(examples[name].values())) >= 2
        if not curated and (
            _WEAK.fullmatch(name)
            or _BAD_LABEL.search(name)
            or _WORD.fullmatch(name)
            and not t.get("en")
            or len(name) < 2
            and not defined
            or re.search(r"\b(?:of|if|or|and|is|by|do|for|at|in|to|gs|as)\b", name, re.I)
            or len(name) > 9
            and not t.get("en")
            or "是一门" in t["meaning"]
            or "中的" in name
        ):
            continue
        # A single occurrence can matter when an exam or assignment calls
        # for it explicitly. Mere frequency is otherwise weak evidence.
        assessed = name in exam or name in task
        if not (
            assessed
            and (curated or defined or titled and count >= 2 or count >= 5)
            or (curated or defined)
            and count >= 7
            or titled
            and count >= 4
            or name in solo
            or name in formulas
            or section_term
            or defined
            and (
                t.get("en")
                or titled
                and count >= 2
                or len(name) >= 3
                and len(t["meaning"]) >= 19
                and count >= 2
            )
        ):
            continue
        why = []
        if name in exam:
            why.append("题型说明提到")
        if name in task:
            why.append("课内任务提到")
        if defined and name not in solo:
            why.append("课件给出定义")
        if name in solo:
            why.append("单列标题并在同页定义")
        elif name in formulas:
            why.append("课件并列给出集合公式")
        elif section_term:
            why.append("小节标题中的记号，另有多页原文")
        elif titled:
            why.append("出现在标题中")
        if count >= 2:
            why.append(f"涉及 {count} 个教学片段")
        recommended[name] = why
    # The same explicit definition can produce two lookup keys. Keep both
    # searchable but only one in the first pass. Shared excerpts and paired
    # contrasts (e.g. FIRST and FOLLOW) do not constitute synonym evidence.
    defined_here = {
        (t["deck"], t["page"], t["meaning"], compact(t["name"])): t["name"]
        for t in terms
        if t["source"] == "definition" and t["name"] in recommended
    }
    assessed_names = exam | task
    for name in list(recommended):
        term = terms_by_name[name]
        if name not in recommended or term["source"] != "definition":
            continue
        for alias in term["aliases"]:
            other = defined_here.get((term["deck"], term["page"], term["meaning"], compact(alias)))
            if other and other != name and other in recommended:
                # Never hide the only item called out by an exam or task.
                if other in assessed_names and name not in assessed_names:
                    recommended[other].append("同一定义也称" + name)
                    del recommended[name]
                    break
                recommended[name].append("同一定义也称" + other)
                del recommended[other]
    return recommended
