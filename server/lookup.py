"""Rank authored worked examples without embeddings or another model call."""

import re
import unicodedata
from .expressions import reading
from .indexer import SIGNATURE, compact
from .render import normalize, strip_private

EXAM = re.compile(r"考试|题型|期末|重点考|会考|必考|考什么|考哪些|备考|考点|怎么复习|如何复习")
CURRENT = re.compile(r"这[一张个]*页|本页|本讲|这一讲|这道题|这张图|上述|上面这|^总结|^要点|这里的推导")
METHOD = re.compile(
    r"过程|步骤|推导|计算|怎么|如何|怎样|方法|流程|阶段|组成|构造|为什么|转[换化成为到]|如何求|求解|分析表|推演|怎么画|判定|有哪些|消除|求出|^求|^how",
    re.I,
)
COMPARE = re.compile(r"区别|区分|差别|异同|不同|相比|比较|对比")
CONTEXT = re.compile(r"举[个一]*例|例子|这个|它的|解释一下|易错|易混|怎么理解|这两|刚才|^讲解$|^解释$")
QUIZ = re.compile(r"考考|出[一两]?[道个]?题|自测|测试我")
STOP = re.compile(
    r"告诉我|能不能|可不可以|请问|麻烦|帮我|请|给我|一下|到底|什么|怎样|怎么|如何|哪个|哪些|为什么|"
    r"这个|这门课|记不住|分别|关于|主要|几个|有几|时候|需要|能否|应该|简述|请教|解释|举个例子|不相关|无关|"
    r"举例|不同|区别|差别|方法|问题|本页|这里|[，。？！?!,.、\s]"
)


def tokens(text):
    chunks = re.findall(r"[a-z0-9_]+|[\u4e00-\u9fff]+", STOP.sub(" ", text.lower()))
    result = set()
    for chunk in chunks:
        if chunk.isascii():
            if len(chunk) > 1 and chunk not in {
                "the",
                "how",
                "what",
                "why",
                "with",
                "is",
                "does",
                "and",
                "are",
                "for",
                "can",
            }:
                result.add(chunk)
        else:
            result.update(chunk[i : i + 2] for i in range(len(chunk) - 1))
    return result


_CHALLENGE = re.compile(
    r"是[不否]|还是|吗|(?<![怎什])么[?？]?$|有误|对不对|错了|错误|笔误|矛盾|漏写|重复|不一致|写反|疑点|有问题|默认|不可能"
)
_IDENTIFIER = re.compile(r"[a-zA-Z][\w^₀-₉]*(?:→[a-zA-Z]+)?", re.ASCII)


def correction(question, current, marks):
    """Prefer an addressed discrepancy over isolated terms from the question.

    A bare request to explain a concept still goes to the glossary. Off
    the source page require a distinctive witness (e.g. a production or
    quoted phrase); a question ending with 吗 isn't enough.
    """
    if QUIZ.search(question) or EXAM.search(question):
        return None
    doubt = _CHALLENGE.search(question)
    keys = tokens(unicodedata.normalize("NFKC", question))
    identifiers = {compact(x) for x in _IDENTIFIER.findall(question) if len(x) >= 4 or "→" in x}
    candidates = []
    for code, rows in marks.items():
        for n, entry in rows.items():
            if not entry["note"].startswith("原稿疑点"):
                continue
            same = current == (code, n)
            note = entry["note"].removeprefix("原稿疑点：")
            literal = identifiers & {compact(x) for x in _IDENTIFIER.findall(note)}
            hits = keys & tokens(unicodedata.normalize("NFKC", note))
            # A specific token in a question about a contradiction carries
            # more weight than common terms from the same chapter.
            explicit = bool(literal) and (doubt or any("→" in x for x in literal))
            if (
                same
                and doubt
                and (
                    hits
                    or CURRENT.search(question)
                    or re.fullmatch(
                        r"(?:有)?(?:错了|错误|疑点|有问题|对不对|写反了?|重复了?)[吗呢?？]*", question
                    )
                )
            ):
                return code, n
            if CURRENT.search(question):
                continue
            if explicit or doubt and len(hits) >= 5 and len(hits) * 2 >= len(keys):
                candidates.append((len(hits) + 3 * len(literal), code, n))
    candidates.sort(reverse=True)
    if candidates and (len(candidates) == 1 or candidates[0][0] > candidates[1][0]):
        return candidates[0][1:]
    return None


