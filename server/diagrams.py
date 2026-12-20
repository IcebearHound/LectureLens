"""Read directed connections in a PowerPoint drawing without guessing by proximity.

An object id, not a printed label, identifies a node. There may be several
states called '0' in two side-by-side drawings. Only expose labels that agree
with the rendered page. Treat slide coordinates and animation groups separately.
"""

from collections import Counter, defaultdict
from math import isfinite
import re

from .atlas_steps import _name, _paragraphs, transcript
from .render import normalize, strip_private

_ARROW = {"arrow", "triangle", "stealth"}
_TRUE = ("1", "on", "true")
_ANCHOR = re.compile(r"[^A-Za-z0-9\u0370-\u03ff\u3400-\u9fff]+")


def _key(s):
    return _ANCHOR.sub("", normalize(s))


def _id(obj):
    h = obj.find("./*/{*}cNvPr")
    if h is None or not h.get("id", "").isdecimal() or h.get("hidden") in _TRUE:
        return None
    return h.get("id")


def _bounds(obj, transform):
    xfrm = obj.find("./*/{*}xfrm")
    if xfrm is None or int(xfrm.get("rot", "0")):
        return None
    off, ext = xfrm.find("{*}off"), xfrm.find("{*}ext")
    if off is None or ext is None:
        return None
    result = []
    for i, axis in enumerate("xy"):
        start, factor = transform[i]
        a = start + factor * int(off.get(axis, 0))
        b = a + factor * int(ext.get("c" + axis, 0))
        if not isfinite(a) or not isfinite(b) or max(a, b) < 0 or min(a, b) > 10000:
            return None
        if _name(obj) == "grpSp":
            child, size = xfrm.find("{*}chOff"), xfrm.find("{*}chExt")
            if child is None or size is None:
                return None
            extent = int(size.get("c" + axis, 0))
            if extent <= 0:
                return None
            if xfrm.get("flip" + "HV"[i]) in _TRUE:
                a, b = b, a
            scale = (b - a) / extent
            result.append((a - int(child.get(axis, 0)) * scale, scale))
        else:
            result.append((max(0, round(min(a, b))), min(10000, round(max(a, b)))))
    if _name(obj) == "grpSp":
        return result
    (left, right), (top, bottom) = result
    return [left, top, right, bottom]


def _walk(parent, transform, owner=None):
    for child in parent:
        tag = _name(child)
        if tag == "AlternateContent":
            choice = child.find("{*}Choice")
            if choice is not None:
                yield from _walk(choice, transform, owner)
            continue
        if tag not in {"sp", "grpSp", "cxnSp"} or not (key := _id(child)):
            continue
        # The orientation of a connector's enclosing rectangle has no
        # bearing on the endpoint identifiers or the arrow decoration.
        if tag == "cxnSp":
            yield child, key, owner or key, None
            continue
        box = _bounds(child, transform)
        if not box:
            continue
        if tag == "grpSp":
            yield from _walk(child, box, owner or key)
        elif box[2] > box[0] and box[3] > box[1]:
            yield child, key, owner or key, box


def _arrow(node):
    """The start decoration (headEnd) points back at stCxn, not endCxn."""
    ends = node.find(".//{*}cNvCxnSpPr")
    line = node.find("./{*}spPr/{*}ln")
    if ends is None or line is None or line.find("{*}noFill") is not None:
        return None
    a, b = ends.find("{*}stCxn"), ends.find("{*}endCxn")
    if a is None or b is None:
        return None
    head, tail = line.find("{*}headEnd"), line.find("{*}tailEnd")
    start = head.get("type") if head is not None else "none"
    stop = tail.get("type") if tail is not None else "none"
    if start in _ARROW and stop == "none":
        return b.get("id"), a.get("id")
    if stop in _ARROW and start == "none":
        return a.get("id"), b.get("id")
    return None


