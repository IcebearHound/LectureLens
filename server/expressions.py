"""Recover notation, table structure and connectors lost in the PDF glyph layer.

Only native Office equations with a text anchor on the corresponding rendered
page are eligible. Never replace the PDF text, or concatenate individual
objects into a new equation: several may be successive states of a build.
"""

from collections import Counter
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile, BadZipFile

from .atlas_steps import _bounds, _math, _name, _order, _xml
from .render import normalize, strip_private, tidy
from . import diagrams, table_rules

_SYMBOL = re.compile(r"[|→⇒⇔=<>∈∉∑∏∪∩⊂⊆∧∨∅+*^÷/≠≤≥()\[\]{}×−∣↦̅]|[_₀-₉⁰¹²³⁴-⁹].*[,\-;]")
_TRUE = frozenset(("1", "on", "true"))
_ALNUM = re.compile(r"[^A-Za-z0-9\u0370-\u03ff\u3400-\u9fff]+")


def _anchor(s):
    return _ALNUM.sub("", normalize(s))


def _nodes(node, kinds):
    if _name(node) in {"extLst", "Fallback", "notes", "cNvPr"}:
        return
    if _name(node) in kinds:
        yield node
        return
    for child in node:
        yield from _nodes(child, kinds)


def _visible(tree, size):
    for shape in tree:
        if _name(shape) in {"nvGrpSpPr", "grpSpPr", "extLst"}:
            continue
        if any(h.get("hidden") in _TRUE for h in shape.findall(".//{*}cNvPr")):
            continue
        box = _bounds(shape, size)
        if box:
            yield shape, box


def visible_math(tree, size, text):
    body = _anchor(text)
    seen = set()
    if not body:
        return
    for shape, box in _visible(tree, size):
        if box[0] >= box[2] or box[1] >= box[3]:
            continue
        for node in _nodes(shape, {"oMath"}):
            raw = _math(node).strip()
            if not raw or strip_private(raw).strip() != raw:
                continue
            # A superscript star in a regular expression denotes closure.
            # Keeping the '*' itself makes this pasteable into the workbench.
            line = re.sub(r"[^\S\n]{3,}(?=[A-Z]′?\s*→)", "\n", raw)
            line = re.sub(r"[^\S\n]+", " ", line).replace("^*", "*")
            key = re.sub(r"\s+", "", line)
            if key in seen or not _SYMBOL.search(key) or len(key) < 3:
                continue
            anchor = _anchor(line)
            if len(anchor) < 2 or anchor not in body:
                continue
            if anchor.isnumeric() and not re.search(r"[=<>+*$∪∩⋃⋂×÷]", key):
                continue
            seen.add(key)
            yield line


def _paragraph(p):
    """Keep CJK punctuation in prose. Only interpret scripts inside Office math."""

    def span(node):
        tag = _name(node)
        if tag in {"Fallback", "extLst", "fld"} or tag.endswith("Pr"):
            return ""
        if tag == "t":
            return node.text or ""
        if tag == "br":
            return "\n"
        if tag == "oMath":
            return _math(node).replace("^*", "*")
        return "".join(span(child) for child in node)

    return span(p).strip()


def _flat(line):
    return "".join(normalize(line).split()).replace("⁎", "*")


_DECORATIONS = str.maketrans("", "", "_^{}()")
# Some embedded math fonts map three symbols to unrelated code points in
# the PDF. Use these as lookup keys *only* when the complete text agrees
# with a unique native Office equation. Never change the displayed PDF.
_MATH_CMAP = str.maketrans({"\u059c": "⇒", "\u0681": "⋂", "\u0682": "⋃"})
_OPEN = re.compile(r"(?:[:：]|以下.{1,12}条件要同时满足|有下述.{1,15})$")
_NUMBER = re.compile(r"^[①-⑳]\s*")


def _anchor_text(text):
    """Scripts often become ordinary letters. Group delimiters can disappear."""
    return _flat(text).translate(_DECORATIONS)


def _consistent(raw, value):
    """Only permit paired delimiters and level markers that the PDF dropped."""
    if re.search(r"[₀-₉⁰¹²³⁴-⁹⁺⁎]", raw) and "".join(raw.split()) != "".join(value.split()):
        return False
    raw, value = _flat(raw), _flat(value)
    if raw == value:
        return True
    # Literal ^ can be an infix operator. In that case all script/operator
    # markers must match; only balanced grouping may have been lost.
    literal = any(c in raw for c in "_^")
    i, missing = 0, []
    for c in value:
        if not literal and c in "_^":
            continue
        if i < len(raw) and raw[i] == c:
            i += 1
        elif c in "({":
            missing.append(")" if c == "(" else "}")
        elif not missing or c != missing.pop():
            return False
    return not missing and i == len(raw)


