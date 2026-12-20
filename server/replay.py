"""Blind replay of the eight supplied lecture files, with course keys withheld.

Use the same text, OCR, thumbnails and Office timing extraction as the app.
Only the post-run grader reads the authored material. No live study updates.
"""

import argparse
from collections import Counter, defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory

from . import atlas, atlas_store, lr_items, store
from .atlas_links import study_hints
from .atlas_plan import eligible
from .audit_atlas import _check, _sheet, _link
from .bootstrap import PAGES
from .config import ASSETS, HOME
from .content import MATERIALS, guides_for, read_terms, task_descriptions
from .indexer import compact, Matcher, key_pages
from .expressions import reading
from .render import raw_pages


def cold_start():
    """Rebuild all content-derived data under a disposable course ID."""
    with store.database() as current:
        decks = [
            dict(row)
            for row in current.execute(
                "SELECT id,count,filename FROM decks WHERE course='compiler' AND archived=0 AND code!='' ORDER BY position,rowid"
            )
        ]
    _check(
        {d["id"]: d["count"] for d in decks} == {"compiler-" + code: n for code, n in PAGES.items()},
        "请先恢复编译原理的全部课件，含题型。",
    )
    with TemporaryDirectory(prefix="lecturelens-cold-") as temp:
        path = Path(temp) / "replay.sqlite"
        store.init(path)
        with store.database(path) as db:
            db.execute("INSERT INTO courses(id,gid,name) VALUES('replay','default','新课')")
            for d in decks:
                f = d["filename"]
                print("从原始文字层重放", f, flush=True)
                store.add_deck(db, "replay", d["id"], Path(f).stem, f, d["count"])
                pages = [
                    {k: v for k, v in p.items() if k in ("title", "text", "ocr", "ratio", "toc")}
                    for p in raw_pages(ASSETS / d["id"])
                ]
                store.classify(db, d["id"], f, pages)
            # Reuse the same non-semantic measurements the live reader uses.
            for d in decks:
                layout = atlas_store.features(d)
                db.execute(
                    "INSERT INTO atlas_features VALUES (?,?,?)",
                    (d["id"], atlas_store.atlas_vision.FORMAT, store.dumps(layout)),
                )
                # Only the original PowerPoint events. No authored step notes.
                with store.database() as original:
                    db.executemany(
                        "INSERT INTO atlas_steps VALUES (?,?,?)",
                        original.execute("SELECT deck,n,payload FROM atlas_steps WHERE deck=?", (d["id"],)),
                    )
            rec = store.rebuild("replay", db)
    _check(all(not d["code"] and d["kind"] == "lecture" for d in rec["decks"]), "资料类型识别或隔离失败")
    _check(all(t["source"] in {"definition", "scan", "excerpt"} for t in rec["terms"]), "出现预置词条")
    _check(all(not t["lessons"] for d in rec["decks"] for t in d["tasks"]), "出现预置作业关联")
    # Replay uses the same layout and native click evidence as a new course.
    geometry = {d["id"]: atlas_store.features(d) for d in rec["decks"]}
    result = atlas_store.build(rec, geometry, annotated=False)
    _check(
        result["stats"]["lessons"] == result["stats"]["reviewed"] == result["stats"]["cards"] == 0
        and not result["implicit"],
        "混入专属讲解",
    )
    return rec, result


def _forms(t):
    return {compact(w) for w in (t["name"], t["en"], *t["aliases"]) if w}


