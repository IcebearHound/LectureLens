"""Read-only conversion helpers for books, static text, screenshots and source projects."""

from io import BytesIO
from pathlib import Path, PurePosixPath
import re
from tempfile import SpooledTemporaryFile
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile, ZipInfo

import pymupdf as pdf
from PIL import Image, ImageOps

from .kinds import CHAPTER, SOURCE, TEXT

IGNORED_DIRS = {
    "node_modules",
    "__pycache__",
    "__macosx",
    "vendor",
    "target",
    "dist",
    "build",
    "venv",
    "cmakefiles",
}
# Compressing a very large body of generated source into a tiny archive should not exhaust the host.
MAX_PROJECT_TEXT = 32 * 1024 * 1024


def safe_member(value):
    path = PurePosixPath(value.replace("\\", "/"))
    if (
        not path.parts
        or path.is_absolute()
        or any(
            not s or s.startswith(".") or s.lower() in IGNORED_DIRS or ":" in s or "\0" in s
            for s in path.parts
        )
    ):
        return ""
    if path.suffix.lower() not in TEXT or path.name.startswith("~$"):
        return ""
    if re.search(r"(?i)^(?:credentials?|passwords?|secrets?|tokens?|id_rsa)(?:[.-]|$)", path.name):
        return ""
    return str(path)


def project_archive(parts):
    """Make a deterministic archive of *only* the selected text files. Paths are display labels."""
    output = SpooledTemporaryFile(max_size=2**20)
    try:
        size = 0
        seen = set()
        with ZipFile(output, "w") as z:
            for value, f in sorted(parts, key=lambda part: part[0]):
                name = safe_member(value)
                if not name or name.casefold() in seen:
                    raise ValueError("实验文件名有重复或不是安全的相对路径。")
                seen.add(name.casefold())
                data = f.read(MAX_PROJECT_TEXT - size + 1)
                size += len(data)
                if size > MAX_PROJECT_TEXT:
                    raise ValueError("实验源码超过 32 MB，请排除生成文件后再导入。")
                z.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
        if not seen:
            raise ValueError("没有选中实验文件。")
        output.seek(0)
        return output
    except Exception:
        output.close()
        raise


def decode(data):
    encodings = ("utf-16",) if data.startswith((b"\xff\xfe", b"\xfe\xff")) else ("utf-8-sig", "gb18030")
    for codec in encodings:
        try:
            value = data.decode(codec)
            if "\0" not in value:
                return value
        except UnicodeError:
            pass
    raise ValueError("文件不是可读取的文字，请使用 UTF-8 或 GB18030 编码。")


def files(source):
    if source.suffix.lower() != ".zip":
        yield source.name, decode(source.read_bytes())
        return
    try:
        with ZipFile(source) as z:
            members = [
                (name, i) for i in z.infolist() if not i.is_dir() and (name := safe_member(i.filename))
            ]
            if not members:
                raise ValueError("压缩包没有可阅读的实验源码或说明。课件、Word 和教材请先解压再导入。")
            if sum(i.file_size for _, i in members) > MAX_PROJECT_TEXT:
                raise ValueError("压缩包内源码超过 32 MB，请排除生成文件后再导入。")
            if len({name.casefold() for name, _ in members}) != len(members):
                raise ValueError("压缩包内存在同名文件，请整理后再导入。")

            def order(item):
                name = item[0].lower()
                stem = PurePosixPath(name).stem
                return (0 if stem == "readme" else 1 if stem == "main" else 2, name)

            for name, i in sorted(members, key=order):
                if i.flag_bits & 1:
                    raise ValueError("压缩包有密码保护，请先在本机解压，再选择实验文件夹。")
                yield name, decode(z.read(i))
    except BadZipFile as exc:
        raise ValueError("无法读取实验压缩包，请检查 ZIP 文件。") from exc


def lines_of(text, limit):
    """Wrap by display columns, keeping leading spaces and original source line numbers."""
    for lineno, line in enumerate(text.splitlines(), 1):
        part, used = "", 0
        for ch in line.expandtabs(4):
            wide = 1 if ch.isascii() else 2
            if used + wide > limit:
                yield lineno, part
                part, used = "", 0
            part += ch
            used += wide
        yield lineno, part


