"""Incremental, local-only course analysis, independent of the learner's reading position."""

from collections import defaultdict
from contextlib import nullcontext
from functools import lru_cache
import json
import threading

from . import action_check, atlas, atlas_steps, atlas_vision, lr_items, store, step_cues
from .atlas_links import is_lecture
from .config import ASSETS


@lru_cache(maxsize=128)
def _lock(course):
    return threading.RLock()


def _stamp(db, course, personal):
    row = db.execute(
        """SELECT c.revision,coalesce(e.epoch,0) AS epoch
                      FROM courses c LEFT JOIN atlas_epoch e ON e.course=c.id
                      WHERE c.id=? AND c.archived=0""",
        (course,),
    ).fetchone()
    if not row:
        raise ValueError("课程不存在或已归档。")
    epoch = row["epoch"] if personal else 0
    stamp = f"{row['revision']}:{epoch}:{atlas.VERSION}.{atlas_vision.FORMAT}"
    if course == "compiler":
        # Course notes and the exam index are overlays, not new imports.
        stamp += ":" + ".".join(
            str(path.stat().st_mtime_ns) if path.is_file() else "-"
            for path in (
                atlas.MATERIALS / f"compiler-{name}.tsv"
                for name in ("visual", "notes", "goals", "hints", "implicit", "sources")
            )
        )
    return stamp


def _transitions(deck, layout, db):
    # Use the existing native step cache. A new reading rule should not
    # invalidate every converted page or require another Office session.
    for raw in deck.get("pages", ()):
        entry = layout[raw["n"] - 1]
        if not entry.get("steps") or not lr_items.candidate(raw):
            continue
        record = db.execute(
            "SELECT payload FROM atlas_steps WHERE deck=? AND n=?", (deck["id"], raw["n"])
        ).fetchone()
        if record and (trace := lr_items.analyze(raw, json.loads(record[0]))):
            entry["itemTrace"] = trace
    return layout


def features(deck, transaction=None, *, measured=None):
    """Measure once. During import the deck is in the caller's transaction."""
    key = deck["id"]
    with nullcontext(transaction) if transaction is not None else store.database() as db:
        cached = db.execute("SELECT format,payload FROM atlas_features WHERE deck=?", (key,)).fetchone()
        if cached and cached[0] == atlas_vision.FORMAT:
            return _transitions(deck, json.loads(cached[1]), db)
        if cached and cached[0] == 6 and atlas_vision.FORMAT == 7:
            try:
                data = atlas_vision.refresh_contacts(ASSETS / key, json.loads(cached[1]))
            except (OSError, RuntimeError, ValueError) as exc:
                raise ValueError(f"无法核对《{deck['title']}》的本地 PDF，请检查资料是否完整。") from exc
            db.execute(
                "UPDATE atlas_features SET format=?,payload=? WHERE deck=? AND format=6",
                (atlas_vision.FORMAT, store.dumps(data), key),
            )
            return _transitions(deck, data, db)
    try:
        data = measured if measured is not None else atlas_vision.measure(ASSETS / key, deck["count"])
    except (OSError, RuntimeError, ValueError) as exc:
        raise ValueError(f"无法读取《{deck['title']}》的本地页面或 PDF，请检查资料是否完整。") from exc
    steps = atlas_steps.read(ASSETS / key / "source.pptx", deck["count"])
    for n, row in enumerate(data, 1):
        row["steps"] = len(steps[n]["frames"]) if n in steps else 0
        if row["steps"] and row["overprint"] >= 10:
            # Some slides end by dismissing the solution. Show the last
            # positive reveal rather than an empty table in the map.
            row["preview"] = max(
                (
                    i
                    for i, events in enumerate(steps[n]["frames"], 1)
                    if any(e["action"] == "in" for e in events)
                ),
                default=row["steps"],
            )
    with nullcontext(transaction) if transaction is not None else store.database() as db:
        db.execute(
            "INSERT OR REPLACE INTO atlas_features VALUES (?,?,?)",
            (key, atlas_vision.FORMAT, store.dumps(data)),
        )
        db.execute("DELETE FROM atlas_steps WHERE deck=?", (key,))
        db.executemany(
            "INSERT INTO atlas_steps VALUES (?,?,?)",
            [(key, n, store.dumps(value)) for n, value in steps.items()],
        )
        return _transitions(deck, data, db)


def steps(deck, n):
    p = page_at(deck, n)
    if not p["metrics"].get("steps"):
        raise ValueError("本页没有可读取的分步记录。")
    with store.database() as db:
        row = db.execute(
            """SELECT s.payload FROM atlas_steps s JOIN decks d ON d.id=s.deck
           JOIN courses c ON d.course=c.id WHERE s.deck=? AND s.n=? AND c.archived=0 AND d.archived=0""",
            (deck["id"], n),
        ).fetchone()
    if row is None:
        raise ValueError("课程已更新，请刷新后重新选择。")
    result = json.loads(row[0])
    result["cues"] = step_cues.for_page(deck["code"], n, len(result["frames"]))
    result["rules"] = step_cues.for_methods(deck["code"], n, len(result["frames"]), p.get("methodPages"))
    return result


