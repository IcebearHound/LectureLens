"""Turn an isolated deck into page images, a text index and precise hotspots offline."""

import gzip
import json
from pathlib import Path
import re
import subprocess
import sys
from threading import RLock
import unicodedata
import zipfile
from xml.etree import ElementTree

import pymupdf as pdf
from PIL import Image

from .config import ROOT
from . import pdf_text, thumbnail_gpu
from .kinds import TEXT, IMAGES
from .documents import text_pdf, epub_pdf, image_pdf

BULLETS = re.compile(r"[\ue000-\uf8ff➢➤▪▫◦◆●⚫•‣\u200b\u00ad]")
# A stand-alone operator in a tuple "(@, x, -)" or a list "、@、" is
# not an address. Keep the conservative rule for every other embedded @.
AT_OPERATOR = re.compile(r"(?:(?<=[(（])|(?<=[g𝑔][e𝑒][n𝑛]))@(?=[,，])|(?<=、)@(?=、)")
CONTACT = re.compile(rf"\S+(?!{AT_OPERATOR.pattern})@\S+|(?<!\d)1[3-9]\d{{9}}(?!\d)|https?://\S+", re.I)
PDF_LOCK = RLock()
# Import workers replace this with one process-shared lock. Only the native
# Office conversion needs it; indexing a converted PDF can overlap the next.
OFFICE_LOCK = RLock()


class ConversionError(ValueError):
    """The local Office converter could not produce a readable PDF."""


def tidy(s: str) -> str:
    return re.sub(r"\s+", " ", BULLETS.sub("", s)).strip()


def normalize(s: str) -> str:
    return unicodedata.normalize("NFKC", s).replace("−", "-").replace("∗", "*")


def prepare(folder: Path, filename="") -> int:
    dest = folder / "document.pdf"
    if dest.is_file():
        return 0
    source = next(folder.glob("source.*"))
    ext = source.suffix.lower()
    if ext in TEXT or ext == ".zip":
        text_pdf(source, dest, filename or source.name)
        return 0
    if ext == ".epub":
        epub_pdf(source, dest)
        return 0
    if ext in IMAGES:
        image_pdf(source, dest)
        return 0
    if ext in (".pptx", ".docx"):
        if not zipfile.is_zipfile(source):
            raise ValueError(f"无法读取 {ext[1:].upper()}，可能已加密或文件已损坏。可另存为 PDF 后重试。")
        with zipfile.ZipFile(source) as z:
            names = z.namelist()
            main = "ppt/presentation.xml" if ext == ".pptx" else "word/document.xml"
            if main not in names or any("vbaproject" in n.lower() for n in names):
                raise ValueError("请导入不含宏的标准 PPTX、DOCX 或 PDF。")
            if ext == ".docx":
                for n in names:
                    if n.endswith(".rels"):
                        for rel in ElementTree.fromstring(z.read(n)):
                            if rel.get("TargetMode") == "External" and not rel.get("Type", "").endswith(
                                "/hyperlink"
                            ):
                                raise ValueError("文档含外部资源引用，建议先在 Word 中导出 PDF。")
    elif ext in (".ppt", ".doc"):
        with source.open("rb") as f:
            if f.read(8) != bytes.fromhex("d0cf11e0a1b11ae1"):
                raise ValueError("不是可识别的 Office 文件，请另存为新版格式或 PDF。")
    else:
        raise ValueError("不支持该文件类型。")
    try:
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", "-m", "server.office", str(source), str(dest)],
            cwd=ROOT,
            capture_output=True,
            timeout=480,
            encoding="utf-8",
            errors="replace",
        )
    except subprocess.TimeoutExpired as exc:
        raise ConversionError("文档转换超时，请导出 PDF 后再试。") from exc
    if proc.returncode or not dest.is_file():
        raise ConversionError(
            "转换失败。请确认已安装对应的 Word、PowerPoint 或 LibreOffice，或另存为 PDF 后导入。"
        )
    return int(proc.stdout.strip().splitlines()[-1])


