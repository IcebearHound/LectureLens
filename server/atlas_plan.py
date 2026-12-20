"""Recommend the cheapest next check; this module never runs a model."""

import re

from .indexer import compact

ACTIONS = {
    "local": "在平台内核对，不发图片",
    "replay": "先逐步回放，避免把叠层误读成同一画面",
    "compare": "对照底层和高亮层，检查符号顺序",
    "verify": "用原始行列逐格验算，不用模型",
    "flow": "从四元式复算数据流，核对轮次和原表",
    "move": "查项目核对，比较圆点跨过的符号与该步标记",
    "version": "分开核对新旧版本的适用范围，先查原文和版本说明",
    "contrast": "对照原文，检查两处的适用范围是否一致",
    "variant": "对照同章原句和演示，先看不同写法会不会改变结果",
    "example": "先对照同一节的例题演示，再查原图中的符号",
    "source": "先看原图或前后页",
    "links": "对照讲解范围，确认本页主题",
    "detail": "小字或公式，必要时用单页原图核对",
    "overview": "缺少文字线索，可用小图辨认主题",
}
MAX_BATCH = 6


def eligible(page):
    return not page["protected"] and page["role"] not in {"cover", "admin", "task"}


def _same_unit(item, other):
    a, b = item.result, other.result
    if not (a.get("restoredSection") or b.get("restoredSection")):
        return item.raw.get("section", "").strip() == other.raw.get("section", "").strip()
    # A copied header may be contradicted by both neighbours and the page
    # itself. Accept that repair only inside the very same teaching unit.
    return bool(a["segment"] == b["segment"] and item.section and item.section == other.section)


def _restated_rules(demo, candidates):
    """Full repetition of a rule beats proximity to a similar sibling.

    Compare only long, aligned original statements. A shared test or
    assignment alone does not indicate which of two branches is illustrated.
    Never eliminate an image-only rule on the basis of missing text.
    """
    if len(candidates) < 2 or not demo.get("passages"):
        return candidates

    def lines(page):
        return {s for block in page.get("passages", ()) if len(s := compact(block[2])) >= 12}

    sample = "".join(compact(b[2]) for b in demo["passages"])
    methods = [lines(p.raw) for p in candidates]
    matches = [sum(s in sample for s in rule) for rule in methods]
    if not any(hit >= 4 and hit >= 0.8 * len(rule) for hit, rule in zip(matches, methods)):
        return candidates
    return [p for p, rule, hit in zip(candidates, methods, matches) if len(rule) < 4 or hit > len(rule) / 3]


_METHOD_ID = re.compile(r"^[ \t]*(?:算法|algorithm)[ \t]*(\d+(?:[.．]\d+)+)", re.I | re.M)
_APPLY = re.compile(
    r"(?:施行|应用|执行|运行|采用|利用|使用|按|apply|using)\s*(?:算法|algorithm)\s*(\d+(?:[.．]\d+)+)", re.I
)


def _numbered_demo(source, first, pages):
    """A named algorithm in a worked example beats adjacency and similar headings."""
    method = _METHOD_ID.search(source.raw.get("text", "") + "\n" + source.raw.get("ocr", ""))
    if not method or not _APPLY.search(first.raw.get("text", "")):
        return first.result["n"]
    for candidate in pages[first.result["n"] - 1 : first.result["n"] + 1]:
        p = candidate.result
        if (
            p["segment"] != first.result["segment"]
            or not eligible(p)
            or not _same_unit(source, candidate)
            or p["role"] not in {"example", "step", "diagram"}
            or p["metrics"]["steps"] < 3
            or p["metrics"]["native"] < 75
        ):
            break
        if method[1].replace("．", ".") in [
            s.replace("．", ".") for s in _APPLY.findall(candidate.raw.get("text", ""))
        ]:
            return p["n"]
    return None