_CALL = re.compile(r"(?<![a-zA-Z0-9_])([a-zA-Z][a-zA-Z0-9_]{2,40})(?![a-zA-Z0-9_])(\s*\()?")


def _eligible(deck, p):
    return not p["outline"] and not any(
        t["n"] <= p["n"] <= t.get("end", t["n"]) for t in deck.get("tasks", ())
    )


def declarations(question, decks, current, page, terms):
    """Prefer the open lecture, otherwise require a unique lecture defining all names.

    Never stitch a comparison from unrelated documents, scans or submissions.
    """
    if (
        QUIZ.search(question)
        or EXAM.search(question)
        or any(t.get("source") in ("user", "assist") for t in terms)
    ):
        return None
    scoped = bool(CURRENT.search(question))
    candidates = [
        d
        for d in decks
        if d.get("kind") == "lecture" and not d.get("sourceCode") and (not scoped or d is current)
    ]
    parameter_question = re.search("参数|元操作|签名|调用", question)
    names = list(
        dict.fromkeys(
            m[1]
            for m in _CALL.finditer(normalize(question))
            if m[2] or re.search(r"[a-z][A-Z]", m[1]) or parameter_question
        )
    )
    if not names:
        # A glossary entry may group a method and a property of the grammar.
        # If the heading is the queried alias, prefer its own definition.
        if len(terms) != 1 or compact(terms[0]["name"]) in compact(question):
            return None
        t = terms[0]
        source = next((d for d in candidates if d["id"] == t["deck"]), None)
        if not source or not 1 <= t["page"] <= len(source["pages"]):
            return None
        ref = source["pages"][t["page"] - 1]
        key = compact(ref["title"])
        if (scoped and ref is not page) or not _eligible(source, ref):
            return None
        if len(key) >= 3 and key in compact(question) and key in map(compact, t["aliases"]):
            for line in strip_private(reading(ref)).splitlines():
                if compact(line).endswith(("称为" + key + "。", "叫做" + key + "。")) and len(line) <= 220:
                    return source, [(ref, line, key)]
        return None
    if len(names) > 2:
        return None
    alternative = None
    for deck in sorted(candidates, key=lambda d: d is not current):
        rows = _operators(deck, names, page if deck is current else None, scoped)
        if rows:
            if deck is current:
                return deck, rows
            if alternative:
                return None
            alternative = (deck, rows)
    return alternative


def _operators(deck, names, page, scoped):
    """Keep distinct signatures. For a pair, prefer definitions in the same section."""
    found = {k: {} for k in names}
    for p in [page] if scoped else deck["pages"]:
        if not _eligible(deck, p):
            continue
        content = reading(p)
        if "(" not in content and "（" not in content:
            continue
        for raw in strip_private(content).splitlines():
            line = normalize(raw.strip())
            sig = SIGNATURE.match(line)
            if sig and sig[1] in found and len(line) <= 220:
                signature = line.split(":", 1)[0].strip()
                body = re.split(r"[:：]", raw, maxsplit=1)
                if len(body) == 2:
                    definition = signature + "：" + body[1].strip()
                    found[sig[1]].setdefault(signature.replace(" ", ""), []).append((p, definition, sig[1]))
    if not all(found.values()):
        return []
    sections = set.intersection(
        *[
            {p.get("section") for options in group.values() for p, _, _ in options if p.get("section")}
            for group in found.values()
        ]
    )

    def rank(item):
        p = item[0]
        return (
            p.get("section") not in sections,
            bool(page and p.get("section") != page.get("section")),
            abs(p["n"] - page["n"]) if page else p["n"],
        )

    result = []
    for group in found.values():
        options = sorted((min(rows, key=rank) for rows in group.values()), key=rank)
        result.extend(options[: 1 if len(names) > 1 else 2])
    return result


