"""Read LR states from native build groups; check them by their items.

We only handle complete families in single-character, epsilon-free notation.
A GO equation supplies an origin. A label grouped with a new state does not:
require a unique earlier state that advances to the entire printed kernel.
No shape proximity, OCR, authored grammar, or slide-specific ids are used.
"""

from collections import defaultdict, Counter
from typing import NamedTuple
import re
import unicodedata

_GLYPHS = str.maketrans("∙∣’'−∗", "·|′′-*")
_SYMBOL = r"[a-zA-Z0-9+*/^()=-]"
_NAME = r"I\((\d{1,3})\)"
_GO = re.compile(_NAME + r"=Go\(" + _NAME + r",(" + _SYMBOL + r")\)(?:[:=])?", re.I)
_ZERO = re.compile(r"I\(0\)(?:=Closure\([A-Z]′→·[A-Z]\):|=)?")
_STATE = re.compile(_NAME)
_CORE = r"([A-Z]′?)→(" + _SYMBOL + r"*)·(" + _SYMBOL + r"*)"
_LOOK = r"[a-z0-9+*/^()=#-]"
_WITH = re.compile(r"\[" + _CORE + r",(" + _LOOK + r"(?:\|" + _LOOK + r")*)\]")
_WITHOUT = re.compile(_CORE)
_TOKEN = re.compile(_SYMBOL)


def _norm(s):
    return "".join(unicodedata.normalize("NFKC", s).split()).translate(_GLYPHS)


class Item(NamedTuple):
    left: str
    before: str
    after: str
    look: str

    @property
    def core(self):
        return f"{self.left}→{self.before}·{self.after}"

    def advance(self):
        return Item(self.left, self.before + self.after[0], self.after[1:], self.look)


def _read(body, proof):
    if body.startswith("{") and body.endswith("}"):
        body = body[1:-1]
    reader = _WITH if body.startswith("[") else _WITHOUT
    values = {}
    while body:
        m = reader.match(body)
        if not m or m[0] not in proof or not (m[2] or m[3]):
            return
        for look in m[4].split("|") if reader is _WITH else [""]:
            values[Item(m[1], m[2], m[3], look)] = None
        body = body[m.end() :].removeprefix(",")
    if values:
        return tuple(values)


def _groups(frames, proof):
    states = {}
    steps = {}
    marks = []
    for step, row in enumerate(frames, 1):
        for event in row:
            text = event["text"]
            if event["action"] != "in" or "I" not in _norm(text):
                continue
            lines = [s for v in text.splitlines() if (s := _norm(v))]
            if not lines:
                continue
            full = "".join(lines)
            origin = None
            label = ""
            if go := _GO.match(full):
                target, origin, label = int(go[1]), int(go[2]), go[3]
                body = full[go.end() :]
                if go[0].rstrip(":=") not in proof:
                    continue
            elif first := _ZERO.match(full):
                target = 0
                body = full[first.end() :]
            else:
                ids = [int(m[1]) for line in lines if (m := _STATE.fullmatch(line))]
                tags = [v for v in lines if _TOKEN.fullmatch(v)]
                if len(ids) != 1 or len(tags) != int(ids[0] != 0):
                    continue
                target = ids[0]
                label = tags[0] if tags else ""
                body = ",".join(v for v in lines if not _STATE.fullmatch(v) and not _TOKEN.fullmatch(v))
            if body:
                items = _read(body, proof)
                if not items:
                    continue
                if target in states and set(items) != set(states[target]):
                    return {}, {}, []
                states.setdefault(target, items)
                steps.setdefault(target, step)
            if label:
                marks.append((step, origin, target, label))
    return states, steps, marks


