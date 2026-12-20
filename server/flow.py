"""Derive data-flow facts from a closed program in the original slide.

The diagrams may lack native arrow bindings. Rebuild control transfers only
from explicit quadruples and fallthrough, never from proximity. Keep the
original graph, table and derived facts separate. This module reads data;
it neither evaluates expressions nor executes instructions.
"""

from collections import defaultdict
from dataclasses import dataclass
import re
import unicodedata

VAR = r"(?:[a-zA-Z_]\w*|\$\d+)"
_NAME = re.compile(VAR)
_LINE = re.compile(r"(\d{1,7})[.、]\(([^,()]+),([^,()]+),([^,()]+),([^,()]+)\)")
_ARITH = {"+", "-", "*", "/"}
_JUMP = {"j", "j<", "j>", "j=", "j==", "j!=", "j≤", "j≥", "j≠", "j<=", "j>="}
_LABELS = {
    "live": "活跃变量",
    "uninit": "可能未初始化的变量",
    "rd": "到达定值",
    "use": "带引用点的活跃变量",
    "ae": "可用表达式",
    "vb": "非常忙表达式",
}


def norm(s):
    return "".join(unicodedata.normalize("NFKC", s).split()).replace("−", "-")


def present(values):
    return "{" + ",".join(sorted(values, key=lambda x: (len(x), x))) + "}" if values else "∅"


@dataclass(frozen=True)
class Quad:
    n: int
    op: str
    x: str
    y: str
    z: str

    @property
    def write(self):
        return self.z if self.op not in _JUMP and self.op not in {"proc", "endp"} else ""

    @property
    def reads(self):
        return (
            {v for v in (self.x, self.y) if _NAME.fullmatch(v)} if self.op not in {"proc", "endp"} else set()
        )

    @property
    def expr(self):
        return f"({self.op},{self.x},{self.y})" if self.op in _ARITH else ""

    @property
    def valid(self):
        if self.op in {"proc", "endp"}:
            return _NAME.fullmatch(self.x) and self.y == self.z == "-"
        if self.op == "def":
            return self.x == self.y == "-" and _NAME.fullmatch(self.z)
        if self.op == "j":
            return self.x == self.y == "-" and self.z.isdigit()
        if self.op in _JUMP:
            if not self.z.isdigit():
                return False
        elif self.op not in _ARITH | {"="} or not _NAME.fullmatch(self.z):
            return False
        if self.op == "=" and self.y != "-":
            return False
        return all(
            _NAME.fullmatch(v) or re.fullmatch(r"-?\d+", v)
            for v in ((self.x,) if self.op == "=" else (self.x, self.y))
        )


def _read(page):
    net = page["diagram"]
    blocks = {}
    for v in net["nodes"]:
        body = []
        for line in v["label"].splitlines():
            m = _LINE.fullmatch(norm(line))
            if not m:
                return
            q = Quad(int(m[1]), *m.groups()[1:])
            if not q.valid:
                return
            body.append(q)
        if not body or any(q.op in _JUMP for q in body[:-1]):
            return
        blocks[v["id"]] = body
    ids = sorted(blocks, key=lambda k: blocks[k][0].n)
    program = [blocks[i] for i in ids]
    code = [q for b in program for q in b]
    if (
        len(ids) < 2
        or code[0].op != "proc"
        or code[-1].op != "endp"
        or code[0].x != code[-1].x
        or any(q.op in {"proc", "endp"} for q in code[1:-1])
        or any(q.n != code[0].n + i for i, q in enumerate(code))
    ):
        return
    starts = {str(b[0].n): i for i, b in enumerate(program)}
    native = {(e["start"], e["end"]) for e in net["edges"]}
    arcs = {}
    for i, b in enumerate(program[:-1]):
        q = b[-1]
        if q.op in _JUMP:
            if q.z not in starts:
                return
            arcs[i, starts[q.z]] = f"{q.n} 跳到 {q.z}"
        if q.op != "j":
            arcs.setdefault((i, i + 1), f"{q.n} 顺序到 {q.n + 1}")
    if (
        len(native) != len(net["edges"])
        or not native <= {(ids[i], ids[j]) for i, j in arcs}
        or len(arcs) != page.get("connectors")
        or any(not j for _, j in arcs)
    ):
        return
    # One entry, one exit. Both forward and backward boundary problems must
    # have a path to every block; do not silently initialise unreachable code.
    size = len(ids)
    for back in (False, True):
        reached = {size - 1 if back else 0}
        while len(reached) < size:
            nxt = {j for i, j in arcs if i in reached} if not back else {i for i, j in arcs if j in reached}
            if not nxt - reached:
                return
            reached.update(nxt)
    return ids, program, arcs, native


