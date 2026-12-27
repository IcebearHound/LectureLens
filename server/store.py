"""SQLite catalog. The local search index is replaceable; study records are independent."""

from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
import threading
from typing import Literal
from uuid import uuid4

from .config import ASSETS, DB
from .content import guides_for, read_terms, task_descriptions
from .documents import source_pages
from . import expressions
from .indexer import Matcher, discover, compact
from .kinds import recognize, outline_for, project_title, tasks_for, SOURCE
from . import learning
from .render import raw_pages, visible_hits

# Mutations that rebuild a course snapshot must not race each other.
index_lock = threading.RLock()


def dumps(payload):
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def uid():
    return uuid4().hex[:20]


@contextmanager
def database(path: Path | None = None):
    conn = sqlite3.connect(path or DB, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def init(path: Path | None = None):
    with database(path) as db:
        db.execute("PRAGMA journal_mode=WAL")
        first_paths = not db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='lesson_paths'"
        ).fetchone()
        db.executescript("""
        CREATE TABLE IF NOT EXISTS groups (
          id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE);
        CREATE TABLE IF NOT EXISTS courses (
          id TEXT PRIMARY KEY, gid TEXT REFERENCES groups(id), name TEXT NOT NULL,
          archived INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
          UNIQUE(gid,name));
        CREATE TABLE IF NOT EXISTS decks (
          id TEXT PRIMARY KEY, course TEXT NOT NULL REFERENCES courses(id),
          title TEXT NOT NULL, filename TEXT NOT NULL, code TEXT NOT NULL DEFAULT '',
          count INTEGER NOT NULL, size INTEGER NOT NULL, position INTEGER NOT NULL,
          archived INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS definitions (
          course TEXT REFERENCES courses(id), name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(course,name));
        CREATE TABLE IF NOT EXISTS ignored (
          course TEXT REFERENCES courses(id), name TEXT NOT NULL, PRIMARY KEY(course,name));
        CREATE TABLE IF NOT EXISTS snapshots (
          course TEXT PRIMARY KEY REFERENCES courses(id), payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS index_inputs (
          course TEXT PRIMARY KEY REFERENCES courses(id), revision INTEGER NOT NULL,
          discovered TEXT NOT NULL, reading_order TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS lesson_paths (
          deck TEXT PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE, path TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS study (
          course TEXT REFERENCES courses(id), key TEXT NOT NULL, value TEXT NOT NULL,
          PRIMARY KEY(course,key));
        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY, course TEXT REFERENCES courses(id), filename TEXT NOT NULL,
          status TEXT NOT NULL, message TEXT NOT NULL, current INTEGER NOT NULL DEFAULT 0,
          total INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT (unixepoch()));
        CREATE TABLE IF NOT EXISTS import_progress (
          job TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, batch TEXT NOT NULL,
          bytes INTEGER NOT NULL DEFAULT 0, percent INTEGER NOT NULL DEFAULT 0,
          gpu TEXT NOT NULL DEFAULT '', gpu_pages INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS import_batch ON import_progress(batch);
        CREATE TABLE IF NOT EXISTS materials (
          id TEXT PRIMARY KEY, hint TEXT NOT NULL DEFAULT '', choice TEXT NOT NULL DEFAULT '',
          detected TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', toc TEXT NOT NULL DEFAULT '[]');
        CREATE TABLE IF NOT EXISTS answers (
          course TEXT REFERENCES courses(id), provider TEXT NOT NULL, prompt TEXT NOT NULL,
          content TEXT NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch()),
          PRIMARY KEY(course,provider,prompt));
        CREATE TABLE IF NOT EXISTS usage (
          day TEXT PRIMARY KEY, calls INTEGER NOT NULL DEFAULT 0, hits INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS studio_lessons (
          id TEXT PRIMARY KEY, deck TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
          anchor INTEGER NOT NULL, provider TEXT NOT NULL, spec TEXT NOT NULL, body TEXT NOT NULL,
          hidden INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT (unixepoch()),
          UNIQUE(deck, spec));
        CREATE TABLE IF NOT EXISTS teaching_drafts (
          id TEXT PRIMARY KEY, deck TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
          parent TEXT, stamp TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch()));
        CREATE INDEX IF NOT EXISTS teaching_drafts_deck ON teaching_drafts(deck);
        CREATE TABLE IF NOT EXISTS studio_translations (
          deck TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE, n INTEGER NOT NULL,
          provider TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(deck,n));
        CREATE TABLE IF NOT EXISTS studio_memory (
          course TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
          engine TEXT NOT NULL, prompt TEXT NOT NULL, result TEXT NOT NULL, flag TEXT NOT NULL,
          PRIMARY KEY(course,engine,prompt));
        CREATE TABLE IF NOT EXISTS studio_jobs (
          id TEXT PRIMARY KEY, course TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
          status TEXT NOT NULL, info TEXT NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch()));
        CREATE TABLE IF NOT EXISTS atlas_features (
          deck TEXT PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE,
          format INTEGER NOT NULL, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS atlas_steps (
          deck TEXT REFERENCES decks(id) ON DELETE CASCADE, n INTEGER NOT NULL, payload TEXT NOT NULL,
          PRIMARY KEY(deck,n));
        CREATE TABLE IF NOT EXISTS atlas_epoch (
          course TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE, epoch INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS atlas_edits (
          deck TEXT REFERENCES decks(id) ON DELETE CASCADE, n INTEGER NOT NULL, value TEXT NOT NULL,
          PRIMARY KEY(deck,n));
        CREATE TABLE IF NOT EXISTS atlas_results (
          course TEXT REFERENCES courses(id) ON DELETE CASCADE, view TEXT NOT NULL, stamp TEXT NOT NULL,
          payload TEXT NOT NULL, PRIMARY KEY(course,view));
        """)
        # Reading preference belongs to the material, not the transient import job
        # or personal study records. Older courses keep their original entry point.
        if "ppt_first" not in {r["name"] for r in db.execute("PRAGMA table_info(materials)")}:
            db.execute("ALTER TABLE materials ADD COLUMN ppt_first INTEGER NOT NULL DEFAULT 0")
        db.execute("INSERT OR IGNORE INTO groups VALUES ('default','我的课程')")
        if first_paths:
            learning.freeze_existing(db)
        # One-time upgrade of old, already-rendered courses. Never re-convert
        # files, overwrite personal notes, or change any deck/page identifiers.
        for row in db.execute("""SELECT course,payload FROM snapshots
              WHERE json_array_length(payload,'$.decks')>0 AND json_type(payload,'$.decks[0].kind') IS NULL""").fetchall():
            book = json.loads(row["payload"])
            for deck in book["decks"]:
                if not deck["code"]:
                    classify(db, deck["id"], deck["filename"], deck["pages"])
            rebuild(row["course"], db)


