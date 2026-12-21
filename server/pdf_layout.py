"""Keep spatial mathematics in PDF order instead of guessing lost glyphs.

Coordinates reference the existing PDF, not another rendered copy. Text and
translation ranges are separate: one native block can become many sentences.
Neither the search index nor saved translation text is rewritten.
"""

from functools import lru_cache
import gzip
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from threading import RLock

import pymupdf as pdf

from .render import CONTACT, PDF_LOCK, strip_private, tidy

VERSION = 13
FLAGS = pdf.TEXTFLAGS_TEXT & ~pdf.TEXT_PRESERVE_LIGATURES
_LOCK = RLock()
_MATH_FONT = re.compile(
    r"(?:CMMI|CMSY|CMEX|MSAM|MSBM|CMMIB|[LM]MSY|[LM]MEX|[LM]MMI|STIX|Math|Symbol|MTExtra|Euclid|MTMI|MTSY|CMSSI\d)",
    re.I,
)
_SPECIAL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd\ue000-\uf8ff✓↵✏⁇]")
_OPERATOR = re.compile(r"[=+−×÷≤≠≥≈→←∂∫ℝℤ∀∃∇∑∏√∈∼∝∞⇒⊆∧∨∪∩⊕⊗^_]")
_FUNCTION = re.compile(
    r"(?i)\b(?:count|arg(?:max|min)?|log|ln|exp|sign|sin|cos|tan|tanh|max|min|lim|inf|sup|rank|diag|tr|det|dom|relint|var|cov|pr|prob|vec|dim|mod|ker|erf|sinh|cosh|trace|softmax|relu|s\.t)\b"
)
_WORD = re.compile(r"[a-zA-Z]{3,}|[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]|[а-яА-Я]{3,}")
_TEX = re.compile(r"\$\$|\\(?:begin\b|frac\b|sqrt\b|left\b|[([])|\x60[^\x60]*\x60|(?<!\\)\$[^\n$]+\$")
_TAG = re.compile(r"^\(\d+(?:[.:-]\d+)*[a-z]?\)$")
_SYMBOL_FONT = re.compile(r"CMSY|MSBM|CMEX|LMSY|MTSY|Symbol", re.I)
_EXTENSION = re.compile(r"CMEX|LMEX|STIXSize", re.I)
_ROMAN = re.compile(r"^(?:[A-Z]{6}\+)?CM(?:R|TI|BX|SL|SS|BXTI)\d+$", re.I)
_LIGATURE = re.compile(r"[a-zA-Z]+[↵✏][a-zA-Z]+")


def _repairs(blocks):
    # Some old Computer Modern text PDFs omit ToUnicode. OT1 ff/ffl
    # then appear as a return arrow/pencil. Only repair embedded letters
    # in the Roman family; the math fonts reuse these codepoints for variables.
    for block in blocks:
        for s in _spans(block):
            if _ROMAN.fullmatch(s["font"]):
                for word in _LIGATURE.findall(s["text"]):
                    yield word, word.replace("↵", "ff").replace("✏", "ffl")


def corrected(text, rules):
    for before, after in rules:
        text = text.replace(before, after)
    return text


def _box(rect, page, em):
    """Ten-thousandths in displayed (rotated) coordinates, plus natural width in em."""
    box = rect * page.rotation_matrix & page.rect
    w, h = page.rect.width, page.rect.height
    if not box.is_valid or box.is_empty or not w or not h or em <= 0:
        return None
    x, y, r, b = (round(a * 10000 / m) for a, m in zip(box, (w, h, w, h)))
    if r <= x or b <= y:
        return None
    return [x, y, r, b, round(box.width / em, 2)]


def _spans(block):
    return [s for line in block["lines"] for s in line["spans"] if s["text"].strip()]


def _word(s):
    return _WORD.search(_FUNCTION.sub("", s))


def _native_rows(page, blocks):
    # Mirror render.extract's line filters, without constructing every glyph's
    # bounding box a second time or loading a whole book's character index.
    lines = [[] for _ in blocks]
    for i, block in enumerate(blocks):
        for line in block["lines"]:
            spans = line["spans"]
            text = tidy("".join(s["text"] for s in spans))
            if not text or CONTACT.search(text):
                continue
            y = (pdf.Rect(line["bbox"]) * page.rotation_matrix).y0 / page.rect.height
            if y > 0.89 and len(text) < 6 and text.isdigit():
                continue
            if (
                y < 0.065
                and all(s["color"] == 0xFFFFFF for s in spans)
                and re.match(r"^(第.{1,5}章|\d+\.\d+)", text)
            ):
                continue
            if strip_private(text):
                lines[i].append(text)
    return lines