def signature_difference(rows):
    """Explain a strict extension only; renaming or reordering is ambiguous."""
    if len(rows) != 2 or rows[0][2] != rows[1][2]:
        return ""

    def arguments(row):
        text = row[1].partition("：")[0]
        return [name.strip() for name in text.split("(", 1)[1].rstrip(")").split(",")]

    first, second = sorted(rows, key=lambda row: len(arguments(row)))
    short, long = arguments(first), arguments(second)
    extra = [name for name in long if name not in short]
    if not extra or len(set(long)) != len(long) or [name for name in long if name in short] != short:
        return ""

    def where(p):
        section = strip_private(p.get("section") or "")
        return f"P{p['n']}" + (f"（{section}）" if section and len(section) <= 40 else " ")

    result = (
        f"{where(first[0])}的 {first[2]} 有 {len(short)} 个参数；"
        f"{where(second[0])}有 {len(long)} 个，多了 {'、'.join(extra)}。"
    )
    # A lecturer may explicitly contrast an argument with an existing field
    # underneath the declaration. Quote that sentence, not a call site.
    field = re.compile(r"\b(?:" + "|".join(map(re.escape, extra)) + r")\b", re.ASCII)
    for p, _, name in (first, second):
        for raw in strip_private(reading(p)).splitlines():
            line = normalize(raw.strip())
            if (
                line.endswith("。")
                and len(line) <= 160
                and not SIGNATURE.match(line)
                and name + "()" in line
                and field.search(line)
            ):
                return result + f"\n\nP{p['n']} 原文：{raw.strip()}"
    return result


def recommend(decks, question, explicit):
    """A term's first guide is not always a good answer to a procedural question."""
    query = compact(question)
    exam = EXAM.search(query)
    procedure = bool(METHOD.search(query)) and not COMPARE.search(query)
    if (CURRENT.search(query) or QUIZ.search(query)) and not explicit and not exam:
        return []
    keys = tokens(question)
    rules = []
    for deck in decks:
        if not deck.get("code") or (deck["code"] == "exam" and not exam):
            continue
        if exam and deck["code"] == "exam" and not explicit:
            return [(deck, i, g) for i, g in enumerate(deck["guides"], 1)]
        for i, g in enumerate(deck["guides"], 1):
            title = compact(g["title"])
            subtitle = compact(g["section"])
            summary = compact(g["summary"])
            details = compact(" ".join(" ".join(s) for s in g["steps"]) + " " + g["tip"])
            matches = [n for n in explicit if n in g["terms"]]
            points = sum(8 if g["terms"][0] == n else 5 for n in matches)
            hit = 0
            for w in keys:
                weight = (
                    4
                    if w in title
                    else 2.5
                    if w in subtitle
                    else 1.8
                    if w in summary
                    else 0.55
                    if w in details
                    else 0
                )
                points += weight
                hit += weight > 0
            if exam and deck["code"] == "exam":
                points += 16
            elif (
                g["kind"] == "pipeline"
                and re.search(r"编译", query)
                and re.search(r"阶段|组成|编译过程|流程|框架", query)
            ):
                points += 24
            elif g["kind"] == "subset" and "DFA" in explicit and "NFA" in explicit and procedure:
                points += 16
            elif g["kind"] == "ll" and re.search("栈顶|分析栈", query):
                points += 10
            elif g["kind"] == "lr" and re.search("状态栈|移进和归约", query):
                points += 10
            if matches or points >= 10 or (points >= 4 and hit >= max(1, len(keys) * 0.55)):
                rules.append((points, deck, i, g))
    rules.sort(key=lambda r: -r[0])
    if not rules:
        return []
    best = rules[0]
    # Follow the conversion in the requested direction; the inverse uses elimination.
    if "正规式" in explicit and procedure and not exam and ("DFA" in explicit or "NFA" in explicit):
        backward = next((name for name in explicit if name in ("正规式", "NFA", "DFA")), None) != "正规式"
        sequence = ["状态消除法"] if backward else ["箭弧单符化"]
        if not backward and "DFA" in explicit:
            sequence.append("确定化")
        chain = [next((r for r in rules if r[3]["terms"][0] == term), None) for term in sequence]
        if all(chain):
            return [r[1:] for r in chain]
    # Questions about both sets benefit from one worked method per set.
    if (
        {"FIRST 集", "FOLLOW 集"}.issubset(explicit)
        and not re.search("表|SELECT", question, re.I)
        and not exam
    ):
        pair = [
            next((r for r in rules if r[3]["terms"][0] == term), None) for term in ("FIRST 集", "FOLLOW 集")
        ]
        if all(pair):
            return [r[1:] for r in pair]
    results = [best[1:]]
    if len(explicit) > 1:
        remaining = set(explicit) - set(best[3]["terms"])
        second = next((r for r in rules[1:] if remaining.intersection(r[3]["terms"])), None)
        if second:
            results.append(second[1:])
    return results
