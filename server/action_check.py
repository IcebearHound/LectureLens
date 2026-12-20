"""Compare semantic actions on original slides. Never execute the excerpts.

Look for a local witness, not just two similar-looking names. A flag is an
invitation to compare, not an automatic correction of the learner's notes.
"""

from collections import defaultdict
import re

from .expressions import reading
from .render import normalize

_ID = r"[A-Za-z_][A-Za-z_0-9]{0,23}"
_TAKE = re.compile(rf"(?<![\w.])({_ID})=({_ID})\.(pop|top|peek)\(\);({_ID})=({_ID})\.pop\(\);")
_PUSH = re.compile(rf"(?<![\w.])({_ID})\.push\([^();]{{1,60}}\);({_ID})\.push\([^();]{{1,60}}\);")
_ADD = re.compile(rf"(?<![\w.])({_ID}(?:\.{_ID})?)\+=({_ID})\.({_ID});")
_RULE = re.compile(r"(\(\d{1,3}\)" + _ID + r"→[^{\n]{1,36})\{([^{}]{20,240};)\}")
_SET = re.compile(rf"{_ID}={_ID}")


def _shorter(a, b):
    return len(a) >= 4 and len(b) == len(a) + 1 and any(b[:i] + b[i + 1 :] == a for i in range(len(b)))


def _additional_assignment(brief, full):
    """A single new assignment, surrounded by the same other actions."""
    a, b = brief[:-1].split(";"), full[:-1].split(";")
    if len(a) < 2 or len(b) != len(a) + 1 or not all(a):
        return
    for i in range(1, len(b) - 1):
        if _SET.fullmatch(b[i]) and a == b[:i] + b[i + 1 :]:
            before = a[i - 1] + ";"
            after = a[i]
            return (before + after, ""), (before + b[i] + ";" + after, b[i] + ";")


def compare(pages):
    # Input is one deck's non-private teaching pages. OCR and speaker notes
    # cannot establish that an instruction, subscript or letter was missing.
    pops, updates, productions = defaultdict(dict), defaultdict(dict), defaultdict(dict)
    peeks = []
    for p in pages:
        n = p["n"]
        text = re.sub(r"[ \t]+", "", normalize(reading(p)))
        if "→" not in text or "{" not in text:
            continue
        flat = text.replace("\n", "")
        pushes = set(_PUSH.findall(flat))
        for m in _TAKE.finditer(flat):
            t, x, op, u, y = m.groups()
            if x == y or t == u:
                continue
            key = (p.get("section", ""), t, x, u, y)
            if op == "pop":
                pops[key][n] = m[0]
            elif (x, y) in pushes:
                peeks.append((key, n, m[0], op + "()"))

        # Compare the same destination and source object. Require another
        # occurrence of the longer attribute outside the two additions.
        additions = defaultdict(dict)
        for m in _ADD.finditer(flat):
            additions[m[1], m[2]][m[3]] = m[0]
        for (dest, obj), attrs in additions.items():
            if len(attrs) != 2:
                continue
            small, large = sorted(attrs, key=len)
            if (
                _shorter(small, large)
                and len(re.findall(rf"(?<![\w.]){obj}\.{large}\b", flat)) >= 2
                and not re.search(rf"(?<![\w.]){obj}\.{small}=(?!=)", flat)
            ):
                updates[dest, obj, small, large][n] = (attrs[small], attrs[large])
        for m in _RULE.finditer(text):
            header, body = m.groups()
            key = (p.get("section", ""), header)
            productions[key].setdefault(body.replace("\n", ""), set()).add(n)

    output = {}

    def witness(n, kind, samples):
        output.setdefault(n, (kind, [dict(n=i, quote=q, focus=part) for i, q, part in samples]))

    def nearest(n, options):
        return min(options, key=lambda k: (abs(k - n), k))

    for versions in productions.values():
        if len(versions) != 2:
            continue
        short, long = sorted(versions, key=len)
        if not (diff := _additional_assignment(short, long)) or versions[short] & versions[long]:
            continue
        for current, other, pair in [(short, long, diff), (long, short, diff[::-1])]:
            for n in versions[current]:
                j = nearest(n, versions[other])
                witness(n, "同一产生式的语义动作", [(n, *pair[0]), (j, *pair[1])])

    for key, n, quote, read in peeks:
        # Same assignments on the same page, plus an independent occurrence
        # of the paired pop. Reading one stack without popping can be valid.
        peers = pops[key].keys() - {n}
        if n in pops[key] and peers:
            j = nearest(n, peers)
            witness(
                n,
                "两栈的退栈动作",
                [(n, quote, read), (n, pops[key][n], "pop()"), (j, pops[key][j], "pop()")],
            )
    for (_, obj, small, large), cases in updates.items():
        for n, (a, b) in cases.items():
            # A copied animation is a place to inspect, not a second vote.
            if others := cases.keys() - {n}:
                j = nearest(n, others)
                witness(
                    n,
                    "同一累加式的属性名",
                    [
                        (n, a, obj + "." + small),
                        (n, b, obj + "." + large),
                        (j, cases[j][0], obj + "." + small),
                    ],
                )
    return output


def reveal(quote, frames):
    """First actual appearance in a single shape. Ignore exits and emphasis."""

    def clean(text):
        return "".join(normalize(text).replace("\u2061", "").split())

    target = clean(quote)
    if len(target) < 10:
        return
    for i, events in enumerate(frames, 1):
        if any(e["action"] == "in" and target in clean(e.get("text", "")) for e in events):
            return i