def _beside_operator(left, right):
    """An inline large delimiter or operator can sit one font ascent above the baseline."""
    a, b = left[-1], right[0]
    if not (_EXTENSION.search(a["font"]) or _EXTENSION.search(b["font"])):
        return False
    if not a["text"].rstrip().endswith((":", "：")) and not any(_MATH_FONT.search(s["font"]) for s in left):
        return False
    if not any(_word(s["text"]) and not _call_head(left, i) for i, s in enumerate(left)):
        return False
    if _word(b["text"]) and not _call_head(right, 0):
        return False
    em = max(s["size"] for s in left)
    gap = b["bbox"][0] - a["bbox"][2]
    baseline = max(left, key=lambda s: s["size"])["origin"][1]
    center = (b["bbox"][1] + b["bbox"][3]) / 2
    return -0.2 * em <= gap <= 0.48 * em and abs(center - (baseline - em * 0.3)) <= em * 0.55


def _stacked(before, after):
    """TeX puts a superscript and subscript in the same horizontal slot.

    MuPDF can start a new line or block between them. Do not join ordinary
    wraps, two list items, or neighbouring columns that share a baseline.
    """
    if tuple(before["dir"]) != (1, 0) or tuple(after["dir"]) != (1, 0):
        return
    left = [s for s in before["spans"] if s["text"].strip()]
    right = [s for s in after["spans"] if s["text"].strip()]
    if not left or not right:
        return
    a, b = left[-1], right[0]
    # Once the numerator and denominator have been reunited, a large
    # operator can still be detached from them and from its own limits.
    if _beside_operator(left, right):
        return a["text"].strip(), b["text"].strip()
    size = max(a["size"], b["size"])
    x, y = a["origin"]
    u, v = b["origin"]
    if (
        size > 0
        and abs(x - u) < 0.3 * size
        and 0.46 * size <= v - y <= 1.48 * size
        and size <= 0.88 * max(s["size"] for s in left + right)
        and any(_MATH_FONT.search(s["font"]) for s in left + right)
        and any(_word(s["text"]) for s in left + right)
    ):
        return a["text"].strip(), b["text"].strip()


def _join_scripts(blocks, groups):
    """Project broken inline scripts onto visual lines. Keep native offsets
    so the same projection can be applied to an older saved translation.
    """
    out, rows, joins = [], [], []
    pos = 0
    for block, group in zip(blocks, groups, strict=True):
        # Each boundary is located both by geometry and in the actual text.
        # No match (e.g. filtered personal data) -> keep the original split.
        first = pos
        pos += len(group)
        for i, line in enumerate(block["lines"]):
            last = out[-1]["lines"][-1] if out else None
            pair = _stacked(last, line) if last else None
            if pair:
                tail, head = pair
                parts = rows[-1]
                if not i:
                    k = len(parts) if parts and group else 0
                    seq = parts + group
                else:
                    seq = parts
                    k = next(
                        (
                            j
                            for j in range(1, len(seq))
                            if seq[j - 1].endswith(tail) and seq[j].startswith(head)
                        ),
                        0,
                    )
                if (
                    k
                    and seq[k - 1].endswith(tail)
                    and seq[k].startswith(head)
                    and not CONTACT.search(seq[k - 1] + seq[k])
                ):
                    joins.append(first if not i else pos - len(seq) + k)
                    rows[-1] = seq[: k - 1] + [seq[k - 1] + seq[k]] + seq[k + 1 :]
                    last["spans"] = last["spans"] + line["spans"]
                    last["bbox"] = tuple(pdf.Rect(last["bbox"]) | pdf.Rect(line["bbox"]))
                    out[-1]["bbox"] = tuple(pdf.Rect(out[-1]["bbox"]) | pdf.Rect(block["bbox"]))
                    continue
            if not i:
                out.append(dict(block, lines=[]))
                rows.append(group)
            out[-1]["lines"].append(dict(line))
    return out, rows, joins