def catalog():
    with database() as db:
        result = {"groups": [dict(g) for g in db.execute("SELECT * FROM groups ORDER BY rowid")]}
        result["courses"] = [
            dict(c)
            for c in db.execute("""
          SELECT c.*, count(d.id) AS decks, coalesce(sum(d.count),0) AS pages
          FROM courses c LEFT JOIN decks d ON d.course=c.id AND d.archived=0
          GROUP BY c.id ORDER BY c.rowid""")
        ]
        result["jobs"] = [
            dict(j)
            for j in db.execute("""SELECT j.*, p.batch, p.gpu, p.gpu_pages AS gpuPages,
              CASE WHEN j.status IN ('done','duplicate','error') THEN 100 ELSE p.percent END AS percent,
              coalesce(nullif(m.choice,''),m.detected,'') AS kind, m.reason AS basis
              FROM jobs j LEFT JOIN materials m ON m.id=j.id
              LEFT JOIN import_progress p ON p.job=j.id ORDER BY j.rowid DESC""")
        ]
        return result


def study(course):
    with database() as db:
        return {
            r["key"]: json.loads(r["value"])
            for r in db.execute("SELECT * FROM study WHERE course=?", (course,))
        }


def save(course, changes):
    with database() as db:
        for key, val in changes.items():
            if key == "pageMarks":
                previous = db.execute(
                    "SELECT value FROM study WHERE course=? AND key='pageMarks'", (course,)
                ).fetchone()
                if (json.loads(previous[0]) if previous else {}) != (val or {}):
                    advance_atlas(db, course)
            if val is None:
                db.execute("DELETE FROM study WHERE course=? AND key=?", (course, key))
            else:
                db.execute("INSERT OR REPLACE INTO study VALUES (?,?,?)", (course, key, dumps(val)))