def _grammar(states):
    rules = defaultdict(dict)
    for values in states.values():
        for x in values:
            rules[x.left][x.before + x.after] = None
    start = [name for name in rules if name.endswith("′")]
    if len(start) != 1 or len(rules[start[0]]) != 1:
        return
    root = start[0]
    first_rule = next(iter(rules.pop(root)))
    if (
        first_rule != root[0]
        or first_rule not in rules
        or any(x.isupper() and x not in rules for rr in rules.values() for v in rr for x in v)
    ):
        return
    # FIRST is just the first symbol's set here: _read rejects empty RHSs.
    first = {v: set() for v in rules}
    word = {}
    changed = True
    while changed:
        changed = False
        for name, options in rules.items():
            for rhs in options:
                more = first.get(rhs[0], {rhs[0]}) - first[name]
                if more:
                    first[name].update(more)
                    changed = True
                if all(not v.isupper() or v in word for v in rhs):
                    candidate = "".join(word.get(v, v) for v in rhs)
                    if len(candidate) <= 48 and (name not in word or len(candidate) < len(word[name])):
                        word[name] = candidate
                        changed = True
    if not all(first.values()) or first_rule not in word:
        return
    grammar = "\n".join(
        k + " → " + " | ".join(rules[k]) for k in [first_rule, *[k for k in rules if k != first_rule]]
    )
    return root, rules, first, grammar, word[first_rule]


def _family(states, root, rules, first, lr1):
    """The printed closure and every kernel must agree. Never manufacture
    a label using just one overlapping item or one matching arrow."""
    kernels = {}
    for n, items in states.items():
        k = frozenset(v for v in items if v.before or v.left == root)
        if n == 0 and k != {Item(root, "", root[0], "#" if lr1 else "")}:
            return
        if not k or k in kernels:
            return
        kernels[k] = n
        seen = set(k)
        todo = list(k)
        while todo:
            v = todo.pop()
            if not v.after or v.after[0] not in rules:
                continue
            look = v.after[1:2] if lr1 and len(v.after) > 1 else v.look
            for candidate in rules[v.after[0]]:
                for a in first.get(look, {look}):
                    x = Item(v.after[0], "", candidate, a)
                    if x not in seen:
                        seen.add(x)
                        todo.append(x)
        if seen != set(items):
            return
    transitions = {}
    for n, items in states.items():
        by = defaultdict(set)
        for x in items:
            if x.after:
                by[x.after[0]].add(x.advance())
        for letter, values in by.items():
            target = kernels.get(frozenset(values))
            if target is None:
                return
            transitions[n, letter] = target
    return transitions


def _explain(states, paths, root, rules, first, mode, steps):
    # All right sides are non-empty and non-nullable. A final variable
    # inherits FOLLOW(left); elsewhere only FIRST(next) can follow it.
    follow = {v: set() for v in rules}
    follow[root[0]].add("#")
    terminals = {"#"}
    again = True
    while again:
        again = False
        for left, options in rules.items():
            for rhs in options:
                for i, x in enumerate(rhs):
                    if x not in rules:
                        terminals.add(x)
                        continue
                    right = rhs[i + 1 : i + 2]
                    new = (first.get(right, {right}) if right else follow[left]) - follow[x]
                    if new:
                        follow[x].update(new)
                        again = True
    for n in range(len(states)):
        edges = {symbol: k for (i, symbol), k in paths.items() if i == n}
        actions = defaultdict(list)
        for letter, k in edges.items():
            if letter in terminals:
                actions[letter].append(f"移进 I{k}")
        reductions = defaultdict(set)
        for item in states[n]:
            if item.after:
                continue
            left = item.left
            if left == root:
                actions["#"].append("接受")
                continue
            keys = {item.look} if mode == "LR(1)" else follow[left] if mode == "SLR(1)" else terminals
            reductions[left + "→" + item.before].update(keys)
        for rule, allowed in reductions.items():
            for letter in sorted(allowed):
                actions[letter].append("归约 " + rule)
        conflicts = {k: v for k, v in actions.items() if len(v) > 1}
        yield dict(
            step=steps[n],
            items=_grouped(states[n]),
            edges=edges,
            accept="接受" in actions.get("#", ()),
            reductions={k: sorted(v) for k, v in reductions.items()},
            conflicts=conflicts,
        )


def _merges(states):
    """Reduction conflicts introduced by union, not conflicts already present."""
    groups = defaultdict(list)
    for n, values in states.items():
        groups[frozenset(v.core for v in values)].append(n)
    for ns in groups.values():
        if len(ns) < 2:
            continue
        origins = defaultdict(lambda: defaultdict(list))
        for n in ns:
            for v in states[n]:
                if not v.after:
                    origins[v.look][v.left + "→" + v.before].append(n)
        added = []
        for letter, actions in sorted(origins.items()):
            ids = [n for ns_ in actions.values() for n in ns_]
            if len(actions) > 1 and len(set(ids)) == len(ids):
                added.append(
                    dict(letter=letter, rules=[dict(rule=r, states=src) for r, src in actions.items()])
                )
        yield dict(states=sorted(ns), added=added)