def grouped_lines(page):
    """Restore lost brackets in existing snapshots using unique, visible Office math."""
    lines = reading(page).splitlines()
    candidates = {}
    for value in page.get("formulas", ()):
        if "(" in value and "\n" not in value and strip_private(value) == value:
            candidates.setdefault(_anchor_text(value), set()).add(value)
    if not candidates:
        return lines
    counts = Counter(map(_anchor_text, lines))
    for i, line in enumerate(lines):
        key = _anchor_text(line)
        options = candidates.get(key, ())
        if len(key) < 4 or len(options) != 1 or counts[key] != 1:
            continue
        value = next(iter(options))
        if _flat(line) != _flat(value) and _consistent(line, value):
            lines[i] = value
    return lines


def _outlines(shape):
    """A lead-in may depend on a nested list, never on a neighbouring box."""
    for block in _nodes(shape, {"txBody"}):
        rows = []
        for p in block.findall("{*}p"):
            props = p.find("{*}pPr")
            level = int(props.get("lvl", 0)) if props is not None else 0
            value = _paragraph(p)
            if value:
                rows.append((level, value, p.find(".//{*}oMath") is not None))
        for i, (level, value, math) in enumerate(rows):
            children = []
            if _OPEN.search(value):
                j = i + 1
                while j < len(rows) and rows[j][0] > level:
                    children.append(tidy(rows[j][1]))
                    j += 1
            yield value, tuple(children), math


def passages(tree, size, text):
    """Join physical PDF lines only when a whole visible text paragraph agrees.

    Match complete lines, not a phrase inside an example. Never fuse separate
    shapes or OCR. Ambiguous animations, alternate signs, cropped paragraphs
    and overlapping readings stay in the unmodified source layer.
    """
    lines = text.splitlines()
    if not lines:
        return []
    candidates = {}
    for shape, box in _visible(tree, size):
        if box[0] >= box[2] or box[1] >= box[3]:
            continue
        for value, children, math in _outlines(shape):
            if not 4 <= len(value) <= 900 or "\n" in value or value != strip_private(value):
                continue
            value = tidy(value)
            if strip_private(normalize(value)) != normalize(value):
                continue
            key = _anchor_text(value)
            if len(key) >= 4:
                candidates.setdefault(key, set()).add((value, children, math))
    if not candidates:
        return []
    # The page can contain many tiny labels. Use character offsets rather
    # than a quadratic search over all contiguous line combinations.
    boundaries, pieces, offset = {0: 0}, [], 0
    for i, line in enumerate(lines, 1):
        piece = _anchor_text(_NUMBER.sub("", line).translate(_MATH_CMAP))
        if not piece:
            # A standalone brace must not be silently skipped.
            piece = "\0"
        pieces.append(piece)
        offset += len(piece)
        boundaries[offset] = i
    body = "".join(pieces)
    hits = []
    for key, values in candidates.items():
        if len(values) != 1:
            continue
        start = body.find(key)
        end = start + len(key)
        if start not in boundaries or end not in boundaries or body.find(key, start + 1) != -1:
            continue
        lo, hi = boundaries[start], boundaries[end]
        raw = "".join(lines[lo:hi])
        value, children, math = next(iter(values))
        if number := _NUMBER.match(raw):
            value = number[0] + _NUMBER.sub("", value)
        if math:
            raw = raw.translate(_MATH_CMAP)
        if (not math and _flat(raw) != _flat(value)) or not _consistent(raw, value):
            continue
        hits.append((lo, hi, value, children))
    aligned = {x[0]: x for x in hits if not any(y != x and x[0] < y[1] and y[0] < x[1] for y in hits)}
    result = []
    for lo, hi, value, children in sorted(aligned.values()):
        stop = hi
        for child in children:
            following = aligned.get(stop)
            if not following or _NUMBER.sub("", following[2]) != _NUMBER.sub("", child):
                stop = hi
                break
            stop = following[1]
        # A change of italic font alone is not a restored reading.
        if (
            stop > hi
            or hi - lo > 1
            or _flat(value) != _flat(lines[lo])
            or (value != lines[lo] and re.search(r"[_^₀-₉⁰¹²³⁴-⁹⁺⁎]", value))
        ):
            result.append([lo, hi, value, stop])
    return result


def reading(page):
    if not page.get("passages"):
        return page["text"]
    lines = page["text"].splitlines()
    for start, end, value, _ in reversed(page["passages"]):
        lines[start:end] = [value]
    return "\n".join(lines)


def extensions(page):
    """Return verified bullet continuations, keyed by lead-in."""
    if not any(stop > end for _, end, _, stop in page.get("passages", ())):
        return {}
    ranges = {lo: (hi, s) for lo, hi, s, _ in page["passages"]}
    lines = page["text"].splitlines()
    result = {}
    for _, end, value, stop in page["passages"]:
        if stop == end:
            continue
        bits = [value]
        while end < stop:
            end, child = ranges.get(end, (end + 1, lines[end]))
            bits.append(child)
        full = " ".join(bits)
        if len(full) <= 260:
            result[value] = full
    return result


