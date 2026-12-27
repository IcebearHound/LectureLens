"""Budgeted lessons from original pages, layout roles and reviewed exam links.

The plan is also the disclosure record: the preview and the worker use the very
same page numbers, cleaned strings and image list. No user notes, suggested
answers, task bodies, file paths, model outputs or unrelated courses are input.
"""

from collections import Counter
import re

from . import atlas, review_points, studio_images
from .expressions import grouped_lines
from .render import AT_OPERATOR, CONTACT, PDF_LOCK, extract, normalize, pdf, strip_private, tidy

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
CLOSING = re.compile(
    r"^(?:thanks?|thank you|q\s*[&＆]\s*a|questions|谢谢(?:大家|观看)?)\s*[！!。?？.]*$", re.I
)
ACTION = re.compile(
    r"如果|满足|否则|直到|先.{1,24}再|当.{0,24}时|暂不|分别|必须|不再|仍然|边界|区别|导致|从而|证明|不一定|除非|例如|步骤|第[一二三四]步|\b(?:if|unless|requires?|then|otherwise|until|compute|update|assume|implies|therefore|hence|proof|theorem|example|algorithm|step)\b",
    re.I,
)


UNREADABLE = re.compile(r"[\ufffc\ufffd]+")


def _lines(page):
    return [
        x
        for line in strip_private("\n".join(grouped_lines(page))).splitlines()
        if (x := tidy(UNREADABLE.sub(" ", line))) and not FOOT.match(x)
    ]


def _restore_operators(deck, overview, raw, folder):
    """Old indexes stripped tuple operators as if they were email addresses."""
    if folder is None:
        return
    missing = [
        i
        for i, row in enumerate(overview["pages"])
        if row["metrics"].get("notation")
        and not row.get("protected")
        and not AT_OPERATOR.search(deck["pages"][i]["text"])
    ]
    if not missing:
        return
    with PDF_LOCK, pdf.open(folder / "document.pdf") as doc:
        for i in missing:
            page = deck["pages"][i]
            text = extract(doc[i], i + 1)["text"]
            lines = text.splitlines()
            kept = [k for k, s in enumerate(lines) if not AT_OPERATOR.search(s)]
            # The remaining PDF lines must still be *identical*. Shift the
            # offsets of verified Office readings; never cover a recovered line.
            if [lines[k] for k in kept] != page["text"].splitlines():
                continue
            passages = [
                (kept[lo], kept[hi - 1] + 1, value, kept[hi - 1] + 1)
                for lo, hi, value, _ in page.get("passages", ())
                if kept[hi - 1] - kept[lo] == hi - lo - 1
            ]
            raw[i] = _lines(dict(page, text=text, passages=passages))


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
    if lines and all(CLOSING.fullmatch(s) for s in lines):
        return "other"
    if (
        re.search(r"(?i)^(?:lecture|chapter)\s*\d+\b", p["title"])
        and sum(t.isdigit() for t in lines[1:]) >= 3
    ):
        return "other"
    return ""


def _label(value):
    if UNREADABLE.search(value):
        return ""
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
            # Switching depth/figures can move a section boundary. Optimise
            # within each run so a new request never borrows completed pages.
            if row["taught"] != rows[end - 1]["taught"]:
                break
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
        if row["sameImage"]:
            rec["sameFigureAsPage"] = row["sameImage"]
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


def exam_links(index):
    # Only reviewed learning objective names from the shipped curriculum
    # can travel alongside a page. Never include a task title/body or notes.
    return {
        i: target["title"] if index.get("course") == "compiler" and target.get("basis") == "题型说明" else ""
        for i, target in enumerate(index.get("objectives", ()))
        if target["kind"] == "exam"
    }


