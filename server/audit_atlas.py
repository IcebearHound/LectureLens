"""Reproducible course coverage audit. No model, learner marks or network required."""

import argparse
from collections import Counter, defaultdict
import csv
import filecmp
import json
from pathlib import Path
import re

import pymupdf as pdf

from . import action_check, atlas, atlas_store, step_cues, store, storyboard, table_rules
from .atlas_links import is_lecture
from .atlas_plan import eligible
from .config import ASSETS, HOME
from .expressions import reading
from .indexer import Matcher, compact


def _values(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, list):
        for item in obj:
            yield from _values(item)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k != "terms":
                yield from _values(v)


def _ref(d, n):
    return f"{d['code'] or d['id']}:P{n}"


def _span(x):
    return f"P{x['start']}" + (f"–{x['end']}" if x["end"] != x["start"] else "")


def _sheet(folder, name, rows):
    with (folder / name).open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        for row in rows:
            writer.writerow(
                [
                    "'" + s if isinstance(s, str) and s.lstrip().startswith(("=", "+", "-", "@")) else s
                    for s in row
                ]
            )


def _check(valid, message):
    if not valid:
        raise ValueError("核验失败：" + message)


def _validate_relations(deck, rows):
    """Recompute every comparison by label from the indexed cells for the CSV."""
    notes = []
    for page in deck["pages"]:
        for rule in page.get("precedence", ()):
            if rule["source"] != page["n"]:
                continue
            relation = page["tables"][rule["relation"] - 1]
            if rule["sample"] is None:
                notes.append(
                    f"- {_ref(deck, page['n'])}：相等项合并后有严格不等环，无法构造优先函数。无解的例子本身不算原稿错误。"
                )
            trials = [
                (f["n"], deck["pages"][f["n"] - 1]["tables"][f["table"] - 1], f["failures"])
                for f in rule["functions"]
            ]
            if rule["sample"]:
                trials.append((0, [relation[0], *rule["sample"]], []))
            for n, grid, failures in trials:
                fg = {k: dict(zip(grid[0][1:], map(int, entries), strict=True)) for k, *entries in grid[1:]}
                total = 0
                errors = []
                name = _ref(deck, n) if n else "本机构造的一组解"
                for left, *cells in relation[1:]:
                    for right, expected in zip(relation[0][1:], cells, strict=True):
                        if not expected:
                            continue
                        total += 1
                        f, g = fg["f"][left], fg["g"][right]
                        actual = "≐" if f == g else "⋖" if f < g else "⋗"
                        if expected != actual:
                            errors.append(
                                dict(left=left, right=right, expected=expected, actual=actual, f=f, g=g)
                            )
                        rows.append(
                            [
                                _ref(deck, page["n"]),
                                name,
                                left,
                                right,
                                expected,
                                f,
                                g,
                                actual,
                                "符合" if actual == expected else "不符",
                            ]
                        )
                _check(total == rule["defined"] and errors == failures, name + " 复算与知识地图不符")
                where = "；".join(
                    f"行 {e['left']}、列 {e['right']} 应为 {e['expected']}，f 取 {e['f']}，g 取 {e['g']}，得到 {e['actual']}"
                    for e in errors
                )
                notes.append(
                    f"- {name} 对照 {_ref(deck, page['n'])}：{total - len(errors)}/{total} 个有定义的格子符合。"
                    + where
                )
    return notes