def _call_head(spans, i):
    """A roman function name may end just before an italic argument or a lowered index."""
    head = spans[i]
    if not re.fullmatch(r"\s*(?:[=(\[+−-]\s*)?[A-Za-z][A-Za-z0-9_]{1,15}\(?", head["text"]):
        return False
    following = spans[i + 1 : i + 12]
    if not following or not any(_MATH_FONT.search(s["font"]) for s in following[:2]):
        return False
    arg = following[0]
    if arg["bbox"][0] - head["bbox"][2] > head["size"] * 0.2:
        return False
    tail = "".join(s["text"] for s in following)
    if ")" not in tail:
        return False
    if head["text"].endswith("(") or tail.startswith("("):
        return True
    return arg["size"] < head["size"] * 0.91 and bool(re.match(r"\w{1,4}\s?\(", tail))


def _trim_neighbors(rect, base, em, ink):
    """Stop tightly spaced formulas at the next line's actual ink.

    Extension font boxes can extend a full line below a sum. MuPDF's
    fill-text bounds include a point of padding; leave a small safety
    margin. Only use broad, full-height runs, never a script as a boundary.
    """
    for line in ink:
        if line.x1 <= rect.x0 or line.x0 >= rect.x1 or line.width < em * 2.5 or line.height < em * 0.86:
            continue
        if base + 0.1 * em < line.y0 < rect.y1:
            rect.y1 = min(rect.y1, line.y0 + 0.8)
        elif rect.y0 < line.y1 < base - 0.63 * em:
            rect.y0 = max(rect.y0, line.y1 - 0.8)
    return rect


def _inline(block, page, ink=()):
    """Use the real glyphs for offset runs and math fonts with broken Unicode."""
    for line in block["lines"]:
        if tuple(line["dir"]) != (1.0, 0.0):
            continue
        spans = line["spans"]
        # Preserve the name in the PDF crop *and* in the translation mask.
        # Otherwise the translator can turn just the roman part into prose.
        math_line = any(_MATH_FONT.search(s["font"]) for s in spans)
        heads = {i for i in range(len(spans) - 1) if _call_head(spans, i)} if math_line else set()
        words = [s for i, s in enumerate(spans) if i not in heads and _word(s["text"])]
        if not words and not math_line:
            continue
        normal = max(words, key=lambda s: len(s["text"])) if words else max(spans, key=lambda s: s["size"])
        size, base = normal["size"], normal["origin"][1]
        if size < 2:
            continue
        run = []
        for i, s in enumerate([*spans, None]):
            if i in heads or (
                s
                and not _word(s["text"])
                and not _TEX.search(s["text"])
                and not re.search(r"(?i)\b(?:i\.e|e\.g)\.", s["text"])
                and (
                    _MATH_FONT.search(s["font"])
                    or not re.search(r"[A-Za-z]{2,}", _FUNCTION.sub("", s["text"]))
                )
            ):
                run.append(s)
                continue
            if not run:
                continue
            has_call = any(j in heads for j in range(i - len(run), i))
            chunks, run = run, []
            while chunks and not chunks[0]["text"].strip(" \t,.:;"):
                chunks.pop(0)
            while chunks and not chunks[-1]["text"].strip(" \t,.:;"):
                chunks.pop()
            if not chunks:
                continue
            label = tidy("".join(g["text"] for g in chunks))
            script = any(
                g["text"].strip() and g["size"] < size * 0.91 and abs(g["origin"][1] - base) > size * 0.09
                for g in chunks
            )
            math_font = any(_MATH_FONT.search(g["font"]) for g in chunks)
            if not label or not (
                (has_call and ")" in label)
                or (script and (math_font or _OPERATOR.search(label) or re.search(r"[A-Za-zΑ-ω]\d", label)))
                or (math_font and _SPECIAL.search(label))
                or any(_SYMBOL_FONT.search(g["font"]) and re.search("[a-zA-Z0-9]", g["text"]) for g in chunks)
                or (not words and math_font and _OPERATOR.search(label))
            ):
                continue
            rect = pdf.Rect()
            for g in chunks:
                if not g["text"].strip():
                    continue
                # Symbol fonts give even a minus sign a full extension
                # descender. Restrict each glyph against its own baseline,
                # not the prose baseline (which would chop off scripts).
                glyph = pdf.Rect(g["bbox"])
                if _EXTENSION.search(g["font"]) and words:
                    glyph.y1 = min(glyph.y1, base + size * 0.38)
                elif not _EXTENSION.search(g["font"]):
                    glyph.y1 = min(glyph.y1, g["origin"][1] + g["size"] * 0.29)
                rect |= glyph
            if chunks[0]["text"][0].isspace():
                rect.x0 += size * 0.12
            if chunks[-1]["text"][-1].isspace():
                rect.x1 -= size * 0.12
            # Bound padding by adjacent prose; a clipped variable must not
            # contain the first letter of a neighbouring word.
            if label.endswith((",", ".", ";")):
                # English sentence punctuation may be translated to Chinese.
                # Keep it outside both the clipped expression and its mask.
                label = label[:-1].rstrip()
                rect.x1 -= size * 0.25
            pad = size * 0.05
            padded = rect + (-pad, -pad, pad, pad)
            box = _box(_trim_neighbors(padded, base, size, ink) if words else padded, page, size)
            if box and 0 < box[4] < 70:
                yield [label, box]