def plan(
    deck,
    overview,
    depth="balanced",
    images=False,
    *,
    focus_page=None,
    choices=None,
    folder=None,
    taught=(),
    exam_targets=None,
):
    if depth not in PRESETS:
        raise ValueError("请重新选择讲解深度。")
    if deck["kind"] != "lecture" or deck.get("sourceCode"):
        raise ValueError("精讲仅读取课件，不发送作业、实验、教材和源代码。")
    raw = [_lines(p) for p in deck["pages"]]
    exam_targets = exam_targets or {}
    _restore_operators(deck, overview, raw, folder)
    boiler = _boilerplate(raw)
    choices = {} if choices is None else choices
    if not isinstance(choices, dict) or any(
        type(k) is not int or type(v) is not bool for k, v in choices.items()
    ):
        raise ValueError("附图页码或选择无效。")
    if choices and not images:
        raise ValueError("请先开启课件附图，再调整发送范围。")
    vectors = sorted(r["metrics"].get("paths", 0) for r in overview["pages"])
    baseline = vectors[len(vectors) // 4] if vectors else 0
    fingerprints = studio_images.Figures(folder)
    geometry = studio_images.geometry(folder) if images else ()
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
        ocr = UNREADABLE.sub(" ", strip_private(p.get("ocr", ""))).strip()
        title = _label(p.get("title", "")) or _label(ocr.split("\n")[0][:45])
        broken = bool(p.get("missingGlyphs") or UNREADABLE.search(p["text"] + p.get("title", "")))
        local_geometry = geometry[n - 1] if n <= len(geometry) else None
        why_image = (
            "文字层有缺字或公式符号，需对照原页"
            if broken
            else studio_images.reason(r, body, ocr, baseline, local_geometry)
        )
        decision = choices.get(n)
        attach = bool(images and (decision if decision is not None else why_image))
        m = r["metrics"]
        # Keep the whole slide for independent notation or a diagram outside
        # the repeated crop. An explicit choice always wins over deduplication.
        region = (
            local_geometry[2]
            if local_geometry
            and not (
                m.get("arrows")
                or m.get("tables")
                or m.get("connectors")
                or m.get("swaps")
                or m.get("overprint", 0) >= 10
                or broken
                or studio_images.BROKEN.search(body)
            )
            else 0
        )
        byte_size, identical = fingerprints.inspect(n) if attach else (0, 0)
        picture_reason = "手动补选" if decision is True and not why_image else why_image or "正文可直接提取"
        covered = n in taught
        duplicate = bool(
            rows
            and rows[-1]["taught"] == covered
            and len(rows[-1]["body"]) > 45
            and body.startswith(rows[-1]["body"])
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
        source = body + "\n" + ocr if len(body) < 30 else body
        logic = bool(ACTION.search(normalize(source)) or r["role"] in {"method", "reason", "code"})
        links = [exam_targets[k] for k in r.get("targets", ()) if k in exam_targets]
        target = review_points.targets(n, r, source, linked_exam=bool(links), condition=logic)
        if names := list(dict.fromkeys(filter(None, links))):
            target["goals"] = names
        if target["kind"] != "extra" and (arrows := review_points.diagram_links(p.get("diagram"), body)):
            if target["kind"] == "basic":
                target["kind"] = "method"
            target["arrows"] = arrows
            if labels := review_points.diagram_labels(arrows, body):
                target["labels"] = labels
        # Budget for output as well as input. A four-example slide needs space
        # for four derivations even when the source formulae are very short.
        if not duplicate:
            weight += max(0, len(target["items"]) - 1)
            if target["kind"] in {"exam", "key", "practice"} or target.get("arrows"):
                weight += 0.65
        rows.append(
            dict(
                n=n,
                taught=covered,
                name=title,
                body=body,
                ocr=ocr,
                role=r["role"],
                segment=r.get("segment", n),
                duplicate=duplicate,
                weight=weight,
                attach=attach,
                imageReason=picture_reason,
                sameImage=0,
                keep=decision is True or n == focus_page,
                repeatKey=("region", region) if region else ("page", identical or n),
                imageBytes=byte_size,
                needsImage=bool(why_image),
                logic=logic,
                target=target,
            )
        )
    if choices.keys() - {row["n"] for row in rows}:
        raise ValueError("有附图已超出课件正文范围。请重新预览，含私密标记和非教学页不能补选。")
    packets, groups = [], []
    for original in _parts(rows, *PRESETS[depth]):
        parts = studio_images.slices(original)
        groups.extend((g, i > 0) for i, g in enumerate(parts))
    for i, (g, split) in enumerate(groups):
        focus_row = next((x for x in g if x["n"] == focus_page), None)
        figures = [x["n"] for x in g if x["attach"]]
        focus = list(dict.fromkeys(x["name"] for x in g if x["name"] and not x["duplicate"]))
        # A tiny formula fragment can win the PDF font-size heuristic. Prefer
        # a readable heading in the same group, keeping the source intact.
        title = next(
            (s for s in focus if not re.fullmatch(r"[a-z][a-z0-9]?|[\W\d_]+", s)),
            focus[0] if focus else f"第 {g[0]['n']} 页起",
        )
        adjacent = {}
        for key, j in (("before", i - 1), ("after", i + 1)):
            if 0 <= j < len(groups):
                other = groups[j][0]
                seq = other if j > i else reversed(other)
                if name := next((x["name"] for x in seq if x["name"]), None):
                    adjacent[key] = name
        targets = [
            x["target"]
            for x in g
            if x["attach"]
            or len(re.findall(r"[\w一-龥]", x["body"] + x["ocr"])) >= 10
            or (
                len("".join((x["body"] or x["ocr"]).split())) >= 3
                and (x["n"] == focus_page or x["target"]["kind"] in {"exam", "practice", "key", "example"})
            )
        ]
        material = dict(
            nearbyTitles=adjacent,
            slides=_condense(g),
            figures=figures,
            checkConditions=[x["n"] for x in g if x["logic"]],
            reviewTargets=targets,
        )
        if focus_row:
            material["focusPage"] = focus_page
        unpictured = [x["n"] for x in g if x["needsImage"] and not x["sameImage"] and not x["attach"]]
        eligible = any(not focus_row or x["page"] == focus_page for x in targets)
        packets.append(
            dict(
                deck=deck["id"],
                taught=g[0]["taught"],
                start=g[0]["n"],
                end=g[-1]["n"],
                pages=[x["n"] for x in g],
                title=title,
                titles=focus,
                figures=figures,
                resized=[x["n"] for x in g if x["attach"] and x["imageBytes"] > studio_images.MAX_PNG],
                figureChoices=[
                    dict(
                        page=x["n"], attached=x["attach"], reason=x["imageReason"], duplicateOf=x["sameImage"]
                    )
                    for x in g
                ],
                imageSplit=split,
                unpictured=unpictured,
                reviewTargets=targets,
                eligible=eligible,
                chars=sum(
                    len(s.get("text", s.get("added", ""))) + len(s.get("ocr", "")) for s in material["slides"]
                ),
                material=material,
                evidence={x["n"]: (x["body"], x["ocr"]) for x in g},
            )
        )
    return packets, excluded