def strip_private(text: str) -> str:
    """Ignore contact details, URLs and footer labels in search and model snippets."""
    return "\n".join(
        line
        for line in text.splitlines()
        if not CONTACT.search(line) and not re.match(r"^[：:]|^授课教师|^邮箱|^电话|^手机", line)
    )


def _outline(title, body):
    """A chart with ticks 0.1, 0.2, ... is not a table of contents."""
    if title in ("目录", "Contents"):
        return True
    entries = 0
    for i, line in enumerate(body):
        if match := re.match(r"^\d+(?:[.．]\d+)+", line):
            heading = line[match.end() :].strip()
            if not heading and i + 1 < len(body):
                heading = body[i + 1]
            if len(heading) <= 68 and re.match(r"^[一-龥A-Za-z]", heading):
                entries += 1
    return entries >= 5 or (entries >= 3 and entries * 2 >= len(body))


def extract(page: pdf.Page, n: int, *, blocks=None) -> dict:
    width, height = page.rect.width, page.rect.height
    rotation = page.rotation_matrix if page.rotation else None
    lines, spans, headings, banner = [], [], [], []
    section = ""
    lead = ""
    missing = 0
    for bi, block in enumerate(blocks if blocks is not None else pdf_text.blocks(page, raw=True)):
        for line in block.get("lines", []):
            if not line["spans"]:
                continue
            raw = line["spans"]
            chars = [c for s in raw for c in s["chars"]]
            unreadable = sum(1 for c in chars if c.get("unreadable"))
            missing += unreadable
            original = "".join(c["c"] for c in chars)
            text = tidy(original)
            if not text or CONTACT.search(text):
                continue
            y = ((pdf.Rect(line["bbox"]) * rotation).y0 if rotation else line["bbox"][1]) / height
            white = all(s["color"] == 0xFFFFFF for s in raw)
            is_section = white and y < 0.065 and re.match(r"^(第.{1,5}章|\d+\.\d+)", text)
            if is_section:
                section = text
            if y > 0.89 and len(text) < 6 and text.isdigit():
                continue
            if (
                not is_section
                and not unreadable
                and pdf_text.OBJECT not in text
                and len(text) > 1
                and text != str(n)
            ):
                if not lead:
                    lead = text
                if y < 0.28 or n == 1:
                    size = max(s["size"] for s in raw)
                    headings.append((size * (1 - 0.25 * y), text))
                if len(text) <= 50 and any(s["color"] not in (0, 0xFFFFFF) for s in raw):
                    spans.extend(
                        tidy("".join(c["c"] for c in s["chars"]))
                        for s in raw
                        if s["color"] not in (0, 0xFFFFFF)
                    )
            # Integer ten-thousandths of the page keep the on-disk index small.
            positions = []
            for c in chars:
                r = pdf.Rect(c["bbox"]) * rotation if rotation else c["bbox"]
                positions.append([round(a * 10000 / b) for a, b in zip(r, (width, height, width, height))])
            # Keep the recurring section in a separate hit layer. It must not
            # dominate keyword discovery, OCR thresholds or duplicate detection.
            (banner if is_section else lines).append([original, positions, int(white), bi])
    title = max(headings, key=lambda h: h[0])[1] if headings else section or lead
    title = re.sub(r"^\d+(\.\d+){1,4}\s*", "", title).strip() or section
    if not title or len(title) > 55:
        title = section or title[:42] or f"第 {n} 页"
    body = [tidy(entry[0]) for entry in lines]
    text = strip_private("\n".join(body))
    result = dict(
        n=n,
        title=title,
        section=section,
        ratio=round(width / height, 5),
        text=text,
        outline=_outline(title, body),
        emphasis=list(dict.fromkeys(t for t in spans if 2 <= len(t) <= 26)),
        lines=lines,
        banner=banner,
    )
    if missing:
        result["missingGlyphs"] = missing
    return result


def _pixels(page, distance=1920):
    scale = distance / max(page.rect.width, page.rect.height)
    return page.get_pixmap(matrix=pdf.Matrix(scale, scale), alpha=False, colorspace=pdf.csRGB)