def _display_boundary(blocks, groups):
    """Separate an operator from the end of an introductory paragraph.

    In some TeX PDFs the top half of a large sum or matrix starts in the
    previous text block. Split only at a matching line *and* text boundary,
    so existing translation offsets and raw line numbers stay valid.
    """
    out, rows = [], []
    for block, group in zip(blocks, groups, strict=True):
        lines = block["lines"]
        cut = len(lines)
        if len(lines) > 1 and len(group) > 1:
            for i in range(len(lines) - 1, 0, -1):
                spans = lines[i]["spans"]
                text = "".join(s["text"] for s in spans).strip()
                if not text or _word(text):
                    break
                if any(_EXTENSION.search(s["font"]) for s in spans):
                    cut = i
            # A small upper limit may occupy the preceding line of its own.
            if 1 < cut < len(lines):
                top = pdf.Rect(lines[cut - 1]["bbox"])
                op = pdf.Rect(lines[cut]["bbox"])
                if top.height < op.height and op.x0 <= (top.x0 + top.x1) / 2 <= op.x1:
                    cut -= 1
        count = len(lines) - cut
        if (
            0 < count < len(group)
            and _word(" ".join(group[:-count]))
            and group[-count:] == ["".join(s["text"] for s in line["spans"]).strip() for line in lines[cut:]]
        ):
            for part, labels in ((lines[:cut], group[:-count]), (lines[cut:], group[-count:])):
                rect = pdf.Rect(part[0]["bbox"])
                for line in part[1:]:
                    rect |= pdf.Rect(line["bbox"])
                out.append(dict(block, lines=part, bbox=tuple(rect)))
                rows.append(labels)
        else:
            out.append(block)
            rows.append(group)
    return out, rows


