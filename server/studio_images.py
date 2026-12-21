"""Choose evidence screenshots locally, without conflating short text and figures."""

from collections import defaultdict
from functools import lru_cache
from io import BytesIO
import math
from pathlib import Path
import re

import pymupdf as pdf
from PIL import Image

from .render import PDF_LOCK, page_png

# A PNG contributes both transfer bytes (Base64 for model APIs) and vision
# context even when it compresses well. Apply this budget AFTER deciding which
# pictures matter: exceeding it creates another request, never drops a figure.
BATCH_BUDGET = 4 * 1024 * 1024
VISION_OVERHEAD = 384 * 1024
MAX_PNG = ((BATCH_BUDGET - VISION_OVERHEAD) // 4) * 3
BROKEN = re.compile(r"[\ufffc\ufffd\ue000-\uf8ff\u059c\u0d5d\u1200-\u137f]")


def attachment(folder, n):
    """The preview and provider read the exact same PNG. A photograph that
    alone exceeds the image budget gets its own request and a full-frame fit.
    No edits to the original file, library thumbnail or exported page."""
    data = page_png(folder, n)
    if len(data) <= MAX_PNG:
        return data
    with Image.open(BytesIO(data)) as original:
        width, height = original.size
        scale = 1.0
        while len(data) > MAX_PNG:
            scale *= min(0.9, math.sqrt(MAX_PNG / len(data)) * 0.96)
            size = (max(1, round(width * scale)), max(1, round(height * scale)))
            with BytesIO() as out:
                original.resize(size, Image.Resampling.LANCZOS).save(out, format="PNG", compress_level=5)
                data = out.getvalue()
    return data


def geometry(folder):
    file = folder / "document.pdf" if folder is not None else None
    return _geometry(file, file.stat().st_mtime_ns) if file is not None and file.is_file() else ()


def _crop(doc, index, box, edge):
    with PDF_LOCK:
        page = doc[index]
        scale = edge / max(page.rect.width, page.rect.height)
        pix = page.get_pixmap(matrix=pdf.Matrix(scale, scale), clip=box, colorspace=pdf.csRGB, alpha=False)
        return pix.width, pix.height, pix.samples


@lru_cache(maxsize=48)
def _geometry(file, edition):
    """Ignore wide header/footer strips; keep diagrams even with few paths."""
    with PDF_LOCK:
        doc = pdf.open(file)
    try:
        rows = []
        same_sized = defaultdict(list)
        for index in range(len(doc)):
            with PDF_LOCK:
                page = doc[index]
                width, height = page.rect.width, page.rect.height
                rotation = page.rotation_matrix
                picture = 0.0
                images = []
                for image in page.get_image_info():
                    box = pdf.Rect(image["bbox"]) * rotation & page.rect
                    # Standard theme banners span the page edge, not the
                    # slide body. Ignore them even if they are image assets.
                    strip = box.width >= 0.88 * width and (box.y1 <= 0.17 * height or box.y0 >= 0.86 * height)
                    if not strip:
                        area = 100 * box.get_area() / (width * height)
                        picture = max(picture, area)
                        if area >= 3.5:
                            images.append((box, image))
                widths, tall, stroke = [], 0, 0
                for kind, coords, *_ in page.get_bboxlog():
                    if kind not in {"fill-path", "stroke-path"}:
                        continue
                    box = pdf.Rect(coords) * rotation
                    w, h = box.width / width, box.height / height
                    if box.y0 < height * 0.13 or box.y1 > height * 0.94 or w > 0.89 or h > 0.75:
                        continue
                    if w < 0.045 and h < 0.065:
                        continue
                    widths.append(w)
                    stroke += kind == "stroke-path"
                    tall += h >= 0.065
                count = len(widths)
                diagram = (count >= 4 and (tall >= 2 or stroke >= 3 and max(widths) >= 0.28)) or (
                    tall >= 3 and max(widths) >= 0.18
                )
                if len(images) == 1 and not diagram:
                    box, image = images[0]
                    size = (round(box.width, 1), round(box.height, 1), image["width"], image["height"])
                    same_sized[size].append((index, box))
                rows.append([picture, diagram, 0])
        for possible in same_sized.values():
            if len(possible) < 2:
                continue
            originals = {}
            for index, box in possible:
                # Compare the rendered crop, not the raw embedded asset:
                # a new annotation in that region must prevent deduplication.
                # Keep only tiny candidate keys in RAM, not every full-size
                # chart from a long book. Verify at the actual slide resolution.
                candidates = originals.setdefault(_crop(doc, index, box, 64), [])
                current = None
                for first, previous in candidates:
                    if current is None:
                        current = _crop(doc, index, box, 1920)
                    if _crop(doc, first, previous, 1920) == current:
                        rows[first][2] = rows[index][2] = first + 1
                        break
                else:
                    candidates.append((index, box))
        return tuple(tuple(row) for row in rows)
    finally:
        with PDF_LOCK:
            doc.close()


def reason(layout, text, ocr, baseline, body_geometry=None):
    m = layout["metrics"]
    paths = m.get("paths", 0)
    picture, diagram, _ = body_geometry if body_geometry is not None else (m.get("picture", 0), False, 0)
    ink = m.get("ink", 0)
    native = m.get("native", len(re.sub(r"\s+", "", text)))
    role = layout["role"]
    if m.get("arrows") or m.get("connectors", 0) >= 2:
        return "连线方向和图中位置无法只靠文字还原"
    if m.get("tables"):
        return "表格需要保留行列和单元格的对应关系"
    if BROKEN.search(text) or m.get("swaps") or m.get("overprint", 0) >= 10:
        return "符号缺失或叠层，需对照原页"
    if native <= 28 and (picture >= 4 or paths >= baseline + 8 or ink >= 3 and (ocr or role == "diagram")):
        return "可提取的正文较少，内容主要在原图"
    # A wide, thin pipeline often occupies only 6% of the page even though
    # its arrows carry the whole explanation (e.g. a chain of operations).
    if picture >= 5.5 or m.get("inline") and picture >= 1.5:
        return "插图或图片内的标注未包含在正文中"
    if role == "diagram" and (picture or paths or not text and not ocr):
        return "图形结构和位置关系需要看图"
    if diagram or body_geometry is None and paths >= max(18, min(36, baseline + 10)):
        return "正文区域有曲线、框线或其他图形关系"
    if m.get("formulas", 0) >= 3 and m.get("steps", 0) >= 2 and paths >= 8:
        return "分步公式依赖原页中的排布和标记"
    return ""


class Figures:
    """Track exact repeats by thumbnail first, then compare full PNG bytes.

    Never drop a page just because its OCR or outline matches. A moved
    highlight, changed axis value or added connector can be the next step.
    """

    def __init__(self, folder: Path | None):
        self.folder = folder
        self.seen = {}

    def inspect(self, n):
        if self.folder is None:
            return 0, 0
        raw = self.folder / f"{n}.png"
        thumb = self.folder / f"{n}.webp"
        if raw.is_file():
            size = raw.stat().st_size
        else:
            size = len(page_png(self.folder, n))
        if thumb.is_file():
            small = thumb.read_bytes()
            prior = self.seen.setdefault(small, [])
            for candidate in prior:
                # Even a lossily encoded thumbnail match is insufficient.
                if page_png(self.folder, candidate) == page_png(self.folder, n):
                    return size, candidate
            prior.append(n)
        return size, 0


def slices(rows, budget=BATCH_BUDGET):
    """Only reuse a figure that is actually attached to this independent request."""
    result = []
    start = used = 0
    attached = {}
    for i, row in enumerate(rows):
        if not row["attach"]:
            continue
        key = row["repeatKey"]
        if not row["keep"] and key in attached:
            page = attached[key]
            row.update(
                attach=False,
                sameImage=page,
                imageReason=f"与第 {page} 页{'插图' if key[0] == 'region' else '原图'}相同",
            )
            continue
        cost = 4 * ((row["imageBytes"] + 2) // 3) + VISION_OVERHEAD
        if used and used + cost > budget:
            result.append(rows[start:i])
            start = i
            used = 0
            attached.clear()
        attached[key] = row["n"]
        used += cost
    result.append(rows[start:])
    return result
