"""Read-only, course-scoped projection shared by the HTTP and MCP interfaces."""

import json
import unicodedata
from urllib.parse import quote
import re

from . import atlas, atlas_store, store, lookup, table_rules, flow, lr_items
from .expressions import reading
from .indexer import compact, group_labels
from .render import strip_private


def _text(value):
    return "\n".join(
        line
        for line in strip_private(value).splitlines()
        if not atlas.CONTACT.search(compact(line))
        and not re.search(r"群号|验证码|微信号|学号|学生证|联系电话", line)
    ).strip()


def _allowed(p):
    return p["role"] not in {"admin", "cover", "task"} and p["originalRole"] not in {"admin", "cover", "task"}


def _link(data, d, n):
    return f"#/{quote(data['course'], safe='')}/map/{quote(d['id'], safe='')}/{n}"


def _safe_names(book, decks):
    return {
        t["name"]: t
        for t in book["terms"]
        if t["deck"] in decks
        and t["source"] not in ("user", "assist")
        and _text(t["name"]) == t["name"]
        and 1 <= t["page"] <= decks[t["deck"]]["count"]
        and _allowed(decks[t["deck"]]["pages"][t["page"] - 1])
        and (t["source"] == "course" or not decks[t["deck"]]["pages"][t["page"] - 1]["protected"])
    }


def _page(data, d, p, source, safe):
    n = p["n"]
    part = next(s for s in d["segments"] if p["segment"] == s["start"])
    page = source["pages"][n - 1]
    if not _allowed(p):
        raise ValueError("不提供封面、教务和任务页原文。请在学习平台内查看。")
    g = source["guides"][p["guide"] - 1] if p["guide"] else None
    # A contact footer can be present in every image of a deck. Never return
    # an image, an unfiltered OCR layer or personal input through this endpoint.
    label = _text(p["label"]) if not p["protected"] or p["checked"] else ""
    title = _text(part["title"]) if not p["protected"] or d["code"] else ""
    safe_tables = (
        []
        if p["protected"]
        else [
            (place, table)
            for place, table in zip(page.get("tablePlaces", ()), page.get("tables", ()))
            if all(x == _text(x) for row in table for x in row)
        ]
    )

    def permitted(index):
        peer = d["pages"][index - 1]
        return (
            _allowed(peer)
            and not peer["protected"]
            and all(
                _text(x) == x for t in source["pages"][index - 1].get("tables", ()) for row in t for x in row
            )
        )

    checks = []
    net = page.get("diagram")
    if net and (
        p["protected"]
        or not permitted(n)
        or not all(_text(node["label"]) == node["label"] for node in net["nodes"])
    ):
        net = None
    trace = p.get("flow")
    if trace:
        origin = trace["origin"]
        diagram = source["pages"][origin - 1].get("diagram") or {}
        if (
            not permitted(origin)
            or not permitted(n)
            or not all(_text(v["label"]) == v["label"] for v in diagram.get("nodes", ()))
            or not all(_text(form) == form for form in page.get("formulas", ()))
        ):
            trace = None
    items = p.get("itemTrace")
    if items and (not permitted(n) or any(_text(f) != f for f in page.get("formulas", ()))):
        items = None
    if safe_tables and permitted(n):
        checks = [
            check
            for check in page.get("precedence", ())
            if permitted(check["source"]) and all(permitted(f["n"]) for f in check["functions"])
        ]
    return dict(
        deck=d["id"],
        page=n,
        link=_link(data, d, n),
        heading=label,
        segment=dict(title=title, start=part["start"], end=part["end"]),
        role=atlas.ROLES[p["role"]],
        priority=atlas.PRIORITY[p["priority"]],
        steps=p["metrics"].get("steps", 0),
        example=dict(
            page=p["examplePage"],
            steps=d["pages"][p["examplePage"] - 1]["metrics"]["steps"],
            link=_link(data, d, p["examplePage"]) + "/1",
            compare=dict(link=_link(data, d, p["examplePage"]) + f"/1/{n}"),
        )
        if p.get("examplePage")
        else None,
        methods=[dict(page=n, link=_link(data, d, n)) for n in p.get("methodPages", ())],
        evidence=p["why"],
        concerns=[atlas.ISSUES[k] for k in p["issues"]],
        variant=p.get("variant", ""),
        versionScope=p["versionScope"]
        if p.get("versionScope")
        and not p["protected"]
        and _text(p["versionScope"]["quote"]) == p["versionScope"]["quote"]
        else None,
        contrasts=[
            dict(
                page=r["n"],
                quote=r["quote"],
                focus=r.get("focus", ""),
                step=r.get("step"),
                link=_link(data, d, r["n"]) + ("/" + str(r["step"]) if r.get("step") else ""),
            )
            for r in p.get("contrasts", ())
            if _text(r["quote"]) == r["quote"] and permitted(r["n"])
        ],
        nextCheck=atlas.ACTIONS.get(p.get("action"), ""),
        source=_text(page["text"]) if not p["protected"] else "",
        alignedSource=_text(reading(page)) if page.get("passages") and not p["protected"] else "",
        ocr=_text(page.get("ocr", "")) if not p["protected"] else "",
        formulas=[x for x in page.get("formulas", ()) if x == _text(x)] if not p["protected"] else [],
        tables=[table for _, table in safe_tables],
        tablePlaces=[place for place, _ in safe_tables],
        precedence=checks,
        connectors=p["metrics"].get("connectors", 0),
        diagram=net,
        diagramLink=_link(data, d, n) + "/graph" if net else "",
        diagramCheck=table_rules.graph_reason(page) if net else "",
        itemCheck=lr_items.describe(items),
        itemLink=_link(data, d, n) + "/lr" if items else "",
        itemSummary=dict(
            mode=items["mode"],
            grammar=items["grammar"],
            accept=[i for i, s in enumerate(items["states"]) if s["accept"]],
            merges=items["merges"],
            conflicts=[
                dict(state=i, cells=s["conflicts"]) for i, s in enumerate(items["states"]) if s["conflicts"]
            ],
        )
        if items
        else None,
        flow=trace,
        flowCheck=flow.describe(trace),
        flowLink=_link(data, d, n) + "/flow" if trace else "",
        withheld=p["protected"],
        annotation=p["note"],
        references=p.get("references", []),
        terms=[k for k in page["terms"] if k in safe],
        lesson={k: g[k] for k in ("title", "summary", "start", "end", "anchor")}
        if g and g["kind"] != "extract" and p["role"] not in atlas.SKIP
        else None,
        explanations=[d["cards"][i] for i in p["cards"]],
    )