def _regions(blocks, bounds):
    """Group neighbouring display fragments. Prose is a hard boundary."""
    entries = []
    for block_index, block in enumerate(blocks):
        ss = _spans(block)
        # Do not strip bullets here: in extension fonts a diamond can be
        # the closing half of a large parenthesis. Even when its text gets
        # suppressed, its width belongs to the preceding display.
        label = " ".join("".join(s["text"] for s in line["spans"]).strip() for line in block["lines"])
        size = max((s["size"] for s in ss), default=1.0)
        rect = pdf.Rect(block["bbox"])
        footer = bool(
            (
                rect.y0 > bounds.height * 0.89
                or block_index == len(blocks) - 1
                and rect.y0 > bounds.height * 0.85
                and abs((rect.x0 + rect.x1) / 2 - bounds.width / 2) < bounds.width * 0.04
            )
            and re.fullmatch(r"\s*\d{1,5}\s*", label)
            or rect.y0 > bounds.height * 0.95
            and size < bounds.height * 0.028
            and re.search(r"\d+\s*/\s*\d+\s*$", label)
        )
        math = any(_MATH_FONT.search(s["font"]) for s in ss)
        # A summation in an extension font can be encoded as plain 'X'.
        signal = bool(
            _OPERATOR.search(label) or _SPECIAL.search(label) or any(_EXTENSION.search(s["font"]) for s in ss)
        )
        # A fraction or large operator can share its first block with a
        # short connective (e.g. "and" on the preceding line).
        content = (
            re.sub(r"(?i)\b(and|or|where|with|so|if)\b", "", label)
            if math and len(block["lines"]) > 1 and signal
            else label
        )
        # Adjacent variable names in different script sizes may look like
        # a single English word in the joined string, e.g. x with indices.
        prose = bool(_word(content))
        if prose and math and (signal or any(s["size"] < size * 0.91 for s in ss)):
            # Products and indexed symbols need no operator at all. Read
            # the spans: 'K' with subscript 'ij' is not the word 'Kij'.
            # A run of matrix letters or an italic constant can share the
            # same span, but a neighbouring prose word must still stop us.
            prose = any(
                _word(s["text"])
                and not (
                    _MATH_FONT.search(s["font"]) and re.fullmatch(r"(?:[A-Z]{3,}|const)", s["text"].strip())
                )
                for s in ss
            )
        candidate = bool(ss and label.strip() and not prose and not _TEX.search(label) and not footer)
        entries.append((rect, size, candidate, math, signal, footer, label))
    i = 0
    while i < len(entries):
        rect, size, candidate, math, signal, footer, text = entries[i]
        if footer:
            yield i, i + 1, None, size
        if not candidate:
            i += 1
            continue
        rect = pdf.Rect(rect)
        j = i + 1
        while j < len(entries):
            other, em, ok, font, operator, _, label = entries[j]
            if not ok:
                break
            gap = max(other.y0 - rect.y1, rect.y0 - other.y1)
            if gap > (1.7 if operator and (signal or math) else 1.05) * max(em, size):
                break
            if gap > 0.45 * max(em, size) and not (font or math or operator or signal):
                break
            # A distant page number or axis mark is not a continuation.
            if (
                not (font or operator or _TAG.fullmatch(label))
                and max(other.x0 - rect.x1, rect.x0 - other.x1) > 9 * size
            ):
                break
            rect |= other
            math |= font
            signal |= operator
            size = max(size, em)
            text += " " + label
            j += 1
        if (math or signal) and len(text.strip()) > 1 and (math or j - i > 1 or _OPERATOR.search(text)):
            pad = size * 0.19
            rect += (-pad, -pad, pad, pad)
            # Extensible brackets have deliberately oversized font boxes.
            # Clip them in the whitespace before the next prose line.
            for k, (other, _, plain, _, _, _, _) in enumerate(entries):
                if i <= k < j or plain or other.x0 >= rect.x1 or other.x1 <= rect.x0:
                    continue
                if other.y1 > rect.y0 and other.y1 <= rect.y0 + 1.25 * size and k < i:
                    rect.y0 = other.y1
                if other.y0 < rect.y1 and other.y0 >= rect.y1 - 1.25 * size and k >= j:
                    rect.y1 = other.y0
            if rect.width > size * 0.5 and rect.height > size * 0.55:
                yield i, j, rect, size
        i = j


def _locate(block, page, group, ink):
    # Repeated symbols can belong to different sentences. Advance in
    # the original sequence rather than replacing every matching letter.
    row, at = 0, 0
    for label, box in _inline(block, page, ink):
        for j in range(row, len(group)):
            start = group[j].find(label, at if j == row else 0)
            if start >= 0:
                yield j, label, box
                row, at = j, start + len(label)
                break


