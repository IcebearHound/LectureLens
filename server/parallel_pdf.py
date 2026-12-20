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


def _sheets(row, font):
    rows = []
    y = 119
    omit = False
    for p in row["parts"]:
        if p["type"] == "keep" or p.get("method") == "keep":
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
        for line in _wrap(prefix + text, font, 425, 14):
            if y > 680:
                yield rows
                rows = []
                y = 119
            rows.append((y, line, col))
            y += 23
        y += 6
    if not rows:
        rows = [(119, "未提取到可翻译的英文，请对照左侧原页。", AMBER)]
    if omit and y < 657 and not row["noText"]:
        rows.append((y + 9, "图表、独立算式、标识符和页码保留在原页。", MUTED))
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
                for j, lines in enumerate(_sheets(row, font)):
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
                    for y, line, col in lines:
                        put(710, y, line, 14, col)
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