def page_png(folder, n):
    path = folder / f"{n}.png"
    if path.is_file():
        return path.read_bytes()
    # Retain the source PDF instead of a second uncompressed page library.
    # The browser can cache each lossless 1920px read as before.
    if not (folder / "on-demand").is_file():
        raise ValueError("原页图片不存在，请重新导入。")
    with PDF_LOCK, pdf.open(folder / "document.pdf") as doc:
        if not 1 <= n <= len(doc):
            raise ValueError("页码超出范围。")
        return _pixels(doc[n - 1]).tobytes("png")


def bitmap(page: pdf.Page, folder: Path, n: int, defer=False, *, lazy=False, gpu=False) -> None:
    if (defer or lazy or (folder / f"{n}.png").is_file()) and (folder / f"{n}.webp").is_file():
        return
    pix = _pixels(page, 480 if defer else 1920)
    # A stopped import resumes only from completely written pages.
    if not defer and not lazy:
        image = folder / f"{n}.part.png"
        pix.save(str(image))
        image.replace(folder / f"{n}.png")
    thumb = thumbnail_gpu.reduce(pix) if gpu else None
    if thumb is None:
        thumb = Image.frombytes("RGB", (pix.width, pix.height), pix.samples_mv)
    thumb.thumbnail((320, 320), Image.Resampling.LANCZOS, reducing_gap=2.0)
    preview = folder / f"{n}.part.webp"
    thumb.save(preview, quality=82, method=3)
    preview.replace(folder / f"{n}.webp")


def visible_hits(page, preview):
    """PowerPoint may export white-on-white labels or stacked build frames.
    Keep those terms in the index but never underline an empty patch of paper."""
    if not page["hits"]:
        return page
    filtered = []
    seen = set()
    with Image.open(preview) as image:
        for hit in page["hits"]:
            if tuple(hit) in seen:
                continue
            seen.add(tuple(hit))
            _, x, y, w, h, _ = hit
            left, top = round(x * image.width / 10000), round(y * image.height / 10000)
            right, bottom = round((x + w) * image.width / 10000), round((y + h) * image.height / 10000)
            if left < right and top < bottom:
                colors = image.crop((left, top, right, bottom)).getextrema()
                if all(lo >= 238 for lo, hi in colors) or all(hi - lo < 7 for lo, hi in colors):
                    continue
            filtered.append(hit)
    page["hits"] = filtered
    return page