def _bindings(page, states):
    # A geometrical intersection isn't a link. Only narrow the possible origin
    # when an explicit connector on this step identifies both complete states.
    net = page.get("diagram") or {}
    found = {}
    lookup = {frozenset(v): n for n, v in states.items()}
    for node in net.get("nodes", ()):
        body = _norm(node["label"].replace("\n", ","))
        items = _read(body, body)
        if items and frozenset(items) in lookup:
            found[node["id"]] = lookup[frozenset(items)]
    edges = defaultdict(list)
    for edge in net.get("edges", ()):
        if edge.get("step") and edge["start"] in found and edge["end"] in found:
            edges[edge["step"]].append((found[edge["start"]], found[edge["end"]]))
    return {k: v[0] for k, v in edges.items() if len(v) == 1}


def _grouped(items):
    cores = defaultdict(list)
    for v in items:
        cores[v.core].append(v.look)
    return [f"[{core},{'|'.join(look)}]" if look[0] else core for core, look in cores.items()]


def candidate(page):
    return bool(page.get("formulas") and "→" in page["text"] and "I(0)" in _norm(page["text"]))


def analyze(page, transcript):
    if not candidate(page) or transcript.get("skipped"):
        return
    proof = "\n".join(_norm(x) for x in page["formulas"])
    states, steps, marks = _groups(transcript["frames"], proof)
    if not marks or sorted(states) != list(range(len(states))) or len(states) < 3:
        return
    grammar = _grammar(states)
    if not grammar:
        return
    root, rules, first, source, word = grammar
    lr1 = bool(states[0][0].look)
    paths = _family(states, root, rules, first, lr1)
    if not paths:
        return
    reached = {0}
    while new := {k for (n, _), k in paths.items() if n in reached} - reached:
        reached.update(new)
    if reached != set(states):
        return
    edges = _bindings(page, states)
    # Some reuses of an old state are animated with just a bound arrow
    # and one glyph, without introducing a new state number.
    group_steps = {s for s, *_ in marks}
    for step, (a, b) in edges.items():
        if step in group_steps:
            continue
        row = transcript["frames"][step - 1]
        if len(row) == 1 and row[0]["action"] == "in" and _TOKEN.fullmatch(label := _norm(row[0]["text"])):
            marks.append((step, a, b, label))
    moves = []
    used = set()
    for step, origin, target, label in sorted(marks, key=lambda t: t[0]):
        if target not in states or origin is None and target == 0:
            continue
        basis = "Go" if origin is not None else "同组"
        if step in edges and edges[step][1] == target:
            if origin is not None and origin != edges[step][0]:
                continue
            origin = edges[step][0]
            basis = "连线"
        choices = [
            (n, x)
            for (n, x), dest in paths.items()
            if dest == target and (n == origin if origin is not None else steps[n] < step)
        ]
        if len(choices) != 1:
            continue
        origin, symbol = choices[0]
        key = origin, target, symbol, label
        if key in used:
            continue
        used.add(key)
        moved = [v for v in states[origin] if v.after.startswith(symbol)]
        moves.append(
            dict(
                step=step,
                start=origin,
                end=target,
                basis=basis,
                printed=label,
                symbol=symbol,
                pairs=[
                    list(x) for x in zip(_grouped(moved), _grouped(v.advance() for v in moved), strict=True)
                ],
            )
        )
    counts = Counter(m["step"] for m in moves)
    moves = [m for m in moves if counts[m["step"]] == 1]
    if not moves:
        return
    mode = (
        "LR(1)"
        if lr1
        else "SLR(1)"
        if all(f"follow({v.lower()})=" in proof.lower() for v in rules)
        else "LR(0)"
    )
    return dict(
        mode=mode,
        grammar=source,
        word=word,
        states=list(_explain(states, paths, root, rules, first, mode, steps)),
        moves=moves,
        total=len(paths),
        merges=list(_merges(states)) if lr1 else [],
    )


