"""Local, content-free layout measurements; no vector service or OCR calls."""

from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path
import re

import pymupdf as pdf
from PIL import Image, ImageChops

from .render import AT_OPERATOR, CONTACT, PDF_LOCK, normalize
from .ocr import embedded
from . import pdf_text

# Bump if the layout or cached step extraction changes. Reading order and chapter decisions
# are independent of these measurements and can change without opening a PDF.
FORMAT = 7


def _tiles(file: Path, previous):
    """The page centre, not the repeated heading/footer, distinguishes build steps."""
    with Image.open(file) as image:
        w, h = image.size
        body = image.crop((0, round(h * 0.08), w, round(h * 0.93))).convert("RGB")
        ink = body.convert("L").histogram()
        grid = body.resize((48, 30), Image.Resampling.BOX)
    delta = 0
    if previous is not None:
        # Use colour as well as luminance. Moving a single highlighted cell
        # in a table is useful even if the text and paragraph order are identical.
        difference = ImageChops.difference(grid, previous)
        r, g, b = difference.split()
        histogram = ImageChops.lighter(ImageChops.lighter(r, g), b).histogram()
        delta = round(100 * sum(histogram[16:]) / sum(histogram), 2)
    return grid, round(100 * sum(ink[:231]) / sum(ink), 2), delta


def _overprint(items):
    """Separate step updates from a highlight layer that rearranges symbols.

    A highlight is often implemented as a second, coloured copy of an equation.
    Keep case, primes and punctuation: bA and Ab are not interchangeable.
    Only counts are retained, not the contents of the overlapping lines.
    """
    active = []
    amount = 0
    overlays, swaps = set(), set()
    for box, label, colour in sorted(items, key=lambda e: e[0].y0):
        active = [row for row in active if row[0].y1 > box.y0]
        clean = re.sub(r"\s+", "", normalize(label))
        counted = False
        for b, t, c, original in active:
            if label == t:
                continue
            if not counted:
                shared = b & box
                if shared.get_area() > 0.62 * min(b.get_area(), box.get_area()) and shared.width >= 0.9 * min(
                    b.height, box.height
                ):
                    amount += min(len(t), len(label))
                    counted = True
            if c == colour or clean == original or not (3 <= len(clean) <= 110 and 3 <= len(original) <= 110):
                continue
            if max(abs(x - y) for x, y in zip(box, b)) > 0.41 * min(box.height, b.height):
                continue
            pair = tuple(sorted((clean, original)))
            if Counter(clean) == Counter(original):
                swaps.add(pair)
                overlays.add(pair)
            elif SequenceMatcher(None, clean, original).ratio() >= 0.69:
                overlays.add(pair)
        active.append((box, label, colour, clean))
    return dict(overprint=amount, overlays=len(overlays), swaps=len(swaps))


def page_layout(page, blocks=None):
    width, height = page.rect.width, page.rect.height
    lines, fonts, pictures, title, contact, emphasis = [], [], 0, 0, False, 0
    rect = page.rect
    rotation = page.rotation_matrix if page.rotation else None
    items = []
    inline = False
    notation = False
    for image in page.get_image_info():
        placed = pdf.Rect(image["bbox"])
        if rotation:
            placed *= rotation
        placed &= rect
        inline |= embedded(rect, placed)
        pictures = max(pictures, placed.get_area())
    for block in blocks if blocks is not None else pdf_text.blocks(page):
        for line in block.get("lines", ()):
            label = "".join(
                s["text"] if "text" in s else "".join(c["c"] for c in s["chars"]) for s in line["spans"]
            ).strip()
            notation |= bool(AT_OPERATOR.search(label))
            if CONTACT.search(label) or re.search(
                r"(?:手机|邮箱|电话|答疑群|QQ群|微信群|班级群|扫码加入)", label
            ):
                contact = True
            box = pdf.Rect(line["bbox"])
            if rotation:
                box *= rotation
            if len(label) >= 2 and box.y0 / height >= 0.04 and not box.is_empty:
                items.append((box, label, line["spans"][0]["color"]))
            if not label or box.y0 / height < 0.05 or box.y0 / height > 0.91 or not line["spans"]:
                continue
            size = max(s["size"] for s in line["spans"])
            if any(s["color"] not in (0, 0xFFFFFF) or s["flags"] & 16 for s in line["spans"]):
                emphasis += 1
            lines.append((box.y0 / height, size, len(label)))
            fonts.append(size)
    if fonts:
        body = sorted(fonts)[len(fonts) // 2]
        title = max((size / max(body, 1) for y, size, n in lines if y < 0.27 and 2 <= n <= 55), default=0)
    # Count vector strokes too. A state diagram need not be a single raster.
    vectors = sum(kind in {"fill-path", "stroke-path"} for kind, *_ in page.get_bboxlog())
    return dict(
        picture=round(100 * pictures / (width * height), 1),
        inline=inline,
        lines=len(lines),
        emphasis=emphasis,
        heading=round(title, 2),
        paths=vectors,
        contact=contact,
        notation=notation,
        **_overprint(items),
    )


class Measurements:
    """Compute the same features inline at conversion or from a legacy PDF."""

    def __init__(self):
        self.points = []
        self.previous = None

    def add(self, row, thumbnail):
        self.previous, ink, delta = _tiles(thumbnail, self.previous)
        self.points.append(dict(**row, ink=ink, change=delta))


def measure(folder, count):
    """One pass per immutable lecture, not per course or per glossary edit."""
    measurements = Measurements()
    with PDF_LOCK:
        doc = pdf.open(folder / "document.pdf")
    try:
        with PDF_LOCK:
            if len(doc) != count:
                raise ValueError("资料页数与原稿不一致，请检查课程文件。")
        for n in range(1, count + 1):
            with PDF_LOCK:
                row = page_layout(doc[n - 1])
            measurements.add(row, folder / f"{n}.webp")
    finally:
        with PDF_LOCK:
            doc.close()
    return measurements.points


def refresh_contacts(folder, rows):
    """Format 6 mistook isolated @ operators for addresses. Recheck only flagged pages."""
    flagged = [i for i, row in enumerate(rows) if row["contact"]]
    if flagged:
        with PDF_LOCK, pdf.open(folder / "document.pdf") as doc:
            if len(doc) != len(rows):
                raise ValueError("资料页数与原稿不一致，请检查课程文件。")
            for i in flagged:
                latest = page_layout(doc[i])
                rows[i].update(contact=latest["contact"], notation=latest["notation"])
    return rows
