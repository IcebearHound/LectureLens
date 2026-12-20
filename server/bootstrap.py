"""Seed the supplied course locally. Original files and personal paths never enter source control."""

from argparse import ArgumentParser
from pathlib import Path
import shutil

from .config import ASSETS, ROOT
from .lesson_pack import install
from .content import TITLES
from .store import init, database, deck_file, add_deck, rebuild
from .render import render, load_raw
from .ocr import ensure_layer

PAGES = dict(zip(TITLES, (140, 83, 144, 173, 208, 202, 53, 4)))


def bootstrap(source: Path | None, scan=False, refresh_text=False):
    init()
    ready = []
    for code, title in TITLES.items():
        deck_id = f"compiler-{code}"
        folder = ASSETS / deck_id
        filename = (
            "题型.pptx"
            if code == "exam"
            else f"编译原理Ch{code}-{title}" + (".pdf" if code == "11" else ".pptx")
        )
        if source is not None and not deck_file(folder, filename).exists():
            folder.mkdir(exist_ok=True)
            shutil.copyfile(source / filename, deck_file(folder, filename))
        if refresh_text or not (folder / "raw.json.gz").exists():
            print("导入", filename, flush=True)
            pages = render(
                folder, lambda desc, n, count: print(desc, n, count, flush=True) if n % 25 == 0 else None
            )
        else:
            pages = load_raw(folder)
            if scan:
                print("检查图片文字", filename, flush=True)
                ensure_layer(folder, pages, supplement=True)
        if len(pages) != PAGES[code]:
            raise ValueError(f"{filename} 版本与精讲页码不符，请作为新课件导入。")
        ready.append((deck_id, title, filename, len(pages), code))
    with database() as db:
        db.execute(
            "UPDATE groups SET name='大三上' WHERE id='default' AND name='我的课程' AND NOT EXISTS (SELECT 1 FROM courses)"
        )
        db.execute("INSERT OR IGNORE INTO courses(id,gid,name) VALUES ('compiler','default','编译原理')")
        for row in ready:
            if not db.execute("SELECT 1 FROM decks WHERE id=?", (row[0],)).fetchone():
                add_deck(db, "compiler", *row)
            elif refresh_text:
                db.execute("DELETE FROM atlas_features WHERE deck=?", (row[0],))
        obj = rebuild("compiler", db)
        print(
            f"编译原理：{len(obj['decks'])} 份资料，{sum(d['count'] for d in obj['decks'])} 页，"
            f"{len(obj['terms'])} 个术语，{sum(len(d['guides']) for d in obj['decks'])} 个主题"
        )
    folder = ROOT / "materials" / "deep"
    if folder.is_dir() and len([d for d in obj["decks"] if d["code"] and d["kind"] == "lecture"]) == len(
        TITLES
    ):
        print(f"核读补讲：{install('compiler', folder)} 节")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path)
    parser.add_argument("--scan", action="store_true", help="补建 Windows 本地图片文字索引")
    parser.add_argument("--refresh-text", action="store_true", help="复用已有 PDF 和图片，重新提取文字坐标")
    args = parser.parse_args()
    bootstrap(args.source, args.scan, args.refresh_text)