def _cells(cell):
    s = norm(cell)
    if s in {"∅", "{}"}:
        return set()
    if not (s.startswith("{") and s.endswith("}")):
        return None
    # Some original mathematical sets omit a comma between two whole pairs.
    items = re.split(r",(?![^()]*\))", s[1:-1].replace(")(", "),("))
    if not all(re.fullmatch(r"\([^()]+\)|[\w$]+", x) for x in items):
        return None
    return set(items)


def _problem(page, table, size):
    if len(table) != size + 1 or any(len(row) != 3 for row in table):
        return
    rows = {norm(row[0]): [_cells(s) for s in row[1:]] for row in table[1:]}
    names = [f"B{i + 1}" for i in range(size)]
    if set(names) != set(rows) or any(None in cells for cells in rows.values()):
        return
    grid = [rows[k] for k in names]
    cells = set().union(*(s for row in grid for s in row))
    if not cells:
        return
    cols = tuple(map(str.lower, table[0][1:]))
    local = cols == ("gen", "killed")
    section = page.get("section", "")
    if cols in {("in", "out"), ("invb", "outvb"), ("inae", "outae")} or local:
        if all(re.fullmatch(r"\(\d+," + VAR + r"\)", s) for s in cells):
            mode = "use"
        elif all(s.isdecimal() for s in cells) and re.search("到达定值|引用.?定值链", section):
            mode = "rd"
        elif all(re.fullmatch(r"\([+*/-],[^,]+,[^,]+\)", s) for s in cells):
            if cols[0] == "invb" or "全路径反向" in section:
                mode = "vb"
            elif cols[0] == "inae" or "全路径前向" in section:
                mode = "ae"
            else:
                return
        elif all(_NAME.fullmatch(v) for v in cells) and "任意路径反向" in section:
            mode = "live"
        elif all(_NAME.fullmatch(v) for v in cells) and "任意路径前向" in section:
            mode = "uninit"
        else:
            return
        return mode, local, grid


def _effects(program, mode, boundary):
    """For each block compose the per-instruction transfer functions.

    Canonical KILL is disjoint from GEN. With a backward scan, writing x
    kills demand from later lines before this instruction reads old x.
    """
    code = [q for b in program for q in b]
    affected = defaultdict(set)
    universe = set(boundary)
    for q in code:
        if mode in ("vb", "ae"):
            if q.expr:
                universe.add(q.expr)
                for v in q.reads:
                    affected[v].add(q.expr)
        elif mode == "rd":
            if q.write:
                affected[q.write].add(str(q.n))
                universe.add(str(q.n))
        elif mode == "use":
            for v in q.reads:
                item = f"({q.n},{v})"
                affected[v].add(item)
                universe.add(item)
        else:
            for v in q.reads | ({q.write} if q.write else set()):
                affected[v].add(v)
                universe.add(v)
    backward = mode in {"live", "use", "vb"}
    pairs = []
    for block in program:
        gen, kill = set(), set()
        for q in reversed(block) if backward else block:
            # A leading formal-parameter marker gives the variable an
            # entry value; in AE/VB the boundary is after the markers.
            drop = affected[q.write] if q.write else set()
            if mode in {"vb", "ae"}:
                if q.op == "def":
                    drop = set()
                add = {q.expr} if q.expr and (backward or q.write not in q.reads) else set()
            elif mode == "live":
                add = q.reads
            elif mode == "use":
                add = {f"({q.n},{v})" for v in q.reads}
            elif mode == "rd" and q.write:
                add = {str(q.n)}
            else:
                add = set()
            gen = (gen - drop) | add
            kill = (kill | drop) - add
        pairs.append((gen, kill))
    return universe, pairs


