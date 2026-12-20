"""Read-only integrity check for the prepared CompilerPrinciple course and its page images."""

import json
from pathlib import Path
import sys
from collections import Counter

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server import store
from server.bootstrap import PAGES
from server.config import ASSETS, DB
from server.content import task_descriptions


def inspect():
    if not DB.is_file():
        raise SystemExit("Prepare the course with server.bootstrap first.")
    book = json.loads(store.snapshot("compiler"))
    decks = {d["code"]: d for d in book["decks"] if d["code"]}
    if set(decks) != set(PAGES):
        raise SystemExit("This check requires every chapter to be active, including 题型.")
    terms = {t["name"] for t in book["terms"]}
    count = Counter()
    questions = {}
    for d in book["decks"]:
        for t in d["tasks"]:
            assert 1 <= t["n"] <= t["end"] <= d["count"]
            for code, n in t["lessons"]:
                assert 1 <= n <= len(decks[code]["guides"]), t
            if d["code"]:
                assert d["kind"] == "lecture" and t["kind"] == "homework"
                questions[d["code"], t["n"], t["label"]] = t["title"]
        if not d["code"] and d["kind"] in ("lab", "homework"):
            assert d["tasks"] and len(d["pages"]) == d["count"]
            assert all(1 <= e["n"] <= d["count"] for e in d["toc"])
            if d["sourceCode"]:
                assert all(p.get("source") for p in d["pages"])
            count[d["kind"]] += len(d["tasks"])
            count["supplementary_pages"] += d["count"]
            folder = ASSETS / d["id"]
            assert store.deck_file(folder, d["filename"]).is_file()
            for p in d["pages"]:
                assert set(p["terms"]) <= terms
                with Image.open(folder / f"{p['n']}.webp") as img:
                    img.load()
                if not (folder / "on-demand").exists():
                    with Image.open(folder / f"{p['n']}.png") as img:
                        img.load()
    assert questions == {key: value[0] for key, value in task_descriptions().items()}, questions
    count["slide_tasks"] = len(questions)
    count["task_pages"] = len({(code, n) for code, n, _ in questions})
    for t in book["terms"]:
        if t["deck"]:
            source = next(d for d in book["decks"] if d["id"] == t["deck"])
            assert 1 <= t["page"] <= source["count"], t["name"]
            if t["source"] in ("course", "assist", "user"):
                assert t["name"] in source["pages"][t["page"] - 1]["terms"], t["name"]
    for code, n in PAGES.items():
        d = decks[code]
        folder = ASSETS / d["id"]
        assert store.deck_file(folder, d["filename"]).is_file()
        assert len(d["pages"]) == d["count"] == n
        for g in d["guides"]:
            assert 1 <= g["start"] <= g["anchor"] <= g["end"] <= n
            assert not d["pages"][g["anchor"] - 1]["outline"]
            assert g["quiz"] and g["summary"] and g["tip"] and g["steps"]
            assert set(g["terms"]) <= terms
            count["guides"] += 1
        for i, page in enumerate(d["pages"], 1):
            assert i == page["n"] and page["title"]
            assert set(page["terms"]) <= terms
            for name, x, y, w, h, white in page["hits"]:
                assert name in page["terms"] and white in (0, 1)
                assert 0 <= x < x + w <= 10000 and 0 <= y < y + h <= 10000
            count["pages"] += 1
            count["with_text"] += bool(page["text"] or page.get("ocr"))
            count["ocr"] += bool(page.get("ocr"))
            count["with_terms"] += bool(page["terms"])
            count["hotspots"] += len(page["hits"])
            for ext, max_side in (("png", 1920), ("webp", 320)):
                with Image.open(folder / f"{i}.{ext}") as img:
                    img.load()
                    assert max(img.size) == max_side and abs(img.width / img.height - page["ratio"]) < 0.01
                    if ext == "webp":
                        assert any(high - low > 5 for low, high in img.convert("RGB").getextrema()), (
                            d["title"],
                            i,
                        )
                    count[ext] += 1
        print(f"{d['title']} · {n} 页", flush=True)
    count["terms"] = len(terms)
    print(dict(count))


if __name__ == "__main__":
    inspect()
