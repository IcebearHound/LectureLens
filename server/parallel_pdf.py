"""Readable side-by-side export. Keep the actual original, not a re-typeset guess."""

from pathlib import Path
import re

import pymupdf as pdf

from .config import ASSETS
from .render import PDF_LOCK

INK = (0.12, 0.19, 0.25)
GREEN = (0.04, 0.40, 0.36)
MUTED = (0.32, 0.39, 0.43)
AMBER = (0.65, 0.31, 0.06)


def _wrap(text, font, width, sz):
    tokens = re.findall(r"[A-Za-z0-9_./+-]+|.", text.replace("\n", " "))
    line = ""
    remaining = width
    for token in tokens:
        w = font.text_length(token, fontsize=sz)
        if w > remaining and line:
            yield line.rstrip()
            remaining = width
            line = ""
        if w > width:
            for c in token:
                v = font.text_length(c, fontsize=sz)
                if v > remaining:
                    yield line.rstrip()
                    line = ""
                    remaining = width
                line += c
                remaining -= v
        elif line or token.strip():
            line += token
            remaining -= w
    if line.strip():
        yield line.rstrip()


def _clip(box, bounds, maximum=425, size=15):
    """Use the printed fraction bars and scripts, not their PDF character codes."""
    a, b, c, d, em = box
    source = pdf.Rect(
        a * bounds.width / 10000,
        b * bounds.height / 10000,
        c * bounds.width / 10000,
        d * bounds.height / 10000,
    )
    width = min(em * size, maximum, 530 * source.width / source.height)
    return source, width, width * source.height / source.width


def _tokens(text, runs, font, bounds):
    """Each inline expression is one unbreakable item, even when it spans lines."""

    def words(s):
        for token in re.findall(r"[A-Za-z0-9_./+-]+|.", s.replace("\n", " ")):
            width = font.text_length(token, fontsize=14)
            if width <= 425:
                yield token, width, 17
            else:
                for char in token:
                    yield char, font.text_length(char, fontsize=14), 17

    start = 0
    for label, box in runs:
        pos = text.find(label, start)
        if pos < 0:
            continue
        yield from words(text[start:pos])
        yield _clip(box, bounds, size=14)
        start = pos + len(label)
    yield from words(text[start:])


def _lines(text, runs, font, bounds):
    def place(tokens):
        x = 0
        items = []
        for token, width, h in tokens:
            if isinstance(token, str) and items and isinstance(items[-1][1], str):
                items[-1][1] += token
            else:
                items.append([x, token, width, h])
            x += width
        return items, max(17, max(t[2] for t in tokens))

    row = []
    x = 0
    for token, width, h in _tokens(text, runs, font, bounds):
        if row and x + width > 425:
            # Keep sentence punctuation with the preceding word or equation.
            # Never break an inline crop into individual glyphs.
            carry = []
            if isinstance(token, str) and not token.strip():
                yield place(row)
                row, x = [], 0
                continue
            while row and isinstance(row[-1][0], str) and not row[-1][0].strip():
                x -= row.pop()[1]
            if x + width > 425 and row:
                closing = isinstance(token, str) and token[0] in "，。；：、！？）》」』】”’…,.!?;:)]"
                opening = isinstance(row[-1][0], str) and row[-1][0][-1] in "（《「『【“‘(["
                if (closing or opening) and width + row[-1][1] <= 425:
                    carry.append(row.pop())
                elif closing and not isinstance(row[-1][0], str) and width < 40:
                    box, w, hh = row.pop()
                    carry.append((box, 425 - width, hh * (425 - width) / w))
                if row:
                    yield place(row)
                row = carry
                x = sum(w for _, w, _ in carry)
        if not row and isinstance(token, str) and not token.strip():
            continue
        row.append((token, width, h))
        x += width
    if row:
        yield place(row)