def _solve(program, arcs, mode, boundary=None):
    backward = mode in {"live", "use", "vb"}
    must = mode in {"ae", "vb"}
    size = len(program)
    domain, effects = _effects(program, mode, boundary or set())
    if boundary is None:
        boundary = domain if mode == "uninit" else set()
    order = list(range(size))
    if backward:
        order.reverse()
    neighbours = [[] for _ in program]
    for start, end in arcs:
        if backward:
            neighbours[start].append(end)
        else:
            neighbours[end].append(start)
    # Gauss–Seidel sweeps in instruction order (reversed for backward flow).
    seed = domain if must else set()
    values = [(seed, seed)] * size
    rounds = []
    while True:
        old = values[:]
        for i in order:
            left = boundary
            if neighbours[i]:
                left = (set.intersection if must else set.union)(
                    *(values[j][0 if backward else 1] for j in neighbours[i])
                )
            gen, kill = effects[i]
            right = gen | (left - kill)
            values[i] = (right, left) if backward else (left, right)
        if old == values and rounds:
            break
        rounds.append(values[:])
    return (
        dict(
            name=_LABELS[mode],
            mode=mode,
            backward=backward,
            must=must,
            boundary=present(boundary),
            universe=present(domain),
            order=order,
            neighbours=neighbours,
            params=mode == "vb" and any(q.op == "def" for q in program[0]),
            effects=[[present(g), present(k)] for g, k in effects],
            rounds=[[[present(a), present(b)] for a, b in rows] for rows in rounds],
        ),
        effects,
        values,
    )


def _chains(program, arcs, formulas):
    """Reaching definitions before each statement, then invert for DU.

    Read operands before applying the write (e.g. i=i+1). Never choose
    only the nearest text line: a definition can come back through a loop.
    """
    _, _, values = _solve(program, arcs, "rd")
    defs = {q.n: q.write for b in program for q in b if q.write}
    du = {(n, v): set() for n, v in defs.items()}
    ud = {}
    for i, b in enumerate(program):
        active = {int(n) for n in values[i][0]}
        for q in b:
            for v in sorted(q.reads):
                sources = {n for n in active if defs[n] == v}
                ud[q.n, v] = sources
                for n in sources:
                    du[n, v].add(q.n)
            if q.write:
                active = {n for n in active if defs[n] != q.write} | {q.n}
    printed = {}
    for line in formulas:
        for kind, n, v, s in re.findall(r"(ud|du)\((\d{1,7}),(" + VAR + r")\)=(∅|\{[\d,]*\})", norm(line)):
            printed[kind, n, v] = _cells(s)

    def pack(kind, facts):
        result = []
        for (n, v), links in facts.items():
            item = dict(n=n, v=v, links=sorted(links))
            cell = printed.get((kind, str(n), v))
            if cell is not None:
                item.update(original=present(cell), match={str(k) for k in links} == cell)
            result.append(item)
        return result

    return dict(ud=pack("ud", ud), du=pack("du", du))


# A printed "second pass" can show the previous values in its top table.
# Only pair consecutive numbered passes of the same named analysis when
# the IN/OUT grid can independently be identified as the first-pass grid.
_PROBLEMS = {v: k for k, v in _LABELS.items()} | {"未初始化变量": "uninit"}
_ROUND = re.compile(r"求(" + "|".join(_PROBLEMS) + r")集合第([12])轮迭代")


def _iteration(p):
    match = _ROUND.search(norm(p.get("text", "")))
    if match:
        return _PROBLEMS[match[1]], int(match[2])


def _round_values(p, size):
    values = {}
    formulas = p.get("formulas", ())
    for i, s in enumerate(formulas):
        line = norm(s)
        m = re.match(r"(in|out)\(B(\d{1,5})\)=", line)
        if not m or not 1 <= int(m[2]) <= size:
            continue
        tail = line.split("=")[-1]
        if tail.startswith("{") and tail.endswith(",") and i + 1 < len(formulas):
            more = norm(formulas[i + 1])
            if re.fullmatch(r"\([^)]+\)\}", more):
                tail += more
        cell = _cells(tail)
        key = int(m[2]) - 1, int(m[1] == "out")
        if cell is None or key in values:
            return {}
        values[key] = present(cell)
    return values