def draw_text(page, pos, line, size=11, ink=(0.11, 0.13, 0.20)):
    x, y = pos
    for m in re.finditer(r"[\x20-\x7e]+|[^\x20-\x7e]+", line):
        part = m[0]
        latin = part.isascii()
        page.insert_text((x, y), part, fontsize=size, fontname="cour" if latin else "china-s", color=ink)
        x += len(part) * size * (0.6 if latin else 1)


def text_pages(source, filename):
    """Yield a single pagination for the printable pages and selectable source."""
    for name, content in files(source):
        if not content.strip():
            continue
        if source.suffix != ".zip":
            name = filename
        code = Path(name).suffix.lower() in SOURCE
        first = True
        y = 83
        lines = []
        for num, line in lines_of(content, 98 if code else 82):
            chapter = not code and CHAPTER.match(line.strip())
            heading = bool(not code and (line.startswith("#") or chapter))
            if y > 912 or (heading and y > 797) or (chapter and y > 145):
                yield name, code, first, lines
                lines = []
                first = False
                y = 83
            lines.append((num, line, heading, y))
            y += 17 if code else 24 if line else 16
        if lines:
            yield name, code, first, lines


def source_pages(source, filename):
    """Recombine physical line wraps for copying, preserving original line numbers."""
    for name, code, _, lines in text_pages(source, filename):
        by_line = {}
        for num, part, _, _ in lines:
            by_line[num] = by_line.get(num, "") + part
        yield dict(name=name, code=code, start=next(iter(by_line)), text="\n".join(by_line.values()))


def text_pdf(source, out, filename):
    accent = (0.34, 0.23, 0.82)
    muted = (0.36, 0.39, 0.50)
    toc = []
    with pdf.open() as doc:
        for name, code, first, lines in text_pages(source, filename):
            size = 10.8 if code else 13
            page = doc.new_page(width=740, height=960)
            draw_text(page, (36, 35), name if len(name) < 46 else "…" + name[-44:], 12, accent)
            draw_text(page, (645, 35), str(len(doc)).rjust(5), 11, muted)
            page.draw_line((36, 52), (704, 52), color=(0.86, 0.86, 0.92))
            if first:
                toc.append([1, name, len(doc)])
            previous = 0
            for num, line, heading, y in lines:
                if code:
                    if previous != num:
                        draw_text(page, (27, y), str(num).rjust(5), 9, muted)
                    draw_text(page, (64, y), line, size)
                else:
                    if heading and previous != num:
                        title = line.strip("# ").strip()
                        if title and len(title) < 92:
                            toc.append([2, title, len(doc)])
                    draw_text(page, (38, y), line, size, accent if heading else (0.11, 0.13, 0.20))
                previous = num
        if not len(doc):
            raise ValueError("文件没有可阅读的文字。")
        doc.set_toc(toc)
        doc.save(out, deflate=True, garbage=3)


def epub_pdf(source, out):
    try:
        with pdf.open(source) as book:
            if book.needs_pass or not book.is_reflowable:
                raise ValueError("请选择可以正常阅读的 EPUB 文件。")
            book.layout(width=570, height=810, fontsize=13)
            toc = book.get_toc()
            with pdf.open(stream=book.convert_to_pdf(), filetype="pdf") as dest:
                if toc:
                    dest.set_toc(toc)
                dest.save(out, garbage=3, deflate=True)
    except (RuntimeError, pdf.FileDataError) as exc:
        raise ValueError("无法排版这本 EPUB，请检查源文件或导入 PDF 版本。") from exc


def image_pdf(source, out):
    with Image.open(source) as raw, pdf.open() as doc:
        image = ImageOps.exif_transpose(raw)
        buf = BytesIO()
        if image.mode not in ("RGB", "RGBA", "L"):
            image = image.convert("RGB")
        image.save(buf, format="PNG")
        page = doc.new_page(width=image.width, height=image.height)
        page.insert_image(page.rect, stream=buf.getvalue())
        doc.save(out, deflate=True)
