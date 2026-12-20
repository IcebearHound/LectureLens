"""Map explicit assessment evidence to teaching pages, without reading lab code into the atlas."""

from collections import defaultdict

from .content import MATERIALS
from .task_topics import TaskTopics


def is_lecture(deck):
    return deck["kind"] == "lecture" and not deck["sourceCode"]


def course_code(book, deck):
    code = deck["code"]
    return code if book["id"] == "compiler" and deck["id"] == "compiler-" + code else ""


def tasks_for(deck, marks):
    if not is_lecture(deck) or not marks:
        return deck["tasks"]
    tasks = [t for t in deck["tasks"] if str(t["n"]) not in marks]
    for key, mark in marks.items():
        if not (
            key.isdecimal() and 1 <= int(key) <= deck["count"] and mark.get("kind") in ("lab", "homework")
        ):
            continue
        n = int(key)
        prior = [t for t in deck["tasks"] if t["n"] == n]
        refs = list(dict.fromkeys(tuple(v) for t in prior for v in t["lessons"]))
        tasks.append(
            dict(
                n=n,
                end=n,
                kind=mark["kind"],
                lessons=refs,
                title=mark.get("title") or deck["pages"][n - 1]["title"],
                label=("实验" if mark["kind"] == "lab" else "作业") + f" · P{n}",
            )
        )
    return sorted(tasks, key=lambda t: t["n"])


def _exam():
    for line in (MATERIALS / "compiler-goals.tsv").read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            n, title, paths, goal = line.split("|")
            refs = [item.split(":") for item in paths.split()]
            yield int(n), title, [(code, int(num)) for code, num in refs], goal


def study_hints():
    """Learning prompts for the authenticated course pack, never generic matching rules."""
    out = defaultdict(list)
    hints = MATERIALS / "compiler-hints.tsv"
    if not hints.is_file():
        return out
    for line in hints.read_text(encoding="utf8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        label, title, entry, body = line.split("|")
        code, n, *step = entry.split(":")
        out[label].append((code, int(n), int(step[0]) if step else 0, title, body))
    return out


def assessments(book, marks):
    """A task link is not evidence that every page in a guide is itself assessed."""
    items = []
    pages = defaultdict(lambda: defaultdict(list))
    lessons = defaultdict(lambda: defaultdict(list))
    named = {course_code(book, d): d for d in book["decks"] if is_lecture(d) and course_code(book, d)}
    checkpoints = study_hints() if named else {}
    task_books = [(d, tasks_for(d, marks.get(d["id"], {}))) for d in book["decks"]]
    topics = TaskTopics(task_books)
    for d, tasks in task_books:
        for t in tasks:
            targets, missing, unresolved, hints = [], 0, [], []
            basis = "课程关联"
            for code, i in t["lessons"]:
                lecture = named.get(code)
                if not lecture or not 1 <= i <= len(lecture["guides"]):
                    missing += 1
                    continue
                targets.append(dict(deck=lecture["id"], guide=i, n=lecture["guides"][i - 1]["anchor"]))
            if not t["lessons"]:
                basis = "按题干和分问匹配"
                targets, unresolved = topics.for_question(d, t)
            elif course_code(book, d) or (
                t["label"] == "作业6" and t["title"] == "翻译模式：符号表与中间代码"
            ):
                for code, n, step, title, body in checkpoints.get(t["label"], ()):
                    if code not in named:
                        missing += 1
                        continue
                    did = named[code]["id"]
                    if not 1 <= n <= named[code]["count"]:
                        raise ValueError(f"作业提示引用无效：{code}/{n}")
                    hints.append(dict(deck=did, n=n, step=step, title=title, body=body))
                    pages[did][n].append(len(items))
            for target in targets:
                attached = lessons[target["deck"]][target["guide"]]
                if len(items) not in attached:
                    attached.append(len(items))
                if target.get("background"):
                    # A passing mention in another chapter is useful to the
                    # learner but doesn't make that page an exam objective.
                    continue
                owners = pages[target["deck"]][target["n"]]
                if len(items) not in owners:
                    owners.append(len(items))
            items.append(
                dict(
                    deck=d["id"],
                    n=t["n"],
                    kind=t["kind"],
                    label=t["label"],
                    title=t["title"],
                    basis=basis,
                    targets=targets,
                    hints=hints,
                    unresolved=unresolved,
                    missing=missing,
                )
            )
    if "exam" in named:
        for n, title, refs, goal in _exam():
            targets, missing = [], 0
            if not 1 <= n <= named["exam"]["count"]:
                raise ValueError("题型文件的页码与学习目标不匹配。")
            for code, index in refs:
                if code not in named:
                    missing += 1
                    continue
                d = named[code]
                if not 1 <= index <= d["count"] or d["pages"][index - 1]["outline"]:
                    raise ValueError(f"题型学习目标页码不正确：{code}/{index}")
                guide = next((i for i, g in enumerate(d["guides"], 1) if g["start"] <= index <= g["end"]), 0)
                targets.append(dict(deck=d["id"], guide=guide, n=index))
                pages[d["id"]][index].append(len(items))
            items.append(
                dict(
                    deck=named["exam"]["id"],
                    n=n,
                    kind="exam",
                    label=f"题型 · P{n}",
                    title=title,
                    basis="题型说明",
                    goal=goal,
                    targets=targets,
                    missing=missing,
                )
            )
    return items, lessons, pages