def _search(data, decks, sources, safe, query):
    normalized = compact(query)
    tokens = lookup.tokens(query)
    hits = []
    for d in decks:
        source = sources[d["id"]]
        for s in d["segments"]:
            if s["priority"] == "meta":
                continue
            candidates = []
            for p in d["pages"][s["start"] - 1 : s["end"]]:
                if not _allowed(p):
                    continue
                n = p["n"]
                page = source["pages"][n - 1]
                title = (
                    (_text(p["label"]) + " " + _text(s["title"])) if not p["protected"] or d["code"] else ""
                )
                terms = " ".join(t for t in page["terms"] if t in safe)
                notes = p["note"] + " ".join(
                    d["cards"][i]["title"] + " " + d["cards"][i]["body"] for i in p["cards"]
                )
                facts = (
                    ""
                    if p["protected"]
                    else _text("\n".join([page["text"], page.get("ocr", ""), *page.get("formulas", ())]))
                )
                head, body, raw = compact(title + " " + terms), compact(notes), compact(facts)
                score = (
                    10 * (normalized in head)
                    + 7 * (normalized in body)
                    + 5 * (normalized in raw)
                    + sum(
                        (3 if token in head else 2 if token in body else 1 if token in raw else 0)
                        for token in tokens
                    )
                )
                if score and (
                    normalized in head + body + raw
                    or sum(t in head + body + raw for t in tokens) >= max(1, (len(tokens) + 1) // 2)
                ):
                    candidates.append((score, p["priority"] == "key", n, p))
            if candidates:
                score, _, n, p = max(candidates, key=lambda row: row[:2])
                info = _page(data, d, p, source, safe)
                hits.append(
                    (
                        score,
                        dict(
                            deck=d["id"],
                            page=n,
                            link=info["link"],
                            segment=info["segment"],
                            role=info["role"],
                            title=info["heading"],
                            terms=info["terms"],
                            notes=[x["title"] for x in info["explanations"]],
                            formulas=[line for line in info["formulas"] if normalized in compact(line)],
                            hint=info["annotation"],
                        ),
                    )
                )
    return [row for _, row in sorted(hits, key=lambda pair: -pair[0])]


def _formula_pages(data, decks, sources, q):
    """Return every eligible page, not just the best hit in each segment."""

    def symbols(value):
        return "".join(unicodedata.normalize("NFC", value).split())

    needle = symbols(q)
    rows = []
    for d in decks:
        for p, page in zip(d["pages"], sources[d["id"]]["pages"], strict=True):
            if p["protected"] or not _allowed(p):
                continue
            lines = [x for x in page.get("formulas", ()) if needle in symbols(x) and x == _text(x)]
            if lines:
                n = p["n"]
                rows.append(dict(deck=d["id"], page=n, link=_link(data, d, n), formulas=lines))
    return sorted(rows, key=lambda row: not any(symbols(x) == needle for x in row["formulas"]))


def _slice(items, params):
    try:
        offset, limit = int(params.get("offset", "0")), int(params.get("limit", "12"))
    except (TypeError, ValueError) as exc:
        raise ValueError("分页参数无效。") from exc
    if offset < 0 or not 1 <= limit <= 100:
        raise ValueError("offset 应不小于 0，limit 为 1 至 100。")
    return dict(total=len(items), offset=offset, items=items[offset : offset + limit])


def _route(data, d, source, safe, page):
    """A small table of contents, not a concatenation of the source pages.

    Some supplements extend beyond the nearest lesson. Keep those pages
    addressable without changing the range or numbers of existing lessons.
    """
    did = d["id"]
    by_start = {part["start"]: part for part in d["segments"]}
    notes = {}
    for card in d["cards"]:
        notes.setdefault(card["guide"], []).append(card)
    units = []
    for i, g in enumerate(source["guides"], 1):
        n = g["anchor"]
        entry = d["pages"][n - 1]
        authored = g["kind"] != "extract" and d["code"]
        if g.get("contextOnly") or not _allowed(entry) or (not authored and entry["protected"]):
            continue
        stops, covered = [], set()
        if authored:
            title = _text(g["title"])
            for card in notes.get(i, []):
                first, last = card["start"], card["end"]
                if not all(_allowed(p) for p in d["pages"][first - 1 : last]):
                    continue
                covered.update(range(first, last + 1))
                stops.append(
                    dict(page=first, end=last, title=_text(card["title"]), link=_link(data, d, first))
                )
        else:
            # Stored guide titles may predate a learner edit. Read from
            # the public projection, never from a frozen personalized path.
            title = _text(by_start[entry["segment"]]["title"]) or _text(entry["label"])
            for step in g.get("trail", []):
                at = step["n"]
                p = d["pages"][at - 1]
                if at != n and _allowed(p) and not p["protected"]:
                    stops.append(dict(page=at, role=atlas.ROLES[p["role"]], link=_link(data, d, at)))
        if page and not (g["start"] <= page <= g["end"] or page in covered):
            continue
        first_look = [name for name in g["terms"] if name in safe and name in data["firstLook"]]
        units.append(
            dict(
                deck=did,
                kind="lesson" if authored else "reading",
                title=title,
                page=n,
                start=g["start"],
                end=g["end"],
                link=f"#/{quote(data['course'], safe='')}/study/{quote(did, safe='')}/guide/{i}",
                firstLook=first_look,
                stops=stops,
            )
        )
    for card in notes.get(0, []):
        first, last = card["start"], card["end"]
        if (page and not first <= page <= last) or not all(_allowed(p) for p in d["pages"][first - 1 : last]):
            continue
        units.append(
            dict(
                deck=did,
                kind="supplement",
                title=_text(card["title"]),
                page=first,
                start=first,
                end=last,
                firstLook=[],
                stops=[],
                link=_link(data, d, first),
            )
        )
    return sorted(units, key=lambda x: x["start"])


def query(course, params):
    data = atlas_store.load(course, personal=False)
    view = params.get("view", "overview")
    decks = {d["id"]: d for d in data["decks"]}
    if view == "overview":
        return dict(
            course=course,
            revision=data["revision"],
            stats=data["stats"],
            decks=[
                dict(
                    id=d["id"],
                    title=_text(d["title"]),
                    pages=d["count"],
                    segments=len(d["segments"]),
                    lessons=d["guideCount"],
                    notes=len(d["cards"]),
                )
                for d in decks.values()
            ],
        )
    if view == "goals":
        return _slice(
            [
                {k: t[k] for k in ("n", "title", "goal", "targets", "missing")}
                for t in data["objectives"]
                if t["kind"] == "exam"
            ],
            params,
        )
    requested = [atlas_store.find_deck(data, params["deck"])] if params.get("deck") else list(decks.values())
    if view == "steps":
        d = atlas_store.find_deck(data, params.get("deck"))
        p = atlas_store.page_at(d, int(params.get("n", "0")))
        if not _allowed(p) or p["protected"]:
            raise ValueError("当前页面的演示记录仅供平台内查阅。")
        changes = atlas_store.steps(d, p["n"])

        def bands(start, end):
            return [
                dict(
                    method=r["method"],
                    step=r["step"],
                    end=r["end"],
                    title=r["title"],
                    note=r["note"],
                    link=_link(data, d, p["n"]) + f"/{max(start, r['step'])}/{r['method']}",
                )
                for r in changes.get("rules", ())
                if r["step"] <= end
                and r["end"] >= start
                and _allowed(d["pages"][r["method"] - 1])
                and not d["pages"][r["method"] - 1]["protected"]
            ]

        if params.get("mode", "changes") == "cues":
            rows = [
                {
                    **item,
                    "link": _link(data, d, p["n"]) + f"/{item['step']}",
                    "rules": bands(item["step"], item["end"]),
                }
                for item in changes["cues"]
            ]
            return dict(**_slice(rows, params), steps=len(changes["frames"]), link=_link(data, d, p["n"]))
        if params.get("mode", "changes") != "changes":
            raise ValueError("可选步骤模式：changes、cues。")
        moves = {
            m["step"]: dict(
                itemCheck=reason,
                itemLink=_link(data, d, p["n"]) + f"/lr/{m['end']}/{m['start']}",
            )
            for m in (p.get("itemTrace") or {}).get("moves", ())
            if (reason := lr_items.explain_move(m)) == _text(reason)
        }
        rows = [
            dict(
                step=i,
                link=_link(data, d, p["n"]) + f"/{i}",
                changes=[dict(action=event["action"], text=_text(event["text"])) for event in frame],
                **moves.get(i, {}),
                **(
                    {"arrows": _text(line)}
                    if (line := p.get("arrowSteps", {}).get(str(i))) and _text(line) == line
                    else {}
                ),
            )
            for i, frame in enumerate(changes["frames"], 1)
        ]
        result = _slice(rows, params)
        result["cues"] = [
            cue
            for cue in changes["cues"]
            if cue["step"] <= result["offset"] + len(result["items"])
            and cue["end"] > result["offset"]
            and result["items"]
        ]
        start = result["offset"] + 1
        end = result["offset"] + len(result["items"])
        return dict(
            **result,
            link=_link(data, d, p["n"]),
            skipped=changes["skipped"],
            rules=bands(start, end) if start <= end else [],
        )
    if view == "review":
        rows = [
            dict(
                deck=d["id"],
                page=p["n"],
                link=_link(data, d, p["n"]),
                rank=p["rank"],
                priority=atlas.PRIORITY[p["priority"]],
                role=atlas.ROLES[p["role"]],
                reasons=[atlas.ISSUES[k] for k in p["issues"]],
                nextCheck=atlas.ACTIONS.get(p.get("action"), ""),
                examplePage=p.get("examplePage"),
                batch=data["plan"][p["batch"] - 1]["pages"] if p.get("batch") else [],
                caution=p["note"] if p["note"].startswith("原稿疑点") else "",
            )
            for d in requested
            for p in d["pages"]
            if (p["issues"] or p["note"].startswith("原稿疑点")) and _allowed(p)
        ]
        return _slice(sorted(rows, key=lambda p: -p["rank"]), params)
    q = params.get("q", "").strip()
    if view not in {"search", "term", "page", "path"}:
        raise ValueError("可选视图：overview、path、search、term、page、steps、review、goals。")
    if view == "search" and not q:
        raise ValueError("请提供查询词。")
    if view == "search" and params.get("mode", "topics") not in {"topics", "formulas"}:
        raise ValueError("可选查询模式：topics、formulas。")
    if view == "term" and params.get("mode", "all") not in {"all", "first"}:
        raise ValueError("可选术语范围：all、first。")
    with store.database() as db:
        row = db.execute(
            """SELECT s.payload FROM snapshots s JOIN courses c ON c.id=s.course
                   WHERE s.course=? AND c.archived=0 AND c.revision=?""",
            (course, data["revision"]),
        ).fetchone()
    if not row:
        if not decks and view != "page":
            return _slice([], params)
        raise ValueError("课程已更新或没有已导入的课件，请重新查询。")
    book = json.loads(row[0])
    sources = {d["id"]: d for d in book["decks"] if d["id"] in decks}
    safe = _safe_names(book, decks)
    if view == "path":
        n = None
        if "n" in params:
            d = atlas_store.find_deck(data, params.get("deck"))
            try:
                n = int(params["n"])
            except (TypeError, ValueError) as exc:
                raise ValueError("页码应为正整数。") from exc
            if not _allowed(atlas_store.page_at(d, n)):
                raise ValueError("请选教学内容页。")
        return _slice([row for d in requested for row in _route(data, d, sources[d["id"]], safe, n)], params)
    if view == "page":
        d = atlas_store.find_deck(data, params.get("deck"))
        try:
            n = int(params.get("n", "0"))
        except ValueError as exc:
            raise ValueError("页码应为正整数。") from exc
        return _page(data, d, atlas_store.page_at(d, n), sources[d["id"]], safe)
    if view == "term":
        rows = []
        query, related = compact(q), group_labels(q)
        for t in safe.values():
            first = data["firstLook"].get(t["name"], [])
            if params.get("mode") == "first" and not first:
                continue
            if params.get("deck") and t["deck"] != params["deck"]:
                continue
            labels = [compact(v) for v in [t["name"], t["en"], *t["aliases"]]]
            if q and not any(query in label or label in related for label in labels):
                continue
            bridge = data.get("implicit", {}).get(t["name"])
            evidence = {}
            if bridge:
                target = decks[bridge["deck"]]
                if _allowed(target["pages"][bridge["n"] - 1]):
                    link = _link(data, target, bridge["n"])
                    if bridge["step"]:
                        link += "/" + str(bridge["step"])
                    evidence["reading"] = {**bridge, "link": link}
            rows.append(
                {
                    **{k: _text(t[k]) for k in ("name", "en", "meaning", "example", "tip")},
                    **evidence,
                    "deck": t["deck"],
                    "page": t["page"],
                    "source": t["source"],
                    "aligned": bool(t.get("aligned")),
                    "firstLook": first,
                    "link": _link(data, decks[t["deck"]], t["page"]),
                }
            )
        rows.sort(key=lambda r: compact(q) not in (compact(r["name"]), compact(r["en"])))
        return _slice(rows, params)
    if params.get("mode") == "formulas":
        return _slice(_formula_pages(data, requested, sources, q), params)
    return _slice(_search(data, requested, sources, safe, q), params)