def _term_check(rec, folder, port, first, supplements):
    names = defaultdict(list)
    slides = {d["id"]: d["pages"] for d in rec["decks"]}
    for t in rec["terms"]:
        _check(t["name"] in slides[t["deck"]][t["page"] - 1]["terms"], "缺少来源关联：" + t["name"])
        for key in _forms(t):
            names[key].append(t)
    rows = [
        [
            "课程术语",
            "自动词名或别名完全匹配",
            "证据类型",
            "匹配页",
            "课程参考页",
            "未匹配时的文字线索",
            "线索位置",
            "匹配方式",
            "同章",
            "同一原页",
            "自动候选的原始依据",
        ]
    ]
    hits = Counter()
    quality = Counter()
    used = defaultdict(list)
    paired = set()
    residual = defaultdict(list)

    def trace(t, d):
        # Use each label independently, otherwise a longer term could own
        # the glyphs. Ignore repeated outlines and all guide/quiz text.
        matcher = Matcher([t])
        original = slides[d["id"]][t["page"] - 1]

        def native(page):
            return "\n".join([page["section"], page["text"], *page.get("formulas", ())])

        reference = native(original) if not original["outline"] else ""
        if next(matcher.in_text(reference), None) is not None:
            return "参考页有字样", _link("compiler", d, t["page"], port)
        for layer in ("native", "scan"):
            for did, pages in slides.items():
                for p in pages:
                    if p["outline"]:
                        continue
                    text = native(p) if layer == "native" else p.get("ocr", "")
                    if text and next(matcher.in_text(text), None) is not None:
                        if layer == "scan":
                            return "仅图片识字", _link("compiler", dict(id=did), p["n"], port)
                        return "其他页有字样", _link("compiler", dict(id=did), p["n"], port)
        return "未见名称或别名", ""

    for code in PAGES:
        d = dict(id="compiler-" + code)
        for t in read_terms(code, d["id"]):
            # Never treat the translation of a noun as an operation with
            # the same spelling, e.g. 集合 / Set and set(pvar,type,width).
            primary = compact(t["name"])
            explicit = {primary, *(compact(w) for w in t["aliases"])}
            matched = [
                k
                for key in sorted(_forms(t))
                for k in names.get(key, [])
                if key in explicit or not any(compact(a).startswith(key + "(") for a in k["aliases"])
            ]
            paired.update(k["name"] for k in matched)
            row = min(
                matched,
                key=lambda k: (
                    compact(k["name"]) != primary,
                    primary not in _forms(k),
                    k["source"] != "definition",
                    k["source"] == "scan",
                ),
                default=None,
            )
            hits[row["source"] if row else "未匹配"] += 1
            category, location = "", ""
            if not row:
                category, location = trace(t, d)
                residual[category].append(t["name"])
            else:
                used[row["name"]].append(t["name"])
                direct = compact(row["name"]) == primary
                same_chapter = row["deck"] == d["id"]
                same_page = same_chapter and row["page"] == t["page"]
                quality["direct"] += int(direct)
                quality["chapter"] += int(same_chapter)
                quality["page"] += int(same_page)
            rows.append(
                [
                    t["name"],
                    row["name"] if row else "",
                    row["source"] if row else "",
                    _link("compiler", dict(id=row["deck"]), row["page"], port) if row else "",
                    _link("compiler", d, t["page"], port),
                    category,
                    location,
                    ("原名" if direct else "别名或译名") if row else "",
                    ("是" if same_chapter else "否") if row else "",
                    ("是" if same_page else "否") if row else "",
                    row["meaning"] if row else "",
                ]
            )
    _sheet(folder, "replay-terms.csv", rows)
    # Check the other direction too. Include every lexical match above, not
    # only the winning quote: a different quotation isn't a missing term.
    extra = [["自动先学词", "出处类型", "章节", "原页", "原文依据", "推荐理由", "覆盖这页的补讲", "回看原页"]]
    for t in sorted(rec["terms"], key=lambda x: (x["source"] != "definition", x["deck"], x["page"])):
        name = t["name"]
        if name not in first or name in paired:
            continue
        code, n = t["deck"].removeprefix("compiler-"), t["page"]
        articles = [s["title"] for s in supplements.get(code, ()) if s["start"] <= n <= s["end"]]
        quality["additional"] += 1
        quality["additional_defs"] += t["source"] == "definition"
        extra.append(
            [
                name,
                "原文定义" if t["source"] == "definition" else "摘录",
                code,
                n,
                t["meaning"],
                "；".join(first[name]),
                "；".join(articles),
                _link("compiler", dict(id=t["deck"]), n, port),
            ]
        )
    _sheet(folder, "replay-extra.csv", extra)
    quality["unique"] = len(used)
    return hits, residual, quality


def _task_check(data, folder, port):
    tasks = task_descriptions()
    guides = {c: guides_for(c) for c in PAGES}
    rows = [["题号", "分问", "推荐位置", "匹配线索", "共用式子", "命中预置精讲范围", "查看推荐页"]]
    submitted = set()
    any_hit = set()
    pending = []
    n_inside = total = 0
    docs = {d["id"]: d for d in data["decks"]}
    for t in data["objectives"]:
        label = t["label"]
        addr = t["deck"].removeprefix("compiler-"), t["n"], label
        submitted.add(addr)
        _check(addr in tasks and t["kind"] == "homework", f"额外或错误的任务：{label}")
        refs = tasks[addr][1]
        for item in t["targets"]:
            d, n = docs[item["deck"]], item["n"]
            code = d["id"].removeprefix("compiler-")
            p = d["pages"][n - 1]
            _check(p["role"] not in atlas.SKIP | {"task", "recap", "exam"}, label + " 指向非正文")
            hit = any(
                c == code and guides[c][i - 1]["start"] <= n <= guides[c][i - 1]["end"] for c, i in refs
            )
            n_inside += hit
            total += 1
            if hit:
                any_hit.add(addr)
            rows.append(
                [
                    label,
                    item.get("part", ""),
                    f"{code}:P{n}",
                    item.get("cue")
                    or (
                        item["also"] + " → "
                        if item.get("also")
                        else "对照栈和输入串："
                        if item.get("trace")
                        else "跨章参考："
                        if item.get("background")
                        else "承接上问："
                        if item.get("inherited")
                        else ""
                    )
                    + "、".join(item["match"]),
                    "；".join(item.get("shared", [])),
                    "是" if hit else "否",
                    _link("compiler", d, n, port),
                ]
            )
        for index in t.get("unresolved", []):
            rows.append([label, index, "尚无独立推荐", "", "", "", ""])
            pending.append(f"{label} 第 {index} 问")
        if not t["targets"] and not t.get("unresolved"):
            pending.append(label)
            rows.append([label, "", "没有对应页", "", "", "", ""])
    _check(
        submitted == set(tasks) and len(submitted) == len(data["objectives"]), "题号或原页与作业清单不一致"
    )
    _sheet(folder, "replay-tasks.csv", rows)
    return len(submitted), len(any_hit), total, n_inside, pending


