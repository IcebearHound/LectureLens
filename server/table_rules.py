"""Check operator-precedence tables from native cells, independently of chapter names.

Only an exact set of terminal labels can link a function table to its
relations. Printed row/column order is not part of that identity. Do not
interpret an unfilled cell as a relation, or an infeasible example as a typo.
"""

from collections import defaultdict, deque

from .render import normalize

SIGNS = {"⋖", "≐", "⋗"}


def _constraints(grid):
    cols = grid[0][1:]
    if len(grid) != len(cols) + 1 or {r[0] for r in grid[1:]} != set(cols):
        return
    pairs = {}
    for row in grid[1:]:
        for col, symbol in zip(cols, row[1:]):
            if not symbol:
                continue
            if symbol not in SIGNS:
                return
            pairs[row[0], col] = symbol
    if len(pairs) >= 2:
        return pairs


def _functions(grid):
    if len(grid) != 3 or {row[0] for row in grid[1:]} != {"f", "g"}:
        return
    if not all(x.isascii() and x.isdigit() and len(x) <= 15 for row in grid[1:] for x in row[1:]):
        return
    values = {r[0]: dict(zip(grid[0][1:], map(int, r[1:]))) for r in grid[1:]}
    return values["f"], values["g"]


def _solve(labels, constraints):
    """Merge equalities, then find longest paths in the strict-inequality DAG."""
    nodes = [(side, name) for side in "fg" for name in labels]
    parent = {v: v for v in nodes}

    def root(node):
        while node != parent[node]:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    for (x, y), op in constraints.items():
        if op == "≐":
            parent[root(("f", x))] = root(("g", y))

    outgoing = {root(v): set() for v in nodes}
    degree = dict.fromkeys(outgoing, 0)
    for (x, y), op in constraints.items():
        if op == "≐":
            continue
        a, b = root(("f", x)), root(("g", y))
        if op == "⋗":
            a, b = b, a
        if b not in outgoing[a]:
            outgoing[a].add(b)
            degree[b] += 1
    queue = deque(v for v in outgoing if not degree[v])
    rank = dict.fromkeys(outgoing, 0)
    while queue:
        v = queue.popleft()
        for u in outgoing[v]:
            rank[u] = max(rank[u], rank[v] + 1)
            degree[u] -= 1
            if not degree[u]:
                queue.append(u)
    if any(degree.values()):
        return None
    return [[side, *(str(rank[root((side, t))]) for t in labels)] for side in "fg"]


def _check(constraints, values):
    f, g = values
    failures = []
    for (x, y), expected in constraints.items():
        op = "⋖" if f[x] < g[y] else "⋗" if f[x] > g[y] else "≐"
        if op != expected:
            failures.append(dict(left=x, right=y, expected=expected, actual=op, f=f[x], g=g[y]))
    return failures


def _reachable(keys, pairs):
    """Count distinct destinations, including the start (not the number of paths)."""
    onward = defaultdict(set)
    for a, b in pairs:
        onward[a].add(b)
    counts = {}
    for start in keys:
        seen = {start}
        todo = [start]
        while todo:
            for end in onward[todo.pop()]:
                if end not in seen:
                    seen.add(end)
                    todo.append(end)
        counts[start] = len(seen)
    return counts


def _check_arrows(p, idx, symbols, constraints):
    """Independently compare actual PowerPoint arrow bindings and table constraints.

    Compare only a fully bound drawing of the exact f/g alphabet beside
    its own table. Missing attachment metadata must not look like missing edges.
    """
    net = p.get("diagram")
    if not net or len(net["edges"]) != p.get("connectors") or len(net["nodes"]) != 2 * len(symbols):
        return
    keys = {(side, t): None for side in "fg" for t in symbols}
    for v in net["nodes"]:
        label = normalize(v["label"]).replace(" ", "")
        key = label[:1], label[1:].removeprefix("_")
        if key not in keys or keys[key] is not None:
            return
        keys[key] = v["id"]
    drawn = {(e["start"], e["end"]) for e in net["edges"]}
    if len(drawn) != len(net["edges"]):
        return
    expected = []
    for (x, y), op in constraints.items():
        a, b = keys["f", x], keys["g", y]
        if op in ("⋗", "≐"):
            expected.append((a, b))
        if op in ("⋖", "≐"):
            expected.append((b, a))
    wanted = set(expected)

    def values(pairs):
        counts = _reachable(keys.values(), pairs)
        numbers = tuple({t: counts[keys[side, t]] for t in symbols} for side in "fg")
        return dict(counts=counts, satisfied=len(constraints) - len(_check(constraints, numbers)))

    net["proof"] = dict(
        table=idx,
        defined=len(constraints),
        terms={v: [side, t] for (side, t), v in keys.items()},
        expected=[dict(start=a, end=b) for a, b in expected],
        missing=[dict(start=a, end=b) for a, b in expected if (a, b) not in drawn],
        extra=[e for e in net["edges"] if (e["start"], e["end"]) not in wanted],
        drawn=values(drawn),
        derived=values(wanted),
    )


