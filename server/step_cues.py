"""Teaching checkpoints on click groups, not slide or video timestamps."""

from collections import defaultdict
from functools import lru_cache

from .content import MATERIALS

NAMES = {"in": "出现", "out": "退出", "move": "移动", "accent": "强调"}


@lru_cache(maxsize=1)
def _read(updated):
    result = defaultdict(list)
    for line in (MATERIALS / "compiler-cues.tsv").read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        code, page, step, title, note = (field.strip() for field in line.split("|"))
        group = result[code, int(page)]
        step = int(step)
        if not title or not note or step < 1 or (group and step <= group[-1]["step"]):
            raise ValueError(f"分步讲解缺内容、重复或顺序有误：{code}/{page}/{step}")
        group.append(dict(step=step, title=title, note=note))
    return dict(result)


def checkpoints():
    return _read((MATERIALS / "compiler-cues.tsv").stat().st_mtime_ns)


def for_page(code, n, count):
    if not code:
        return []
    cues = checkpoints().get((code, n), [])
    if cues and cues[-1]["step"] > count:
        raise ValueError(f"分步讲解超出原稿：{code}/{n}")
    return [dict(c, end=cues[j + 1]["step"] - 1 if j + 1 < len(cues) else count) for j, c in enumerate(cues)]


def current(cues, step):
    return next((item for item in cues if item["step"] <= step <= item["end"]), None)


@lru_cache(maxsize=1)
def _rule_index(updated):
    """Join verified slide regions to click ranges. Coordinates are in thousandths of slide height."""
    index = defaultdict(list)
    seen = set()
    for line in (MATERIALS / "compiler-rules.tsv").read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        code, m, n, spans, band, title, note = (s.strip() for s in line.split("|"))
        page, demo = int(m), int(n)
        top, bottom = map(int, band.split("-"))
        if not 0 < page < demo or not 0 <= top < bottom <= 1000 or not title or not note:
            raise ValueError(f"算法定位的页码、范围或讲解有误：{code}/{m}")
        for span in spans.split(","):
            start, _, end = span.partition("-")
            first, last = int(start), int(end or start)
            if first < 1 or last < first:
                raise ValueError(f"演示区间有误：{code}/{n} 第 {span} 步")
            for i in range(first, last + 1):
                key = code, page, demo, i
                if key in seen:
                    raise ValueError(f"算法定位重复：{key}")
                seen.add(key)
            index[code, demo].append(
                dict(method=page, step=first, end=last, top=top, bottom=bottom, title=title, note=note)
            )
    return {k: sorted(rows, key=lambda x: (x["step"], x["method"])) for k, rows in index.items()}


def rules():
    return _rule_index((MATERIALS / "compiler-rules.tsv").stat().st_mtime_ns)


def for_methods(code, n, count, methods):
    if not code or not methods:
        return []
    rows = [r for r in rules().get((code, n), ()) if r["method"] in methods]
    if any(r["end"] > count for r in rows):
        raise ValueError(f"算法定位超出原稿：{code}/{n}")
    return rows


def describe(events):
    def label(text):
        rows = text.splitlines()
        if len(rows) > 1 and len(set(rows)) == 1 and rows[0].strip():
            return rows[0] + f"（共 {len(rows)} 处）"
        return text or "无文字图形"

    return "\n".join(NAMES[e["action"]] + "：" + label(e["text"]) for e in events)
