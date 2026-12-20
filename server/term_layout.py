"""Select teaching text for the glossary, without changing the page or search index."""

import re

from .render import tidy


_IMPRINT = re.compile(
    r"^(?:©|copyright\b|(?:see\s+)?www\.)|\b\d+(?:st|nd|rd|th)\s+(?:edition|ed\.)$",
    re.I,
)
_DATE = re.compile(
    r"(?:[A-Za-z]{3,9}\.?\s+\d{1,2},\s+\d{4}|\d{4}年\d{1,2}月\d{1,2}日(?:星期.)?|\d{4}[-/]\d{1,2}[-/]\d{1,2})"
)


def footer_rows(page):
    """Require both a small bottom row and an imprint, or a multi-part running footer.

    PDF extraction order is not reading order: the footer can be the first block.
    Keep an actual example, equation, or caption merely sharing its height.
    """
    rows = []
    for i, (raw, boxes, _, block) in enumerate(page.get("lines", ())):
        if boxes:
            _, top, _, bottom = boxes[0]
            if top >= 8200 and bottom - top <= 450:
                rows.append((i, block, top, tidy(raw)))
    skip = set()
    for i, block, top, text in rows:
        if _IMPRINT.search(text):
            required = 1
        elif top >= 9000 and _DATE.fullmatch(text):
            required = 2
        elif top >= 9300 and re.fullmatch(r"\d+\s*/\s*\d+", text):
            required = 3
        else:
            continue
        band = {j for j, b, y, _ in rows if b == block and abs(top - y) <= 140}
        if len(band) >= required:
            skip.update(band)
    return skip


def _without_footer(page, skip):
    # Only remove from the original sanitised layers: never recover text from
    # glyphs. In particular, appended OCR rows must not become native prose.
    rows = iter(enumerate(page["lines"]))
    offsets = [0]
    removed = []

    def filter_layer(text):
        kept = []
        for line in text.splitlines():
            idx = next((i for i, row in rows if tidy(row[0]) == line), None)
            (removed if idx in skip else kept).append(line)
            offsets.append(len(kept))
        return "\n".join(kept)

    text = filter_layer(page["text"])
    footer = "\n".join(removed)
    body = dict(
        page,
        text=text,
        imprint=removed.copy(),
        emphasis=[s for s in page["emphasis"] if s not in footer or s in text],
        lines=[row for i, row in enumerate(page["lines"]) if i not in skip],
    )
    if page.get("passages"):
        body["passages"] = [
            [
                offsets[lo],
                offsets[hi],
                value,
                offsets[stop] if offsets[stop] - offsets[hi] == stop - hi else offsets[hi],
            ]
            for lo, hi, value, stop in page["passages"]
            if offsets[hi] - offsets[lo] == hi - lo
        ]
    if page.get("ocr"):
        body["ocr"] = filter_layer(page["ocr"])
    return body


def _agenda(page):
    if re.fullmatch(r"outline|agenda|contents", page["title"], re.I):
        return True
    # Numbered short labels, with each counter occupying its own text run.
    lines = page["text"].splitlines()
    if "1" not in lines:
        return False
    i = lines.index("1")
    pairs = list(zip(lines[i::2], lines[i + 1 :: 2]))
    return len(pairs) >= 3 and all(
        counter == str(n)
        and len(label) <= 80
        and re.search("[A-Za-z]{3}", label)
        and not label.endswith((".", ";", "。"))
        for n, (counter, label) in enumerate(pairs, 1)
    )


def teaching_page(page):
    skip = footer_rows(page)
    if skip:
        page = _without_footer(page, skip)
    if page["emphasis"] and (
        _agenda(page) or (page["n"] == 1 and re.search(r"(?im)^lecture\s+\d+\s*:", page["text"]))
    ):
        # Some slide themes colour every word of every agenda item. "Least"
        # and "Square" are not independent nominations for the glossary.
        page = dict(page, emphasis=[s for s in page["emphasis"] if not re.fullmatch(r"[a-zA-Z-]+[:,]?", s)])
    return page


def subject_title(page):
    """Distinguish a raised footnote marker from a real numbered title."""
    title = page["title"]
    if re.search(r"\s\d{1,2}$", title):
        for raw, boxes, *_ in page.get("lines", ()):
            if boxes and tidy(raw) == title:
                first, last = boxes[0], boxes[-1]
                if last[1] < first[1] and last[3] - last[1] < 0.85 * (first[3] - first[1]):
                    return title.rsplit(" ", 1)[0]
    return title
