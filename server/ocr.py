"""Local, selective recognition of raster slides. Keep a separate, replaceable OCR layer."""

import gzip
import json
import logging
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
import unicodedata

import pymupdf as pdf

from .render import strip_private, tidy, PDF_LOCK, page_png

log = logging.getLogger(__name__)
LAYER = "scan.json.gz"


def embedded(rect, box):
    """Inline screenshot, as opposed to a full background, header or icon."""
    center = (box.y0 + box.y1 - 2 * rect.y0) / (2 * rect.height)
    return (
        0.06 <= box.get_area() / rect.get_area() < 0.18
        and 0.1 < center < 0.9
        and box.width >= 0.25 * rect.width
    )


def needs_scan(raw, page):
    if raw.get("missingGlyphs") or "\ufffd" in raw["text"]:
        return True
    length = len(raw["text"])
    if length > 260 or raw["outline"]:
        return False
    if not length:
        return True
    area = page.rect.get_area()
    for img in page.get_image_info():
        box = pdf.Rect(img["bbox"]) * page.rotation_matrix & page.rect
        fraction = box.get_area() / area
        if length <= 65 and fraction > 0.14:
            return True
        # A single line of code or two-step algorithm can be quite shallow.
        # Discard running banners and narrow logos rather than requiring the
        # image to occupy a large fraction of the slide.
        if embedded(page.rect, box):
            return True
        # Half prose, half screenshot is common in programming courses.
        # Full-page wallpaper underneath native paragraphs is not evidence.
        if 0.18 <= fraction <= 0.92:
            return True
    return False


def line_boxes(scan, raw):
    """Convert OCR word rectangles to approximate glyphs, avoiding native text."""
    w, h = scan["w"], scan["h"]
    existing = []
    for label, boxes, _, _ in [*raw["lines"], *raw.get("banner", [])]:
        # A damaged run has become spaces. Do not cover the hole between
        # two legible words with one big "already present" rectangle.
        parts = (
            [boxes[m.start() : m.end()] for m in re.finditer(r"[^\s\ufffd]+", label)]
            if raw.get("missingGlyphs") or "\ufffd" in label
            else [boxes]
        )
        for rects in parts:
            if not rects:
                continue
            existing.append(
                (
                    min(r[0] for r in rects),
                    min(r[1] for r in rects),
                    max(r[2] for r in rects),
                    max(r[3] for r in rects),
                )
            )
    block = len(raw["lines"])
    for words in scan.get("lines") or []:
        if not words:
            continue
        if isinstance(words[0], str):
            words = [words]
        chars, coords = [], []
        for word, x, y, width, height in words:
            if not word or not width or not height:
                continue
            x0, x1 = 10000 * x / w, 10000 * (x + width) / w
            y0, y1 = 10000 * y / h, 10000 * (y + height) / h
            center_y = (y0 + y1) / 2
            if any(ty <= center_y <= by and left < x1 and right > x0 for left, ty, right, by in existing):
                continue
            word = unicodedata.normalize("NFKC", word)
            if (
                coords
                and x0 - coords[-1][2] > (y1 - y0) * 0.12
                and chars[-1].isascii()
                and chars[-1].isalnum()
                and word[0].isascii()
                and word[0].isalnum()
            ):
                coords.append([coords[-1][2], round(y0), round(x0), round(y1)])
                chars.append(" ")
            for j, ch in enumerate(word):
                a = x0 + (x1 - x0) * j / len(word)
                b = x0 + (x1 - x0) * (j + 1) / len(word)
                coords.append([round(a), round(y0), round(b), round(y1)])
                chars.append(ch)
        text = "".join(chars).strip()
        if (
            not text
            or len(text) != len(coords)
            or not strip_private(text.replace(" ", ""))
            or not re.search(
                r"[\u4e00-\u9fff]{2}|[a-zA-Z]{3}|\w\s*[:=<>∈≤≥→+*]\s*\w|\\u[0-9a-fA-F]{4}|\[[A-Za-z]-[A-Za-z]",
                text,
            )
        ):
            continue
        block += 1
        yield [text, coords, 0, block]


