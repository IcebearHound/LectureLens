"""Read the ordered reveal groups in PowerPoint XML. No Office instance, macros or external links.

This is a study transcript, not a slideshow renderer: keep native click groups and shape
bounds, including exits, even when the exported PDF has piled several formulas together.
"""

from pathlib import Path
import posixpath
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile, BadZipFile

from .render import normalize, strip_private

KIND = {"entr": "in", "exit": "out", "emph": "accent", "path": "move"}
SCRIPT = {
    "sub": str.maketrans("0123456789+-=()", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎"),
    "sup": str.maketrans("0123456789+-=()", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾"),
}


def _name(s):
    return s.tag.rsplit("}", 1)[-1]


def _val(element, path, default):
    child = element.find(path)
    if child is not None:
        for key, value in child.attrib.items():
            if key.endswith("}val") or key == "val":
                return normalize(value)
    return default


def _math(el):
    name = _name(el)
    if name == "t":
        return normalize(el.text or "")
    if name == "br":
        return "\n"
    if name.endswith("Pr") or name in ("Fallback", "extLst"):
        return ""
    if name == "d":
        left = _val(el, "{*}dPr/{*}begChr", "(")
        right = _val(el, "{*}dPr/{*}endChr", ")")
        sep = _val(el, "{*}dPr/{*}sepChr", "|")
        return left + sep.join(_math(e) for e in el.findall("{*}e")) + right
    if name == "groupChr":
        # In OMML the implication arrow can be the *decoration* under
        # a + or *. Flattening just the text would change S ⇒⁺ x to S+x.
        op = _val(el, "{*}groupChrPr/{*}chr", "⏟")
        label = "".join(_math(v) for v in el.findall("{*}e"))
        if op in {"→", "⟶", "⇒", "⟹", "↦", "⇔"}:
            if label in ("+", "*", "∗"):
                return op + ("⁺" if label == "+" else "⁎")
            return op + ("^(" + label + ")" if label else "")
        return op + "(" + label + ")"
    if name in ("limLow", "limUpp"):
        data = {_name(c): _math(c) for c in el}
        return data.get("e", "") + ("_" if name == "limLow" else "^") + "(" + data.get("lim", "") + ")"
    if name == "acc":
        prefix = "".join(_math(v) for v in el.findall("{*}e"))
        return (prefix if len(prefix) <= 1 else "(" + prefix + ")") + _val(el, "{*}accPr/{*}chr", "\u0302")
    if name in ("f", "rad", "nary"):
        children = {_name(c): _math(c) for c in el}
        if name == "f":
            return "(" + children.get("num", "") + ")/(" + children.get("den", "") + ")"
        if name == "rad":
            return children.get("deg", "") + "√(" + children.get("e", "") + ")"
        return (
            _val(el, "{*}naryPr/{*}chr", "∫")
            + children.get("sub", "")
            + children.get("sup", "")
            + " "
            + children.get("e", "")
        )
    if name == "mr":
        return "〔" + ", ".join(_math(e) for e in el.findall("{*}e")) + "〕"
    if name == "eqArr":
        return "\n".join(_math(e) for e in el.findall("{*}e"))
    content = "".join(_math(c) for c in el)
    if content and name in SCRIPT:
        if name == "sup" and not content.strip("′″‴'"):
            return content
        if re.fullmatch(r"[\d()+\-=]+", content):
            return content.translate(SCRIPT[name])
        return ("_" if name == "sub" else "^") + ("(" + content + ")" if len(content) > 1 else content)
    return content


def _paragraphs(element):
    """Paragraph boundaries in text boxes, groups and tables; no fallback picture duplication."""
    if _name(element) in {"Fallback", "extLst", "nvSpPr", "cNvPr"}:
        return
    if _name(element) == "p":
        yield strip_private(_math(element).strip())
    else:
        for child in element:
            yield from _paragraphs(child)


def _bounds(shape, size):
    # Top-level PowerPoint groups already have the rectangle of their children.
    xf = shape.find(".//{*}xfrm")
    if xf is None:
        return None
    xy = xf.find("{*}off")
    wh = xf.find("{*}ext")
    if xy is None or wh is None:
        return None
    x, y = int(xy.get("x", 0)), int(xy.get("y", 0))
    w, h = int(wh.get("cx", 0)), int(wh.get("cy", 0))
    x1, y1 = max(0, x), max(0, y)
    x2, y2 = min(size[0], x + w), min(size[1], y + h)
    if x2 < x1 or y2 < y1:
        return None
    return [round(10000 * v / size[i % 2]) for i, v in enumerate((x1, y1, x2, y2))]


def transcript(root, size, *, ranges=False):
    seq = root.find('.//{*}cTn[@nodeType="mainSeq"]/{*}childTnLst')
    shapes = root.find(".//{*}spTree")
    if seq is None or shapes is None:
        return None
    index = {}
    for shape in shapes:
        if _name(shape) in {"nvGrpSpPr", "grpSpPr", "extLst"}:
            continue
        ids = [h.get("id") for h in shape.findall(".//{*}cNvPr")]
        for key in ids:
            index[key] = (shape, ids[0])
    lines, boxes, steps = {}, {}, []
    skipped = 0
    for group in seq:
        changes = []
        unique = set()
        for effect in group.findall(".//{*}cTn[@presetClass]"):
            kind = KIND.get(effect.get("presetClass"))
            target = effect.find(".//{*}spTgt")
            if target is None or target.get("spid") not in index or not kind:
                skipped += 1
                continue
            shape, key = index[target.get("spid")]
            if key not in lines:
                lines[key] = list(_paragraphs(shape))
                boxes[key] = _bounds(shape, size)
            rg = target.find(".//{*}pRg")
            first, last = (
                (int(rg.get("st")), int(rg.get("end")) + 1) if rg is not None else (0, len(lines[key]))
            )
            action = kind, key, first, last
            if action in unique:
                continue
            unique.add(action)
            label = "\n".join(line for line in lines[key][first:last] if line).strip()
            event = dict(action=kind, shape=key, box=boxes[key], text=label)
            if ranges and rg is not None:
                event["paragraphs"] = (first, last)
            changes.append(event)
        if changes:
            steps.append(changes)
    return dict(frames=steps, skipped=skipped) if steps else None


def _xml(z, name):
    # Only read the named XML member in memory. Never follow links outside the archive.
    content = z.read(name)
    if b"<!DOCTYPE" in content or b"<!ENTITY" in content:
        raise ValueError("不支持含文档类型声明的课件 XML。")
    return ET.fromstring(content)


def _order(z):
    deck = _xml(z, "ppt/presentation.xml")
    rels = _xml(z, "ppt/_rels/presentation.xml.rels")
    targets = {
        r.get("Id"): r.get("Target", "")
        for r in rels
        if r.get("TargetMode") != "External" and r.get("Type", "").endswith("/slide")
    }
    sz = deck.find("{*}sldSz")
    size = tuple(int(sz.get(k)) for k in ("cx", "cy")) if sz is not None else ()
    if len(size) != 2 or min(size) <= 0:
        raise ValueError("无页面尺寸。")
    order = []
    for ref in deck.findall("{*}sldIdLst/{*}sldId"):
        key = next((v for k, v in ref.attrib.items() if k.endswith("}id")), None)
        name = posixpath.normpath(posixpath.join("ppt", targets.get(key, ""))).lstrip("/")
        if not name.startswith("ppt/slides/") or not name.endswith(".xml"):
            raise ValueError("无法确认幻灯片顺序。")
        order.append(name)
    return size, order


def read(path: Path, count: int):
    if not path.is_file():
        return {}
    try:
        with ZipFile(path) as z:
            size, order = _order(z)
            if len(order) != count:
                return {}
            result = {}
            for n, name in enumerate(order, 1):
                if b"timing" not in (content := z.read(name)):
                    continue
                if b"<!DOCTYPE" in content or b"<!ENTITY" in content:
                    continue
                try:
                    item = transcript(ET.fromstring(content), size)
                except (ET.ParseError, RecursionError, ValueError, TypeError, OverflowError):
                    continue
                if item:
                    result[n] = item
            return result
    except (OSError, ET.ParseError, KeyError, BadZipFile, RuntimeError, TypeError, ValueError):
        # Unsupported animation data must never replace or block the original document.
        return {}
