"""Install local editorial lessons, with the same source checks as the AI writer.

The importer is an explicit local command, not a file type accepted on the web.
Deck identities, lengths and all citations are checked before any write.
"""

import argparse
import json
import re
from pathlib import Path

from . import lessons, store


def _unit(deck, rows):
    head, intro, image, *rest = rows
    pages, key, kind, title, question = head
    if not re.fullmatch("[a-z][a-z0-9-]*", key):
        raise ValueError("需要稳定的英文小写短名")
    start, end = map(int, pages.split("-"))
    if not 1 <= start <= end <= deck["count"]:
        raise ValueError("来源页号超出课件范围")
    bridge, takeaway, trap = intro
    page, caption = image
    steps, terms, doubts, tables = [], [], [], []
    quiz = example = None
    for row in rest:
        if row[0] == "+":
            _, name, en, meaning, ex, ref, *quote = row
            if not quote:
                i = int(ref) - 1
                if not 0 <= i < len(steps):
                    raise ValueError("概念引证需要对应的推理步骤")
                ref, quote = steps[i]["page"], [steps[i]["quote"]]
            (literal,) = quote
            terms.append(dict(name=name, en=en, meaning=meaning, example=ex, page=int(ref), quote=literal))
        elif row[0] == "@":
            _, label, *columns = row
            tables.append(dict(title=label, columns=columns, rows=[]))
        elif row[0] == ":":
            _, step, *cells = row
            if not tables:
                raise ValueError("推导表缺少表头")
            tables[-1]["rows"].append(dict(step=int(step), cells=cells))
        elif row[0] == "=":
            _, given, *work, result = row
            example = dict(given=given, work=work, result=result)
        elif row[0] == "?":
            _, q, *options, answer, why = row
            quiz = dict(q=q, options=options, answer=int(answer), why=why)
        elif row[0] == "!":
            _, n, reason = row
            doubts.append(dict(page=int(n), reason=reason))
        else:
            n, literal, label, mark, body, why = row
            steps.append(dict(page=int(n), quote=literal, title=label, mark=mark, body=body, why=why))
    source = {p["n"]: (p["text"], p.get("ocr", "")) for p in deck["pages"][start - 1 : end]}
    packet = dict(
        start=start,
        end=end,
        pages=list(source),
        evidence=source,
        figures=sorted({x["page"] for x in steps + terms if not x["quote"]}),
    )
    material = dict(
        title=title,
        question=question,
        kind=kind,
        bridge=bridge,
        takeaway=takeaway,
        trap=trap,
        figure=dict(page=int(page), caption=caption),
        steps=steps,
        terms=terms,
        example=example,
        quiz=quiz,
        doubts=doubts,
        tables=tables,
    )
    return deck["id"], "editor:" + key, lessons.validate(store.dumps(material), packet, editorial=True)


def parse(book, path):
    rows = path.read_text("utf-8-sig").strip().splitlines()
    field, key, count = rows.pop(0).split("|")
    if field not in {"code", "title", "id"} or not key:
        raise ValueError(f"{path.name}: 需要课件定位标记")
    matches = [
        d for d in book["decks"] if d[field] == key and d["kind"] == "lecture" and d["count"] == int(count)
    ]
    if len(matches) != 1:
        raise ValueError(f"{path.name}: 课件名称、编号或页数不匹配")
    group = []
    for i, line in enumerate([*rows, ""], 2):
        if line.startswith("#"):
            continue
        if line.strip():
            group.append([x.strip() for x in line.split("|")])
        elif group:
            try:
                yield _unit(matches[0], group)
            except (IndexError, ValueError) as e:
                raise ValueError(f"{path.name}:{i - len(group)} {group[0][0]}：{e}") from e
            group = []


def install(course, folder, dry_run=False):
    with store.index_lock:
        book = json.loads(store.snapshot(course))
        rows = [r for path in sorted(folder.glob("*.lesson")) for r in parse(book, path)]
        if not rows or len({(d, k) for d, k, _ in rows}) != len(rows):
            raise ValueError("没有可安装的精讲，或同一课件内短名重复。")
        if not dry_run:
            # A corrected edition must keep the learner's hide flag, URL, notes and completion.
            with store.database() as db:
                db.executemany(
                    """INSERT INTO studio_lessons(id,deck,anchor,provider,spec,body)
                       VALUES (?,?,?,'editor',?,?) ON CONFLICT(deck,spec) DO UPDATE SET
                       body=excluded.body,anchor=excluded.anchor WHERE studio_lessons.provider='editor'""",
                    [(store.uid(), d, unit["start"], k, store.dumps(unit)) for d, k, unit in rows],
                )
        return len(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("course")
    parser.add_argument("folder", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if not args.check:
        store.init()
    print(f"{'核对' if args.check else '安装'} {install(args.course, args.folder, args.check)} 节精讲")