def _terms(book, data, port):
    """Distinguish an explicit lesson link from a name/alias mention in prose."""
    lectures = {d["id"]: d for d in book["decks"] if is_lecture(d)}
    mapped = {d["id"]: d for d in data["decks"]}
    terms = [t for t in book["terms"] if t["deck"] in lectures and t["source"] not in {"assist", "user"}]
    matcher = Matcher(terms)
    named, text, additions = defaultdict(list), defaultdict(list), defaultdict(list)
    for d in data["decks"]:
        orig = lectures[d["id"]]
        for guides, table in ((orig["guides"], text), (d["cards"], additions)):
            for g in guides:
                if g.get("kind") == "extract":
                    continue
                ref = _ref(d, g.get("anchor", g["start"]))
                for name in g.get("terms", ()):
                    named[name].append(ref)
                for name in dict.fromkeys(t for _, _, t in matcher.in_text("\n".join(_values(g)))):
                    table[name].append(ref)
    rows = [
        [
            "术语",
            "来源",
            "原页标注",
            "精讲直接关联",
            "精讲正文或题解出现",
            "补讲或自测出现",
            "最先匹配依据",
            "来源页名称或别名",
            "隐含概念对照",
            "对照位置",
        ]
    ]
    counts = Counter()
    for term in terms:
        d = lectures[term["deck"]]
        name = term["name"]
        n = term["page"]
        _check(1 <= n <= d["count"] and term["meaning"].strip(), f"术语来源：{name}")
        page = d["pages"][n - 1]
        hit = name in page["terms"]
        counts["hit"] += int(hit)
        # A term can be attached to the right slide with no matching
        # glyphs. Check independently of the longest-match highlighter.
        match = Matcher([term])
        layer = next(
            (
                kind
                for kind, value in [
                    ("正文", page["text"]),
                    ("原稿公式", "\n".join(page.get("formulas", ()))),
                    ("图片识字", page.get("ocr", "")),
                ]
                if value and next(match.in_text(value), None)
            ),
            "仅关联",
        )
        counts[layer] += 1
        clue = data["implicit"].get(name)
        if layer == "仅关联" and term["source"] == "course":
            _check(clue is not None, f"来源页没有术语文本，缺少图例或推演依据：{name}")
        link = ""
        if clue:
            _check(
                clue["deck"] == d["id"] and all(clue[k].strip() for k in ("reason", "question", "answer")),
                f"术语对照不完整：{name}",
            )
            counts["对照"] += 1
            link = _link(book["id"], d, clue["n"], port)
            if clue["step"]:
                steps = atlas_store.steps(mapped[d["id"]], clue["n"])
                _check(
                    any(c["step"] == clue["step"] for c in steps["cues"]), f"隐含概念缺少对应步骤提示：{name}"
                )
                link += "/" + str(clue["step"])
        evidence = (
            "精讲关联"
            if named[name]
            else "精讲提及"
            if text[name]
            else "补讲提及"
            if additions[name]
            else "仅词表"
        )
        counts[evidence] += 1
        rows.append(
            [
                name,
                _ref(d, n),
                "是" if hit else "否",
                "；".join(named[name]),
                "；".join(text[name]),
                "；".join(additions[name]),
                evidence,
                layer,
                clue["reason"] if clue else "",
                link,
            ]
        )
    counts["total"] = len(terms)
    return rows, counts


def _frames(folder, n, total, inspect):
    file = storyboard.location(folder, n)
    if not file.is_file():
        return 0, [], []
    blank = []
    same = []
    with pdf.open(file) as doc:
        _check(len(doc) == total, f"{folder.name}/P{n}：步骤与图像数不一致")
        if inspect:
            previous = None
            for i, page in enumerate(doc, 1):
                scale = 400 / page.rect.width
                pix = page.get_pixmap(matrix=pdf.Matrix(scale, scale), alpha=False)
                pixels = pix.samples
                if pix.is_unicolor:
                    blank.append(i)
                if previous == pixels:
                    # Some consecutive clicks re-trigger the same object. Keep
                    # the original numbering and distinguish these from missing frames.
                    if storyboard.image(folder, n, i - 1) == storyboard.image(folder, n, i):
                        same.append(i)
                previous = pixels
    return total, blank, same


def _link(course, d, n, port):
    return f"http://127.0.0.1:{port}/#/{course}/map/{d['id']}/{n}"


def _pairs(data, port):
    """Check bidirectional links, and that the real player exposes each cited rule."""
    pairs = [
        ["课件", "算法原页", "算法", "演示原页", "演示", "点击步数", "定位区间数", "页眉处理", "对照阅读"]
    ]
    bands = [
        [
            "课件",
            "算法原页",
            "演示原页",
            "开始步",
            "结束步",
            "对应位置",
            "上界‰",
            "下界‰",
            "本步依据",
            "分步对照",
        ]
    ]
    demos = set()
    annotated = set()
    covered = set()
    cid = data["course"]
    for d in data["decks"]:
        for demo in d["pages"]:
            n = demo["n"]
            rules = step_cues.rules().get((d["code"], n), [])
            if not demo.get("methodPages") and not rules:
                continue
            demos.add((d["id"], n))
            _check(
                bool(demo.get("methodPages")) and eligible(demo) and demo["metrics"]["steps"] >= 3,
                _ref(d, n) + " 演示或算法引用已失效",
            )
            value = atlas_store.steps(d, n)
            _check(value["rules"] == rules, _ref(d, n) + " 算法行与演示未能对应")
            target = _link(cid, d, n, port)
            for m in demo["methodPages"]:
                source = d["pages"][m - 1]
                _check(
                    eligible(source) and source["role"] == "method" and source.get("examplePage") == n,
                    _ref(d, m) + " 算法配对错误",
                )
                rows = [r for r in rules if r["method"] == m]
                at = rows[0]["step"] if rows else 1
                if rows:
                    annotated.add((d["id"], m))
                pairs.append(
                    [
                        d["title"],
                        m,
                        source["label"],
                        n,
                        demo["label"],
                        len(value["frames"]),
                        len(rows),
                        "前后文恢复"
                        if source.get("restoredSection") or demo.get("restoredSection")
                        else "同一小节",
                        f"{target}/{at}/{m}",
                    ]
                )
                for r in rows:
                    start, end = r["step"], r["end"]
                    _check(
                        all(value["frames"][i - 1] for i in range(start, end + 1)),
                        _ref(d, m) + " 算法引用空步骤",
                    )
                    covered.update((d["id"], n, i) for i in range(start, end + 1))
                    bands.append(
                        [
                            d["title"],
                            m,
                            n,
                            start,
                            end,
                            r["title"],
                            r["top"],
                            r["bottom"],
                            r["note"],
                            f"{target}/{start}/{m}",
                        ]
                    )
    _check(len(pairs) - 1 == data["stats"]["paired"], "算法配对数与知识地图不符")
    summary = f"已将 [**{len(pairs) - 1} 张算法页**](methods.csv) 与 {len(demos)} 张同节演示互相链接。"
    if annotated:
        summary += f"其中 {len(annotated)} 张算法原图可随演示定位到具体行，共 [**{len(bands) - 1} 个对照区间**](rules.csv)，涉及 {len(covered)} 个不同点击步。位置按原稿核读标记；只有导入后仍匹配的算法和演示才显示。"
    return pairs, bands, summary