def advance_atlas(db, course):
    db.execute(
        """INSERT INTO atlas_epoch VALUES (?,1)
             ON CONFLICT(course) DO UPDATE SET epoch=epoch+1""",
        (course,),
    )


def snapshot(course):
    with database() as db:
        row = db.execute("SELECT payload FROM snapshots WHERE course=?", (course,)).fetchone()
        if row:
            return row[0]
        if not db.execute("SELECT id FROM courses WHERE id=?", (course,)).fetchone():
            raise ValueError("这门课程不存在。")
        return dumps(dict(id=course, decks=[], terms=[], archived=[], ignored=[]))


def deck_file(folder, filename):
    ext = Path(filename).suffix.lower()
    return folder / ("document.pdf" if ext == ".pdf" else "source" + ext)


def classify(db, ident, filename, pages, hint=""):
    toc = pages[0].get("toc", [])
    kind, reason = recognize(filename, hint, pages, toc)
    db.execute(
        """INSERT INTO materials(id,hint,detected,reason,toc) VALUES (?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET detected=excluded.detected,reason=excluded.reason,toc=excluded.toc""",
        (ident, hint, kind, reason, dumps(toc)),
    )


_TERM_INDEX = 2  # discovery, term spelling and glyph placement are cached together


def _prior_index(db, course):
    """Only the inputs committed alongside this exact snapshot may be reused."""
    row = db.execute(
        """SELECT s.payload, i.discovered, i.reading_order FROM snapshots s
            JOIN courses c ON c.id=s.course
            LEFT JOIN index_inputs i ON i.course=s.course AND i.revision=c.revision
            WHERE s.course=?""",
        (course,),
    ).fetchone()
    if not row:
        return {}, None, {}
    prior, found = json.loads(row[0]), json.loads(row[1]) if row[1] else None
    if not isinstance(found, dict) or found.get("version") != _TERM_INDEX:
        return prior, None, {}
    return prior, found, json.loads(row[2] or "{}")


def _discover_pages(deck, previous, prepared):
    """Prepare new Office layers once. Only text and structure survive the first pass."""
    folder = ASSETS / deck["id"]
    raw = raw_pages(folder)
    if deck["kind"] != "lecture":
        yield from raw
        return
    if Path(deck["filename"]).suffix.lower() == ".pptx":
        before = previous.get(deck["id"], {})
        deck["aligned"] = True
        if before.get("kind") == "lecture" and before.get("aligned"):
            records = before["pages"]
        else:
            records = []
            prepared[deck["id"]] = records
            enriched = expressions.prepare(deck_file(folder, deck["filename"]), raw, deck["count"], records)
            yield from learning.lecture_prose(enriched)
            return
        prepared[deck["id"]] = records
        for p, info in zip(raw, records, strict=True):
            if "passages" in info:
                p["passages"] = info["passages"]
            yield from learning.lecture_prose((p,))
    else:
        yield from learning.lecture_prose(raw)