def analyze(page, blocks, paragraphs):
    """Index coordinates by line and by the exact block-to-paragraph split."""
    raw, translated, inline = [], [], []
    bounds = page.rect * page.derotation_matrix
    blocks, paragraphs, joins = _join_scripts(blocks, paragraphs)
    blocks, paragraphs = _display_boundary(blocks, paragraphs)
    positions = [0]
    for group in paragraphs:
        positions.append(positions[-1] + len(group))
    regions = list(_regions(blocks, bounds))
    # The original reader uses flags=0 (replacement characters), whereas
    # translation uses CIDs. Those flags can split a single matrix into a
    # different number of blocks. Index each representation independently.
    raw_blocks = (
        [b for b in page.get_text("dict", flags=0)["blocks"] if b["type"] == 0]
        if regions or any(_MATH_FONT.search(s["font"]) for b in blocks for s in _spans(b))
        else []
    )
    raw_blocks, groups, raw_joins = _join_scripts(raw_blocks, _native_rows(page, raw_blocks))
    raw_blocks, groups = _display_boundary(raw_blocks, groups)
    offsets = [0]
    for group in groups:
        offsets.append(offsets[-1] + len(group))
    raw_inline = []
    ink = []
    if isinstance(page, pdf.Page) and any(_EXTENSION.search(s["font"]) for b in blocks for s in _spans(b)):
        ink = [pdf.Rect(box) for kind, box in page.get_bboxlog() if kind == "fill-text"]
    covered_raw = set()
    for i, j, rect, em in _regions(raw_blocks, bounds):
        box = _box(rect, page, em) if rect is not None else None
        if rect is not None and not box:
            continue
        lo, hi = offsets[i], offsets[j]
        if hi > lo:
            raw.append([lo, hi, box])
        covered_raw.update(range(i, j))
    for i, block in enumerate(raw_blocks):
        if i not in covered_raw:
            raw_inline.extend(
                [label, box, offsets[i] + row] for row, label, box in _locate(block, page, groups[i], ink)
            )
    covered = set()
    for i, j, rect, em in regions:
        box = _box(rect, page, em) if rect is not None else None
        if rect is not None and not box:
            continue
        a, b = positions[i], positions[j]
        if b > a:
            translated.append([a, b, box])
        covered.update(range(i, j))
    for i, block in enumerate(blocks):
        if i in covered:
            continue
        inline.extend(
            [positions[i] + row, label, box] for row, label, box in _locate(block, page, paragraphs[i], ink)
        )
    repairs = list(dict.fromkeys(_repairs(blocks)))
    if (
        not translated
        and not raw
        and not inline
        and not raw_inline
        and not repairs
        and not joins
        and not raw_joins
    ):
        return {}
    # A previous edition may already have joined only the first half of
    # a formula. Record just the affected sentences for a lossless upgrade.
    joined = []
    if joins:
        labels = [text for group in paragraphs for text in group]
        joined = [[j, labels[j]] for j in sorted({i - k - 1 for k, i in enumerate(joins)})]
    return dict(
        raw=raw,
        rawInline=raw_inline,
        translated=translated,
        inline=inline,
        lines=offsets[-1] + len(raw_joins),
        count=positions[-1],
        repairs=repairs,
        joins=joins,
        joined=joined,
        rawJoins=raw_joins,
    )


def page_layout(page):
    from .translation import _block_text

    blocks = [b for b in page.get_text("dict", flags=FLAGS)["blocks"] if b["type"] == 0]
    return analyze(page, blocks, [_block_text(b) for b in blocks])


def _analyze_document(path):

    with PDF_LOCK:
        doc = pdf.open(path)
    result = {}
    try:
        for n in range(1, len(doc) + 1):
            with PDF_LOCK:
                page = doc[n - 1]
                value = page_layout(page)
            if value:
                result[str(n)] = value
    finally:
        with PDF_LOCK:
            doc.close()
    return result


@lru_cache(maxsize=20)
def _load(path, size, modified, version):
    cache = path.with_name("pdf-layout.json.gz")
    stamp = [size, modified, version]
    if cache.is_file():
        try:
            with gzip.open(cache, "rt", encoding="utf-8") as f:
                data = json.load(f)
            if data["stamp"] == stamp:
                return data["pages"]
        except (OSError, EOFError, KeyError, ValueError, TypeError):
            pass
    pages = _analyze_document(path)
    save_index(path, pages)
    return pages


def save_index(path, pages):
    cache = path.with_name("pdf-layout.json.gz")
    stat = path.stat()
    stamp = [stat.st_size, stat.st_mtime_ns, VERSION]
    try:
        with NamedTemporaryFile(dir=path.parent, prefix="layout-", suffix=".part", delete=False) as temp:
            temp.write(
                gzip.compress(
                    json.dumps(
                        dict(stamp=stamp, pages=pages), ensure_ascii=False, separators=(",", ":")
                    ).encode(),
                    compresslevel=4,
                )
            )
        os.replace(temp.name, cache)
    except OSError:
        if "temp" in locals():
            Path(temp.name).unlink(missing_ok=True)


def for_document(folder):
    path = folder / "document.pdf"
    if not path.is_file():
        return {}
    with _LOCK:
        stat = path.stat()
        return _load(path, stat.st_size, stat.st_mtime_ns, VERSION)