def _targets(data, decks, port):
    counts = Counter()
    rows = [["类型", "来源", "目标", "完成标准", "当前资料的学习落点", "分步提示及参考入口", "待补数量"]]
    for goal in data["objectives"]:
        kind = goal["kind"]
        counts[kind] += 1
        missing = goal["missing"]
        targets = []
        for ref in goal["targets"]:
            d = decks[ref["deck"]]
            p = atlas_store.page_at(d, ref["n"])
            if p["role"] in atlas.SKIP | {"task", "aside"}:
                missing += 1
            targets.append(_link(data["course"], d, p["n"], port))
        missing += int(not targets and not missing)
        steps = []
        for item in goal.get("hints", []):
            d = decks[item["deck"]]
            n, step = item["n"], item["step"]
            p = atlas_store.page_at(d, n)
            _check(
                p["role"] not in atlas.SKIP | {"task", "aside"} and item["title"] and item["body"],
                "无效的提示页：" + goal["label"],
            )
            link = _link(data["course"], d, n, port)
            if step:
                _check(
                    step <= p["metrics"]["steps"]
                    and any(x["step"] == step for x in atlas_store.steps(d, n)["cues"]),
                    "作业关联的关键步不存在：" + goal["label"],
                )
                link += f"/{step}"
            steps.append(item["title"] + "：" + item["body"] + " " + link)
            counts["hints"] += 1
        if steps:
            counts["scaffold"] += 1
        counts["gaps"] += missing
        rows.append(
            [
                {"homework": "作业", "lab": "实验", "exam": "题型"}.get(kind, kind),
                goal["label"],
                goal["title"],
                goal.get("goal", goal["basis"]),
                "\n".join(targets),
                "\n".join(steps),
                missing,
            ]
        )
    return rows, counts


def _item_rows(data, port):
    rows = [
        [
            "课件",
            "页码",
            "按何种方法验算",
            "来源",
            "移点前",
            "移点后",
            "原稿标记",
            "移过符号",
            "吻合",
            "成对项目",
            "原稿步骤",
            "项目集",
        ]
    ]
    counts = Counter()
    for d in data["decks"]:
        for p in d["pages"]:
            trace = p.get("itemTrace")
            if not trace:
                continue
            counts["states"] += len(trace["states"])
            counts["total"] += trace["total"]
            url = _link(data["course"], d, p["n"], port)
            for m in trace["moves"]:
                origin = trace["states"][m["start"]]
                final = trace["states"][m["end"]]
                _check(
                    0 < m["step"] <= p["metrics"]["steps"]
                    and origin["edges"][m["symbol"]] == m["end"]
                    and all(a in origin["items"] and b in final["items"] for a, b in m["pairs"]),
                    "项目移点没有对应状态或原步",
                )
                rows.append(
                    [
                        d["title"],
                        p["n"],
                        trace["mode"],
                        m["basis"],
                        f"I{m['start']}",
                        f"I{m['end']}",
                        m["printed"],
                        m["symbol"],
                        "是" if m["symbol"] == m["printed"] else "否",
                        "；".join(f"{a} ⇒ {b}" for a, b in m["pairs"]),
                        url + f"/{m['step']}",
                        url + f"/lr/{m['end']}/{m['start']}",
                    ]
                )
    stats = data["stats"]
    note = (
        f"从原稿项目复原 [**{stats['itemPages']} 页 LR 项目集**](lr-items.csv)。逐页共 {counts['states']} 个状态，按圆点位置和展望符推出 {counts['total']} 条转移。对照到 {stats['itemMoves']} 个原稿标记，{stats['itemMarksOff']} 处不同。其余转移只列出推导，不把推测算成原稿命中。重复出现在不同原页的同一文法按页计。"
        if stats["itemPages"]
        else ""
    )
    return rows, note