def _sheets(row, font, bounds):
    rows = []
    y = 97
    omit = False
    blocks = {a: (b, box) for a, b, box in row.get("mathBlocks", [])}
    cursor = 0
    while cursor < len(row["parts"]):
        if cursor in blocks:
            cursor, box = blocks[cursor]
            if not box:
                continue
            source, width, height = _clip(box, bounds)
            space = 687 - y
            # Keep a derivation with the line that introduces it when a
            # small reduction suffices. Never squeeze an unreadable block
            # into the remaining margin or change the crop's proportions.
            if 0.88 * height <= space < height and width * space / height >= 11 * box[4]:
                width *= space / height
                height = space
            if rows and y + height > 687:
                yield rows
                rows, y = [], 97
            rows.append(((425 - width) / 2, y, (source, width, height), None))
            y += height + 13
            continue
        p = row["parts"][cursor]
        cursor += 1
        if p.get("unclearScan"):
            omit = True
            continue
        if (p["type"] == "keep" or p.get("method") == "keep") and not p.get("mathRuns"):
            if p.get("broken") or p["en"].strip():
                omit = True
            continue
        text = p.get("zh") or p["en"]
        review = p.get("flag") or p.get("broken") or p.get("ocr")
        col = AMBER if review else INK
        prefix = "待核 · " if review else ""
        if p.get("fromPage"):
            prefix += f"接 P{p['fromPage']} · "
        if p.get("continues"):
            text += f"  （可能续至 P{p['continues']}）"
        runs = p.get("mathRuns", [])
        paragraphs = [(prefix + text, p.get("zhRuns", runs))]
        if p.get("substitutionRisk"):
            paragraphs = [("代入关系待核 · " + p["en"], runs)]
            if hint := p.get("substitutionHint"):
                paragraphs.append(("建议读作 · " + hint, runs))
        elif p.get("mathMissing"):
            paragraphs = [("原式 · " + p["en"], runs), ("公式待核 · " + text, p.get("zhRuns", []))]
        for paragraph, clips in paragraphs:
            for items, height in _lines(paragraph, clips, font, bounds):
                if rows and y + height > 687:
                    yield rows
                    rows, y = [], 97
                for x, item, width, h in items:
                    if isinstance(item, str):
                        rows.append((x, y + (height + 10) / 2, item, col))
                    else:
                        rows.append((x, y + (height - h) / 2, (item, width, h), None))
                y += height + 6
        y += 6
    if not rows:
        rows = [(0, 119, "未提取到可翻译的英文，请对照左侧原页。", AMBER)]
    if omit and y < 657 and not row["noText"]:
        rows.append((0, y + 12, "其余图表和标记请对照左侧原页。", MUTED))
    yield rows


def build(did, data, path: Path):
    if len(data["pages"]) != data["count"] or any(p["n"] != i for i, p in enumerate(data["pages"], 1)):
        raise ValueError("全文尚未翻完，请先续译剩余部分。")
    with PDF_LOCK:
        original = pdf.open(ASSETS / did / "document.pdf")
        out = pdf.open()
        font = pdf.Font("cjk")
    toc = []
    try:
        for row in data["pages"]:
            n = row["n"]
            with PDF_LOCK:
                source_page = original[n - 1]
                for j, lines in enumerate(_sheets(row, font, source_page.rect)):
                    pg = out.new_page(width=1180, height=740)
                    pg.draw_rect(pdf.Rect(0, 0, 671, 740), color=None, fill=(0.957, 0.968, 0.974))
                    pg.draw_line((36, 72), (636, 72), color=(0.80, 0.85, 0.86), width=0.8)
                    pg.draw_line((710, 72), (1141, 72), color=(0.77, 0.84, 0.82), width=0.8)
                    pg.insert_text(
                        (36, 46),
                        "LECTURELENS    /    " + str(n).zfill(2),
                        fontname="hebo",
                        fontsize=14,
                        color=GREEN,
                    )
                    pg.insert_text((1078, 717), f"{n} / {data['count']}", fontsize=10, color=MUTED)
                    # The PDF's text layer and diagram labels remain selectable.
                    if original[n - 1].get_contents():
                        pg.show_pdf_page(pdf.Rect(28, 94, 643, 680), original, n - 1)
                    tw = pdf.TextWriter(pg.rect)

                    def put(x, y, s, size, color):
                        nonlocal tw
                        tw.append((x, y), s, font=font, fontsize=size)
                        tw.write_text(pg, color=color)
                        tw = pdf.TextWriter(pg.rect)

                    title = next(_wrap(data["title"], font, 415, 14), "")
                    put(215, 46, title, 14, INK)
                    put(710, 48, "中文对照" + (f"  ·  续 {j}" if j else ""), 20, GREEN)
                    put(
                        955,
                        48,
                        "局部重译"
                        if row.get("mixed")
                        else "离线机器翻译"
                        if row["provider"] == "offline"
                        else "AI 翻译",
                        12,
                        MUTED,
                    )
                    for x, y, line, col in lines:
                        if isinstance(line, str):
                            put(710 + x, y, line, 14, col)
                        else:
                            clip, width, height = line
                            target = pdf.Rect(710 + x, y, 710 + x + width, y + height)
                            if source_page.rotation:
                                pixels = source_page.get_pixmap(clip=clip, matrix=pdf.Matrix(3, 3))
                                pg.insert_image(target, pixmap=pixels)
                            else:
                                pg.show_pdf_page(target, original, n - 1, clip=clip)
                    put(36, 717, "原稿  ·  请以原页的图、数字和公式为准", 11, MUTED)
                    if row["issues"]:
                        put(710, 717, "橙色标出识字或翻译待核处", 11, AMBER)
                    if not j:
                        toc.append([1, f"第 {n} 页", len(out)])
        with PDF_LOCK:
            out.set_metadata({"title": data["title"] + " · 中英对照", "producer": "LectureLens"})
            out.set_toc(toc)
            out.subset_fonts()
            out.save(path, deflate=True, garbage=3)
    finally:
        with PDF_LOCK:
            original.close()
            out.close()