def extract(root, size, text):
    """Return a verified subgraph. Missing bindings remain missing."""
    tree = root.find(".//{*}spTree")
    anchor = _key(text)
    if tree is None or not anchor:
        return
    records = list(_walk(tree, [(0, 10000 / v) for v in size]))
    counts = Counter(k for _, k, _, _ in records)
    links = []
    shapes = {}
    for node, key, owner, box in records:
        if counts[key] != 1:
            continue
        if box is None:
            if binding := _arrow(node):
                links.append((*binding, owner))
            continue
        shapes[key] = (node, box)
    if not links:
        return
    names = {}
    for key in {k for a, b, _ in links for k in (a, b)}:
        if key not in shapes:
            continue
        shape, box = shapes[key]
        raw = "\n".join(s for s in _paragraphs(shape) if s)
        if not raw or strip_private(raw) != raw or "\ufffd" in raw:
            continue
        if (v := _key(raw)) and v in anchor:
            names[key] = dict(id=key, label=raw, box=box)
    events = defaultdict(list)
    if root.find(".//{*}timing") is not None:
        for n, frame in enumerate((transcript(root, size) or {}).get("frames", []), 1):
            for event in frame:
                events[event["shape"]].append((n, event["action"]))
    edges = []
    used = set()
    for a, b, owner in links:
        if a not in names or b not in names:
            continue
        edge = dict(start=a, end=b)
        # A single entrance has a stable step number; don't invent a
        # time for a static edge or one that is repeatedly redrawn.
        history = events[owner]
        if len(history) == 1 and history[0][1] == "in":
            edge["step"] = history[0][0]
        edges.append(edge)
        used.update((a, b))
    if edges:
        nodes = sorted((names[k] for k in used), key=lambda x: (x["box"][1], x["box"][0], int(x["id"])))
        return dict(nodes=nodes, edges=edges)


def labels(net):
    return {x["id"]: x["label"] for x in net["nodes"]}


def describe(net, step=None):
    """Plain text for the reader and Q&A. Keep parallel edges distinct."""
    if not net:
        return ""
    names = {k: label.replace("\n", "；") for k, label in labels(net).items()}
    repeated = Counter(names.values())
    names = {key: label + (f"〔图元 {key}〕" if repeated[label] > 1 else "") for key, label in names.items()}
    rows = []
    for e in net["edges"]:
        n = e.get("step")
        if step is not None and n != step:
            continue
        rows.append((f"第 {n} 步：" if n else "") + names[e["start"]] + " → " + names[e["end"]])
    return "\n".join(rows)


def ask(page, question):
    """Lookup by a unique printed node, never interpret the symbol on an arc."""
    net = page.get("diagram")
    if not net:
        return ""
    q = "".join(normalize(question).split())
    if not re.search("入边|出边|自环|指向|可达|到达|连到|连向|后继|前驱|箭头|相邻|连线", q):
        return ""
    proof = net.get("proof")
    if re.search("输入[字符符号]*[a-zA-Z0-9]|读入|消耗|沿[0-9a-zA-Z]", q):
        return ""
    options = labels(net)
    hits = set()
    for key, label in options.items():
        value = "".join(normalize(label).split())
        if proof:
            side, term = proof["terms"][key]
            value = f"{side}({term})"
            options[key] = f"{side}「{term}」" if term in "()" else value
            q = q.replace(options[key], value)
        if (
            value
            and len(value) <= 50
            and re.search(r"(?<![0-9A-Za-z_])" + re.escape(value) + r"(?![0-9A-Za-z_])", q)
        ):
            hits.add(key)
    if len(hits) != 1:
        return ""
    start = hits.pop()

    def explain(edges):
        parts = []

        def targets(which):
            result = Counter(which)
            return "、".join(
                options[v].replace("\n", "；") + (f"（{amount} 条）" if amount > 1 else "")
                for v, amount in result.items()
            )

        ends = [e["end"] for e in edges if e["start"] == start]
        sources = [e["start"] for e in edges if e["end"] == start]
        if "自环" in q:
            parts.append(f"自环 {ends.count(start)} 条。")
        if re.search(
            "入边|前驱|相邻|哪些.*指向|谁.*指向|指向.{0,2}(?:结点|节点|状态)?" + re.escape(options[start]), q
        ):
            parts.append(f"入边 {len(sources)} 条" + ("，来自 " + targets(sources) if sources else "") + "。")
        if not parts or re.search("出边|连到|后继|相邻|指向(?:谁|哪|什么)", q):
            parts.append(f"出边 {len(ends)} 条" + ("，指向 " + targets(ends) if ends else "") + "。")
        return "".join(parts)

    name = options[start]
    if proof:

        def counts(which):
            return f"含自身可达 {proof[which]['counts'][start]} 个结点。"

        lines = [f"原图 {name}：{explain(net['edges'])}{counts('drawn')}"]
        if proof["extra"] or proof["missing"]:
            lines.append(f"按关系表重建 {name}：{explain(proof['expected'])}{counts('derived')}")
        return "\n\n".join(lines)
    return (
        f"原图结点 {name}：{explain(net['edges'])}\n\n"
        "只统计原稿中能核实两端的单向箭头。连线不代表能读入某个指定字符，弧标请对照原图。"
    )
