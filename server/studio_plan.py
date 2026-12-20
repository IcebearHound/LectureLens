"""Budgeted lesson plans. Work only from a deck's original pages and layout roles.

The plan is also the disclosure record: the preview and the worker use the very
same page numbers, cleaned strings and image list. No user notes, suggested
answers, task bodies, file paths, model outputs or unrelated courses are input.
"""

from collections import Counter
import re

from . import atlas
from .expressions import reading
from .render import normalize, strip_private, CONTACT, tidy

# Effective pages and character budget per request. Frame sequences are cheap.
PRESETS = {"deep": (4, 2400), "balanced": (8, 4000), "compact": (14, 6000)}
SKIP = atlas.SKIP | {"aside", "task"}
FOOT = re.compile(
    r"^(?:\d+\s*/\s*\d+|\d{4}年\d{1,2}月\d{1,2}日(?:星期[一二三四五六日天])?|©.*|copyright.*|all rights reserved.*)$",
    re.I,
)
META = re.compile(
    r"^(?:course\s+(?:information|overview|requirements|polic\w+|objectives|schedule|evaluation)|instructor|syllabus|assignments?|homework|exercises?$|grading|references?$|bibliography|contents?$|outline|reading list|about me|questions\??$|课程(?:平台|教材|安排|简介|目标|信息|内容|特点)|教学(?:大纲|内容|组织|平台|目标)|本章(?:的)?主要内容|参考书|签到|答疑|联系方式|交作业|课后习题|助教|考核方式)",
    re.I,
)
ACTION = re.compile(
    r"如果|满足|否则|直到|先.{1,24}再|当.{0,24}时|暂不|分别|必须|不再|仍然|边界|区别|导致|从而|证明|不一定|除非|例如|步骤|第[一二三四]步|\b(?:if|unless|requires?|then|otherwise|until|compute|update|assume|implies|therefore|hence|proof|theorem|example|algorithm|step)\b",
    re.I,
)
JUNK = re.compile(r"[\ufffd\ue000-\uf8ff\u059c\u0d5d\u1200-\u137f]")


def _lines(page):
    return [
        x for line in strip_private(reading(page)).splitlines() if (x := tidy(line)) and not FOOT.match(x)
    ]


def _boilerplate(lines):
    """Frequent top/bottom matter, never the entire contents of repeated frames."""
    counts = Counter()
    for seq in lines:
        if len(seq) >= 4:
            counts.update({s for s in seq[:2] + seq[-4:] if len(s) >= 4})
    return {s for s, n in counts.items() if n >= max(4, len(lines) * 0.65)}


def _reason(p, r, lines):
    if r["role"] in SKIP or r.get("originalRole") in {"admin", "task", "cover"}:
        return "other"
    if r.get("protected") or CONTACT.search(p["text"] + "\n" + p.get("ocr", "")):
        return "private"
    if p.get("outline") or any(META.search(s) for s in [p["title"], *lines[:3]]):
        return "other"
    if (
        re.search(r"(?i)^(?:lecture|chapter)\s*\d+\b", p["title"])
        and sum(t.isdigit() for t in lines[1:]) >= 3
    ):
        return "other"
    return ""


def _visual(r, text):
    m = r["metrics"]
    # Very little text, fine-grained changes or missing glyphs have higher
    # value than decorative backgrounds. Overprints need the local step view.
    score = 0
    if len(text) < 35:
        score += 6
    if m.get("picture", 0) >= 20:
        score += 3
    if r["role"] in {"diagram", "method", "reason"}:
        score += 2
    if m.get("arrows", 0) > 1 or m.get("paths", 0) > 50:
        score += 2
    if JUNK.search(text):
        score += 4
    if m.get("overprint", 0) >= 10:
        score -= 4
    return score


def _label(value):
    value = strip_private(value)
    value = re.sub(r"(?i)\s*\(cont(?:inued|d)?[.']?\)\s*$", "", value)
    return atlas.clean_heading(value).strip()


def _parts(rows, target, limit):
    """Minimize cuts through a demonstration instead of slicing by page number."""
    costs = [0.0]
    before = [0]
    for end in range(1, len(rows) + 1):
        best = float("inf")
        start = end - 1
        chars = 0
        weight = 0
        for i in range(end - 1, -1, -1):
            row = rows[i]
            chars += len(row["body"]) + len(row["ocr"]) + 20
            weight += row["weight"]
            if i < end - 1 and (chars > limit * 1.32 or weight > target * 1.6):
                break
            size = max(weight / target, chars / limit)
            # A slightly short lesson ending on a real boundary is preferable
            # to an introduction with the worked result in the next request.
            penalty = (size - 1) ** 2 + 0.28
            if i:
                prev = rows[i - 1]
                if prev["name"] and prev["name"] == row["name"]:
                    penalty += 0.29
                if prev["segment"] == row["segment"]:
                    penalty += 0.18
                if row["role"] in {"step", "example"} or row["duplicate"]:
                    penalty += 0.22
                if row["n"] - prev["n"] > 1:
                    penalty -= 0.19
            if costs[i] + penalty < best:
                best, start = costs[i] + penalty, i
        costs.append(best)
        before.append(start)
    end = len(rows)
    result = []
    while end:
        i = before[end]
        result.append(rows[i:end])
        end = i
    return list(reversed(result))