def apply_reading(deck, folder):
    if not deck.get("filename", "").lower().endswith(".pdf"):
        return
    layout = for_document(folder)
    for p in deck["pages"]:
        info = layout.get(str(p["n"]))
        if not info:
            continue
        if len(p["text"].split("\n")) == info["lines"]:
            if info["raw"]:
                p["mathBlocks"] = info["raw"]
            if info["rawJoins"]:
                p["mathJoins"] = info["rawJoins"]
            if info["rawInline"]:
                p["mathRuns"] = info["rawInline"]
        if info.get("repairs"):
            p["ligatures"] = info["repairs"]


def _reflow(native, joins, protect):
    for i in reversed(joins):
        a, b = native[i - 1 : i + 1]
        if not protect and (a.get("zh") or b.get("zh")):
            # Preserve the old translation; do not pretend it was generated
            # from the now complete expression. A targeted repair can redo it.
            a["zh"] = (a.get("zh") or a["en"]) + (b.get("zh") or b["en"])
        a["en"] += b["en"]
        if b["type"] == "text":
            a["type"] = "text"
        if b.get("broken"):
            a["broken"] = True
        if not protect and a["type"] == "text":
            a.update(reflow=True, flag="review")
            a.pop("method", None)
        del native[i]


def _pending_joins(native, info):
    """Only join older fragments if their exact source text still matches."""
    delta = len(native) - info["count"]
    if delta == len(info["joins"]):
        return info["joins"]
    if not 0 < delta < len(info["joins"]):
        return []
    pending = []
    for row, target in info.get("joined", []):
        pos = row + len(pending)
        source = native[pos]["en"]
        while source != target and target.startswith(source) and len(pending) < delta:
            pos += 1
            source += native[pos]["en"]
            pending.append(pos)
        if source != target:
            return []
    return pending if len(pending) == delta else []


def _translated_runs(text, runs):
    """Locate the actual printed formulas after language-dependent reordering.
    Ignore spacing, never spelling, signs or case. Reserve a full expression
    before looking for a short symbol it may contain.
    """
    positions = [i for i, c in enumerate(text) if not c.isspace()]
    compact = "".join(text[i] for i in positions)
    used = set()
    placed = []
    for label, box in sorted(runs, key=lambda r: -len(r[0])):
        key = "".join(label.split())
        if not key:
            continue
        pos = 0
        while (start := compact.find(key, pos)) >= 0:
            end = start + len(key)
            if used.isdisjoint(range(start, end)):
                used.update(range(start, end))
                placed.append((start, [text[positions[start] : positions[end - 1] + 1], box]))
                break
            pos = start + 1
    return [run for _, run in sorted(placed)]


def apply_translations(pages, folder, *, protect=False):
    if not pages:
        return
    layout = for_document(folder)
    for page in pages:
        info = layout.get(str(page["n"]))
        if not info:
            continue
        parts = page["parts"]
        page.pop("mathBlocks", None)
        for part in parts:
            part.pop("mathRuns", None)
            part.pop("zhRuns", None)
        native = [p for p in parts if not p.get("ocr")]
        if info.get("joins") and (pending := _pending_joins(native, info)):
            _reflow(native, pending, protect)
            page["parts"] = native + [p for p in parts if p.get("ocr")]
        if len(native) != info["count"]:
            continue
        for part in native if info.get("repairs") else ():
            fixed = corrected(part["en"], info["repairs"])
            if fixed != part["en"]:
                part["en"] = fixed
                if protect and not _SPECIAL.search(fixed):
                    part.pop("broken", None)
                elif not protect:
                    part["repaired"] = True
                    part.setdefault("flag", "review")
        if info["translated"]:
            page["mathBlocks"] = info["translated"]
            if protect:
                for a, b, _ in info["translated"]:
                    for part in native[a:b]:
                        part["type"] = "keep"
        for k, label, box in info["inline"]:
            if label in native[k]["en"]:
                native[k].setdefault("mathRuns", []).append([label, box])
        if protect:
            continue
        for part in native:
            runs = part.get("mathRuns")
            if not runs or not part.get("zh") or part["en"] == part["zh"]:
                continue
            aligned = _translated_runs(part["zh"], runs)
            if aligned != runs:
                part["zhRuns"] = aligned
            if len(aligned) < len(runs):
                part.update(mathMissing=True, flag="review")
        if any(p.get("reflow") or p.get("repaired") or p.get("mathMissing") for p in native):
            page["issues"] = sum(
                bool(p.get("flag") or p.get("broken") or p.get("ocr")) for p in page["parts"]
            ) + int(bool(page.get("noText")))
