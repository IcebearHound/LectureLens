"""Read one explicitly selected part of an original slide. No OCR or model calls here."""

from io import BytesIO
from math import ceil
from pathlib import Path

from PIL import Image

from .render import raw_pages, strip_private, tidy


def bounds(value):
    """Normalized [left, top, right, bottom], in the same 1/10,000 units as glyphs."""
    if not isinstance(value, list) or len(value) != 4 or any(type(i) is not int for i in value):
        raise ValueError("请选择原稿中的一块区域。")
    left, top, right, bottom = value
    if not (0 <= left < right <= 10000 and 0 <= top < bottom <= 10000):
        raise ValueError("选区超出原稿范围，请重新框选。")
    return left, top, right, bottom


def inside(box, x, y):
    left, top, right, bottom = box
    return left <= x < right and top <= y < bottom


def local(folder: Path, page, box):
    """Read the actual characters under the selection, without re-running recognition."""
    raw = next(p for p in raw_pages(folder) if p["n"] == page["n"])
    lines = []
    for text, coords, _, _ in [*raw.get("banner", []), *raw["lines"]]:
        if not strip_private(text):
            continue
        chosen = tidy(
            "".join(
                c
                for c, (x, y, right, bottom) in zip(text, coords)
                if inside(box, (x + right) / 2, (y + bottom) / 2)
            )
        )
        if chosen:
            lines.append(chosen)
    terms = dict.fromkeys(name for name, x, y, w, h, _ in page["hits"] if inside(box, x + w / 2, y + h / 2))
    return "\n".join(dict.fromkeys(lines)), list(terms)


def picture(path: BytesIO, box) -> bytes:
    """Encode a new, metadata-free PNG of only the selected pixels, rounded inward."""
    left, top, right, bottom = box
    with Image.open(path) as image:
        w, h = image.size
        area = (ceil(left * w / 10000), ceil(top * h / 10000), right * w // 10000, bottom * h // 10000)
        if area[2] <= area[0] or area[3] <= area[1]:
            raise ValueError("选区太小，请重新框选。")
        part = image.crop(area)
        part.info.clear()
        out = BytesIO()
        part.save(out, format="PNG")
        return out.getvalue()