def _indexed_pages(deck, matcher, previous, reading_order, same_words, prepared):
    folder = ASSETS / deck["id"]
    # Imported document IDs are immutable. Re-rendering or replacing the OCR
    # layer explicitly uses a full rebuild, bypassing all previous layouts.
    if (
        previous
        and same_words
        and len(reading_order) == deck["count"]
        and (not prepared or prepared is previous)
    ):
        for page, words in zip(previous, reading_order, strict=True):
            page["terms"] = list(words)
        return previous

    pages = []
    for raw in raw_pages(folder):
        page = matcher.on_page(raw)
        old = previous[page["n"] - 1] if previous else None
        if old and (same_words or old["hits"] == page["hits"]):
            # Old installations have visible boxes but not the original word order yet.
            page["hits"] = old["hits"]
        else:
            visible_hits(page, folder / f"{page['n']}.webp")
        pages.append(page)
    if deck["kind"] == "lecture":
        if prepared or previous:
            for page, old in zip(pages, prepared or previous, strict=True):
                for field in expressions.FIELDS:
                    if field in old:
                        page[field] = old[field]
        else:
            expressions.attach(deck_file(folder, deck["filename"]), pages)
    if deck["sourceCode"]:
        chunks = source_pages(deck_file(folder, deck["filename"]), deck["filename"])
        for page, chunk in zip(pages, chunks, strict=True):
            page["source"] = chunk
            page["title"] = chunk["name"]
    return pages