def match_examples(pages):
    """Link a method to the worked demonstration immediately following it.

    Never walk past a new exercise, private page or heading. The same
    numbered section is required; mere proximity is not sufficient.
    """
    candidates = {}
    for item in pages:
        p = item.result
        heading = item.raw.get("section", "").strip()
        if (
            not eligible(p)
            or p["role"] != "method"
            or p["metrics"].get("steps")
            or not re.match(r"^\d+(?:[.．]\d+)+\s*\S", heading)
        ):
            continue
        setup = None
        for other in pages[p["n"] : p["n"] + 3]:
            q = other.result
            if not eligible(q) or not _same_unit(item, other):
                break
            if q["n"] - p["n"] > 2 and (
                setup or any(x.result["segment"] != p["segment"] for x in pages[p["n"] : q["n"] - 1])
            ):
                break
            m = q["metrics"]
            if q["role"] == "method" and not m.get("steps"):
                continue
            if q["role"] == "example" and not m.get("steps"):
                setup = q["segment"]
                continue
            if setup and q["segment"] != setup:
                break
            if q["role"] in {"example", "step", "diagram"} and m.get("steps", 0) >= 3 and m["native"] >= 75:
                if n := _numbered_demo(item, other, pages):
                    candidates.setdefault(n, []).append(item)
            break
    for n, methods in candidates.items():
        demo = pages[n - 1]
        for item in _restated_rules(demo.raw, methods):
            item.result["examplePage"] = n
            demo.result.setdefault("methodPages", []).append(item.result["n"])


def _route(p):
    """Prefer a richer *local* source to any interpretation of a thumbnail."""
    m = p["metrics"]
    issues = set(p["issues"])
    if not eligible(p):
        return "local"
    if issues & {"constraint", "connections"}:
        return "verify"
    if "flow" in issues:
        return "flow"
    if "move" in issues:
        return "move"
    if "version" in issues:
        return "version"
    if "contrast" in issues:
        return "contrast"
    if "variant" in issues:
        return "variant"
    if "reorder" in issues:
        return "compare"
    if m.get("steps") and issues & {"layers", "dense"}:
        return "replay"
    if not issues & {"unclear", "fragment", "scan", "notation", "dense"}:
        return "links" if issues & {"thin", "unlinked"} else "source"
    if p["role"] in {"outline", "recap", "aside"} or p["priority"] in {"extra", "meta"}:
        return "source"
    # A screenshot with text the reader can verify, but no evidence of a core
    # question, belongs in the ordinary reading queue. Escalate only on demand.
    scarce = not m["native"] or m["native"] + m["ocr"] < 24
    critical = bool(p["targets"]) or "marked" in issues
    if "notation" in issues:
        # A demonstration is an alternative way to study a rule, not
        # proof of an OCR formula. Keep the issue open. Always offer
        # separate review of entirely image-only or manually flagged rules.
        if p.get("examplePage") and m["native"] and (scarce or critical) and "marked" not in issues:
            return "example"
        return "detail" if scarce or critical else "source"
    if "dense" in issues or "layers" in issues:
        return "source"
    return "overview" if scarce or critical or "fragment" in issues else "source"


def plan(decks):
    """Divide unresolved pages into disjoint, user-confirmed suggestions.

    Only consecutive thumbnails from one teaching segment may share a call.
    Never add an unflagged neighbour, unrelated illustration or private page.
    """
    batches = []
    pages = {}
    for d in decks:
        pages[d["id"]] = d["pages"]
        current = None
        for p in d["pages"]:
            if not p["issues"]:
                current = None
                continue
            mode = _route(p)
            p["action"] = mode
            if mode not in ("detail", "overview"):
                current = None
                continue
            if not (
                current
                and mode == current["mode"] == "overview"
                and current["segment"] == p["segment"]
                and len(current["pages"]) < MAX_BATCH
            ):
                current = dict(deck=d["id"], segment=p["segment"], mode=mode, pages=[], rank=0)
                batches.append(current)
            current["pages"].append(p["n"])
            current["rank"] = max(current["rank"], p["rank"])
    batches.sort(key=lambda b: -b["rank"])
    for i, batch in enumerate(batches, 1):
        for n in batch["pages"]:
            pages[batch["deck"]][n - 1]["batch"] = i
    return batches