def _condense(group):
    """Exact repeated pages and incremental builds, not lossy summaries."""
    sent = []
    prev = None
    for row in group:
        text = row["body"]
        rec = dict(page=row["n"], role=row["role"], text=text)
        if row["ocr"]:
            rec["ocr"] = row["ocr"]
        if (
            prev
            and len(prev["body"]) > 45
            and text.startswith(prev["body"])
            and not row["ocr"]
            and not prev["ocr"]
        ):
            rec.pop("text")
            rec["continues"] = prev["n"]
            rec["added"] = text[len(prev["body"]) :].strip()
        sent.append(rec)
        prev = row
    return sent


def plan(deck, overview, depth="balanced", images=False, *, focus_page=None):
    if depth not in PRESETS:
        raise ValueError("请重新选择讲解深度。")
    if deck["kind"] != "lecture" or deck.get("sourceCode"):
        raise ValueError("精讲仅读取课件，不发送作业、实验、教材和源代码。")
    raw = [_lines(p) for p in deck["pages"]]
    boiler = _boilerplate(raw)
    rows = []
    excluded = {"other": [], "private": []}
    for p, r, lines in zip(deck["pages"], overview["pages"], raw, strict=True):
        n = p["n"]
        if reason := _reason(p, r, lines):
            excluded[reason].append(n)
            continue
        body = "\n".join(s for i, s in enumerate(lines) if s not in boiler or 2 <= i < len(lines) - 4)
        if not body and lines:
            body = "\n".join(lines)
        ocr = strip_private(p.get("ocr", "")).strip()
        title = _label(p.get("title", ""))
        score = _visual(r, body)
        duplicate = bool(
            rows and len(body) > 45 and body.startswith(rows[-1]["body"]) and len(rows[-1]["body"]) > 45
        )
        weight = (
            0.34
            if duplicate
            else 0.62
            if r["role"] == "step"
            else 1.18
            if r["role"] in {"method", "reason"}
            else 1
        )
        rows.append(
            dict(
                n=n,
                name=title,
                body=body,
                ocr=ocr,
                role=r["role"],
                segment=r.get("segment", n),
                duplicate=duplicate,
                weight=weight,
                score=score,
                logic=bool(ACTION.search(normalize(body)) or r["role"] in {"method", "reason", "code"}),
            )
        )
    packets = []
    groups = _parts(rows, *PRESETS[depth])
    for i, g in enumerate(groups):
        available = sorted((x for x in g if x["score"] >= 3), key=lambda x: -x["score"])
        focus_row = next((x for x in g if x["n"] == focus_page), None)
        if focus_row:
            # A request from the gap inspector is about a particular page.
            # Keep its neighbours for context, never substitute a busier diagram.
            available = [focus_row, *(x for x in available if x is not focus_row)]
        figures = sorted(x["n"] for x in available[:2]) if images else []
        focus = list(dict.fromkeys(x["name"] for x in g if x["name"] and not x["duplicate"]))
        adjacent = {}
        for key, j in (("before", i - 1), ("after", i + 1)):
            if 0 <= j < len(groups):
                seq = groups[j] if j > i else reversed(groups[j])
                if name := next((x["name"] for x in seq if x["name"]), None):
                    adjacent[key] = name
        material = dict(
            nearbyTitles=adjacent,
            slides=_condense(g),
            figures=figures,
            checkConditions=[x["n"] for x in g if x["logic"]],
        )
        if focus_row:
            material["focusPage"] = focus_page
        unpictured = [
            x["n"] for x in g if (len(x["body"]) < 25 or JUNK.search(x["body"])) and x["n"] not in figures
        ]
        eligible = bool(
            figures
            or any(
                len(re.findall(r"[\w一-龥]", x["body"] + x["ocr"])) >= 10
                for x in ([focus_row] if focus_row else g)
            )
        )
        packets.append(
            dict(
                deck=deck["id"],
                start=g[0]["n"],
                end=g[-1]["n"],
                pages=[x["n"] for x in g],
                title=next(iter(focus), f"第 {g[0]['n']} 页起"),
                titles=focus,
                figures=figures,
                unpictured=unpictured,
                eligible=eligible,
                chars=sum(
                    len(s.get("text", s.get("added", ""))) + len(s.get("ocr", "")) for s in material["slides"]
                ),
                material=material,
                evidence={x["n"]: (x["body"], x["ocr"]) for x in g},
            )
        )
    return packets, excluded
