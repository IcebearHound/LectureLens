"""Read the local course pack. Every concept and guide links to actual source pages."""

from pathlib import Path

# Public builds use these static files without initialising the local library.
MATERIALS = Path(__file__).resolve().parents[1] / "materials"
TITLES = {
    "01": "编译器概述",
    "02": "文法与语言设计",
    "03": "词法分析",
    "04": "语法分析",
    "07": "语法制导翻译和中间代码生成",
    "08": "中间代码优化",
    "11": "目标代码生成",
    "exam": "题型说明",
}


def read_terms(code: str, deck_id: str):
    src = MATERIALS / f"{code}.terms"
    if not src.exists():
        return
    for row in src.read_text(encoding="utf-8").splitlines():
        if not row:
            continue
        page, rest = row.split(" ", 1)
        name, en, aliases, meaning, example, *extra = rest.split("|")
        yield dict(
            name=name,
            en=en,
            aliases=[a for a in aliases.split(",") if a],
            meaning=meaning,
            example=example,
            tip=extra[0] if extra else "",
            deck=deck_id,
            page=int(page),
            source="course",
        )


def parse_guide(path: Path) -> list[dict]:
    result = []
    section = ""
    for block in path.read_text(encoding="utf-8").strip().split("\n\n"):
        lines = block.strip().splitlines()
        if lines[0].startswith("# "):
            section = lines.pop(0)[2:]
        spec, title = lines[0].split(" ", 1)
        interval, focus, kind, answer = spec.split(":")
        start, end = map(int, interval.split("-"))
        steps = [line.split("|") for line in lines[3:-2]]
        if not section or not all(len(step) == 3 for step in steps):
            raise ValueError(f"{path}: malformed example at {title}")
        question, right, distractor, other, reason = lines[-1].split("|")
        # The browser stores the selected option index. A title edit must not
        # move that option or change the answer to a previously attempted quiz.
        order = int(answer)
        if not 0 <= order < 3:
            raise ValueError(f"{path}: invalid answer index at {title}")
        choices = [distractor, other]
        choices.insert(order, right)
        result.append(
            dict(
                section=section,
                title=title,
                kind=kind,
                start=start,
                end=end,
                anchor=int(focus),
                summary=lines[1],
                terms=lines[2].split("/"),
                steps=steps,
                tip=lines[-2],
                quiz=dict(q=question, options=choices, answer=order, why=reason),
            )
        )
    return result


def guides_for(code: str) -> list[dict]:
    return parse_guide(MATERIALS / f"{code}.guide")


def task_descriptions():
    rows = {}
    path = MATERIALS / "homework.tsv"
    if not path.is_file():
        return rows
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        code, n, label, title, refs = line.split("|")
        rows[code, int(n), label] = title, [(x.split(":")[0], int(x.split(":")[1])) for x in refs.split(",")]
    return rows