def _diff(pos, reported, correct, table, labels):
    i, j = pos
    return dict(block=i, col=j, field=labels[j], printed=reported, derived=correct, table=table)


def _rounds(p, mode, which, program, arcs):
    result, _, _ = _solve(program, arcs, mode)
    size = len(program)
    formulas = _round_values(p, size)
    if len(formulas) < (size - 1) * 2:
        return
    while len(result["rounds"]) < which:
        result["rounds"].append(result["rounds"][-1])
    expected = result["rounds"][which - 1]
    diffs = [
        _diff((i, j), value, expected[i][j], 0, ("in", "out"))
        for (i, j), value in formulas.items()
        if expected[i][j] != value
    ]
    compared = 0
    grid_found = False
    for k, t in enumerate(p.get("tables", ()), 1):
        if len(t) != size + 1 or any(len(row) != 3 for row in t):
            continue
        head = t[0][1:]
        if head == ["in", "out"] and which == 2:
            source = result["rounds"][0]
        elif head == ["gen", "killed"]:
            source = result["effects"]
        else:
            continue
        if any(norm(row[0]) != f"B{i + 1}" for i, row in enumerate(t[1:])):
            continue
        for i, row in enumerate(t[1:]):
            for j, cell in enumerate(row[1:]):
                if not cell:
                    continue
                actual = _cells(cell)
                if actual is None:
                    return
                given = present(actual)
                if source[i][j] != given:
                    if head[0] == "in":
                        return
                    diff = _diff((i, j), given, source[i][j], k, head)
                    # Hold the other term fixed to isolate the effect of the
                    # discrepant entry. A blank printed cell is not a zero.
                    g, kill = map(_cells, source[i])
                    if j == 0:
                        g = actual
                    else:
                        kill = actual
                    incoming = _cells(expected[i][int(result["backward"])])
                    diff["substitution"] = present(g | (incoming - kill))
                    diffs.append(diff)
                compared += 1
        if head[0] == "in" and all(c for row in t[1:] for c in row[1:]):
            grid_found = True
    if which == 2 and not grid_found:
        return
    result.update(
        table=0, local=False, iteration=which, equations=len(formulas), compared=compared, differences=diffs
    )
    return result


def _formal_inputs(program):
    # A def marker among ordinary instructions is not a formal parameter.
    past = False
    for block in program:
        for q in block:
            if q.op == "proc":
                continue
            if q.op == "def":
                if past or block is not program[0]:
                    return False
            else:
                past = True
    return True


def analyze(page, previous=None):
    source = page
    iteration = _iteration(page) if page.get("formulas") else None
    if iteration and iteration[1] == 2:
        if (
            not previous
            or previous["n"] + 1 != page["n"]
            or page.get("diagram")
            or _iteration(previous) != (iteration[0], 1)
        ):
            return
        source = previous
    if not source.get("diagram") or not (page.get("tables") or iteration):
        return
    parsed = _read(source)
    if not parsed:
        return
    ids, program, arcs, native = parsed
    if not _formal_inputs(program):
        return
    checks = []
    if iteration:
        trace = _rounds(page, *iteration, program, arcs)
        if not trace:
            return
        checks.append(trace)
    for idx, table in enumerate(page.get("tables", ()) if not iteration else (), 1):
        job = _problem(page, table, len(program))
        if not job:
            continue
        mode, local, grid = job
        # An alternative liveness solution can posit an extra live variable at
        # exit. Treat this condition as input, not as an independent match.
        boundary = grid[-1][1] if mode == "live" and not local else None
        result, effects, values = _solve(program, arcs, mode, boundary)
        compare = effects if local else values
        diffs = []
        for i, (actual, wanted) in enumerate(zip(grid, compare)):
            for j, (left, right) in enumerate(zip(actual, wanted)):
                if left != right:
                    diffs.append(_diff((i, j), present(left), present(right), idx, table[0][1:]))
        result.update(
            table=idx, local=local, differences=diffs, compared=len(grid) * 2 - int(boundary is not None)
        )
        checks.append(result)
    if not checks:
        return
    blocks = [
        dict(
            id=key, name=f"B{i + 1}", code=[dict(n=q.n, body=f"({q.op}, {q.x}, {q.y}, {q.z})") for q in block]
        )
        for i, (key, block) in enumerate(zip(ids, program))
    ]
    edges = [
        dict(start=i, end=j, reason=reason, bound=(ids[i], ids[j]) in native)
        for (i, j), reason in arcs.items()
    ]
    out = dict(origin=source["n"], blocks=blocks, edges=edges, checks=checks)
    if any(x["mode"] in {"rd", "use"} for x in checks) or any(
        re.search(r"(?:ud|du)\(", s) for s in page.get("formulas", ())
    ):
        out.update(_chains(program, arcs, page.get("formulas", ())))
    return out