def rebuild(course, db=None, *, change: Literal["full", "materials", "terms"] = "full"):
    if db is None:
        with index_lock, database() as conn:
            return rebuild(course, conn, change=change)
    prior, found, order = _prior_index(db, course) if change != "full" else ({}, None, {})
    old_decks = {d["id"]: d for d in prior.get("decks", ())}
    decks, archived = [], []
    for row in db.execute(
        """SELECT d.*, m.detected, m.choice, m.reason, m.toc, m.ppt_first FROM decks d
              LEFT JOIN materials m ON d.id=m.id WHERE course=? ORDER BY position, d.rowid""",
        (course,),
    ):
        deck = {key: row[key] for key in ("id", "title", "filename", "code", "count")}
        detected = row["detected"] or "lecture"
        deck.update(
            kind=row["choice"] or detected,
            detected=detected,
            manual=bool(row["choice"]),
            basis=row["reason"] or ("课程章节" if row["code"] else "原有课件"),
            sourceCode=Path(row["filename"]).suffix.lower() in SOURCE | {".zip"},
        )
        if row["ppt_first"] and deck["kind"] == "lecture":
            deck["pptFirst"] = True
        if row["archived"]:
            archived.append(deck)
            continue
        deck["toc"] = json.loads(row["toc"] or "[]")
        decks.append(deck)
    base = [term for d in decks if d["code"] for term in read_terms(d["code"], d["id"])]
    # Shared course terms remain available when just their source deck was archived.
    for d in archived:
        if d["code"] and any(v["code"] for v in decks):
            base.extend(dict(t, deck="", page=0) for t in read_terms(d["code"], d["id"]))
    # Glyph boxes dominate memory. Stream one deck at a time instead of holding
    # every file in a large course in memory during the two passes.
    ignored = [
        r["name"] for r in db.execute("SELECT name FROM ignored WHERE course=? ORDER BY rowid", (course,))
    ]
    suppressed = {compact(name) for name in ignored}
    # Discovery uses the unedited source only. The original definitions also
    # supply the quizzes when the learner rewrites or restores a term.
    prepared = {}
    local_sources = {}
    if isinstance(found, dict):
        local_sources, found = found["lectures"], found["terms"]
    if change != "terms" or found is None:
        local_sources = {}
        found = discover(
            (
                dict(
                    d,
                    raw=_discover_pages(d, old_decks, prepared),
                )
                for d in decks
                if not d["code"] and not d["sourceCode"] and d["kind"] in ("lecture", "textbook")
            ),
            base,
            per_lecture=local_sources,
        )
    base += [t for t in found if compact(t["name"]) not in suppressed]
    terms = {compact(t["name"]): t for t in base}
    originals = {t["name"]: t for t in base}
    visible = {d["id"] for d in decks}
    for row in db.execute("SELECT value FROM definitions WHERE course=?", (course,)):
        term = json.loads(row[0])
        if term["deck"] not in visible:
            term.update(deck="", page=0)
        terms[compact(term["name"])] = term
    matcher = Matcher(terms.values())
    previous_matcher = Matcher(prior["terms"]) if old_decks and order else None
    same_words = bool(
        previous_matcher
        and matcher.names == previous_matcher.names
        and matcher.rules == previous_matcher.rules
        and matcher.strict == previous_matcher.strict
    )
    next_order = {}
    by_name = {t["name"]: t for t in terms.values()}
    names = by_name.keys()
    priority = {
        t["name"]: {"user": 0, "assist": 1, "definition": 1, "course": 2, "excerpt": 3, "scan": 4}[
            t["source"]
        ]
        for t in terms.values()
    }
    descriptions = task_descriptions() if course == "compiler" else {}
    for deck in decks:
        did = deck["id"]
        old = old_decks.get(did)
        previous = old["pages"] if old and old["kind"] == deck["kind"] else None
        if previous and old.get("aligned"):
            deck["aligned"] = True
        items = _indexed_pages(deck, matcher, previous, order.get(did, []), same_words, prepared.get(did))
        # Save the actual page order before title/source ranking and before
        # adding manual links. Restoring a definition must undo both effects.
        next_order[did] = [list(page["terms"]) for page in items]
        for term in terms.values():
            if term["deck"] == deck["id"]:
                linked = items[term["page"] - 1]["terms"]
                if term["name"] not in linked:
                    # A longer label can own the glyphs (e.g. LR(1)分析表
                    # vs LR(1)), and a diagram may have no text at all.
                    # Keep the direct source link without faking a hitbox.
                    linked.append(term["name"])
        for page in items:
            title_terms = {name for _, _, name in matcher.in_text(page["section"] + " " + page["title"])}
            page["terms"].sort(
                key=lambda name: (
                    priority[name],
                    not deck["code"] and (by_name[name]["deck"] != did or by_name[name]["page"] != page["n"]),
                    name not in title_terms,
                )
            )
        # Fill-in questions are based on the original slide, not on edited explanations.
        guides = []
        deck["pages"] = items
        deck["tasks"] = tasks_for(deck, course, descriptions)
        if deck["kind"] == "lecture":
            deck["homeworkIndex"] = 1
            if deck["code"]:
                guides = guides_for(deck["code"])
            else:
                sources = local_sources.get(did, {})
                glossary = (
                    originals | {k: v for k, v in sources.items() if k in originals} if sources else originals
                )
                guides = learning.guides(db, deck, glossary)
        for g in guides:
            if not (1 <= g["start"] <= g["anchor"] <= g["end"] <= len(items)):
                raise ValueError(f"{deck['title']}：精讲与原课件的页码不一致。")
            unknown = set(g["terms"]) - names
            if unknown:
                raise ValueError(f"精讲缺少术语：{'、'.join(unknown)}")
        deck["guides"] = guides
        if deck["kind"] == "textbook":
            deck["toc"] = outline_for(items, deck["toc"])
        if deck["kind"] == "lab" and deck["sourceCode"]:
            deck["title"], deck["related"] = project_title(deck["title"], items, course)
            deck["tasks"] = tasks_for(deck, course, descriptions)
    data = dict(id=course, decks=decks, terms=list(terms.values()), archived=archived, ignored=ignored)
    db.execute("INSERT OR REPLACE INTO snapshots VALUES (?,?)", (course, dumps(data)))
    db.execute("UPDATE courses SET revision=revision+1 WHERE id=?", (course,))
    discovery = dict(version=_TERM_INDEX, terms=found, lectures=local_sources)
    db.execute(
        """INSERT OR REPLACE INTO index_inputs(course,revision,discovered,reading_order)
           SELECT id,revision,?,? FROM courses WHERE id=?""",
        (dumps(discovery), dumps(next_order), course),
    )
    return data


