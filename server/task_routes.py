"""Evidence for compound homework: trace the requested operation, not just the nouns.

Only use lecture anchors selected by TaskTopics. No code is executed. There
are no course ids, page numbers, model calls or authored answers here.
"""

import re
from collections import defaultdict

from .indexer import LEAD, compact
from .render import normalize

# A directed transformation in a heading is different from the two things
# being discussed on the same page. Exclude nouns such as “转移、转换图”.
_EDGE = re.compile(
    r"([一-龥A-Za-z0-9]{2,16}?)(?:转换[为成]|转[为成]|转(?!换|移|向|发|化|置)|→|➔)([一-龥A-Za-z0-9]{2,16})"
)
_EXAMPLE = re.compile(r"【例|示例|例题|例如|example\b", re.I)
_TRANSLATE = re.compile(r"翻译|生成|写出|转换")
_QUAD = re.compile(r"\d+\s*[.、]\s*\([^()\n]{1,18},[^()\n]{1,22},[^()\n]{1,22},[^()\n]{1,22}\)")
_ARRAY = re.compile(r"[a-z_]\w*\s*\[[^]\n]{1,60}\]", re.I)


def _example(page):
    return bool(_EXAMPLE.search(page["title"] + " " + page["text"][:210]))


def conversion_route(anchors, question):
    """Find A→B or A→X→B for a direction stated in a single request.

    The bridge must be the same named object, in the same lecture, and both
    legs must be explicit headings. Do not turn 'compare A and B' into a path.
    """
    q = compact(question)
    split = re.search(r"(?:求(?:出)?其等价的|求(?:出)?与其等价的|转换[为成]|转[为成]|变换[为成])", q)
    if not split:
        return []
    lhs, rhs = q[: split.start()], q[split.end() :]
    edges = defaultdict(list)
    for key, page in anchors.items():
        for label in (page["section"], page["title"]):
            m = _EDGE.fullmatch(compact(LEAD.sub("", normalize(label))))
            if m and m[1] != m[2]:
                edges[m.groups()].append(key)
    starts = {a for a, _ in edges if a in lhs}
    ends = {b for _, b in edges if b in rhs}
    if len(starts) != 1 or len(ends) != 1 or starts == ends:
        return []
    a, b = starts.pop(), ends.pop()
    if (a, b) in edges:
        path = [(a, b)]
    else:
        via = [x for u, x in edges if u == a and (x, b) in edges]
        if len(via) != 1:
            return []
        path = [(a, via[0]), (via[0], b)]
    return [(max(edges[x, y], key=lambda key: _example(anchors[key])), [x, y], f"{x} → {y}") for x, y in path]


def operation_bonus(page, original, prompt, matches):
    """Prefer the method that performs the requested operation."""
    title = compact(page["title"])
    request = compact(original)
    score = 1
    if "左递归" in request and "消除" in request and "左递归" in title:
        direct = re.search(r"(?m)^\s*([A-Z]′?)\s*→\s*\1(?!′)", normalize(prompt))
        if direct and re.search("直接|显式", title):
            score *= 4 if _example(page) else 3
    if "填" in request and "表" in request:
        # A filled example with column names beats a passing reference.
        if sum(w in page["text"] for w in matches) >= 3 and _example(page):
            score *= 2.5
            if not re.search("定义|函数|过程|结构体", request) and "定义" in page["section"]:
                score *= 0.8
    transform = re.match(r"^(?:请)?(?:构造|将其|进行)?([一-龥]{2,5}?化)(?:[a-z]|$|[;。，])", request)
    if transform:
        if transform[1] in title:
            score *= 2.6
        elif transform[1] not in matches:
            # A shared acronym must not outscore the requested operation.
            score *= 0.6
    if re.search(r"(?:化|构造|划分|计算|画出|求出)", request):
        if re.search(r"[①②].{0,60}[②③]", page["text"][:180], re.S):
            score *= 1.4
        elif ("算法" in title or re.search(r"算法\s*\d", page.get("ocr", "")[:70])) and not re.search(
            r"^\s*[2-9]、", page["text"].removeprefix(page["title"])
        ):
            score *= 1.3
    return score


def translation_examples(anchors, prompt, request):
    """Code syntax is useful only in the context of a translation exercise.

    A mention of 'while' in a heading shared by if/while is not evidence
    of a worked while example. Require matching syntax AND generated code.
    """
    ask = compact(request)
    if not (_TRANSLATE.search(ask) and "四元式" in ask):
        return []
    src = normalize(prompt)
    array = bool("数组" in prompt + request and _ARRAY.search(src))
    loops = [k for k in ("while", "for") if re.search(r"(?<![a-zA-Z_])" + k + r"\s*\(", src)]
    if not array and not loops:
        return []
    options = defaultdict(list)
    for key, page in anchors.items():
        if not _example(page):
            continue
        heading = compact(page["section"] + " " + page["title"])
        if not (array and "数组" in heading or any(k in heading for k in loops)):
            continue
        body = normalize("\n".join([page["text"], *page.get("formulas", [])]))
        if not _QUAD.search(body):
            continue
        if array and "数组" in heading and _ARRAY.search(body):
            options["数组"].append((key, ["数组", "四元式"], "数组下标 → 四元式"))
        for k in loops:
            if k in heading and re.search(r"(?<![a-zA-Z_])" + k + r"\s*\(", body):
                options[k].append((key, [k, "四元式"], f"{k} 循环 → 四元式"))
    return [options[w][0] for w in ("数组", *loops) if options[w]]


def further_readings(anchors, prompt, request):
    """Look for the operation itself in a worked trace, not just its name."""
    if "汇编" in prompt and "代码区" in request and re.search(r"\w\s*\+\s*\w", request):
        for key, page in anchors.items():
            if "加" in page["title"] and re.search(r"\bADD\s+\w+", page["text"], re.I):
                return [(key, ["加法", "ADD"], "加法 → ADD 指令")]
    if "二义" in prompt and "冲突" in request and re.search("消除|解决|处理", request):
        for key, page in anchors.items():
            if "二义" in page["section"] and all(w in page["text"] for w in ("归约优先", "移进优先")):
                return [(key, ["移进优先", "归约优先"], "二义文法 · 怎样选择移进或归约")]
    if not ("属性文法" in request and "类型" in request and "整型" in prompt and "实型" in prompt):
        return []
    for key, page in anchors.items():
        body = compact(page["text"])
        if (
            "算术" in body
            and "→" in body
            and re.search(r"\.type=int.{0,10}\.type=real|\.type=real.{0,10}\.type=int", body)
            and ("隐式转换" in page["section"] or "i2r" in body)
        ):
            return [(key, ["类型", "int", "real"], "算术运算 · 对照混合类型的隐式转换")]
    return []