def recognize(folder, raw, progress):
    by_number = {p["n"]: p for p in raw}
    if raw and "scan" in raw[0]:
        selected = [p["n"] for p in raw if p["scan"]]
    else:
        with PDF_LOCK, pdf.open(folder / "document.pdf") as doc:
            selected = [p["n"] for p in raw if needs_scan(p, doc[p["n"] - 1])]
    for offset in range(0, len(selected), 48):
        batch = selected[offset : offset + 48]
        progress("本机识别图片文字", offset, len(selected))
        cmd = [
            "powershell.exe",
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-File",
            str(Path(__file__).with_name("ocr.ps1")),
            "-Folder",
            str(folder.resolve()),
        ]
        with TemporaryDirectory(prefix="lecturelens-ocr-") as scratch:
            if (folder / "on-demand").exists() and any(not (folder / f"{n}.png").is_file() for n in batch):
                cmd[-1] = scratch
                for n in batch:
                    (Path(scratch) / f"{n}.png").write_bytes(page_png(folder, n))
            proc = subprocess.run(
                cmd,
                capture_output=True,
                timeout=30 + 10 * len(batch),
                input="".join(str(n) + "\n" for n in batch),
                encoding="utf-8",
                errors="replace",
            )
        if proc.returncode:
            raise RuntimeError("Windows 文字识别不可用，请检查本机语言包。")
        progress("本机识别图片文字", offset + len(batch), len(selected))
        for line in proc.stdout.splitlines():
            if not line.strip():
                continue
            result = json.loads(line)
            n = result["page"]
            lines = list(line_boxes(result, by_number[n]))
            if lines:
                yield n, lines


def ensure_layer(folder, raw, progress=lambda *args: None, *, supplement=False):
    exists = (folder / LAYER).exists()
    if sys.platform != "win32" or (exists and not supplement):
        return
    try:
        if exists:
            # Explicit upgrade for older, already scanned lecture decks. Never
            # replace the first pass, or request OCR on a page it already read.
            prior = dict(scan_pages(folder))
            with PDF_LOCK, pdf.open(folder / "document.pdf") as doc:
                raw = [
                    dict(p, scan=p["n"] not in prior and bool(p["text"]) and needs_scan(p, doc[p["n"] - 1]))
                    for p in raw
                ]
            extra = dict(recognize(folder, raw, progress))
            if not extra:
                return
            scans = sorted((prior | extra).items())
        else:
            scans = recognize(folder, raw, progress)
        save_layer(folder, scans)
    except (OSError, subprocess.TimeoutExpired, ValueError, RuntimeError) as exc:
        # This is optional. The lossless page images and text layer remain usable.
        log.warning("未启用图片识别，保留原页与原生文字索引：%s", exc)


def save_layer(folder, scans):
    temp = folder / "scan.part.json.gz"
    with gzip.open(temp, "wt", encoding="utf-8", compresslevel=3) as out:
        # Index scanned books one page at a time instead of retaining
        # several hundred thousand OCR glyph boxes until the end.
        out.write("{\n")
        for idx, (n, lines) in enumerate(scans):
            if idx:
                out.write(",\n")
            out.write('"' + str(n) + '":' + json.dumps(lines, ensure_ascii=False, separators=(",", ":")))
        out.write("\n}")
    temp.replace(folder / LAYER)


def scan_pages(folder):
    if not (folder / LAYER).is_file():
        return
    with gzip.open(folder / LAYER, "rt", encoding="utf-8") as f:
        if f.read(2) != "{\n":
            f.seek(0)
            for n, lines in json.load(f).items():
                yield int(n), lines
            return
        for line in f:
            if line.startswith('"'):
                key, data = line.rstrip(",\n").split(":", 1)
                yield int(key[1:-1]), json.loads(data)


def merge_page(page, lines):
    if lines:
        page["lines"].extend(lines)
        page["ocr"] = "\n".join(tidy(line[0]) for line in lines)
        if (
            (not page["text"] or (page.get("missingGlyphs") and page["title"] == f"第 {page['n']} 页"))
            and not page["section"]
            and lines
        ):
            page["title"] = tidy(lines[0][0])[:45]
    return page