def ignore(course, name, hidden):
    with index_lock, database() as db:
        if hidden:
            book = json.loads(snapshot(course))
            term = next((t for t in book["terms"] if t["name"] == name), None)
            if not term or term["source"] in ("user", "assist", "course"):
                raise ValueError("只有自动提取的词条可以忽略。")
            db.execute("INSERT OR IGNORE INTO ignored VALUES (?,?)", (course, name))
        else:
            db.execute("DELETE FROM ignored WHERE course=? AND name=?", (course, name))
        rebuild(course, db, change="terms")


def define(course, term, remove=False):
    with index_lock, database() as db:
        if remove:
            db.execute("DELETE FROM definitions WHERE course=? AND name=?", (course, term["name"]))
        else:
            old = json.loads(snapshot(course))
            previous = next((t for t in old["terms"] if compact(t["name"]) == compact(term["name"])), None)
            if not previous and any(
                compact(term["name"]) == compact(alias)
                for t in old["terms"]
                for alias in [*t["aliases"], t["en"]]
                if alias
            ):
                raise ValueError("这已是一个词条的别名。请先在术语库搜索，再编辑原有词条。")
            if previous:
                term.update(name=previous["name"], aliases=previous["aliases"])
                if not term["en"]:
                    term["en"] = previous["en"]
            if (
                term["deck"]
                and not db.execute(
                    "SELECT 1 FROM decks WHERE id=? AND course=? AND archived=0 AND count>=?",
                    (term["deck"], course, term["page"]),
                ).fetchone()
            ):
                raise ValueError("请选取本课程的有效页码。")
            for name in old.get("ignored", []):
                if compact(name) == compact(term["name"]):
                    db.execute("DELETE FROM ignored WHERE course=? AND name=?", (course, name))
            db.execute(
                "INSERT OR REPLACE INTO definitions VALUES (?,?,?)", (course, term["name"], dumps(term))
            )
        rebuild(course, db, change="terms")


def batch_sources(db, course, revision):
    row = db.execute(
        """SELECT s.payload FROM courses c JOIN snapshots s ON s.course=c.id
                   WHERE c.id=? AND c.revision=? AND c.archived=0""",
        (course, revision),
    ).fetchone()
    if not row:
        raise ValueError("课程内容已更新，请刷新后重新选择。")
    return {
        t["name"]: t for t in json.loads(row["payload"])["terms"] if t["source"] not in ("user", "assist")
    }


def apply_batch(course, revision, approved):
    """Apply only confirmed explanations. Source locations and aliases cannot be changed by a model."""
    with index_lock, database() as db:
        db.execute("BEGIN IMMEDIATE")
        available = batch_sources(db, course, revision)
        if not approved:
            raise ValueError("请先勾选要保留的释义。")
        for item in approved:
            original = available.pop(item["name"], None)
            if not original:
                raise ValueError("所选词条不存在、已编辑或重复，请重新选择。")
            term = dict(
                original, source="assist", meaning=item["meaning"], example=item["example"], tip=item["tip"]
            )
            db.execute(
                "INSERT INTO definitions(course,name,value) VALUES (?,?,?)",
                (course, term["name"], dumps(term)),
            )
        rebuild(course, db, change="terms")


def add_deck(db, course, deck_id, title, filename, count, code=""):
    size = deck_file(ASSETS / deck_id, filename).stat().st_size
    seq = db.execute("SELECT COALESCE(MAX(position),0)+1 FROM decks WHERE course=?", (course,)).fetchone()[0]
    db.execute(
        """INSERT INTO decks (id,course,title,filename,code,count,size,position)
                  VALUES (?,?,?,?,?,?,?,?)""",
        (deck_id, course, title, filename, code, count, size, seq),
    )