def _corrections(db, course):
    overrides = defaultdict(dict)
    for row in db.execute(
        """SELECT deck,n,value FROM atlas_edits a JOIN decks d ON a.deck=d.id
                    WHERE d.course=? AND d.archived=0""",
        (course,),
    ):
        overrides[row["deck"]][row["n"]] = json.loads(row["value"])
    marks = db.execute("SELECT value FROM study WHERE course=? AND key='pageMarks'", (course,)).fetchone()
    choices = json.loads(marks[0]) if marks else {}
    safe = {}
    if isinstance(choices, dict):
        for deck, items in choices.items():
            if isinstance(items, dict):
                safe[deck] = {
                    k: v
                    for k, v in items.items()
                    if isinstance(v, dict)
                    and v.get("kind") in ("skip", "lab", "homework")
                    and isinstance(v.get("title", ""), str)
                }
    return overrides, safe


def build(book, geometry, **settings):
    """Resolve contrast links against cached click events, never a screenshot."""
    data = atlas.build(book, geometry, **settings)
    with store.database() as db:
        for deck in data["decks"]:
            cache = {}
            for p in deck["pages"]:
                for ref in p.get("contrasts", ()):
                    n = ref["n"]
                    target = deck["pages"][n - 1]
                    if target["protected"] or not target["metrics"].get("steps"):
                        continue
                    if n not in cache:
                        row = db.execute(
                            "SELECT payload FROM atlas_steps WHERE deck=? AND n=?", (deck["id"], n)
                        ).fetchone()
                        cache[n] = json.loads(row[0])["frames"] if row else []
                    if step := action_check.reveal(ref["quote"], cache[n]):
                        ref["step"] = step
    return data


def load(course, *, personal=True):
    # Keep private annotations out of tool responses, even before the first pageMarks save.
    view = "personal" if personal else "reference"
    with _lock(course):
        while True:
            with store.database() as db:
                db.execute("BEGIN")
                stamp = _stamp(db, course, personal)
                cached = db.execute(
                    "SELECT payload FROM atlas_results WHERE course=? AND view=? AND stamp=?",
                    (course, view, stamp),
                ).fetchone()
                if cached:
                    return json.loads(cached[0])
                edits, marks = _corrections(db, course) if personal else ({}, {})
            book = json.loads(store.snapshot(course))
            if not personal:
                # Derived titles can fall back to glossary terms. Filter *before*
                # clustering too, not just when serializing an MCP result.
                allowed = {t["name"] for t in book["terms"] if t["source"] not in ("assist", "user")}
                for d in book["decks"]:
                    for page in d["pages"]:
                        page["terms"] = [name for name in page["terms"] if name in allowed]
            geometry = {d["id"]: features(d) for d in book["decks"] if is_lecture(d)}
            data = build(book, geometry, edits=edits, marks=marks)
            data.update(stamp=stamp, revision=int(stamp.split(":")[0]))
            payload = store.dumps(data)
            with store.database() as db:
                db.execute("BEGIN IMMEDIATE")
                if stamp != _stamp(db, course, personal):
                    # An import, task correction or glossary edit completed while measuring.
                    continue
                db.execute(
                    "INSERT OR REPLACE INTO atlas_results VALUES (?,?,?,?)", (course, view, stamp, payload)
                )
            return data


def find_deck(data, did):
    deck = next((d for d in data["decks"] if d["id"] == did), None)
    if deck is None:
        raise ValueError("请选本课程中的一份有效课件。")
    return deck


def page_at(deck, n):
    if type(n) is not int or not 1 <= n <= deck["count"]:
        raise ValueError("请填写有效的原稿页码。")
    return deck["pages"][n - 1]


def _validate(value, n):
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError("校正内容格式无效。")
    cleaned = {}
    options = {
        "role": atlas.ROLES,
        "priority": atlas.PRIORITY,
        "join": ("start", "previous"),
        "state": ("checked", "pending"),
    }
    for key, raw in value.items():
        if key not in (*options, "title", "note", "question", "answer") or not isinstance(raw, str):
            raise ValueError("校正字段无效。")
        field = raw.strip()
        if not field:
            continue
        if key in options and field not in options[key]:
            raise ValueError("校正选项无效。")
        if n == 1 and key == "join" and field == "previous":
            raise ValueError("首页没有上一个片段。")
        cleaned[key] = field
    if bool(cleaned.get("question")) != bool(cleaned.get("answer")):
        raise ValueError("自测问题和答案需要一起填写。")
    return cleaned


def edit(course, body):
    """Compare-and-swap all user-confirmed edits as a single revision."""
    with _lock(course):
        data = load(course)
        deck = find_deck(data, body["deck"])
        changes = body["changes"]
        if not isinstance(changes, list) or not changes:
            raise ValueError("请选择需要校正的页面。")
        updates = {}
        for change in changes:
            page = page_at(deck, change["n"])
            n = page["n"]
            if n in updates:
                raise ValueError("不能重复提交同一页。")
            updates[n] = _validate(change["edit"], n)
        with store.database() as db:
            db.execute("BEGIN IMMEDIATE")
            if body["stamp"] != data["stamp"] or data["stamp"] != _stamp(db, course, True):
                raise ValueError("课程内容或校正已更新，请刷新后重试。")
            for n, value in updates.items():
                if value:
                    db.execute(
                        "INSERT OR REPLACE INTO atlas_edits VALUES (?,?,?)",
                        (deck["id"], n, store.dumps(value)),
                    )
                else:
                    db.execute("DELETE FROM atlas_edits WHERE deck=? AND n=?", (deck["id"], n))
            store.advance_atlas(db, course)
        return load(course)