def _task_steps(objectives, folder, port):
    """Score exact pages and individual learning actions separately from broad chapter spans."""
    hints = study_hints()
    rows = [["作业", "解题动作", "核读落点", "同页推荐", "核读原页"]]
    exact = 0
    readings = {}
    for task in objectives:
        label = task["label"]
        readings[label] = pages = [
            (r["deck"].removeprefix("compiler-"), r["n"]) for r in task["targets"] if not r.get("background")
        ]
        for c, n, step, operation, _ in hints[label]:
            found = (c, n) in pages
            exact += found
            link = _link("compiler", dict(id="compiler-" + c), n, port)
            rows.append(
                [label, operation, f"{c}:P{n}", "是" if found else "否", link + (f"/{step}" if step else "")]
            )
    _sheet(folder, "replay-actions.csv", rows)
    # A second operation cannot disappear just because the first is well matched.
    for label, c, steps in (
        ("作业1-3", "01", [{64, 65}, {73}]),
        ("作业3-1", "03", [{40}, {43, 44}, {65}]),
        ("作业3-3", "03", [{92, 93}, {104, 105, 106}]),
        ("作业4-1", "04", [{12, 13}, {28}, {33}, {39}, {44}]),
        ("作业4-2", "04", [{145, 146, 147}, {149, 150}, {169}, {151, 170}]),
        ("作业7-1", "07", [{201}, {32}]),
        ("作业7-3", "07", [{63, 66}, {106, 112}, {143, 146}]),
        ("作业8-1", "08", [{9, 11}, {14, 15, 16}]),
        ("作业8-2", "08", [{73, 75, 77}, {84, 85}]),
    ):
        hits = {n for code, n in readings.get(label, []) if code == c}
        _check(all(s & hits for s in steps), f"{label} 复合任务有遗漏，推荐页为 {sorted(hits)}")
    return exact, len(rows) - 1


def _paths(rec, data, folder, port):
    """Audit the actual reading units and quiz text rather than just page labels."""
    rows = [
        ["课件", "导读", "标题", "起始页", "末页", "入口", "建议顺序", "先学术语", "原文自测", "对照原稿"]
    ]
    books = {d["id"]: d for d in rec["decks"]}
    glossary = {t["name"]: t for t in rec["terms"]}
    totals = Counter()
    for d in data["decks"]:
        raw = books[d["id"]]
        titles = [g["title"] for g in raw["guides"]]
        _check(len(titles) == len(set(titles)), f"{d['id']} 导读标题难以区分")
        claimed = []
        stops = set()
        stems = {}
        totals["legacy"] += len(key_pages(raw["pages"], glossary))
        for i, g in enumerate(raw["guides"], 1):
            n = g["anchor"]
            claimed.extend(range(g["start"], g["end"] + 1))
            picked = [s["n"] for s in g["trail"]]
            _check(
                n in picked
                and picked == sorted(set(picked))
                and g["start"] <= picked[0] <= picked[-1] <= g["end"],
                f"{d['id']} 导读 {i} 页码错误",
            )
            stops.update(picked)
            quiz = g["quiz"]
            repeat = g.get("repeatQuiz")
            if repeat:
                _check(
                    not quiz and stems.get(repeat["n"], (None,))[0] == repeat["name"],
                    "重复定义没有指向前一题",
                )
                totals["repeat"] += 1
            if quiz:
                anchor = d["pages"][n - 1]
                _check(
                    not (
                        anchor.get("contrasts")
                        or anchor["metrics"]["ruleViolations"]
                        or anchor["metrics"]["inconsistentArrows"]
                        or "flow" in anchor["issues"]
                        or "reorder" in anchor["issues"]
                        or "version" in anchor["issues"]
                        or "move" in anchor["issues"]
                    ),
                    "疑点页误出填空题",
                )
                answer = glossary[quiz["options"][quiz["answer"]]]
                stem = (answer["name"], compact(quiz["q"]))
                _check(stem not in stems.values(), "同章重复安排了相同的定义题")
                stems[n] = stem
                _check(
                    "____，又称____" not in quiz["q"] and "____，又称为____" not in quiz["q"],
                    "在一题里同时隐去了术语和别名",
                )
                # When two decks define the same term, the course glossary
                # need not select the same wording as this slide.
                quote = quiz["why"].partition("：")[2]
                _check(
                    answer["source"] == "definition"
                    and bool(quote)
                    and (answer["deck"] != d["id"] or quote == answer["meaning"])
                    and compact(quote) in compact(reading(raw["pages"][n - 1])),
                    "自测无法还原到原稿段落",
                )
            rows.append(
                [
                    d["title"],
                    i,
                    g["title"],
                    g["start"],
                    g["end"],
                    n,
                    " → ".join(f"P{s['n']} {atlas.ROLES[s['role']]}" for s in g["trail"]),
                    "、".join(v for v in g["terms"] if v in data["firstLook"]),
                    quiz["q"]
                    if quiz
                    else f"与 P{repeat['n']} 对读：{repeat['name']}"
                    if repeat
                    else "暂缓，先核原文"
                    if g.get("holdQuiz")
                    else "",
                    _link("compiler", d, n, port),
                ]
            )
        _check(
            claimed == [p["n"] for p in d["pages"] if p["coverage"] == "source"],
            d["id"] + " 导读有漏页或重复",
        )
        _check(
            all(p["n"] in stops for p in d["pages"] if p["role"] == "method" or p.get("contrasts")),
            d["id"] + " 算法或疑点没有直接入口",
        )
        totals["included"] += len(claimed)
        totals["selected"] += len(stops)
        totals["pages"] += sum(bool(p.get("passages")) for p in raw["pages"])
        totals["aligned"] += sum(len(p.get("passages", ())) for p in raw["pages"])
    _check(books["compiler-01"]["guides"][0]["anchor"] == 9, "进入课程时误选封面或教务页")
    _check(
        "正规式" in data["firstLook"] and "正则表达式" not in data["firstLook"] and "正则表达式" in glossary,
        "先学词没有优先保留题型和作业中的别名",
    )
    for c, n, name in [("02", 13, "V_N"), ("02", 39, "二义文法"), ("08", 177, "循环不变运算")]:
        question = next(g["quiz"] for g in books["compiler-" + c]["guides"] if g["anchor"] == n)
        _check(question and question["options"][question["answer"]] == name, "把例题或评论误作定义：" + name)
    _check(
        "2^S" in glossary["转换函数"]["meaning"]
        and "⇒⁎" in glossary["短语"]["meaning"]
        and "仅依赖于" in glossary["L-属性文法"]["meaning"]
        and "左部" in glossary["L-属性文法"]["meaning"],
        "丢失上下标或合并列表",
    )
    for did, n, blocked in [("03", 38, "2^S"), ("02", 31, "⇒⁺"), ("04", 108, "G₂")]:
        candidate = next(g for g in books["compiler-" + did]["guides"] if g["anchor"] == n)
        _check(candidate["quiz"] and blocked in candidate["quiz"]["q"], "原文自测没有保留公式 " + blocked)
    for c, n, bad in [("04", 108, "GS"), ("07", 146, "IF"), ("07", 91, "OF")]:
        _check(bad not in books["compiler-" + c]["pages"][n - 1]["terms"], "变量或关键字误链接成寄存器标志")
    _check(set(("GS", "IF", "OF")) <= set(books["compiler-01"]["pages"][60]["terms"]), "寄存器语境丢失")
    _check(
        {
            "三地址代码",
            "状态转换矩阵",
            "LR文法",
            "SLR(1)",
            "LALR(1)",
            "L-属性文法",
            "支配树",
            "首终结符集",
            "尾终结符集",
        }
        <= data["firstLook"].keys()
        and "LL" not in data["firstLook"],
        "先学词遗漏有独立证据的概念，或重复计算同一缩写",
    )
    for name, symbol, pages in [
        ("首终结符集", "FirstV_T", (66, 70, 71)),
        ("尾终结符集", "LastV_T", (67, 72, 73)),
    ]:
        _check(
            {symbol, symbol.replace("_", "")} <= set(glossary[name]["aliases"])
            and all(any(h[0] == name for h in books["compiler-04"]["pages"][n - 1]["hits"]) for n in pages),
            name + "的定义和构造算法失去关联",
        )
    _check(
        glossary["连接"]["page"] == 6
        and glossary["连接"]["deck"] == "compiler-02"
        and "连接" not in books["compiler-01"]["pages"][8]["terms"]
        and "连接" not in books["compiler-03"]["pages"][80]["terms"],
        "串的连接误用其他语境作为依据",
    )
    _sheet(folder, "replay-paths.csv", rows)
    totals["new"] = len(rows) - 1
    return totals


