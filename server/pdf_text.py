"""Read the PDF's text layer without mistaking glyph indices for Unicode.

Some exporters embed just the outlines used on the slide. The glyph ID is
local to a particular font, not a character code. Prefer the embedded cmap;
only borrow an installed font's mapping after comparing the actual glyphs.
All MuPDF calls here run under the caller's PDF_LOCK.
"""

from functools import lru_cache
import logging
import os
from pathlib import Path
import re

from PIL import Image, ImageChops
import pymupdf as pdf
from pymupdf import mupdf as mu

log = logging.getLogger(__name__)
UNKNOWN = "\ufffd"
OBJECT = "\ufffc"  # a non-text object, e.g. part of a formula
_SYMBOL = re.compile(r"^(?:Symbol|CMSY|CMEX|MTExtra|MSAM|MSBM|STIX.*Math|MathType)", re.I)
_DECORATION = re.compile(r"^(?:Wingdings|Webdings|ZapfDingbats)", re.I)
_SUBSET = re.compile(r"^[A-Z]{6}\+")


def _family(name):
    name = _SUBSET.sub("", name)
    name = re.sub(r"(?i)-(?:GBK|GB|B5|KSC|UniGB|UniCNS|UniJIS)-.*|[ -]Regular$", "", name)
    try:
        name = name.encode("latin1").decode("gbk")
    except UnicodeError:
        pass
    return re.sub(r"[\s,-]", "", name).casefold()


@lru_cache(maxsize=1)
def _installed():
    # Font names in a PDF are untrusted. Only select known, installed files;
    # never interpret the name supplied by a document as a file path.
    if os.name != "nt":
        return {}
    import winreg

    root = Path(os.environ["SystemRoot"]) / "Fonts"
    files = {p.name.lower(): p for p in root.iterdir() if p.suffix.lower() in {".ttf", ".ttc", ".otf"}}
    fonts = {_family(p.stem): p for p in files.values()}
    with winreg.OpenKey(
        winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"
    ) as key:
        for i in range(winreg.QueryInfoKey(key)[1]):
            name, file, _ = winreg.EnumValue(key, i)
            if isinstance(file, str) and (path := files.get(file.lower())):
                for face in name.split(" (")[0].split(" & "):
                    fonts[_family(face)] = path
    for alias, face in {
        "黑体": "simhei",
        "宋体": "simsun",
        "仿宋": "fangsong",
        "楷体": "kaiti",
        "微软雅黑": "microsoftyahei",
    }.items():
        if face in fonts:
            fonts[alias] = fonts[face]
    return fonts


def _reverse(font):
    result = {}
    for code in font.valid_codepoints():
        char = chr(code)
        if char.isprintable() and char not in (UNKNOWN, OBJECT):
            gid = font.has_glyph(code)
            if gid:
                result.setdefault(gid, char)
    return result


@lru_cache(maxsize=4)
def _system_font(path):
    font = pdf.Font(fontfile=str(path))
    return font, _reverse(font)


def _ink(font, gid):
    # Identical em size, origin and clipping box on both sides. This also
    # works when the subsetter rewrote hinting instructions or table offsets.
    mask = mu.fz_render_glyph_pixmap(
        font.this, gid, mu.FzMatrix(72, 0, 0, -72, 0, 0), mu.FzIrect(-32, -96, 96, 32), 8
    )
    if not mask.m_internal:
        return None
    pix = pdf.Pixmap(mask)
    if pix.n != 1 or not 0 < pix.width <= 128 or not 0 < pix.height <= 128:
        return None
    image = Image.new("L", (128, 128))
    image.paste(Image.frombytes("L", (pix.width, pix.height), pix.samples), (pix.x + 32, pix.y + 96))
    return image if image.getbbox() else None


def _equivalent(embedded, local, gid):
    a, b = _ink(embedded, gid), _ink(local, gid)
    if a is None or b is None:
        return False

    def mass(image):
        return sum(i * n for i, n in enumerate(image.histogram()))

    return mass(ImageChops.difference(a, b)) <= 0.015 * (mass(a) + mass(b))


def _resolver(doc, xref, name):
    data = doc.extract_font(xref)[3]
    if not data:
        return None
    embedded = pdf.Font(fontbuffer=data)
    native = _reverse(embedded)
    if native:
        return native.get
    fonts = _installed()
    path = fonts.get(_family(name)) or fonts.get(_family(embedded.name))
    if not path:
        return None
    local, mapping = _system_font(path)

    @lru_cache(maxsize=4096)
    def resolve(gid):
        char = mapping.get(gid)
        if not char or gid >= embedded.glyph_count:
            return None
        if char == " " and _ink(embedded, gid) is None:
            return char
        return char if _equivalent(embedded, local, gid) else None

    return resolve


def _positions(page, names):
    # Trace locations, not ordinal positions: PDF text extraction may insert
    # synthetic spaces or merge overprinted copies of bold text.
    doc = page.parent
    if not hasattr(doc, "_lens_fonts"):
        doc._lens_fonts = {}
    refs = {}
    for xref, ext, _, face, *_ in page.get_fonts():
        name = _SUBSET.sub("", face)
        if name in names and xref and ext in {"ttf", "otf"}:
            refs.setdefault(name, set()).add(xref)
    recovered = {}
    for span in page.get_texttrace():
        name = span["font"]
        if len(refs.get(name, ())) != 1:
            continue
        ref = next(iter(refs[name]))
        if ref not in doc._lens_fonts:
            doc._lens_fonts[ref] = _resolver(doc, ref, name)
        resolve = doc._lens_fonts[ref]
        if not resolve:
            continue
        for code, gid, origin, _ in span["chars"]:
            if code == 65533 and gid > 0 and (ch := resolve(gid)):
                key = (name, origin)
                recovered[key] = ch if recovered.get(key, ch) == ch else None
    return recovered


def _spans(blocks):
    for b in blocks:
        for line in b.get("lines", ()):
            yield from line["spans"]


def blocks(page, flags=0, *, raw=False):
    flags &= ~(pdf.TEXT_USE_CID_FOR_UNKNOWN_UNICODE | pdf.TEXT_USE_GID_FOR_UNKNOWN_UNICODE)
    mode = "rawdict" if raw else "dict"
    result = page.get_text(mode, flags=flags)["blocks"]
    if not raw:
        if not any(UNKNOWN in span["text"] for span in _spans(result)):
            return result
        result = page.get_text("rawdict", flags=flags)["blocks"]
    broken = {s["font"] for s in _spans(result) if any(c["c"] == UNKNOWN for c in s["chars"])}
    if not broken:
        return result
    names = {name for name in broken if not (_SYMBOL.match(name) or _DECORATION.match(name))}
    try:
        recovered = _positions(page, names) if names else {}
    except (AttributeError, OSError, ValueError, RuntimeError, TypeError, OverflowError) as exc:
        # A damaged embedded font or unavailable system font must not prevent
        # rendering. The normal OCR pass handles the remaining text.
        log.debug("无法确定 PDF 字形，保留原图并尝试本地识别：%s", exc)
        recovered = {}
    for span in _spans(result):
        name = span["font"]
        for c in span["chars"]:
            if c["c"] != UNKNOWN:
                continue
            if ch := recovered.get((name, c["origin"])):
                c["c"] = ch
            elif _SYMBOL.match(name):
                c["c"] = OBJECT
            elif _DECORATION.match(name):
                c["c"] = " "
            else:
                c["c"] = " "
                c["unreadable"] = True
        if not raw:
            span["text"] = "".join(c["c"] for c in span.pop("chars"))
    return result