def _flow_rows(data, port):
    rows = [
        [
            "课件",
            "原页",
            "程序页",
            "分析",
            "印刷轮次",
            "边界",
            "基本块",
            "控制流边",
            "原生绑定",
            "表格项",
            "等式结果",
            "UD/DU 集",
            "不一致",
            "差异",
            "打开复算",
        ]
    ]
    counts = Counter()
    for d in data["decks"]:
        for p in d["pages"]:
            if not (trace := p.get("flow")):
                continue
            title = _ref(d, p["n"])
            actual = d["pages"][trace["origin"] - 1]
            _check(
                not actual["protected"] and actual["metrics"]["connectors"] == len(trace["edges"]),
                title + " 流图来源有误",
            )
            _check(
                {(u["n"], u["v"], n) for u in trace.get("ud", ()) for n in u["links"]}
                == {(n, u["v"], u["n"]) for u in trace.get("du", ()) for n in u["links"]},
                title + " UD 与 DU 互查不一致",
            )
            counts["pages"] += 1
            for i, c in enumerate(trace["checks"]):
                items = [u for side in ("ud", "du") for u in trace.get(side, ()) if i == 0 and "match" in u]
                diffs = [
                    f"{v['field']}(B{v['block'] + 1})：{v['printed']} → {v['derived']}"
                    for v in c["differences"]
                ]
                diffs.extend(
                    f"{u['n']}, {u['v']}：{u['original']} → {u['links']}" for u in items if not u["match"]
                )
                counts["tables"] += c["compared"]
                counts["eq"] += c.get("equations", 0)
                counts["chains"] += len(items)
                counts["diff"] += len(diffs)
                rows.append(
                    [
                        d["title"],
                        p["n"],
                        trace["origin"],
                        c["name"],
                        c.get("iteration", ""),
                        c["boundary"],
                        len(trace["blocks"]),
                        len(trace["edges"]),
                        sum(e["bound"] for e in trace["edges"]),
                        c["compared"],
                        c.get("equations", 0),
                        len(items),
                        len(diffs),
                        "；".join(diffs),
                        _link(data["course"], d, p["n"], port) + "/flow",
                    ]
                )
    note = (
        f"从四元式复算 [**{counts['pages']} 页数据流**](dataflow.csv)。对照 {counts['tables']} 个原表格值、{counts['eq']} 个迭代等式结果与 {counts['chains']} 个 UD / DU 关系集，{counts['diff']} 处不同。按原稿出现位置统计；不计空白格，不把给定的出口条件计作独立命中。第二轮原页的旧表按第一轮核对。"
        if counts["pages"]
        else ""
    )
    return rows, note