def render(
    folder: Path, progress=lambda *args: None, filename="", book=False, *, gpu=False, measurements=None
) -> list[dict]:
    from .ocr import ensure_layer, needs_scan, scan_pages, merge_page
    from . import atlas_vision, pdf_layout

    progress("转换文件", 0, 0)
    extension = Path(filename).suffix.lower()
    if extension in TEXT | IMAGES | {".epub", ".zip"}:
        with PDF_LOCK:
            expected = prepare(folder, filename)
    elif extension in {".pptx", ".ppt", ".docx", ".doc"}:
        with OFFICE_LOCK:
            expected = prepare(folder, filename)
    else:
        expected = prepare(folder, filename)
    try:
        with PDF_LOCK:
            doc = pdf.open(folder / "document.pdf")
    except pdf.FileDataError:
        raise ValueError("无法打开 PDF，请检查文件是否完整，或从原稿重新导出。") from None
    try:
        with PDF_LOCK:
            if doc.needs_pass:
                raise ValueError("PDF 有密码保护，请先在本地解密。")
            if not doc.is_pdf or not len(doc):
                raise ValueError("文件中没有可读取的页面。")
            size = len(doc)
            if expected and size != expected:
                raise ValueError("转换后页数不一致，请从 PowerPoint 导出包含隐藏页的 PDF。")
            defer = book or (size >= 40 and doc[0].rect.height > doc[0].rect.width and bool(filename))
            # Keep a ready first page and all OCR inputs. The other full-sized
            # PNGs are expensive to encode and are not even used by .lens.
            lazy = bool(filename) and size >= 12
            if defer or lazy:
                (folder / "on-demand").touch()
            toc = [
                dict(n=p, title=tidy(title), level=level)
                for level, title, p in doc.get_toc()
                if 1 <= p <= size and tidy(title)
            ]
        items = []
        layout = {} if filename.lower().endswith(".pdf") else None
        pending = folder / "raw.part.json.gz"
        # One object per line, still a valid JSON array. Don't retain hundreds
        # of dense pages of glyph boxes in RAM during conversion or indexing.
        with gzip.open(pending, "wt", encoding="utf-8", compresslevel=3) as out:
            out.write("[\n")
            for n in range(1, size + 1):
                with PDF_LOCK:
                    page = doc[n - 1]
                    blocks = pdf_text.blocks(page, raw=True)
                    row = extract(page, n, blocks=blocks)
                    if layout is not None and row["text"] and (idx := pdf_layout.page_layout(page)):
                        layout[str(n)] = idx
                    scan = needs_scan(row, page)
                    bitmap(page, folder, n, defer, lazy=lazy and n > 1 and not scan, gpu=gpu or size >= 96)
                    if measurements is not None:
                        geometry = atlas_vision.page_layout(page, blocks)
                if measurements is not None:
                    measurements.add(geometry, folder / f"{n}.webp")
                if n == 1 or n % 5 == 0 or n == size:
                    progress("渲染与定位文字", n, size)
                if n == 1 and toc:
                    row["toc"] = toc
                out.write(
                    json.dumps(row, ensure_ascii=False, separators=(",", ":")) + (",\n" if n < size else "\n")
                )
                if not scan:
                    row.pop("lines")
                    row.pop("banner")
                row["scan"] = scan
                items.append(row)
            out.write("]")
        pending.replace(folder / "raw.json.gz")
        if layout is not None:
            pdf_layout.save_index(folder / "document.pdf", layout)
    finally:
        with PDF_LOCK:
            doc.close()
    progress("构建本地索引", size, size)
    ensure_layer(folder, items, progress)
    progress("核对分类与目录", size, size)
    # Let classification see headings on scanned handouts, too.
    for n, lines in scan_pages(folder):
        if n > 8:
            break
        if items[n - 1]["scan"]:
            merge_page(items[n - 1], lines)
    return items


def native_pages(folder: Path, start=1):
    with gzip.open(folder / "raw.json.gz", "rt", encoding="utf-8") as f:
        if f.read(2) == "[\n":
            # One row per page. A jump into a large book needn't parse earlier glyphs.
            for n, line in enumerate(f, 1):
                if n >= start and not line.startswith("]"):
                    yield json.loads(line.rstrip(",\n"))
        else:
            f.seek(0)
            yield from json.load(f)[start - 1:]


def text_layer(row):
    return [
        [s, boxes]
        for s, boxes, *_ in [*row.get("banner", []), *row["lines"]]
        if strip_private(s) == s and len(s) == len(boxes)
    ]


def page_layer(folder: Path, n: int):
    """Reuse the original glyphs and any local OCR, not the rewritten reading text."""
    from .ocr import scan_pages, merge_page

    row = next(native_pages(folder, n), None)
    if not row or row["n"] != n:
        return None
    for number, lines in scan_pages(folder):
        if number >= n:
            if number == n:
                merge_page(row, lines)
            break
    return text_layer(row)


def raw_pages(folder: Path):
    from .ocr import scan_pages, merge_page

    scans = scan_pages(folder)
    scan_at, lines = next(scans, (None, None))
    for row in native_pages(folder):
        if row["outline"]:
            # Old cached text layers also counted decimal axis labels.
            row["outline"] = _outline(row["title"], [tidy(line[0]) for line in row["lines"]])
        if row["n"] == scan_at:
            merge_page(row, lines)
            scan_at, lines = next(scans, (None, None))
        yield row


def load_raw(folder: Path) -> list[dict]:
    return list(raw_pages(folder))
