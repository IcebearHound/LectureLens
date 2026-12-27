"""Plan assessable work from the disclosed slide, never from a student's notes or answers."""

import re

from .render import normalize

# Use the original labels for citations. A page may contain several independent
# examples; one reference to its heading is not evidence for the whole set.
_NUMBERED = re.compile(
    r"(?:^|(?=[【\[])|(?<=[；;]))[ \t]*([【\[（(]?(?:例题?|考点|题型|习题|练习|小题|Example|Exercise)[ \t]*"
    r"(?:\d+(?:[.．-]\d+)*|[一二三四五六七八九十]+(?=\s|[、:：.．】\]）)]|$))[】\]）)]?)",
    re.I | re.M,
)
_PART = re.compile(r"(?:^|[；;])\s*([（(]\d{1,2}[）)]|[①-⑳])(?=\s*\S)", re.M)
_EMPHASIS = re.compile(
    r"必考|考点|考试重点|重点掌握|重点[：:]|考试范围|简答题|计算题|证明题|常考|易错|"
    r"\b(?:on the exam|exam focus|key points?|must know)\b",
    re.I,
)
_EXTRA = re.compile(
    r"不(?:会|作|列入|在|纳入)?(?:考(?!虑|察到)(?:试范围|查|核)?|讲(?:解)?|要求掌握)|"
    r"(?:不是|并非|不属于|非)(?:必考|考点|考试重点|考试范围)|不需要记|无需记|仅供了解|选读|"
    r"\b(?:not (?:on|in) the exam|optional reading)\b",
    re.I,
)
_MARKED = re.compile(r"(?:必考|考点|考试重点|重点掌握|重点|常考|易错)\s*[:：]\s*([^。！？；;\n]+)")
_METHODS = {"code", "diagram", "method", "reason", "step"}


def targets(page, info, text, *, linked_exam=False, condition=False):
    """Return a priority and the separately identifiable items within one page."""
    active = [s for s in re.split(r"[。；;\n]", text) if not _EXTRA.search(s)]
    scope = "\n".join(active)
    emphasized = bool(_EMPHASIS.search(scope))
    labels = [m[1] for m in _NUMBERED.finditer(scope)]
    if len(labels) <= 1 and re.search(r"例题|练习|分问|小题|习题|解答下列|回答下列|Exercise", scope, re.I):
        parts = [m[1] for m in _PART.finditer(scope)]
        if len(parts) > 1 and len(set(parts)) == len(parts):
            labels = parts
    for found in _MARKED.finditer(text):
        if re.search(r"(?:非|不是|不属于)$", text[: found.start()].rstrip()):
            continue
        for item in re.split(r"、|，(?=[^（）]*$)", found[1]):
            item = item.strip()
            if 2 <= len(item) <= 40 and not _EXTRA.search(item) and not _NUMBERED.match(item):
                labels.append(item)
                emphasized = True
    role = info["role"]
    if (
        info.get("priority") == "extra"
        or _EXTRA.search(text)
        and not emphasized
        and not labels
        and not linked_exam
    ):
        kind = "extra"
        labels = []
    elif linked_exam or role == "exam":
        kind = "exam"
    elif emphasized or (info.get("edit") or {}).get("priority") == "key":
        kind = "key"
    elif info.get("targets"):
        kind = "practice"
    elif role == "example" or labels:
        kind = "example"
    elif info.get("priority") == "key" or role in _METHODS or condition:
        kind = "method"
    else:
        kind = "basic"
    return dict(page=page, kind=kind, items=list({_key(s): s for s in labels}.values()))


def diagram_links(diagram, text):
    """Use explicit, named PowerPoint connectors, never inferred placement.

    Numbered states, ambiguous labels and sprawling graphs require the figure
    rather than a checklist of labels.
    """
    if not diagram or not 2 <= len(diagram["edges"]) <= 10:
        return []
    nodes = {node["id"]: node["label"].strip() for node in diagram["nodes"]}
    labels = list(nodes.values())
    if len(set(labels)) != len(nodes) or any(
        not 2 <= len(name) <= 20 or not re.search("[一-龥A-Za-z]", name) or _key(name) not in _key(text)
        for name in labels
    ):
        return []
    return [
        [nodes[e["start"]], nodes[e["end"]]]
        for e in diagram["edges"]
        if e["start"] in nodes and e["end"] in nodes
    ]


def diagram_labels(arrows, text):
    """A chain may also have input/output or side labels without bound connectors.

    Only collect the contiguous label block following the last named node.
    Do not infer new edges from proximity or turn prose into diagram labels.
    """
    nodes = {_key(label) for pair in arrows for label in pair}
    lines = text.splitlines()
    positions = [i for i, line in enumerate(lines) if _key(line) in nodes]
    if not positions:
        return []
    labels = []
    for line in lines[positions[-1] + 1 :]:
        if not re.fullmatch(r"[一-龥A-Za-z][一-龥A-Za-z0-9 _-]{1,15}", line):
            break
        if _key(line) not in nodes and line not in labels:
            labels.append(line)
    return labels if 2 <= len(labels) <= 10 else []


def _compact(s):
    # NFKC alone flattens ① to 1; a bare number in a calculation is not a question label.
    s = re.sub("[①-⑳]", lambda m: f"({ord(m[0]) - ord('①') + 1})", s)
    return "".join(normalize(s).split())


def _key(s):
    label = _compact(s)
    return label if re.fullmatch(r"\(\d+\)", label) else label.strip("【】[]()")


def missing_items(target, steps):
    """Assign one distinct worked step per cue, including when a step also recaps an earlier cue."""
    if not target["items"]:
        return []
    content = [
        [_compact(s[k]) for k in ("quote", "title", "mark", "body", "why")]
        for s in steps
        if s["page"] == target["page"]
    ]
    candidates = {}
    for item in target["items"]:
        cue = _key(item)
        suffix = r"(?!\d|[.．]\d)" if cue[-1:].isdigit() else ""
        pattern = re.compile(re.escape(cue) + suffix, re.I)
        candidates[item] = [i for i, parts in enumerate(content) if any(map(pattern.search, parts))]
    assigned = {}

    def assign(item, seen):
        for i in candidates[item]:
            if i not in seen:
                seen.add(i)
                if i not in assigned or assign(assigned[i], seen):
                    assigned[i] = item
                    return True
        return False

    return [item for item in candidates if not assign(item, set())]
