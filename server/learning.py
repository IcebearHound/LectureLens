"""Compile an offline reading path from the same page evidence as the atlas.

A reading *unit* has one entry page and a short list of other stops in
the original. Its range retains even the pages that were not selected.
The layout is frozen per document; adding another file or editing a term
doesn't transfer a learner's progress, notes or quiz history to a new page.
"""

from collections import defaultdict
import json
import re

from . import atlas
from .indexer import cloze, key_pages, looks_like_cover
from .kinds import QUESTION, heading_kind, simple

_CONTEXT = atlas.SKIP | {"task", "recap", "aside"}


def lecture_prose(raw):
    """Do not extract definitions from a chat invite or from a problem statement."""
    for p in raw:
        start = p["text"][:200] or p.get("ocr", "")[:200]
        heads = [p["title"], *start.splitlines()[:2]]
        if any(
            atlas.ADMIN.match(h) or re.match("扫码|群聊|课程资料|联系方式", h) or heading_kind(h)
            for h in heads
        ):
            continue
        if re.fullmatch(
            r"(?i)(?:about the )?(?:instructor|lecturer|teaching assistants?)", p["title"]
        ) and re.search(r"(?im)^(?:office|education|research interests|office hours)\s*:", p["text"]):
            continue
        if QUESTION.search(simple(start)):
            continue
        yield p


def _topic(title, fallback):
    label = atlas.clean_heading(title)
    return label or fallback


def _summary_page(info, base):
    """Choose an entry point, not the most crowded final animation frame."""
    row = info.result
    p = info.raw
    native = row["metrics"]["native"]
    score = {
        "concept": 6,
        "method": 7,
        "diagram": 4,
        "reason": 4,
        "analogy": 4,
        "example": 3,
        "code": 3,
        "step": 1,
    }.get(row["role"], 0)
    score += 5 if base and base.get("quiz") else 0
    score += 2 if row["priority"] == "key" else 0
    score += 2 if info.heading else 0
    score += min(2, native / 70)
    if row["metrics"].get("overprint", 0) >= 10:
        score -= 2
    if not native and not p.get("ocr"):
        score -= 2
    return score


def _readings(group, base):
    """Keep worked evidence beside definitions, including untitled visuals."""
    choices = []
    for info in group:
        n = info.raw["n"]
        if n in base or info.result["priority"] == "key":
            choices.append(info)
    choices = choices or group
    candidates = {x.raw["n"] for x in choices}
    lead = max(choices, key=lambda x: _summary_page(x, base.get(x.raw["n"])))
    picks = {lead.raw["n"]}
    seen = {lead.result["role"]}
    if len(group) > 1:
        picks.add(group[0].raw["n"])
        seen.add(group[0].result["role"])
    for x in group:
        p = x.result
        role = p["role"]
        if (
            p["n"] in candidates
            and role not in seen
            and role not in {"step", "unknown"}
            or p["targets"]
            or p.get("contrasts")
            or {"reorder", "constraint", "connections", "contrast", "flow", "version", "move"}
            & set(p["issues"])
            or p.get("methodPages")
            or role == "method"
        ):
            picks.add(p["n"])
        if p["n"] in picks:
            seen.add(role)
    if len(group) > 1:
        # The end of a derivation can be the only page showing the result.
        last = group[-1]
        if last.result["role"] in {"step", "example", "reason", "diagram"}:
            picks.add(last.raw["n"])
    return lead.raw["n"], [dict(n=x.raw["n"], role=x.result["role"]) for x in group if x.raw["n"] in picks]


def _slice(group, base):
    # In a short lecture all slides may share a single running header.
    # New explicit definitions and separate worked examples still matter.
    start, has_quiz = 0, False
    for i, x in enumerate(group):
        first = group[start]
        quiz = bool(base.get(x.raw["n"], {}).get("quiz"))
        if i > start and quiz and has_quiz and (not x.section or x.heading and x.heading != first.heading):
            yield group[start:i]
            start = i
            has_quiz = False
        has_quiz |= quiz
    yield group[start:]


def _hold(info):
    row = info.result
    return bool(
        row.get("contrasts")
        or row["metrics"].get("ruleViolations")
        or {"reorder", "constraint", "connections", "flow", "version", "move"} & set(row["issues"])
    )


def _distinguish(plan, pages):
    """Identical section titles aren't identical learning units."""
    groups = defaultdict(list)
    for unit in plan:
        groups[unit["title"]].append(unit)
    for title, units in groups.items():
        if len(units) == 1:
            continue
        used = set()
        for unit in units:
            n = unit["anchor"]
            info = pages[n - 1]
            role = atlas.ROLES[info.result["role"]]
            heading = atlas.clean_heading(info.heading)
            if heading and (
                len(heading) > 20
                or atlas.compact(heading) in atlas.compact(title)
                or info.result["protected"]
                or re.match(r"^(?:[【(]|\d)", heading)
            ):
                heading = ""
            prefix = re.match(r"^\d+(?:\.\d+)+", info.raw["section"])
            candidates = [
                heading,
                role,
                prefix[0] if prefix and not info.result.get("restoredSection") else "",
            ]
            suffix = next((s for s in candidates if s and s not in used and s != title), f"P{n}")
            used.add(suffix)
            unit["title"] = title + " · " + suffix