def mismatches(data):
    return [d for check in data["checks"] for d in check["differences"]]


def _name(data, i):
    return data["blocks"][i]["name"]


def describe(data):
    if not data:
        return ""
    result = []
    for check in data["checks"]:
        intro = (
            check["name"]
            + "，"
            + ("反向" if check["backward"] else "前向")
            + ("取交" if check["must"] else "取并")
        )
        count = check["compared"] + check.get("equations", 0)
        extra = "；以出口 " + check["boundary"] + " 为边界" if check["mode"] == "live" else ""
        result.append(f"{intro}{extra}。{count} 项中有 {count - len(check['differences'])} 项与原页一致。")
        for diff in check["differences"]:
            name = _name(data, diff["block"])
            result.append(
                f"{diff['field']}({name}) 原稿为 {diff['printed']}，由 P{data['origin']} 的四元式得 {diff['derived']}。"
            )
            if "substitution" in diff:
                dest = "in" if check["backward"] else "out"
                result.append(f"只代回原稿这一项，{dest}({name}) 就会变成 {diff['substitution']}。")
    if len(data["checks"]) > 1 and len({v["boundary"] for v in data["checks"]}) > 1:
        result.append("两次计算的边界不同。先确定出口处还需要哪些变量，再比较同一边界下的解。")
    return "\n".join(result)


def answer(data, question):
    if not data:
        return ""
    q = norm(question)
    ref = re.search(r"(?i)(ud|du)\((\d{1,7}),(" + VAR + r")\)", q)
    if ref:
        kind = ref[1].lower()
        for c in data.get(kind, []):
            if c["n"] == int(ref[2]) and c["v"] == ref[3]:
                what = "这次读取可能来自的定值" if kind == "ud" else "这次定值可能到达的读取"
                links = present(set(map(str, c["links"])))
                text = f"{what}：{kind}({c['n']},{c['v']}) = {links}。"
                if c["n"] in c["links"]:
                    text += "\n同一条指令既读又写，先读旧值再定值。回边使上次循环的写入到达本次读取。"
                if not c["links"]:
                    text += "\n只统计本程序内可达的使用；需另外检查出口和外部可见效果。"
                if c.get("match") is False:
                    text += f"\n原稿为 {c['original']}，请核对。"
                return text
    block = re.search(r"(?i)(in|out|gen|killed|kill)\(B(\d{1,5})\)", q)
    if block and 1 <= int(block[2]) <= len(data["blocks"]):
        i = int(block[2]) - 1
        name = block[1].lower()
        lines = []
        for check in data["checks"]:
            if name in ("in", "out"):
                values = [r[i][int(name == "out")] for r in check["rounds"]]
                label = " → ".join(f"第{j}轮 {v}" for j, v in enumerate(values, 1))
            else:
                label = check["effects"][i][int(name != "gen")]
            lines.append(f"{name}({_name(data, i)})：{label}")
        return describe(data) + "\n\n" + "\n".join(lines)
    if re.search(r"复算|验算|数据流|[Kk][Ii][Ll][Ll]|左表|两张表|[Bb]\d+.{0,8}(?:漏|错|不符|少)", q):
        return describe(data)
    return ""