def _table(node):
    """Accept a rectangular lookup table, not a blank grid or columns of prose.

    Never infer a missing cell from a nearby, possibly animated, text box.
    Two-level column headers and vertically merged row labels can be flattened
    without guessing. Other merged layouts should be read in the original.
    """
    rows = [tr.findall("{*}tc") for tr in node.findall("{*}tr")]
    if len(rows) < 2 or len(rows[0]) < 2 or any(len(r) != len(rows[0]) for r in rows):
        return
    grid = []
    tiered = False
    for i, row in enumerate(rows):
        values = []
        for j, cell in enumerate(row):
            raw = "\n".join(filter(None, (_math(p).strip() for p in _nodes(cell, {"p"}))))
            if raw != strip_private(raw) or cell.find(".//{*}blip") is not None:
                return
            if cell.get("vMerge") in _TRUE:
                if j or not i or raw:
                    return
                raw = grid[-1][0]
            if cell.get("hMerge") in _TRUE:
                if i or j < 2 or raw:
                    return
                raw = values[-1]
                tiered = True
            values.append(raw)
        grid.append(values)
    if tiered:
        if len(grid) < 3 or grid[0][0] != grid[1][0] or not all(grid[1][1:]):
            return
        labels = [" / ".join(filter(None, pair)) for pair in zip(grid[0][1:], grid[1][1:])]
        grid = [[grid[0][0], *labels], *grid[2:]]
    headers = grid[0][1:]
    if not all(headers) or len(set(headers)) != len(headers) or not all(row[0] for row in grid[1:]):
        return
    # A series of numbered instructions in the first row is not a header.
    if all(re.match(r"^\(\d+\)\s*\S", h) for h in grid[0]):
        return
    if sum(bool(cell) for row in grid[1:] for cell in row[1:]) >= 2:
        return grid


def _placement(box):
    x, y, r, b = box
    horizontal = "左" if x + r < 7800 else "右" if x + r > 12200 else ""
    vertical = "上" if y + b < 7800 else "下" if y + b > 12200 else ""
    return horizontal + vertical + "方" if horizontal or vertical else "中部"


def structures(tree, size):
    tables, connectors = [], 0
    for shape, box in _visible(tree, size):
        for node in _nodes(shape, {"cxnSp", "tbl"}):
            if _name(node) == "cxnSp":
                # A plain underline is also a cxnSp. Count only arrows and
                # lines with actual attachment points, once per shape.
                if any(
                    e.get("id") or e.get("type", "none") != "none"
                    for e in _nodes(node, {"stCxn", "endCxn", "headEnd", "tailEnd"})
                ):
                    connectors += 1
            elif box[0] < box[2] and box[1] < box[3]:
                rows = _table(node)
                if rows and (box, rows) not in tables:
                    tables.append((box, rows))
    # Z-order is not reading order (e.g. the final DFA can precede
    # the intermediate representation in the XML). Label the actual region.
    tables.sort(key=lambda item: (item[0][1], item[0][0]))
    return [(_placement(box), grid) for box, grid in tables], connectors


def _slides(path, count):
    """Index the slide body in presentation order; do not read notes, links or macros."""
    if path.suffix.lower() != ".pptx" or not path.is_file():
        return
    try:
        with ZipFile(path) as z:
            size, order = _order(z)
            if len(order) != count:
                return
            for name in order:
                yield z, name, size
    except (OSError, ET.ParseError, KeyError, BadZipFile, RuntimeError, TypeError, ValueError):
        # Unsupported equations do not prevent the regular importer from
        # retaining the page image, native glyphs and optional OCR.
        return


FIELDS = ("formulas", "tables", "tablePlaces", "connectors", "precedence", "passages", "diagram")


def _augment(page, slide):
    z, name, size = slide
    root = _xml(z, name)
    tree = root.find(".//{*}spTree")
    if tree is None:
        return
    if entries := list(visible_math(tree, size, page["text"])):
        page["formulas"] = entries
    tables, connectors = structures(tree, size)
    if tables:
        page["tables"] = [rows for _, rows in tables]
        page["tablePlaces"] = [location for location, _ in tables]
    if connectors:
        page["connectors"] = connectors
    if blocks := passages(tree, size, page["text"]):
        page["passages"] = blocks
    if connectors and (diagram := diagrams.extract(root, size, page["text"])):
        page["diagram"] = diagram


def prepare(path, pages, count, records):
    """Stream glyphs once during discovery, retaining only small slide structures."""
    slides = _slides(path, count)
    try:
        for page in pages:
            slide = next(slides, None)
            if not page["outline"] and slide:
                try:
                    _augment(page, slide)
                except (
                    OSError,
                    ET.ParseError,
                    BadZipFile,
                    RuntimeError,
                    KeyError,
                    ValueError,
                    TypeError,
                    OverflowError,
                ):
                    pass
            if records is not pages:
                records.append({k: page[k] for k in ("n", *FIELDS) if k in page})
            yield page
    finally:
        slides.close()
    table_rules.analyze(records)


def attach(path, pages):
    for _ in prepare(path, pages, len(pages), pages):
        pass