def differences(trace):
    return [m for m in trace["moves"] if m["symbol"] != m["printed"]]


def explain_move(m):
    pairs = "；".join(f"{a} 变成 {b}" for a, b in m["pairs"])
    same = m["printed"] == m["symbol"]
    return (
        f"I{m['start']} 沿 {m['symbol']} 到 I{m['end']}。"
        + ("原稿标记相符。" if same else f"本步原稿标的是 {m['printed']}，与项目中的圆点移动不符。")
        + pairs
        + "。"
    )


def describe(trace, step=None):
    if not trace:
        return ""
    if step is not None:
        m = next((m for m in trace["moves"] if m["step"] == step), None)
        return explain_move(m) if m else ""
    count = len(trace["moves"])
    wrong = differences(trace)
    return (
        f"{len(trace['states'])} 个项目集，共推得 {trace['total']} 条转移。可定位 {count} 条原稿标记，{count - len(wrong)} 条符合。"
        + "".join(f"第 {m['step']} 步：" + explain_move(m) for m in wrong)
    )


def _ids(values):
    return "、".join(f"I{i}" for i in values)


def answer(trace, question):
    if not trace:
        return ""
    q = _norm(question)
    asked = [int(n) for n in re.findall(r"(?<![A-Za-z])I[_ (]?(\d{1,3})(?!\d)", q, re.I)]
    if any(n >= len(trace["states"]) for n in asked):
        return ""
    parts = []
    if match := re.search(r"第(\d{1,4})步", q):
        return describe(trace, int(match[1]))
    merging = bool(re.search("合并|同心|LALR", q, re.I))
    if merging or "冲突" in q:
        for group in trace["merges"]:
            ids = group["states"]
            if asked and not set(asked) <= set(ids):
                continue
            changes = []
            for c in group["added"]:
                why = "；".join(f"{_ids(r['states'])} 按 {r['rule']} 归约" for r in c["rules"])
                changes.append(f"读到 {c['letter']}：{why}。")
            if changes:
                parts.append(
                    _ids(ids) + " 的 LR(0) 项目相同。合并展望符才会产生归约/归约冲突。" + "".join(changes)
                )
            elif merging:
                parts.append(_ids(ids) + " 同心，合并没有新增归约/归约冲突。")
        if parts:
            return "\n\n".join(parts)
    if len(asked) == 2:
        for move in trace["moves"]:
            if [move["start"], move["end"]] == asked:
                return explain_move(move)
        start, end = asked
        for letter, dest in trace["states"][start]["edges"].items():
            if dest == end:
                return f"按项目推导，I{start} 沿 {letter} 到 I{end}。未单独确认原图标记。"
        return ""
    if len(asked) == 1 or "冲突" in q:
        for i, s in enumerate(trace["states"]):
            if i not in asked and (asked or not s["conflicts"]):
                continue
            line = [f"{trace['mode']} 的 I{i}：{'；'.join(s['items'])}。"]
            if s.get("accept"):
                line.append("拓广产生式已经完成，读到结束标记 # 时接受。")
            for rule, values in s["reductions"].items():
                basis = {
                    "LR(0)": "全部终结符列和结束标记",
                    "SLR(1)": f"FOLLOW({rule[0]})",
                    "LR(1)": "本项目展望符",
                }[trace["mode"]]
                line.append(f"{rule}：按 {basis}，在 {'、'.join(values)} 列归约。")
            for letter, actions in s["conflicts"].items():
                line.append(f"读到 {letter} 时有冲突：{' / '.join(actions)}。")
            if s["edges"] and asked:
                line.append("移点：" + "；".join(f"{k} → I{v}" for k, v in s["edges"].items()) + "。")
            for m in differences(trace):
                if i in (m["start"], m["end"]):
                    line.append(describe(trace, m["step"]))
            parts.append("".join(line))
        if parts:
            return "\n\n".join(parts)
        if not asked:
            return "按 " + trace["mode"] + " 复算，本页项目集没有冲突格。"
    if re.search("弧标|圆点|移点|转移.*(?:对吗|错误|疑点)|验算", q):
        return describe(trace)
    return ""