def audit(book, geometry, *, folder, port=7315, inspect=False, source=None, require_frames=False):
    """Run the same algorithm with and without course-specific overlays."""
    data = atlas_store.build(book, geometry)
    auto = atlas.build(book, geometry, annotated=False)
    cid = book["id"]
    decks = {d["id"]: d for d in data["decks"]}
    originals = {d["id"]: d for d in book["decks"] if is_lecture(d)}
    counts = Counter()
    labels = Counter()
    gaps = []
    warnings = []
    contrasts = [["课件", "原页", "比较项", "出处页", "首次出现步骤", "原文片段", "注意", "对照链接"]]
    missed = []
    outlines = set()
    formulas = [["课件", "原页", "公式转写", "导出文字中可匹配", "原页链接"]]
    relations = [["关系表", "函数来源", "栈内符号", "输入符号", "原关系", "f", "g", "复算结果", "核对"]]
    arrows = [
        ["课件", "原页", "起点图元", "起点", "终点图元", "终点", "出现步骤", "与本页关系表对照", "原图链接"]
    ]
    checks = []
    rows = [
        [
            "课件",
            "原页",
            "页面角色",
            "优先级",
            "所属片段",
            "原生字数",
            "OCR字数",
            "上页文字相似度%",
            "画面变化%",
            "演示步骤",
            "PPTX连接线与箭头",
            "原生表格",
            "可练非空格",
            "同位异色文字变化对数",
            "其中字序不同",
            "静态分步画面",
            "关键步讲解",
            "精讲范围编号",
            "精讲锚点编号",
            "原稿核读",
            "补讲与自测",
            "自动筛查依据",
            "当前待核",
            "原稿疑点",
            "原页链接",
        ]
    ]
    table = []
    frame_notes = []
    cue_rows = [["课件", "原页", "起始步", "结束步", "关注点", "讲解", "原步链接"]]
    orphan = {
        (code, n) for code, n in step_cues.checkpoints() if any(d["code"] == code for d in data["decks"])
    }
    for baseline, d in zip(auto["decks"], data["decks"], strict=True):
        original = originals[d["id"]]
        checks.extend(_validate_relations(original, relations))
        assets = ASSETS / d["id"]
        print("核验", d["title"], d["count"], "页", flush=True)
        if source is not None:
            filename = original["filename"]
            actual = store.deck_file(assets, filename)
            _check(
                Path(filename).name == filename
                and (source / filename).is_file()
                and filecmp.cmp(source / filename, actual, shallow=False),
                f"与指定目录的源文件不符：{filename}",
            )
        _check(
            [n for s in d["segments"] for n in range(s["start"], s["end"] + 1)]
            == list(range(1, d["count"] + 1)),
            d["id"] + " 片段有重叠或遗漏",
        )
        _check(len(d["pages"]) == d["count"], d["id"] + " 页数有误")
        for i, card in enumerate(d["cards"]):
            _check(
                all(card[k].strip() for k in ("body", "question", "answer", "title"))
                and i in d["pages"][card["start"] - 1]["cards"],
                _ref(d, card["start"]) + " 补讲无效或入口不是正文",
            )
        _check(len({c["start"] for c in d["cards"]}) == len(d["cards"]), d["id"] + " 有重复的补讲入口")
        parts = {s["start"]: s for s in d["segments"]}
        summary = Counter()
        for b, p, page in zip(baseline["pages"], d["pages"], original["pages"], strict=True):
            n = p["n"]
            label = _ref(d, n)
            part = parts[p["segment"]]
            native = compact(page["text"])
            net = page.get("diagram")
            if net:
                target = _link(cid, d, n, port)
                nodes = {v["id"]: v["label"] for v in net["nodes"]}
                proof = net.get("proof")
                _check(
                    len(nodes) == len(net["nodes"]) and len(net["edges"]) <= page["connectors"],
                    label + " 箭头或结点计数有误",
                )
                for node in net["nodes"]:
                    x, y, r, t = node["box"]
                    _check(0 <= x < r <= 10000 and 0 <= y < t <= 10000, label + " 结点位置超出原图")
                for e in net["edges"]:
                    start, end = e["start"], e["end"]
                    step = e.get("step", 0)
                    _check(
                        start in nodes and end in nodes and 0 <= step <= p["metrics"]["steps"],
                        label + " 连线端点或步骤无效",
                    )
                    status = ("关系表未要求" if e in proof["extra"] else "符合") if proof else ""
                    arrows.append(
                        [
                            d["title"],
                            n,
                            start,
                            nodes[start],
                            end,
                            nodes[end],
                            step or "",
                            status,
                            target + (f"/{step}" if step else "/graph"),
                        ]
                    )
                if proof:
                    for e in proof["missing"]:
                        start, end = e["start"], e["end"]
                        arrows.append(
                            [
                                d["title"],
                                n,
                                start,
                                nodes[start],
                                end,
                                nodes[end],
                                "",
                                "按表需要，原图缺少",
                                target + "/graph",
                            ]
                        )
                    checks.append(
                        f"- [{label} 逐条对照]({target}/graph)："
                        + table_rules.graph_reason(page).replace("\n", " ")
                    )
            different = False
            for formula in page.get("formulas", ()):
                found = compact(formula) in native
                different |= not found
                formulas.append([d["title"], n, formula, "是" if found else "否", _link(cid, d, n, port)])
            summary["mathDiff"] += different
            _check(page["n"] == n == b["n"] and part["start"] <= n <= part["end"], label + " 位置错配")
            if p["role"] == "outline":
                outlines.add((d["id"], "".join(page["text"].split())))
            notes = [d["cards"][i] for i in p["cards"]]
            core = p["coverage"] not in ("context", "meta")
            if core and not notes and not (p["anchor"] and p["guide"]):
                gaps.append(label)
            if "unlinked" in b["issues"]:
                missed.append((d, p))
            summary["core"] += core
            summary["candidate"] += bool(b["issues"])
            summary["empty"] += not p["metrics"]["native"]
            summary["checked"] += p["checked"]
            labels.update(b["issues"])

            def at(n, deck=d):
                return f"[{_ref(deck, n)}]({_link(cid, deck, n, port)})"

            caution = p["note"].startswith("原稿疑点")
            peers = []
            for origin in p.get("contrasts", ()):
                peer = origin["n"]
                _check(
                    1 <= peer <= d["count"]
                    and not d["pages"][peer - 1]["protected"]
                    and origin.get("focus", "") in origin["quote"]
                    and any(
                        compact(origin["quote"]) in compact(s)
                        for s in [
                            original["pages"][peer - 1]["text"],
                            reading(original["pages"][peer - 1]),
                            *original["pages"][peer - 1].get("formulas", ()),
                        ]
                    ),
                    label + " 跨页对照没有原生文字依据",
                )
                link = _link(cid, d, peer, port)
                if step := origin.get("step"):
                    frames = atlas_store.steps(d, peer)["frames"]
                    _check(
                        1 <= step <= len(frames)
                        and action_check.reveal(origin["quote"], [frames[step - 1]]) == 1,
                        label + " 指向的演示步没有出现对应原文",
                    )
                    link += f"/{step}"
                    ref = f"[{_ref(d, peer)} 第 {step} 步]({link})"
                else:
                    ref = at(peer)
                if (step or peer != n) and ref not in peers:
                    peers.append(ref)
                contrasts.append(
                    [
                        d["title"],
                        n,
                        p.get("variant", "限定词"),
                        peer,
                        step or "",
                        origin["quote"],
                        origin.get("focus", ""),
                        link,
                    ]
                )
            if caution:
                warnings.append(
                    "- "
                    + at(n)
                    + " · "
                    + p["note"].removeprefix("原稿疑点：")
                    + (" 对照：" + "、".join(peers) if peers else "")
                    + "".join(f" [{r['title']}]({r['url']})" for r in p.get("references", ()))
                )
            m = p["metrics"]
            counts["overlays"] += bool(m.get("overlays"))
            counts["reorders"] += bool(m.get("swaps"))
            total = m.get("steps", 0)
            frames = 0
            cues = []
            if total:
                changes = atlas_store.steps(d, n)
                _check(total == len(changes["frames"]), label + " 步骤不完整")
                cues = changes["cues"]
                lengthy = m["overprint"] >= 10 or total >= 15
                counts["complex"] += lengthy
                if cues:
                    counts["explained"] += 1
                    counts["complexCovered"] += lengthy
                    orphan.discard((d["code"], n))
                    start = 1
                    for cue in cues:
                        _check(
                            start == cue["step"] <= cue["end"] <= total and changes["frames"][start - 1],
                            label + " 关键步与原稿不符",
                        )
                        cue_rows.append(
                            [
                                d["title"],
                                n,
                                start,
                                cue["end"],
                                cue["title"],
                                cue["note"],
                                f"{_link(cid, d, n, port)}/{start}",
                            ]
                        )
                        start = cue["end"] + 1
                    _check(start == total + 1, label + " 最后一步未覆盖")
                counts["skipped"] += changes["skipped"]
                frames, blank, same = _frames(assets, n, total, inspect)
                summary["frames"] += frames
                counts["built"] += int(bool(frames))
                counts["blank"] += len(blank)
                counts["identical"] += len(same)
                if blank or same:
                    frame_notes.append(
                        "- "
                        + at(n)
                        + (" · 单色画面：" + str(blank) if blank else "")
                        + (" · 与上步相同的静态画面：" + str(same) if same else "")
                    )
            rows.append(
                [
                    d["title"],
                    n,
                    atlas.ROLES[p["role"]],
                    atlas.PRIORITY[p["priority"]],
                    _span(part),
                    m["native"],
                    m["ocr"],
                    m["similar"],
                    m["change"],
                    total,
                    m.get("connectors", 0),
                    m.get("tables", 0),
                    m.get("tableAnswers", 0),
                    m.get("overlays", 0),
                    m.get("swaps", 0),
                    frames,
                    len(cues),
                    p["guide"] or "",
                    p["anchor"] or "",
                    "是" if p["checked"] else "",
                    "；".join(c["title"] for c in notes),
                    "；".join(atlas.ISSUES[x] for x in b["issues"]),
                    "；".join(atlas.ISSUES[x] for x in p["issues"]),
                    p["note"] if caution else "",
                    _link(cid, d, n, port),
                ]
            )
        counts.update(summary)
        table.append(
            f"| {d['title']} | {d['count']} | {summary['core']} | {summary['empty']} | {summary['candidate']} | {summary['checked']} | {len(d['cards'])} | {summary['frames']} |"
        )
    a, b = data["stats"], auto["stats"]
    _check(not orphan, f"讲解未指向有效演示：{sorted(orphan)}")
    term_rows, terms = _terms(book, data, port)
    goal_rows, goals = _targets(data, decks, port)
    pairs, bands, paired = _pairs(data, port)
    flow_rows, flow_note = _flow_rows(data, port)
    item_rows, item_note = _item_rows(data, port)
    _check(len(rows) - 1 == a["pages"], "清单与课件总页数不符")
    if require_frames:
        _check(
            counts["frames"] == a["steps"] and not counts["skipped"] and not counts["blank"],
            "未完整还原所有静态步骤",
        )
    issue_text = "，".join(f"{atlas.ISSUES[key]} {count}" for key, count in labels.most_common())
    linked = counts["core"] - len(gaps)
    accuracy = f"{linked:,} / {counts['core']:,}"
    report = [
        "# 课程理解复核",
        f"课程：{cid}　·　规则版本 {atlas.VERSION}　·　{len(decks)} 份课件，{a['pages']:,} 页　·　此检查不调用模型。",
        "## 先看需要回原稿确认的地方",
        f"有精讲锚点或针对性补讲的正文页：**{accuracy}**。仍有 **{a['pending']}** 页触发待核规则；另有 **{len(warnings)}** 页标注原稿疑点。同一写法在多页重现时按页计。[对照原句与首次出现步骤](contrasts.csv)",
        "\n".join(warnings) or "尚无单列的原稿疑点。",
        ("还没有直接讲解的正文页：" + "、".join(gaps) + "。" if gaps else "每个正文页都有直接入口。"),
        "“有入口”只验证页码、引用和讲解关联。它不能证明每个图形、每一个中间式都已解释正确。",
        "## 换一种查漏方法，会多发现什么？",
        f"1. **按页码查。** {a['lessons']} 个精讲范围覆盖 {a['guided']} 页，剩余 {a['pages'] - a['guided']} 页中，自动识别出 {len(missed)} 页教学内容未落在范围内。",
        *[
            f"   - [{_ref(d, p['n'])}]({_link(cid, d, p['n'], port)}) · {p['label']}"
            + ("，已补讲" if p["cards"] else "，尚无直接补讲")
            for d, p in missed
        ],
        f"2. **按风险查。** 不加载课程专属核读和补讲时，规则筛出 {b['pending']} 页，其中重点 {b['priority']} 页。{issue_text or '暂无命中'}。同一页可有多个原因，不能相加。",
        f"3. **按学习任务查。** 对照题型拆出 {goals['exam']} 项学习目标，另核对 {goals['homework']} 项作业、{goals['lab']} 项实验。{goals['scaffold']} 项作业有 {goals['hints']} 个思考提示，可直接跳到相关原页或关键步。缺失或指向非教学页的关联：{goals['gaps']}。",
        f"4. **按术语查。** {terms['hit']}/{terms['total']} 个课程术语在来源页的标注中可定位。按最先匹配计：精讲直接关联 {terms['精讲关联']}，仅在精讲内容中匹配 {terms['精讲提及']}，再由补讲匹配 {terms['补讲提及']}，只在词表未进入讲解 {terms['仅词表']}。匹配包含别名，提及不等于定义。",
        f"5. **按页面职责查。** 保留 {a['coverage'].get('meta', 0)} 页目录、过渡和教务信息，另有 {a['coverage'].get('context', 0)} 页作业、拓展和回顾。其余为正文，含题型页。目录中共有 {len(outlines)} 组按课件与去空格正文区分的文本。",
        "## 从图或例题理解没有直接写出的概念",
        f"逐个检查术语名和别名，来源页正文可找到 {terms['正文']} 个，其次原稿公式 {terms['原稿公式']} 个、图片识字 {terms['图片识字']} 个。另有 {terms['仅关联']} 个与该页关联但在这些文字层没有字面命中，不把关联计作原文定义。术语库提供 {terms['对照']} 条图例或推演对照，含自测和答案。详见[术语来源](terms.csv)。",
        *[f"- [{row[0]}]({row[-1]})：{row[-2]}" for row in term_rows[1:] if row[-1]],
        "## 逐份复核",
        "\n".join(
            [
                "| 课件 | 原页 | 正文 | 无原生字 | 自动待核 | 对图核读 | 补讲 | 分步画面 |",
                "|:---|---:|---:|---:|---:|---:|---:|---:|",
                *table,
            ]
        ),
        f"共 {a['teaching']} 个非教务、非目录和非过渡片段；{a['cards']} 条补讲各带问题与答案。{a['ocr']} 页有图片文字层。原生文字缺失时保留原图，OCR 不作为公式真值。",
        "## 公式的第二份依据",
        f"{a['mathPages']} 页从 PPTX 公式对象读出 {a['formulas']:,} 条有本页文字依据的转写（页内去重）。其中 {counts['mathDiff']} 页至少有一个式子不能在标准化后的 PDF 文字中完整匹配。差异可能来自上下标、排版、换行或确实丢了运算符；不能据此认定原稿有错。展开「原稿公式」可复制、筛选并查找含相同式子的页面。",
        "## 图和表不只看标题",
        f"{a['connected']} 页至少有两条原生连接线或箭头。{a['tablePages']} 页找回 {a['tables']} 张有行列对应关系的原生表格、{a['tableAnswers']} 个非空数据格（按出现位置计，含演示中的重复表），其中 {a['drillCells']} 个开放遮答自测。原值有疑点的表格只供对照验算。在「知识地图 → 原页」筛选「含多条连线」或「原表与练习」。只有表头、答案在独立动画层的空表不猜填；合并标题按层级展开。空白与显式空集分开。",
        f"另按形状标识和箭头方向追踪 {a['diagramPages']} 页的 {a['arrows']:,} 条单向箭头，{a['arrowSteps']} 个步骤可定位到端点。没有绑定或缺少可查文字的端点不按距离猜测。图元编号只在同一原页内有效。[连线、缺边和原步](arrows.csv)",
        flow_note,
        item_note,
        "### 按终结符的名称而不是列号对齐，逐格核验优先函数" if checks else "",
        *checks,
        "[逐格验算明细](relations.csv)" if checks else "",
        "## 分步阅读",
        paired,
        f"{a['overprint']} 页检测到明显文字重叠。共有 {a['staged']} 页含分步记录、{a['steps']:,} 组变化，已生成 {counts['built']} 页、{counts['frames']:,} 张静态画面。未识别的效果数（有记录的页）：{counts['skipped']}。",
        f"{counts['explained']} 页配有 {len(cue_rows) - 1} 个关键步讲解。含分步记录且明显叠字或达到 15 步的页面中，{counts['complexCovered']}/{counts['complex']} 页有关键步讲解。逐项验证了起止步和原稿的对应关系。",
        f"检测到 {counts['overlays']} 页存在同位异色文字变化，其中 {counts['reorders']} 页字符相同但顺序不同。前者可能只是填表、回填等正常更新；后者优先对照底层与高亮层核读。",
        (
            f"已逐张试渲染静态画面，单色画面 {counts['blank']} 张；与上一步静态画面相同 {counts['identical']} 张。保留原点击次序，重复触发和强调效果不一定改变最终静态画面。"
            if inspect
            else "本次只核对文件和步骤数，未逐张试渲染。"
        ),
        "\n".join(frame_notes),
        "## 明细与复现",
        "[逐页清单](pages.csv)　·　[原稿公式](formulas.csv)　·　[关键步与讲解](steps.csv)　·　[术语来源](terms.csv)　·　[题型、作业与实验](goals.csv)",
        "按当前在用课件和课程词表检查，排除个人校正、复习进度和笔记。"
        + ("已核对指定目录与本机入库原件。" if source else ""),
        "在项目目录运行 `.venv\\Scripts\\python.exe -m server.audit_atlas "
        + cid
        + (" --require-frames" if require_frames else " --inspect-frames" if inspect else "")
        + "`。新增课件后重新运行会更新本机报告。",
    ]
    folder.mkdir(exist_ok=True, parents=True)
    _sheet(folder, "pages.csv", rows)
    _sheet(folder, "contrasts.csv", contrasts)
    _sheet(folder, "formulas.csv", formulas)
    _sheet(folder, "relations.csv", relations)
    _sheet(folder, "arrows.csv", arrows)
    _sheet(folder, "dataflow.csv", flow_rows)
    _sheet(folder, "lr-items.csv", item_rows)
    _sheet(folder, "steps.csv", cue_rows)
    _sheet(folder, "methods.csv", pairs)
    _sheet(folder, "rules.csv", bands)
    _sheet(folder, "terms.csv", term_rows)
    _sheet(folder, "goals.csv", goal_rows)
    (folder / "理解引擎复核.md").write_text("\n\n".join(r for r in report if r) + "\n", encoding="utf8")
    return dict(
        stats=a,
        baseline=b["pending"],
        core=counts["core"],
        gaps=gaps,
        terms=terms,
        goals=goals,
        frames=counts["frames"],
        cues=len(cue_rows) - 1,
        ruleRanges=len(bands) - 1,
        cuePages=counts["explained"],
        blank=counts["blank"],
        identical=counts["identical"],
    )


def main():
    parser = argparse.ArgumentParser(description="复核原稿、知识点、术语与题型的对应关系，输出本机报告。")
    parser.add_argument("course")
    parser.add_argument("--port", type=int, default=7315)
    parser.add_argument("--inspect-frames", action="store_true", help="逐张试渲染已生成的静态画面")
    parser.add_argument("--require-frames", action="store_true", help="缺少分步画面时报告失败")
    parser.add_argument("--source", type=Path, help="同时核对原始课件所在目录")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9-]+", args.course) or not 1 <= args.port <= 65535:
        raise SystemExit("请检查课程 id 和端口。")
    store.init()
    book = json.loads(store.snapshot(args.course))
    geometry = {d["id"]: atlas_store.features(d) for d in book["decks"] if is_lecture(d)}
    folder = HOME / "reports" / args.course
    summary = audit(
        book,
        geometry,
        folder=folder,
        port=args.port,
        inspect=args.inspect_frames or args.require_frames,
        require_frames=args.require_frames,
        source=args.source,
    )
    print(json.dumps(summary, ensure_ascii=False))
    print(folder / "理解引擎复核.md")


if __name__ == "__main__":
    main()