def grade(rec, data, folder, port):
    folder.mkdir(parents=True, exist_ok=True)
    labels, supplements = atlas.course_notes(dict(id="compiler"))
    context = {}
    for line in (MATERIALS / "compiler-context.tsv").read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        code, role, numbers = line.split("|")
        for n in map(int, numbers.split()):
            _check(
                (code, n) not in context and 1 <= n <= PAGES[code] and role in atlas.ROLES, "非正文清单无效"
            )
            context[code, n] = role
    s = data["stats"]
    docs = {d["id"].removeprefix("compiler-"): d for d in data["decks"]}
    rows = [
        [
            "课件",
            "原页",
            "参考用途",
            "自动角色",
            "自动待核原因",
            "建议先做",
            "同节演示页",
            "可选核图组",
            "专属核读角色",
            "原稿疑点",
            "原页链接",
        ]
    ]
    cases = Counter()
    hit = Counter()
    predicted = Counter()
    confusion = Counter()
    flagged = []
    conflicts = []
    unflagged = []
    for code, d in docs.items():
        _check(
            [n for seg in d["segments"] for n in range(seg["start"], seg["end"] + 1)]
            == list(range(1, d["count"] + 1)),
            code + " 分段丢页",
        )
        for p in d["pages"]:
            n = p["n"]
            ref = labels[code].get(n, {})
            if p.get("batch"):
                batch = data["plan"][p["batch"] - 1]
                _check(eligible(p) and batch["deck"] == d["id"] and n in batch["pages"], "核图范围错误")
            if ((code, n) not in context) != (p["coverage"] == "source"):
                conflicts.append(f"{code}:P{n}")
            role = ref.get("role")
            if role:
                cases[role] += 1
                hit[role] += p["role"] == role
                predicted[p["role"]] += 1
                confusion[role, p["role"]] += 1
            caution = ref.get("note", "").startswith("原稿疑点")
            if caution and p["issues"]:
                flagged.append(f"{code}:P{n}")
            elif caution:
                unflagged.append(f"{code}:P{n}")
            rows.append(
                [
                    d["title"],
                    n,
                    atlas.ROLES.get(context.get((code, n)), "正文"),
                    atlas.ROLES[p["role"]],
                    "、".join(atlas.ISSUES[x] for x in p["issues"]),
                    atlas.ACTIONS.get(p.get("action"), ""),
                    p.get("examplePage", ""),
                    p.get("batch", ""),
                    atlas.ROLES.get(role, ""),
                    "是" if caution else "",
                    _link("compiler", d, n, port),
                ]
            )
    _sheet(folder, "replay-pages.csv", rows)
    _sheet(
        folder,
        "replay-roles.csv",
        [
            [
                "核读角色",
                "该角色页数",
                "判为该角色",
                "角色一致",
                *[f"自动：{label}" for label in atlas.ROLES.values()],
            ],
            *[
                [label, cases[k], predicted[k], hit[k], *[confusion[k, j] for j in atlas.ROLES]]
                for k, label in atlas.ROLES.items()
                if cases[k] or predicted[k]
            ],
        ],
    )

    def page(code, n):
        return docs[code]["pages"][n - 1]

    no_text = [("02", 69), ("04", 28), ("04", 33), ("08", 45), ("08", 160), ("08", 165)]
    found = [
        f"{c}:P{n}"
        for c, n in no_text
        if not page(c, n)["metrics"]["native"] and page(c, n)["role"] == "method" and page(c, n)["issues"]
    ]
    old_gaps = [("03", 105), ("03", 106), ("08", 45)]
    recovered = [f"{c}:P{n}" for c, n in old_gaps if page(c, n)["issues"] and page(c, n)["priority"] == "key"]
    anecdote = page("01", 22)["role"] == "aside" and page("03", 28)["role"] == "analogy"
    reorder = "reorder" in page("03", 118)["issues"]
    conflict = page("07", 16)
    slr, lr, merge = (page("04", n).get("itemTrace") for n in (139, 147, 157))
    accepting = page("04", 136)["itemTrace"]["states"][1]
    _check(
        accepting["accept"] and "+" in accepting["edges"] and not accepting["conflicts"],
        "接受项与移进项可以共存，只有读到结束标记时接受",
    )
    _check(
        slr
        and lr
        and merge
        and slr["grammar"] == lr["grammar"]
        and slr["states"][5]["conflicts"] == {"b": ["归约 A→a", "归约 B→a"]}
        and lr["states"][5]["reductions"] == {"A→a": ["a"], "B→a": ["b"]}
        and not lr["states"][5]["conflicts"],
        "未区分同一文法的 FOLLOW 归约与项目展望符",
    )
    _check(
        page("04", 157).get("action") == "move"
        and not page("04", 157).get("batch")
        and [(m["step"], m["printed"], m["symbol"]) for m in lr_items.differences(merge)] == [(12, "d", "e")]
        and merge["merges"][0]["states"] == [6, 9]
        and [m["letter"] for m in merge["merges"][0]["added"]] == ["d", "e"],
        "未分清原稿弧标错误与合并才产生的冲突",
    )
    version = page("03", 15)
    scope = version.get("versionScope", {})
    _check(
        scope.get("before") == "F77"
        and scope.get("after") == "F90"
        and version.get("action") == "version"
        and not version.get("batch"),
        "版本限定没有保留",
    )
    _check(
        "contrast" in conflict["issues"]
        and conflict["action"] == "contrast"
        and {x["n"] for x in conflict["contrasts"]} == {12, 16, 30}
        and not conflict.get("batch"),
        "同章限定词冲突没有回到定义页",
    )
    for c, n, kind in (("03", 89, "上下标"), ("07", 135, "标识符拼写")):
        p = page(c, n)
        _check(
            p.get("variant") == kind
            and len(p["contrasts"]) > 1
            and p["action"] == "variant"
            and not p.get("batch"),
            "原稿写法差异没有对照页",
        )
    for n, peer, step, focus in [
        (71, 74, 66, "pop()"),
        (72, 74, 13, "L.with"),
        (81, 84, 20, "L.with"),
        (98, 100, 48, "category=variable;"),
    ]:
        p = page("07", n)
        _check(
            p.get("action") == "variant"
            and not p.get("batch")
            and any(
                (r["n"], r.get("step"), r.get("focus")) == (peer, step, focus) for r in p.get("contrasts", [])
            ),
            f"第 7 章 P{n} 的语义动作没有落到对应演示步",
        )
    spellings = [p["n"] for p in docs["07"]["pages"] if p.get("variant") == "同一累加式的属性名"]
    _check(spellings == [72, 74, 81, 84, 88], "相同语义动作的副本漏标或误连")
    alternatives = []
    for c, d in docs.items():
        for p in d["pages"]:
            if not p.get("examplePage"):
                continue
            example = page(c, p["examplePage"])
            _check(
                p["n"] in example["methodPages"]
                and eligible(p)
                and eligible(example)
                and example["metrics"]["steps"] >= 3,
                "同节算法与例题互链异常",
            )
            if p.get("action") == "example":
                alternatives.append(f"{c}:P{p['n']}→P{example['n']}")
    _check(all(page(c, n).get("batch") for c, n in no_text), "纯图算法被例题误抵扣")
    _check(
        page("02", 71).get("methodPages") == [69]
        and page("02", 72).get("methodPages") == [70]
        and page("07", 203).get("methodPages") == [201]
        and not page("07", 202).get("examplePage")
        and page("08", 137).get("methodPages") == [135, 136]
        and page("08", 147).get("methodPages") == [146]
        and page("02", 82).get("methodPages") == [79, 80, 81],
        "相似伪代码、连续算法或套用旧页眉时，演示配对有误",
    )
    routes = _paths(rec, data, folder, port)
    _check(
        page("04", 136).get("restoredSection", "").startswith("SLR")
        and "条件控制" in page("07", 140).get("restoredSection", ""),
        "例题跨入了重复的旧页眉",
    )
    notation = {
        (d["id"].removeprefix("compiler-"), p["n"]): p.get("formulas", ())
        for d in rec["decks"]
        for p in d["pages"]
    }
    repeated = "(a|b)*(aa|bb)(a|b)*"
    same_math = [
        f"{code}:P{n}"
        for (code, n), values in notation.items()
        if any(repeated in x.replace(" ", "") for x in values)
    ]
    _check(repeated in notation["03", 35] and repeated in notation["04", 173], "正规式括号或选择符丢失")
    _check(
        {"C→bA", "C→Ab"} <= set(notation["03", 118]) and any("⇒⁺" in x for x in notation["03", 118]),
        "丢失换序证据或推导箭头",
    )
    _check("B̅" in "".join(notation["01", 133]) and "S→ABCDE" in notation["04", 29], "丢失上划线或产生式")
    precedence_record = next(d for d in rec["decks"] if d["id"] == "compiler-04")["pages"]
    net = precedence_record[90]["diagram"]
    graph = net["proof"]
    final = precedence_record[95]["tables"][1]
    reference = {
        (side, term): int(value)
        for side, *row in final[1:]
        for term, value in zip(final[0][1:], row, strict=True)
    }
    _check(
        len(net["nodes"]) == 14
        and len(net["edges"]) == len(graph["expected"]) == 45
        and sorted(e["step"] for e in graph["extra"]) == [78, 80, 82, 84, 86]
        and len(graph["missing"]) == 5
        and graph["drawn"]["satisfied"] == 28
        and graph["derived"]["satisfied"] == 43
        and page("04", 91)["action"] == "verify"
        and all(
            graph["derived"]["counts"][k] == reference[tuple(pair)] for k, pair in graph["terms"].items()
        ),
        "连接对象与约束图未能独立复算出 5 条错边，或可达数与 P96 不符",
    )
    calc = precedence_record[87]["precedence"][0]
    _check(
        calc["source"] == 75
        and calc["defined"] == 43
        and [(x["n"], len(x["failures"])) for x in calc["functions"]] == [(88, 2), (96, 0)]
        and page("04", 88).get("action") == "verify"
        and precedence_record[88]["precedence"][0]["sample"] is None
        and "constraint" not in page("04", 89)["issues"],
        "优先函数与关系表的无模型交叉检查回退",
    )
    traces = [p["flow"] for d in data["decks"] for p in d["pages"] if p.get("flow")]
    sets = [c for t in traces for c in t["checks"]]
    differences = [v for c in sets for v in c["differences"]]
    references = [c for t in traces for side in ("ud", "du") for c in t.get(side, ()) if "match" in c]
    _check(
        len(traces) == 24
        and len(sets) == 25
        and sum(c["compared"] for c in sets) == 235
        and sum(c.get("equations", 0) for c in sets) == 108
        and len(differences) == 1
        and differences[0]["substitution"] == "{a,b,$1,$2}"
        and len(references) == 33
        and all(x["match"] for x in references)
        and page("08", 111).get("action") == "flow"
        and page("08", 111).get("avoidTables") == [2]
        and page("08", 111)["flow"]["origin"] == 110
        and [x["boundary"] for x in page("08", 103)["flow"]["checks"]] == ["∅", "{c}"],
        "应独立识别六类数据流，区分 P111 漏项与 P103 边界差异",
    )
    terms, residual, quality = _term_check(rec, folder, port, data["firstLook"], supplements)
    tasks, linked, total, inside, pending = _task_check(data, folder, port)
    exact, actions = _task_steps(data["objectives"], folder, port)
    nwords = sum(terms.values())
    basic = Counter(t["source"] for t in rec["terms"])
    quizzes = sum(bool(g["quiz"]) for d in rec["decks"] for g in d["guides"])
    detail = sum(b["mode"] == "detail" for b in data["plan"])
    out = [
        "# 编译原理｜不加载课程包的重放",
        f"规则版本 {atlas.VERSION}。用空课程库从 {len(docs)} 份课件、{s['pages']:,} 页重建索引。沿用原始文字、图片、OCR 和版面测量，不加载编译原理章节键、词表、精讲、人工核读、任务关联或个人学习记录。跑完才拿原课程包对照。此课程也用来调试规则，以下是开发集回放，不代表新课准确率。",
        "## 如果这是刚导入的新课，先看什么？",
        f"导入和重放调用生成式模型 **0 次**。本机识字层 {s['ocr']} 页。待核 **{s['pending']}** 页中，{s['replayFirst']} 页先分步或比对高亮，{s['exampleFirst']} 页先对照同节例题，{s['pending'] - s['replayFirst'] - s['exampleFirst'] - s['vision']} 页先查原图、前后文等，{s['vision']} 页建议可选本机视觉核对。若逐组确认一次且均无缓存，计划 {s['batches']} 次请求（{detail} 组单页原图、{s['batches'] - detail} 组小图）。没有执行这些请求。",
        f"用相同的原稿与自动词表，旧的去重法给出 {routes['legacy']} 个重点页，新方法给出 **{routes['new']} 个导读主题**。从第 1 章 P9 进入教学内容。各主题范围不重不漏地包含 {routes['included']} 页，精选 {routes['selected']} 个停留点，所有算法和跨页疑点都保留入口。[导读路径、自测与原页](replay-paths.csv)",
        f"共 {s['paired']} 张算法页可与同节演示对读。原本会建议先核图、现在改为先查例题的有：{'、'.join(alternatives)}。这些页仍在待核列表，演示不能替代公式核验。无原生文字的算法仍单列。",
        "第 4 章 P136 和第 7 章 P140 的页眉退回上一节，但分别沿用了 P135 的 FOLLOW 集和 P139 的回填规则。按多条完整公式接续到 SLR 建表和条件控制，原页眉仍保留。只有章节编号回退不能触发此修正。",
        f"- 对照本版课件页码清单，正文 {s['pages'] - len(context)} 页，目录、过渡、教务、任务、回顾和拓展 {len(context)} 页。二分类不一致 {len(conflicts)} 页。题型算正文，原页不删除。",
        "- 已知精讲范围外的教学页，进入重点复核："
        + ("、".join(recovered) or "无")
        + f"（{len(recovered)}/{len(old_gaps)}）。",
        "- 六张无原生字的算法页，被判为算法且送入待核："
        + ("、".join(found) or "无")
        + f"（{len(found)}/6）。",
        "- 核读标为代码的页，自动角色一致 "
        + f"{hit['code']}/{cases['code']}；算法页 {hit['method']}/{cases['method']}。在 {sum(cases.values())} 张已核读图页中，另有 {predicted['method'] - hit['method']} 张非算法页被判成算法。全部角色完全一致 {sum(hit.values())} 页。详见[角色交叉表](replay-roles.csv)，不外推全库准确率。",
        "- "
        + ("能区分" if anecdote else "未能区分")
        + "第 1 章 P22 的背景故事和第 3 章 P28 的建模类比。第 3 章 P118 的高亮换序"
        + ("已单独提示。" if reorder else "未单独提示。"),
        "- 事后对照，已知原稿疑点中有待核提示的页："
        + ("、".join(flagged) or "无")
        + "。标记复杂版面不等于找出了具体笔误。",
        "- 自动筛查漏报的已知疑点："
        + ("、".join(unflagged) + "。正式课程已提供核读说明和出处。" if unflagged else "无。"),
        f"- 已标注的 {len(flagged) + len(unflagged)} 张疑点页中，{len(flagged)} 张触发了某种提示。第 3 章 P15 只识别出 F77 和 F90 的语法版本差异，需要另查语言说明才能判断原文是否准确。",
        f"**跨章追一条例题。** 从 PPTX 公式对象找回 {s['formulas']:,} 条转写，涉及 {s['mathPages']} 页。比如 `{repeated}` 的括号和部分选择符在导出文字中丢失；转写后能直接查到 {len(same_math)} 页：{'、'.join(same_math)}。转写保留 03:P118 中同时出现的 C→bA 和 C→Ab，不自动替换其一。",
        f"**不靠标题找图表。** {s['connected']} 页含两条以上原生连接线或箭头。{s['tablePages']} 页提取了 {s['tables']} 张带行列标签的表格，保留 {s['tableAnswers']} 处非空数据格。一个页面可以同时是例题、连线图和演示，不需要只挑一个标签。",
        f"**不只数箭头。** {s['diagramPages']} 页可追踪 {s['arrows']:,} 条两端有明确绑定及文字的单向箭头。第 4 章 P91 与同页关系表都是 45 条边，但第 78、80、82、84、86 步的箭头使用了对方的符号。含自身可达数回验，原图符合 28/43 个关系；按表重建为 43/43，且所有 14 个结果与 P96 相符。不能确认全部端点的示意图不作这项判断。",
        "**本机复算发现的矛盾。** 对相同终结符集合的优先关系表和函数表，按名称而不是列号配对。第 4 章 P88 的 43 个比较中，栈内为 i 或右括号、输入为 ^ 时，两数都等于 6，与 P75 要求的严格大于矛盾。P96 全部满足。P89 单独展示了一张无法构造优先函数的反例表，没有将其误判为笔误。",
        "**按限定词对照原文。** 第 7 章 P16 称属性文法“不可能只有综合属性”。同章 P12、P30 明确给出只使用综合属性的 S-属性文法。重放时规则比对同一课件的否定断言和肯定定义，提示回到这两处核实；不把所有措辞差异自动判为笔误。",
        "**核对语义动作。** 第 7 章 P71 的两个分支一个只读栈顶，一个弹出。后者在 P74 第 66 步演示。P72、74、81、84、88 的同一累加语句先后使用 L.width 和 L.with，属于同一写法的重复，不能把重复次数当作正确的依据。P98 与 P100 第 48 步的第 (28) 条在两次退栈后相差 category=variable。重放只提示动作差异；记录出现步，不据此推断它已经执行完毕。",
        f"**从项目而不是预置例题还原文法。** {s['itemPages']} 页含完整项目集，逐页核对了 {s['itemMoves']} 处可定位的转移标记，有 {s['itemMarksOff']} 处差异。第 4 章 P157 第 12 步印的是 d，项目却由 S→aB·e 变成 S→aBe·。这个问题和合并 I6、I9 后新增的两个归约冲突无关。P139、P147 则是同一文法，按 FOLLOW 选归约时 I5 的 b 列冲突，按各自展望符时不冲突。",
        "**从四元式反查遗漏。** 第 8 章 24 页包含六类数据流。控制流由指令和跳转目标重建，原生绑定只作交叉核对。独立复算 235 个表格值、108 个迭代等式的结果和 33 个 UD / DU 关系集，按出现位置计。仅 P111 的 killed(B₁) 不合：左表写 {i,sum}，单独代回会让 a、b 留在出口。按 P110 四条定值应为 {a,b,i,sum}。P103 是两种出口条件，两表都成立。第二轮页上方保留的第一轮旧表不拿来和第二轮结果比较。",
        "## 自动词表与题目",
        "代码片段与评论保留为原文，不直接拿来填空。第 2 章 P39 选‘二义文法’的定义，不选 P40 的‘……是不同的概念’。第 8 章 P177 选‘循环不变运算’，不把例子里的变量名当概念。检测到高亮换序、表格验算冲突或跨页表述矛盾时，先核对原稿。",
        f"同一道填空只隐去一种写法，保留“又称”后的别名作为提示。同一章再次出现相同定义时，把 {routes['repeat']} 处重复自测改为两页对读。课件明示是同义词且引用同一定义时，先学列表优先保留作业或考试中的写法。",
        f"逐段将 PPTX 与同页 PDF 的整行文字对齐。{routes['pages']} 页有 {routes['aligned']:,} 段补回跨行内容、公式层级或嵌套列表，{sum(bool(t.get('aligned')) for t in rec['terms'])} 个候选引用这些段落。第 3 章 P38 的 2^S、第 2 章 P31 的两种推导箭头、第 4 章 P108 的拓广文法下标在自测中保持原样。第 3 章 P89 的 V^T 与 V_T、第 7 章 P135 的 tureList 与 trueList 出现差异，预留原句对照，暂缓自动出题。",
        f"按题型、作业、独立教学片段和定义证据给出 {len(data['firstLook'])} 个先学词条。其他词仍可查，图片识字不作自动填空依据。",
        "不只看频次。三地址代码、状态转换矩阵、LR 文法、L-属性文法、支配树虽只在一页集中定义，仍进入先学。第 4 章 P65 的并列定义把首、尾终结符集分别和 FirstV_T、LastV_T 对齐，P66–67、P70–73 的构造过程可点回对应概念。第 2 章 P6 的「连接」只讲符号串，连接硬件和用弧连接状态不借用这条释义。",
        f"自动生成 {len(rec['terms'])} 个候选（原文定义 {basic['definition']}、摘录 {basic['excerpt']}、含图片识字 {basic['scan']}），据原文定义生成 {quizzes} 个填空入口。与课程词表按完整名称或别名匹配 **{nwords - terms['未匹配']}/{nwords}**；其中 {terms['definition']} 项匹配原文定义，{terms['excerpt']} 项匹配摘录，{terms['scan']} 项匹配图片识字。名称匹配不保证释义正确，另外 {terms['未匹配']} 个概念不能靠词表自动覆盖。",
        f"其中 {quality['direct']} 个按标准化后的原名直接匹配，另 {nwords - terms['未匹配'] - quality['direct']} 个经别名或译名匹配。共对应 {quality['unique']} 个不同候选。匹配时先选原名，再考虑证据类型，不用预置页码挑结果。匹配后有 {quality['chapter']} 项来自同章，{quality['page']} 项直接落在同一原页。多个章节可重复介绍同一概念。详见[自动候选、原始依据与遗漏](replay-terms.csv)。",
        "排除重复目录，对未匹配的词再按字面查找。字样包括别名和页眉，查找范围也含原稿公式与图片识字，仍可能有同形异义词。没有文字线索时，要回到图、例题和操作过程。正式课程在「术语库 → 隐含概念」标出了需要补充解释的推论或前提。",
        *(f"- {kind}（{len(words)}）：{'、'.join(words)}。" for kind, words in sorted(residual.items())),
        f"**反过来查，能发现固定词表以外的内容。** {len(data['firstLook'])} 个自动先学词中，{quality['additional']} 个没有同名或别名完全相符的课程词条，其中 {quality['additional_defs']} 个有原文定义。[逐条查看原句、推荐理由和覆盖同页的补讲](replay-extra.csv)。这些候选还包括例子里的语言名、缩写和宽泛用语，不能直接当成漏讲数量。比如 makeTable、logProc 用子表退栈一起讲，makeDope、logDope 则在数组字宽补讲中比较。",
        "## 检查每道题用到的不同方法",
        f"按原页和题号找回 {tasks} 道课内作业，{linked} 道至少有一个建议页落在预置精讲范围。{total} 个推荐落点中有 {inside} 个落在范围内。范围外未必无关，例如第 4 章 P28、33 分别是 FIRST、FOLLOW 原算法。未找到直接讲解：{('；'.join(pending) or '无')}。",
        f"把正式课程的思路提示按解题动作拆开，{exact}/{actions} 个动作推荐到了与提示完全相同的页。相邻的算法、例题都可能有用，不用同章或同节代替同页。详见[逐个动作对照](replay-actions.csv)。",
        "- 3-3：从课件小节提取有方向的转换。先做右线性文法 → 有限自动机，再做有限自动机 → 左线性文法，而不是只找一张同时提到两种文法的页。",
        "- 7-3：第 2 问要求翻译程序。结合题干中的下标和 while，从例题里查找相应语句和生成的四元式，分别回到数组与控制流。8-1 没有小问编号，也分别推荐基本块划分和流图构造。",
        "- 2-3：第 1 章提到 Lisp，但没有教如何把中缀式改写为类 Lisp 表达式。保留为背景，不用它抵扣第 1 问。正式课的思路提示单独讲解了这个操作。",
        "[自动逐页结果](replay-pages.csv) · [名称匹配和遗漏](replay-terms.csv) · [分问与推荐页](replay-tasks.csv) · [核读后的正式课程](理解引擎复核.md)",
        "复现：`.venv\\Scripts\\python.exe -m server.replay`。只重建临时课程，报告保存在本机，不写入学习记录。",
    ]
    (folder / "空库重放.md").write_text("\n\n".join(out) + "\n", encoding="utf-8")
    print("\n".join(out[3:8]), flush=True)
    _check(
        len(rows) - 1 == s["pages"] == sum(PAGES.values()) and not conflicts,
        "页数错误或正文分类发生变化：" + str(conflicts),
    )
    _check(
        len(found) == 6 and len(recovered) == 3 and anecdote and reorder,
        "重要图页、换序或类比筛查出现回退，详见报告。",
    )
    _check(linked == tasks, "部分作业完全偏离预置精讲范围，详见分问表。")


def main():
    parser = argparse.ArgumentParser(description="从本机原始课件重放编译原理的新课导入，不使用课程包或模型。")
    parser.add_argument("--port", type=int, default=7315)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("无效端口")
    book, data = cold_start()
    folder = HOME / "reports" / "compiler"
    grade(book, data, folder, args.port)
    print(folder / "空库重放.md")


if __name__ == "__main__":
    main()
