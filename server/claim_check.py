"""Flag conflicting assertions, notations and syntax scoped to versions.

Keep subject, object and scope. A string match is a reading prompt, not a
truth decision. Do not compare different decks, questions, assignments, OCR,
captions or assumptions stated as examples.
"""

from collections import defaultdict
import re

from .render import normalize
from .expressions import reading

_ONLY = r"(?:仅仅|仅|只)(?:含有|包含|含|具有|有|使用|采用|用|由)"
_BAN = re.compile(
    r"(?:^|[。;:,\n])(?:一个|任何|每个|所有)?([一-龥]{2,10}?)(?:都)?"
    r"(?:不可能|不能|不允许)" + _ONLY + r"([一-龥]{2,12}?)(?=或|以及|[、,。;:\n]|$)"
)
_DEFINITION = re.compile(_ONLY + r"([一-龥]{2,12}?)的([一-龥]{2,10}?)(?=称为|叫做|称作|叫作|[。;,\n]|$)")
_CONDITIONAL = re.compile(
    r"如果|假如|假设|当.+时|例如|【例|反例|不正确|错误|是否|判断|[?？]|若|并非|并不|不是|除非|不能|不可能|不允许"
)


def compare(pages):
    """Input: ordered pairs of (page number, safe native text)."""
    negative = []
    defined = defaultdict(list)
    for n, text in pages:
        body = re.sub(r"[ \t]+", "", normalize(text))
        for sentence in re.split(r"[。;！!\n]+", body):
            if not sentence or len(sentence) > 250:
                continue
            for m in _BAN.finditer(sentence):
                if _CONDITIONAL.search(sentence[: m.start(1)] + m[1]) or re.search(
                    "[?？]|[错误]的说法", sentence
                ):
                    continue
                negative.append((n, m[1], m[2], sentence[m.start(1) :].split(",")[0][:68]))
            if _CONDITIONAL.search(sentence):
                continue
            for m in _DEFINITION.finditer(sentence):
                phrase = sentence.split(",")
                excerpt = next((v for v in phrase if m[0] in v), m[0])
                if len(excerpt) <= 68:
                    defined[m[1]].append((n, m[2], excerpt))
    found = {}
    for n, kind, prop, clause in negative:
        references = {n: clause}
        for page, subject, quote in defined.get(prop, ()):
            # Allow a proper subtype in the assertion ("属性文法" vs "文法")
            # but not a shared qualifier by itself.
            if page != n and kind.endswith(subject):
                references.setdefault(page, quote)
        if len(references) > 1:
            found[n] = [dict(n=i, quote=q) for i, q in references.items()]
    return found


# A change in operator syntax is easy to flatten into an unconditional
# definition. Keep the actual sentence. No external reference or knowledge
# about the particular language is needed to identify a version boundary.
_VERSION = re.compile(
    r"(?<![A-Za-z0-9_])(?P<family>[A-Za-z][A-Za-z+#]*?)\s*(?:[vV][- ]?|[- ])?"
    r"(?P<version>\d{1,4}(?:\.\d+)*)(?![A-Za-z0-9_])"
)
_CHANGE = re.compile(
    r"改(?:为|成|用)|更改为|替换为|取代|开始(?:允许|支持)|引入|移除|废弃|弃用|取消|不再(?:支持|允许)"
)
_SYNTAX = re.compile(
    r"运算符|操作符|关键字|关键词|保留字|语法|语句|语义|标识符|表示(?:相?等|不等|赋值)|类型声明"
)


def version_change(raw):
    """Require two versions of the *same* named family and an explicit change.

    Ignore things like B1 → B2, unrelated version numbers and descriptions
    of existing syntax. Only original aligned text can be used as evidence.
    """
    body = reading(raw)
    if not _CHANGE.search(body):
        return
    for text in body.splitlines():
        line = normalize(text)
        if (
            len(line) > 180
            or not _SYNTAX.search(line)
            or re.search("是否|并非|并未|没有|尚未|不曾|[?？]", line)
        ):
            continue
        previous = {}
        for match in _VERSION.finditer(line):
            family = match["family"].lower()
            # A lone letter is usually a program variable. Require a longer
            # expansion on the page, or a named language in the same phrase.
            if len(family) == 1 and not (
                len(match["version"]) >= 2
                and re.search(r"(?<![A-Za-z])" + family + r"[a-z]{2,}", body, re.I)
                or re.search(r"(?<![A-Za-z])" + family + r"\s*语言", body, re.I)
            ):
                continue
            old = previous.get(family)
            if old and match["version"] != old["version"]:
                clause = re.split(r"[。;]", line[old.end() :], maxsplit=1)[0]
                if (
                    match.end() <= old.end() + len(clause)
                    and _CHANGE.search(clause)
                    and _SYNTAX.search(line[old.start() : old.end() + len(clause)])
                ):
                    return dict(before=old[0], after=match[0], quote=text.strip())
            previous[family] = match


_IDENTIFIER = re.compile(r"(?<![A-Za-z0-9_])[a-z]{2,24}[A-Z][A-Za-z]{2,24}(?![A-Za-z0-9_])")
_SCRIPT = re.compile(r"(?<![A-Za-z])([A-Z][_^][A-Z])(?![A-Za-z])")


def symbols(pages):
    """Look for competing notations, never fix the source by majority vote.

    A transposition must occur alongside the common spelling on the same
    page. A script difference needs a sibling label present on both sides,
    e.g. two sets in a tuple. Do not compare OCR or student annotations.
    """
    words, labels = defaultdict(dict), defaultdict(dict)
    per_page = {}
    for p in pages:
        n = p["n"]
        per_page[n] = set()
        for formula in p.get("formulas", ()):
            for key in _SCRIPT.findall(formula):
                per_page[n].add(key)
                if len(formula) <= 68:
                    labels[key].setdefault(n, formula)
        for text in [*p.get("formulas", ()), *reading(p).splitlines()]:
            line = normalize(text)
            for m in _IDENTIFIER.finditer(line):
                excerpt = line[max(0, m.start() - 18) : m.end() + 22]
                words[m[0]].setdefault(n, excerpt)
    output = {}

    def suggest(n, quote, peers, kind):
        if n in output or len(peers) < 2:
            return
        nearby = sorted(peers, key=lambda i: (abs(i - n), i))[:2]
        output[n] = kind, [dict(n=n, quote=quote), *(dict(n=i, quote=peers[i]) for i in nearby)]

    for key, positions in words.items():
        if len(positions) != 1:
            continue
        n, quote = next(iter(positions.items()))
        for i in range(len(key) - 1):
            neighbor = key[:i] + key[i : i + 2][::-1] + key[i + 2 :]
            matches = words.get(neighbor, {})
            if len(matches) >= 4 and n in matches:
                suggest(n, quote, {j: s for j, s in matches.items() if j != n}, "标识符拼写")
    for key, positions in labels.items():
        if len(positions) != 1:
            continue
        n, quote = next(iter(positions.items()))
        other = key[0] + ("_" if key[1] == "^" else "^") + key[2]
        alternatives = labels.get(other, {})
        if n in alternatives or len(alternatives) < 3:
            continue
        siblings = {k for k in per_page[n] if k[:2] == other[:2]}
        peers = {j: s for j, s in alternatives.items() if siblings.intersection(per_page[j])}
        suggest(n, quote, peers, "上下标")
    return output