def make_path(d, geometry, glossary):
    raw = d["pages"]
    legacy = key_pages(raw, glossary)
    base = {g["anchor"]: g for g in legacy}
    initial = dict(d, guides=legacy)
    pages = atlas.classify(initial, geometry, {}, {}, {}, {}, {})
    parts = atlas.segment_deck(initial, pages, [], {})
    for info in pages:
        if _hold(info) and info.raw["n"] in base:
            base[info.raw["n"]]["quiz"] = None
    plan = []
    for part in parts:
        group = pages[part["start"] - 1 : part["end"]]
        if group[0].result["role"] in _CONTEXT:
            continue
        if (
            len(group) == 1
            and len(legacy) > 1
            and looks_like_cover(group[0].raw)
            and group[0].raw["n"] not in base
        ):
            continue
        for section in _slice(group, base):
            anchor, trail = _readings(section, base)
            p = raw[anchor - 1]
            name = part["title"]
            if len(section) != len(group):
                name = _topic(p["title"], name)
            if d["count"] == 1:
                name = _topic(p["title"], name)
            if len(section) == 1 and section[0].result["role"] == "exam":
                name = f"{name} · P{anchor}"
            label = pages[anchor - 1].result.get("restoredSection", p["section"])
            if not atlas.caption(p) or re.match(r"^第.{1,5}章", label):
                label = name
            plan.append(
                dict(
                    start=section[0].raw["n"],
                    end=section[-1].raw["n"],
                    anchor=anchor,
                    title=name,
                    section=label,
                    trail=trail,
                    **({"holdQuiz": True} if _hold(pages[anchor - 1]) else {}),
                )
            )
    if not plan:
        # A deck with only a cover or course announcements remains readable.
        p = raw[0]
        return [
            dict(
                start=1,
                end=len(raw),
                anchor=1,
                title=p["title"],
                section=p["title"],
                trail=[],
                contextOnly=True,
            )
        ]
    _distinguish(plan, pages)
    # Only schedule a verbatim repeat once in a new deck. Don't move the
    # learner's original page anchor or change an existing lesson plan.
    stems = {}
    for unit in plan:
        if unit.get("holdQuiz"):
            continue
        entry = raw[unit["anchor"] - 1]
        quiz = cloze(entry, glossary)
        if not quiz:
            continue
        key = (quiz["options"][quiz["answer"]], atlas.compact(quiz["q"]))
        if key in stems:
            unit["repeatQuiz"] = dict(n=stems[key], name=key[0])
        else:
            stems[key] = unit["anchor"]
    return plan


def _unit(path, pages, glossary):
    entry = pages[path["anchor"] - 1]
    all_pages = pages[path["start"] - 1 : path["end"]]
    names = list(dict.fromkeys([*entry["terms"], *(t for p in all_pages for t in p["terms"])]))
    return dict(
        **path,
        kind="extract",
        summary="",
        steps=[],
        terms=names,
        tip="",
        quiz=cloze(entry, glossary)
        if not (path.get("contextOnly") or path.get("holdQuiz") or path.get("repeatQuiz"))
        else None,
    )


def guides(db, d, glossary):
    from .atlas_store import features

    row = db.execute("SELECT path FROM lesson_paths WHERE deck=?", (d["id"],)).fetchone()
    if row:
        plan = json.loads(row[0])
    else:
        plan = make_path(d, features(d, db), glossary)
        db.execute("INSERT INTO lesson_paths VALUES (?,?)", (d["id"], json.dumps(plan, ensure_ascii=False)))
    return [_unit(x, d["pages"], glossary) for x in plan]


def freeze_existing(db):
    """Keep old numbered bookmarks usable after this feature is installed."""
    for row in db.execute("""SELECT s.payload FROM snapshots s WHERE EXISTS (
        SELECT 1 FROM decks d WHERE d.course=s.course AND d.code=''
        AND NOT EXISTS (SELECT 1 FROM lesson_paths l WHERE l.deck=d.id))""").fetchall():
        for d in json.loads(row[0])["decks"]:
            if d.get("code") or not d.get("guides") or d.get("kind", "lecture") != "lecture":
                continue
            fixed = [{k: g[k] for k in ("start", "end", "anchor", "title", "section")} for g in d["guides"]]
            db.execute(
                "INSERT OR IGNORE INTO lesson_paths VALUES (?,?)",
                (d["id"], json.dumps(fixed, ensure_ascii=False)),
            )