def analyze(pages):
    by_set = defaultdict(list)
    candidates = []
    for p in pages:
        for i, grid in enumerate(p.get("tables", ()), 1):
            labels = grid[0][1:]
            key = frozenset(labels)
            if len(labels) != len(key):
                continue
            if pairs := _constraints(grid):
                by_set[key].append((p, i, labels, pairs))
                _check_arrows(p, i, labels, pairs)
            elif values := _functions(grid):
                candidates.append((key, p, i, values))
    for key, sources in by_set.items():
        # Conflicting relations for the same alphabet could describe different
        # grammars. Never pick a "closest slide" and call the other one wrong.
        source, table, labels, constraints = sources[0]
        if any(pairs != constraints for _, _, _, pairs in sources[1:]):
            continue
        sample = _solve(labels, constraints)
        functions = []
        affected = [p for p, _, _, _ in sources]
        for symbols, p, i, values in candidates:
            if key == symbols:
                failures = _check(constraints, values)
                functions.append(dict(n=p["n"], table=i, failures=failures))
                affected.append(p)
        record = dict(
            source=source["n"], relation=table, defined=len(constraints), functions=functions, sample=sample
        )
        for page in affected:
            if record not in page.get("precedence", ()):
                page.setdefault("precedence", []).append(record)


def failures_on(p):
    return [
        v
        for item in p.get("precedence", ())
        for test in item["functions"]
        if test["n"] == p["n"]
        for v in test["failures"]
    ]


def graph_check(p):
    return (p.get("diagram") or {}).get("proof")


def wrong_edges(p):
    case = graph_check(p)
    return bool(case and (case["missing"] or case["extra"]))


def graph_reason(p, step=None):
    net = p.get("diagram")
    case = graph_check(p)
    if not case:
        return ""

    def label(key):
        side, t = case["terms"][key]
        return f"{side}「{t}」" if t in {"(", ")"} else f"{side}({t})"

    def arc(e):
        return label(e["start"]) + " → " + label(e["end"])

    if step is not None:
        current = [e for e in net["edges"] if e.get("step") == step]
        if not current:
            return ""
        return "\n".join(
            "原图 "
            + arc(e)
            + ("，不在本页关系表要求的有向边中。" if e in case["extra"] else "，与关系表一致。")
            for e in current
        )
    rows = [
        f"按同页优先关系表应有 {len(case['expected'])} 条有向边，原图的 {len(net['edges'])} 条箭头中有 {len(net['edges']) - len(case['extra'])} 条一致。"
    ]
    if case["extra"]:
        rows.append("表中未要求：" + "、".join(arc(e) for e in case["extra"]) + "。")
    if case["missing"]:
        rows.append("图中缺少：" + "、".join(arc(e) for e in case["missing"]) + "。")
    rows.append(
        f"按可达点数（含自身）回查 {case['defined']} 个关系，原图符合 {case['drawn']['satisfied']} 个，按表重建后符合 {case['derived']['satisfied']} 个。"
    )
    return "\n".join(rows)


def describe(page):
    text = []
    for record in page.get("precedence", ()):
        n = record["source"]
        total = record["defined"]
        if record["sample"] is None:
            text.append(f"第 {n} 页的优先关系无法用两行数值实现。合并相等项后，严格不等式形成环。")
        for test in record["functions"]:
            if test["n"] != page["n"]:
                continue
            errors = test["failures"]
            text.append(
                f"以第 {n} 页的优先关系为准，本页表 {test['table']} 的 f、g 在 {total} 个有定义的格子中符合 {total - len(errors)} 个。空白格不参与比较。"
            )
            for v in errors:
                text.append(
                    f"行「{v['left']}」、列「{v['right']}」应为 {v['expected']}，但 f 取 {v['f']}、g 取 {v['g']}，得到 {v['actual']}。"
                )
    if check := graph_reason(page):
        text.append(check)
    return "\n".join(text)
