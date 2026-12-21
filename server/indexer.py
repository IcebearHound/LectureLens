"""Local extraction and indexing. No inference service or network is used."""

from collections import defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher
import json
import re
from typing import Iterable

from . import term_evidence, term_layout
from .config import ROOT
from .expressions import extensions, reading
from .render import BULLETS, normalize, tidy

GENERIC = re.compile(
    r"^(?:举例|示例|例[题子]?|问题|定义|解答|思考|例题|答案|说明|详解|这里|课后|目录|内容|作业|参考|总结|小结|本章|"
    r"图表?|主讲|时间|提示|课程|公式|特点|方法|作用|结论|注意|例如|其中|我们|如果|这些|过程|分析|解|课件|"
    r"练习|讨论|步骤|实验|应用|谢谢|感谢|第.{1,6}[章节课讲]|chapter|contents?|introduction|examples?|"
    r"最终目标|基本思想|基本思路|解决方案|画图|整理|假定|条件|输出|输入|算法|能被|形式|参考文献|题型说明|"
    r"起点|终点|备注|前言|概念|基本概念|形式化定义|非形式化定义|情况|以下|否则|引入|要求|实际|判定|结果|小例子|"
    r"课程(资源|基本信息|要求|安排|介绍|大纲|群|信息)|课前准备|考核方式|成绩构成|平时成绩|补交作业|联系方式|"
    r"授课教师|老师|教师|助教|教学目标|教材|班级|群聊|群号|信息|原因|部分|约定|构造|思路|修改|排序|唯一|"
    r"概述|引言|思考题|教学内容|举例说明|本节|本课|总结与展望|注意事项|小组成员|作者|报告人|日期|"
    r"syllabus|university|college|department|references?|thank you|thanks?|outline|contact|agenda|"
    r"definitions?|summary|questions?|answers?|topics?|slides?|page|overview)\s*\d*$",
    re.I,
)
LEAD = re.compile(
    # Keep a standalone 3NF or 2D, but strip the whole section number in
    # "3.10.2创建视图". Consuming only "3." turns the suffix into a spurious term.
    r"^\s*(?:\d+(?:[.．]\d+)+(?=[一-龥]{2}|[A-Za-z]{3,}\s*[:：])|"
    r"[（(]?\d+(?:[.．]\d+)*(?:[)）、]|\.(?!\d)|\s+)|[一二三四五六七八九十]+[、.])\s*"
)
DEFINITION = re.compile(
    r"^(?P<name>[^，。；！？：:=<>{}]{2,45}?)(?:[（(](?P<alias>[A-Za-z][\w\- ]+)[)）])?\s*"
    r"(?:[：:]\s*(?:是指|指的是|指|是)?|[，,]\s*(?:指的是|指|是指)|[，,]?(?:又称为?|也称为?)|(?:指的是|是指|定义为|是一种|是|就是)|\s+(?:is|refers to|means)\s+)"
    r"\s*(?!否|什么|不是|怎样|如何|哪些|[?？])(?P<def>.{4,})$",
    re.I,
)
SPACES = re.compile(r"\s+")
ALSO_CALLED = re.compile(r"(?:又称为?|也称为?)\s*[“「]?([一-龥A-Za-z0-9_-]{2,15})[”」]?(?:[,，。；]|$)")
LATIN = re.compile(r"[\da-z_]", re.I)
IGNORE = re.compile(
    r"^第\s*\d+\s*页$|(?:如下|包括|为|由|有|都|还|或|主要|相同|怎样|几个|每个|可以|可能|下面|如下所示|"
    r"只能|就是|如何|不|把|能被|过去|个|他们|就|才|之间|只有|时|指向|规定|其中|全部|一种|需要)$|"
    r"例题|必考|[某这那]个|可以|^所有|^转为|^假[如设定]|^求[出得]?[A-Z(]|^每[个次]|^对于|^其[中表]|^这种|"
    r"^(?:\d{1,2}世纪|\d{3,4}年|进一步发展$|[A-Za-z]_[a-z]?$)|[⋖⋗≐∉]"
    r"|^例\d*】|^第[一二三四五六七八九十\d]+(?:个|次作业)|^[即若则令把将的]|^给[出定]|[⊆→⟹⇒∀#%]|"
    r"^(?:显然|因此|整理得|只有|是否|其他|两个|全部|所以|由此|由上|可见|解决|与前述|从左到右|从右到左)|"
    r"表现在|^状态-?\d|[a-z]的识别过程|^文法G[A-Z]$|^[A-Z]\([a-z]\)$|^if入|^else if入|"
    r"^(?:不唯一|等价于|被定值|可区别|消除思路|遗留问题|[a-zA-Z]的充要条件)$|可非[一-龥]{2,}$|"
    r"^(?:个|是|因[为此]|其余|现在的|这里|前述|归纳得|遇到|中的|对每|称|或称|该|这一|那些|本次|有关|没有|只有|几个|题目|答[：:]|"
    r"如果|由此|则|相应的|它|从而|对该|设[a-zA-ZΑ-ω]|[\d一二三四五六七八九十]+个|一些|利用.+哪些|给出|根据)|"
    r"也放在|中的第|(?:一定|或者|也|再|(?<![规原正法准守])则|不再|总|必须|不能|能够|较难|之后|之中|低于|高于|之一|而且|才有|得出|尚未|"
    r"的情况|的一个特点|示例|示意图|练习题|举例|练习|计算过程|图示|例题|如下图)\d*$"
)
# Prefer actual labels over variable assignments, presentation metadata and fragments of program text.
FRAGMENT = re.compile(
    r"^[\s;.:/#+\-]|[;。:./\-]$|[➔↔↦↗⇄⇒⇔∧∨¬≠⇌≤≥%‰✓《》'\x22]|//|[()a-zA-Z]\s*[*]\s*[a-zA-Z]|"
    r"(?:[a-z]\d+\s*[和及与]\s*[a-z]\d+|^[a-z]\d+中(?:计算|生成|定义)|^[a-z]′+$|^有(?:结点|节点|射出|射入)$|^另一种|^了的)|"
    r"^(?:(?:public|private|protected|var|typedef|struct|const|return|static)\s+\w+.*|"
    r"[a-d]\.\s+\d+\S*|[a-z]\d+和[a-z]\d+|"
    r"else\s+if.*|case\s+\w+.*|for(?:each)?\s+\w+|if\s+\S+.*|.+\s+(?:university|college)|"
    r"(?:as|but|then|(?-i:it|It)|they|this|that|there|here|he|she|we|you|these|those|why|when|who|how)(?:\s+.*)?)$",
    re.I,
)
SCAN_NOISE = re.compile(
    r"^(?:if|for|else|case|goto|while|switch|procedure|def|class)\b|^\d+[\u4e00-\u9fff]|"
    r"^(?:[a-z]+[\u4e00-\u9fff]|[a-zA-Z]\s+\w{1,2})$|^[口囗]|[□�丿扌氵犭丨]|"
    r"^(?:为|判断该)|\d\s+\d|^[^\u4e00-\u9fff]*\d\s+\w+\d|一\d$|^field\s*(?:\d+|n)$",
    re.I,
)


def compact(s: str) -> str:
    return SPACES.sub("", normalize(s)).casefold()


def _compact_line(text):
    original = normalize(text).casefold()
    breaks = set()
    consumed = 0
    for whitespace in SPACES.finditer(original):
        breaks.add(whitespace.start() - consumed)
        consumed += len(whitespace[0])
    return SPACES.sub("", original), breaks


def _embedded(text, breaks, start, end):
    """Check the Latin edges of this occurrence, including mixed-script labels."""
    return bool(
        start
        and start not in breaks
        and LATIN.match(text[start - 1])
        and LATIN.match(text[start])
        or end < len(text)
        and end not in breaks
        and LATIN.match(text[end - 1])
        and LATIN.match(text[end])
    )


def looks_like_cover(page):
    """A short opening definition or problem is a valid learning anchor."""
    return (
        page["n"] == 1
        and 0 < len(page["text"]) < 40
        and not page.get("ocr")
        and not re.search(
            r"定义|例如|是指|如何|怎样|构造|给出|[:：?？=→]|(?:example|how|what)\b", page["text"], re.I
        )
    )


def legal(t: str) -> bool:
    return (
        2 <= len(t) <= (16 if re.search("[一-龥]", t) else 52)
        and bool(re.search("[a-zA-Z一-龥]", t))
        and not GENERIC.match(t)
        and t.count("(") == t.count(")")
        and not re.search(
            r"[：:,，。；、？！?!=…<>\\{}\[\]@【】]|^(其实|其中|设[有一]|若|我们|下面|这个|例[0-9]|"
            r"对于|何谓|什么|为什么|如何|怎样|本节|本章|本课|以上|下列|what\b|how\b|why\b)|"
            r"(?:如何|为什么|的定义|的|的问题|存在的问题|面临的问题)$|非[a-z]非[a-z]|^(?:并非|是指|计算方法\d)",
            t,
            re.I,
        )
        and not IGNORE.search(t)
        and not FRAGMENT.search(t)
        and not t.isdigit()
    )


def clean_label(t: str) -> str:
    t = LEAD.sub("", normalize(t))
    t = re.sub(r"(?i)\s*\(cont(?:inued|d)?[.']?\)\s*$", "", t)
    t = re.sub(r"^(?:一个|一种|第[一二三四五六七八九十百\d]+[章讲节]\s*|chapter \d+\s+)", "", t, flags=re.I)
    t = re.sub(r"(?:的定义|的基本概念|的概念|的含义)$", "", t).strip()
    return t.strip(" ，、。·:：-—–【】「」“”")


@dataclass
class Candidate:
    score: float
    term: dict


# Use typography to propose phrases, then require independent evidence in real
# prose. A lone highlight can be a variable, animation label or part of a word.
_LABEL = re.compile(r"[一-龥]{2,12}|[A-Za-z][A-Za-z0-9_-]*(?:\([0-9k]+\))?[一-龥]*|[一-龥]+-[一-龥]+")
_WEAK = re.compile(
    r"^[的了与及其是或也令为第个对当在将种次型]|^一(?!遍|维|元|阶)|的|实验|例题|如下|学时|"
    r"(?:出现|总是|实现|最|方法|考虑|阶段|梳理|即可|如何|之后|之前|[和与在且然时中])$|"
    r"^(?:目前|部分|过程|使用|基本|根据|公式|输入|功能|开始|通过|不再|其中|我们|同时|表示|出现|"
    r"进行|寻找|注意|然后|每|任何|意义|下面|超出|需要|哪些|只是|满足|至少|容易|依赖于|充分利用|向右|只能|所示|跟在|"
    r"能|由|不含|未被|可被|被[一-龥]+[在前后]|到[一-龥]|存在|取值为|风格|进行|遗留|基本问题)"
)
_GENERAL = frozenset(
    "简称 如何 对应 原因 区别 变化 生成 包含 优点 缺点 作用 发现 步骤 识别 决定 有用 无用 "
    "都是 主体 目标 程序 语言 代码 内容 技术 性质 范围 后面 结合 思想 目前 要求 手工 组成 数据 "
    "输入 计算 以及 简单 方案 概述 增加 记录 之间 内部 情况 确定 说明 执行 输出 表示 之前 之后 "
    "有关 包括 获得 生成 公式 排序 形式 数字 方法 结果 过程 使用 例子 参考 问题 应用 答案 "
    "自动 转换 接受 规则 左边 右边 证明 目标 实现 建立 产生 顺序 跟随 等于 结合 之间 关系 "
    "到达 保存 方向 记号 加入 得到 操作 相同 正确 生效 实际 单个 原理 分类".split()
)


def _labels(text):
    """Contrast headings, named operations and parameterised abbreviations."""
    title = clean_label(text)
    yield title
    for name in re.split(r"以及|[和与及、]|\s+(?:and|vs\.?)\s+", title):
        name = re.sub("^(?:消除|删除|构造|求解|计算|识别|求|比较|基本的?)", "", name.strip())
        name = re.sub(
            "的(?:求法|构造|引用|处理方法|表示|生成|特点|功能|作用|步骤|设计|处理|计算方法|构造算法|计算)$",
            "",
            name,
        )
        if name != title:
            yield name
        for m in re.finditer(r"[A-Z]{2,}\([0-9k]+\)", name):
            yield m[0]
        # “载波的调制方法” / “双缓冲的设计” have a more useful
        # head noun than the generic caption. Still require body support.
        m = re.fullmatch(r"(?:[一-龥]{2,6}的)?([一-龥]{3,8}?)(?:的语言|的规则|设计|问题|公式)", name)
        if m and m[1] not in _GENERAL:
            yield m[1]


def _prose(page):
    """Trust a verified paragraph over a geometric wrap heuristic."""
    if not page.get("passages"):
        return _wrapped(page)
    lines = page["text"].splitlines()
    result = []
    start = 0
    for lo, hi, text, _ in page["passages"]:
        if lo > start:
            result += _wrapped(dict(page, text="\n".join(lines[start:lo])))
        result.append(text)
        start = hi
    if start < len(lines):
        result += _wrapped(dict(page, text="\n".join(lines[start:])))
    return result


def _wrapped(page):
    """Restore wrapped sentences before testing for definitions.

    A line starting '标语言为…' can actually be the continuation of '目'.
    Consult positions, but take every character from the sanitised native layer.
    Do not chain across independent columns, bullets or the OCR boundary.
    """
    lines = page["text"].splitlines()
    source = page.get("lines", ())
    if not source:
        return lines
    rows = []
    at = 0
    for line in lines:
        while at < len(source) and tidy(source[at][0]) != line:
            at += 1
        if at == len(source):
            return lines
        raw, boxes, *_ = source[at]
        if not boxes:
            return lines
        if rows:
            prev, old, idx = rows[-1]
            x, y, _, bottom = old[0]
            # The visible text of a bulleted line starts after its marker.
            # Continuations wrap to this inset, not to the marker itself.
            raw_prev = source[idx][0]
            if BULLETS.match(raw_prev.lstrip()):
                offset = next(
                    (i for i, ch in enumerate(raw_prev) if not ch.isspace() and not BULLETS.match(ch)), 0
                )
                if offset < len(old):
                    x = old[offset][0]
            first = boxes[0]
            aligned = (
                at == idx + 1
                # A new indentation level normally starts a new bullet, not
                # the continuation of a definition on the previous line.
                and (abs(first[0] - x) < 300 or old[-1][2] > 9150 and abs(first[0] - x) < 500)
                and 0 < first[1] - y < max(1, bottom - y) * 1.8
                and old[-1][2] - first[0] > 1500
            )
            if (
                aligned
                and (
                    14 <= len(prev) <= 180
                    or len(prev) <= 180
                    and (line.startswith(("，", "、")) or "又称" in prev)
                )
                and not BULLETS.match(raw.lstrip())
                and not re.search(r"[;；。？！:：?!.]$", prev)
                and re.match(r"^[一-龥A-Za-z，。、；）]", line)
                and not LEAD.match(line)
                and not re.match(r"^(?:例[:：]|作业|说明|注意)", line)
                and not re.search(r"^[^，。；]{1,25}[:：]", line)
                and not (DEFINITION.match(line) and DEFINITION.match(prev) and line[0].isascii())
            ):
                line = prev + (" " if prev[-1].isascii() and line[0].isascii() else "") + line
                rows.pop()
        rows.append((line, boxes, at))
        at += 1
    return [s for s, _, _ in rows]


def _mentioned(lectures, known):
    """One lightweight pass over text, never retaining glyphs or re-reading the files."""
    proposals = {}
    labels = defaultdict(set)
    signposted = set()
    for deck, page in lectures:
        # A diagram's labels may be plain black text, not headings.
        # They count as candidates only; still require separate full prose.
        ordinary = [
            s
            for s in page["text"].splitlines()
            if re.fullmatch("[一-龥]{3,7}", s)
            and not _WEAK.search(s)
            and not s.endswith("否")
            and not re.search("和|与|及", s)
        ]
        formatted = {*page["emphasis"], page.get("section", ""), page["title"]}
        for name in (*page["emphasis"], page.get("section", ""), page["title"], *ordinary):
            for label in _labels(name):
                if (
                    not _LABEL.fullmatch(label)
                    or label in _GENERAL
                    or _WEAK.search(label)
                    or not legal(label)
                ):
                    continue
                key = compact(label)
                if (
                    key in known
                    or label.isascii()
                    and not (re.match(r"[A-Z]{2,}|[a-z]+[A-Z]", label) or len(label) > 3 or "(" in label)
                ):
                    continue
                proposals.setdefault(key, label)
                if name in formatted:
                    signposted.add(key)
                labels[key].add((deck["id"], page["n"]))
    if not proposals:
        return
    prefix = defaultdict(list)
    for word in proposals:
        prefix[word[:2]].append(word)
    seen, left, right = defaultdict(set), defaultdict(set), defaultdict(set)
    embedded = defaultdict(set)
    best = {}
    for deck, page in lectures:
        for line in page["text"].splitlines():
            if len(line) < 7 or not re.search(r"[一-龥]{2}|[a-zA-Z]{3}", line):
                continue
            text, breaks = _compact_line(line)
            for i in range(len(text) - 1):
                for word in prefix.get(text[i : i + 2], ()):
                    if len(text) < len(word) + 4 or not text.startswith(word, i):
                        continue
                    j = i + len(word)
                    before, after = text[i - 1 : i], text[j : j + 1]
                    # Test this occurrence, including the Latin edge of a
                    # mixed label. SLR(1)分析表 cannot explain LR(1)分析表.
                    if _embedded(text, breaks, i, j):
                        continue
                    addr = (deck["id"], page["n"])
                    seen[word].add(addr)
                    if re.match("[一-龥]", before) and re.match("[一-龥]", after):
                        embedded[word].add(addr)
                    left[word].add(before)
                    right[word].add(after)
                    named = bool(
                        re.match(r"(?:是指|指的是|是一种|定义为)", text[j:])
                        or (not before or before in ",:;。")
                        and re.match(r"(?:[,∀∃]?(?:指|表示|即|又称|也称)|:[^:=])", text[j:])
                        or (not after or after in "。,;()")
                        and re.search(r"(?:简称|称为|叫做|命名为|称作|表示|称为.{1,6}的)$", text[:i])
                    )
                    score = (
                        5 * named
                        # "X 的 Y，指…" explains Y more directly than a
                        # later occurrence in an arbitrary example.
                        + 3 * (before == "的" and text[j:].startswith((",指", ",是指")))
                        + 1.5 * (addr in labels[word])
                        + min(len(line), 68) / 68
                        + 2 * line.endswith(("。", ";", "；", "."))
                        + 0.5 * (i == 0)
                        - bool(i and re.fullmatch(r"[^:]{1,10}:[^一-龥]+", text))
                        # A bare equivalence can depend on an omitted
                        # diagram or algorithm. Prefer a substantive line.
                        - 2
                        * bool(
                            re.fullmatch(
                                r"[^,;。]{1,35}(?:与|和|跟)[^,;。]{1,25}(?:完全)?(?:一样|相同)[。;.]?", text
                            )
                        )
                        - 2 * bool(re.match(r"^(?:例|【例|作业|题型|请|[①-⑳]|\d+\.|[,，。；]|的)", line))
                    )
                    if word not in best or score > best[word][0]:
                        best[word] = score, line, page, deck, named
    for key, (score, line, page, deck, named) in best.items():
        if not named:
            if len(seen[key]) < 2 or len(key) == 2 and len(labels[key]) < 2 and len(seen[key]) < 5:
                continue
            if not key.isascii() and (
                len(labels[key]) < 2
                and min(len(left[key]), len(right[key])) < 2
                or len(key) == 2
                and min(len(left[key]), len(right[key])) < 2
            ):
                continue
            if (
                score < 1
                or key not in signposted
                and not seen[key] - embedded[key]
                or len(key) == 2
                and len(labels[key]) == 1
                and len(seen[key] - embedded[key]) < 2
                or key.isascii()
                and key.isalpha()
                and len(set(key)) < 3
                and not proposals[key].isupper()
            ):
                continue
        yield proposals[key], line, page, deck, named


# Function parameters are not synonyms: makeList(i) and makeList(j) refer
# to the same operator. Leave numeric notation such as LR(1) intact.
SIGNATURE = re.compile(
    r"([a-zA-Z][a-zA-Z_0-9]{2,})\(\s*[a-zα-ω]\w{0,12}(?:\s*,\s*[A-Za-zα-ω]\w{0,12}){0,5}\s*\)\s*:\s*[一-龥]{2}"
)
_SYMBOL_CAPTION = re.compile(r"^([一-龥]{2,10})(?:\([^)]{1,16}\)|,其中.{1,45})?[;。]$")


def _signposted(native, page):
    """Terms introduced by layout rather than a definition sentence.

    Retain short source excerpts only. For an interleaved list of symbols
    and captions require several pairs; never guess a label for a lone formula.
    """
    captions = []
    marked = {clean_label(w.lstrip("①②③④⑤⑥⑦⑧⑨⑩")) for w in page["emphasis"]}
    for i, raw in enumerate(native):
        line = normalize(raw)
        if i and (m := _SYMBOL_CAPTION.match(line)):
            formula = normalize(native[i - 1])
            if re.fullmatch(r"[^一-龥]{2,40}", formula) and re.search("[→=∈↔⇔]", formula):
                captions.append((m[1], native[i - 1] + "  " + raw))
        # The same typography can instead be a single verified Office
        # paragraph: formula, gap, caption. Still require a parallel pair.
        if inline := re.fullmatch(r"([^一-龥]{2,40})\s+([一-龥].*)", line):
            if re.search("[→=∈↔⇔]", inline[1]) and (m := _SYMBOL_CAPTION.match(inline[2])):
                captions.append((m[1], raw))
        following = " ".join(native[i : i + 3])
        # Two highlighted kinds are evidence for the subject of a
        # classification, not a new term ending in "有两种".
        if line in marked and (pair := re.fullmatch(r"([一-龥]{3,8})有[两二2]种:?", line)):
            heads = [normalize(s).split(",")[0] for s in native[i + 1 : i + 3]]
            if len(set(heads)) == 2 and all(len(h) >= 3 and h in marked for h in heads):
                yield pair[1], raw + "：" + "；".join(heads)
        if m := re.match(r"^在(?:随后|接下来|此前|之后)的([一-龥]{3,7})(?:阶段|期间),.{8,}", line):
            if i and re.match("^在.+(?:期间|阶段)", native[i - 1]):
                yield m[1], native[i - 1] + " " + raw
        # Enumerating members, then naming their common category.
        if m := re.search(
            r"[一-龥]{2,6}、[一-龥]{2,6}、[一-龥]{2,6}等(?:替换|合并|统称|记|归)为([一-龥]{3,8})[,。;]", line
        ):
            if m[1][:-1] in page["title"] or m[1] in marked:
                yield m[1], raw
        # A parenthetical name also used independently elsewhere on
        # this page can be offered with context, not as an automatic alias.
        for paren in re.finditer(r"[一-龥]{2}\(([一-龥]{3,8})\)", line):
            if (
                not paren[1].endswith(("了", "过", "的"))
                and not _WEAK.search(paren[1])
                and any(paren[1] in s for j, s in enumerate(native) if j != i)
            ):
                yield paren[1], raw
        if m := re.search(r"^.{9,},为([一-龥]{3,9})[。;]$", line):
            if any(w.rstrip("。;") == m[1] for w in marked):
                yield m[1], raw
        # A named quantity can occur between the number of values and the
        # beginning of a symbolic enumeration, not as a heading.
        if m := re.search(r"(?:[kKmnN]|\d+)个([一-龥]{3,7})\s*[a-zA-Z]_?1.*?(?:…|\.\.)", line):
            yield m[1], raw
        if m := re.search(r"其中\s*[A-Za-z]\d?\s*是([一-龥]{3,8})[,;。]", line):
            if not _WEAK.search(m[1]):
                yield m[1], raw
        if m := re.search(r"[a-zA-Z]中([一-龥]{3,8})公式[:：]", line):
            yield m[1], raw
        if m := re.match(r"^([一-龥]{3,8}),相对于", line):
            yield m[1], raw
        # Parallel clauses such as “第一个量是…，第二个量是…”.
        if m := re.search(
            r"第一(?:个|项|种)([一-龥]{2,7}?)(?:是|为).{2,32}?[，,、;]\s*第二(?:个|项|种)\1(?:是|为)", line
        ):
            yield m[1], raw
        # An attached formula or code line can be the evidence for a marked
        # caption even when there are no prose sentences to quote.
        if (
            line.endswith(":")
            and line[:-1] in marked
            and re.fullmatch("[一-龥]{3,8}", line[:-1])
            and not _WEAK.search(line[:-1])
        ):
            if i + 1 < len(native) and re.search("→|⇒|←|↦", native[i + 1]):
                yield line[:-1], following
        # Contrasts can be followed by two independent, ordered descriptions.
        # Never use either label as a synonym of the other.
        if (
            line in marked
            and i + 2 < len(native)
            and (pair := re.fullmatch(r"([一-龥]{2,8})[和与]([一-龥]{2,8})", line))
            and all(re.search(r"(?:表示|记为|称为|是指|意味着|写为)", s) for s in native[i + 1 : i + 3])
        ):
            for term in pair.groups():
                yield term, following
        # An exact highlighted word is sometimes on the next line, separate
        # from the clause that *names* it. A single highlighted word alone
        # remains insufficient evidence.
        if i and line.rstrip("。;") in marked and re.search("产生|得到|形成|出现|称为", native[i - 1][-2:]):
            label = line.rstrip("。;")
            if _LABEL.fullmatch(label) and len(label) >= 3 and not _WEAK.search(label):
                yield label, native[i - 1] + raw
        if (
            i
            and native[i - 1].endswith(("称", "叫"))
            and (m := re.fullmatch(r"(?:为|作|做)([一-龥]{2,10})[。;]?", line))
            and m[1] in marked
        ):
            yield m[1], native[i - 1] + raw
        if m := re.match(r"^([一-龥]{3,9})([A-Z][a-z]{1,8})\([A-Za-z](?:,\s*[A-Za-z])+\):$", line):
            if m[1] in marked and i + 1 < len(native):
                yield m[1] + m[2], following
        if m := re.match(r"^([A-Za-z][A-Za-z_]{2,18})[一-龥]{3}", line):
            if m[1] in marked and m[1] in page["title"] and line.endswith((";", "。")):
                yield m[1], raw
        if m := re.search(
            r"(?:产生|出现|存在|引起|导致|称为)(?:新的)?([一-龥]{2,5}-[一-龥]{2,6})[:。;]?$", line
        ):
            if m[1] in marked or any(m[1].endswith(w) for w in marked if len(w) >= 3):
                if len(line) > len(m[1]) + 4:
                    yield m[1], raw
        # A diagram with separate legend entries has a textual explanation
        # even if no sentence beneath the figure describes it.
        if re.fullmatch(r"[A-Za-z][一-龥]{1,4}图", line) and line[1:] in marked:
            labels = native[i + 1 : i + 4]
            if len(labels) >= 2 and all(re.search(r"[一-龥][A-Z][（(][A-Za-z]{2}", s) for s in labels):
                yield line, "；".join(labels)
        if m := re.search(
            r"(?:的|^)([一-龥]{3,8}?)(?:一般|通常)?(?:可|可以)?分为(?:以下)?([一二三四五六七八九十]|[1-9]\d?)[种类][:：]$",
            line,
        ):
            count = int(m[2]) if m[2].isascii() else "一二三四五六七八九十".index(m[2]) + 1
            entries = []
            for s in native[i + 1 : i + 1 + count * 2]:
                field = re.match(r"^([一-龥]{2,8})[:：]", s)
                if not field:
                    if not entries or s in marked or s.endswith(("：", ":")):
                        break
                    continue
                entries.append(field[1])
                if len(entries) == count:
                    break
            subject = m[1].rsplit("的", 1)[-1]
            if len(set(entries)) == count >= 2 and len(subject) >= 2 and not _WEAK.search(subject):
                yield subject, raw + "、".join(entries)
        # A displayed formula can have its own name but the explanation
        # starts on the next line. Keep this apart from executable calls.
        if m := re.search(r"([A-Za-z][a-zA-Z0-9_]{2,})\([A-Za-z]\w*(?:,\s*\w+)*\)(?:,|为?:)", line):
            if (
                (m[1] in marked or m[0].rstrip(",:为") in marked)
                and m.start() > 0
                and (i + 1 < len(native) or len(line) > 18)
            ):
                yield m[1], following
        if m := re.search(r"([α-ω][一-龥]{2,8})[α-ω]_?[A-Za-z]+\(\w+\)为:", line):
            yield m[1], following
        if raw[0] in "①②③④⑤⑥⑦⑧⑨⑩" and (m := DEFINITION.match(normalize(raw[1:]).lstrip())):
            if (clean_label(m[1]) in marked or raw[0] + m[1] in marked) and re.fullmatch(
                "[一-龥]{2,10}", m[1]
            ):
                yield m[1], raw
        # A table of instruction mnemonics: symbol, operands, then the
        # natural-language explanation beyond the semicolon.
        if m := re.match(r"^([A-Z]{2,8})\s+[\w/,\s]{1,30};\s*[一-龥]{3}", line):
            yield m[1], raw
        if m := re.match(r"^([一-龥]{2,8})\s*[∀∃∑∫⊆⊂∩∪]\s*(?:表示|指)", line):
            yield m[1], raw
        if m := re.search(r"(?:,即|称为)([一-龥]{2,10})[。;]?$", line):
            if m[1] in marked:
                yield m[1], raw
        if m := re.search(r"[一-龥]{2,10}\(([一-龥]{2,6})\):\s*.{2}", line):
            if any(w.endswith("(" + m[1] + ")") for w in marked):
                yield m[1], raw
        if m := re.match(r"^[一-龥]{3,14}\(([一-龥]{2,5})\)$", line):
            if line in marked and i + 1 < len(native) and len(native[i + 1]) >= 12:
                yield m[1], following
    if len({name for name, _ in captions}) >= 2:
        yield from captions


def _inline_glosses(native, page):
    """Read named concepts *inside* a sentence. Keep each claim on its source page."""
    marked = {clean_label(w) for w in page["emphasis"]}
    if not marked:
        return
    for i, raw in enumerate(native):
        if len(raw) < 7:
            continue
        line = normalize(raw)
        # Technical English can be followed immediately by punctuation
        # inside a Chinese sentence, or straddle a physical line wrap.
        end = i + 1
        if (
            re.search(r"\([A-Za-z -]+$", line)
            and i + 1 < len(native)
            and normalize(native[i + 1]).startswith(")")
        ):
            line += normalize(native[i + 1])
            end += 1
        for m in re.finditer(r"(?:^|的|[,、;])([一-龥]{2,8})\(([a-zA-Z][a-zA-Z -]{2,35})\)", line):
            name, alias = m.groups()
            name = name.rsplit("的", 1)[-1]
            if (name in marked or alias in marked) and not _WEAK.search(name) and name not in _GENERAL:
                quoted = line
                if line.endswith(":") and end < len(native):
                    quoted += " ".join(native[end : end + 2])
                yield name, alias, quoted, False
        if m := re.search(r"\s([a-zA-Z][a-zA-Z0-9_.-]{2,24}):[一-龥]{2}.{6,}", line):
            if m[1] in marked and DEFINITION.fullmatch(m[0].lstrip()):
                yield m[1], "", m[0].lstrip(), True
        for m in re.finditer(r"(?:的|^)([一-龥]{2,8})(?:是|指|叫做|即)(?!否)[一-龥]{2}", line):
            if m[1] in marked and not _WEAK.search(m[1]) and m[1] not in _GENERAL:
                yield m[1], "", raw, False
        if m := re.search(r"(?:表示|代表|称为).{0,13}?的([一-龥]{2,6})[({。;]", line):
            if m[1] in marked and not _WEAK.search(m[1]) and m[1] not in _GENERAL:
                yield m[1], "", raw, False


def _small_headings(native, page):
    """A running header needs body evidence. It is not a definition or quiz."""
    section = clean_label(page.get("section", ""))
    title = clean_label(page["title"])
    if m := re.fullmatch("[一-龥]{2,6}的([A-Z][A-Za-z]{2,16}(?:分类|模型|定理|算法|方法))", title):
        body = next((s for s in native if m[1][:-2] in s and len(s) > len(title) + 8), None)
        if body:
            yield m[1], title + " · " + body
    # Promote the actual subject of a descriptive caption. Only a source
    # snippet: a question, design or example is not an explicit definition.
    if m := re.fullmatch(r"(?:[一-龥]{2,6}的)?([一-龥]{3,7}?)(?:的处理方法|的语言|设计|问题)", title):
        topic = m[1]
        if topic not in _GENERAL and not _WEAK.search(topic) and not re.search("^基于|与|及|和", topic):
            body = [
                s
                for s in native
                if len(s) >= 8 and s != page["title"] and topic not in s and re.search("[一-龥]{3}", s)
            ]
            if body:
                yield topic, title + " · " + " ".join(body[:2])
    if re.fullmatch("[一-龥]{3,8}", section) and not _WEAK.search(section):
        expressions = [s for s in native if re.search("→|⇒|←|↦", s)]
        if expressions and re.search(r"逻辑|语义|规则|结构|模型", title):
            yield section, title + " · " + " ".join(expressions[:2])
    if (
        len(section) >= 3
        and _LABEL.fullmatch(section)
        and not _WEAK.search(section)
        and not re.search(r"例子|示例|练习|补充|[与及]|有[一二三四五六七八九十\d]种", section)
    ):
        evidence = [s for s in native if len(s) > 5 and s != page["title"]]
        joined = " ".join(evidence[:3])
        if len(joined) > 16 and (
            re.search("[一-龥]{3}", joined)
            or "→" in page["title"]
            and re.search(r"\b(?:if|while|for)\b", joined)
        ):
            yield section, joined
    marked = {clean_label(w) for w in page["emphasis"]}
    for i, s in enumerate(native[:-1]):
        name = clean_label(s)
        if (
            name not in marked
            or len(name) < 4
            or name.isascii()
            or not _LABEL.fullmatch(name)
            or _WEAK.search(name)
            or re.search(r"补充|具体做法|有[一二三四五六七八九十\d]种|说明$|规定$", name)
        ):
            continue
        following = native[i + 1]
        if not re.match(r"^(?:[一-龥]{3}|[\w()]{1,15}[:：])", following) or len(following) < 12:
            continue
        if not re.search(r"[。；;:]|表示|包含|使用|需要", following):
            continue
        yield name, following
        for part in re.split(r"[和与及]", name):
            if part != name and len(part) >= 3 and not _WEAK.search(part):
                yield part, s + " " + following


def _paired_captions(page):
    """Use geometric evidence for a pair of labelled columns or diagrams.

    Reading order often places the captions together *after* the two figures.
    Do not manufacture a definition from that order. A label requires its own
    aligned column and a distinct parallel caption at the same height.
    """
    if not page.get("lines"):
        return
    native = set(page["text"].splitlines())
    rows = []
    for text, boxes, *_ in page["lines"]:
        s = tidy(text)
        if s not in native or not boxes or len(s) > 18:
            continue
        x, y = boxes[0][:2]
        end = boxes[-1][2]
        if end - x <= 2300:
            rows.append((s, (x + end) // 2, y))
    groups = []
    for label, x, y in rows:
        if (
            not 4800 < y < 9400
            or not re.fullmatch("[一-龥]{3,8}", label)
            or _WEAK.search(label)
            or not legal(label)
        ):
            continue
        if any(180 < h - y < 980 and abs(c - x) < 330 for _, c, h in rows):
            continue
        above = sorted((h, t) for t, c, h in rows if 180 < y - h < 5300 and abs(c - x) < 330)
        if not above or y - above[-1][0] > 1250 or len({h // 200 for h, _ in above}) < 3:
            continue
        body = list(dict.fromkeys(t for h, t in above))
        if (
            len(body) >= 3
            and any(re.search("[一-龥]{2}", t) for t in body)
            and not any(re.search("，|。|；", t) for t in body)
        ):
            groups.append((label, x, y, body))
    for label, x, y, body in groups:
        if any(other != label and abs(c - x) > 1750 and abs(h - y) < 155 for other, c, h, _ in groups):
            yield label, "图中同列（从上到下）：" + "、".join(body)


def _recurring_labels(lectures):
    """Repeated column headings are useful study labels, never standalone definitions."""
    occurrences = defaultdict(set)
    best = {}
    contexts = defaultdict(list)
    for d, p in lectures:
        address = d["id"], p["n"]
        lines = p["text"].splitlines()
        for i, line in enumerate(lines):
            if re.fullmatch(r"[一-龥]{3,7}", line) and line != p["title"] and not _WEAK.search(line):
                near = list(
                    dict.fromkeys(
                        s
                        for s in lines[max(0, i - 3) : i + 4]
                        if re.fullmatch(r"[一-龥]{2,7}", s)
                        and s != p["title"]
                        and not _WEAK.search(s)
                        and legal(s)
                        and not s.endswith("否")
                    )
                )
                if len(near) >= 3:
                    contexts[line].append((near, p, d))
            # Common notation: a Greek symbol followed by its Chinese noun.
            for m in re.finditer(
                r"[α-ω](?:弧|边|路径|转移|函数|变换|分布|系数|演算|闭包|关系)", normalize(line)
            ):
                label = m[0]
                if len(line) >= 8:
                    occurrences[label].add(address)
                    if label not in best or len(line) > best[label][0]:
                        best[label] = (len(line), line, p, d)
    for label, seen in occurrences.items():
        if len(seen) >= 2:
            yield label, *best[label][1:]
    for label, records in contexts.items():
        if len({(d["id"], p["n"]) for _, p, d in records}) < 3:
            continue
        # Prefer the same column names seen together across several slides
        # to a long list of neighbouring fragments on just one illustration.
        shared = defaultdict(set)
        for near, p, d in records:
            for s in near:
                shared[s].add((d["id"], p["n"]))
        rows = [([s for s in near if len(shared[s]) >= 3], p, d) for near, p, d in records]
        group, p, d = max(rows, key=lambda row: (len(row[0]), -len(row[1]["title"])))
        if len(group) >= 3 and label in group:
            yield label, " · ".join([p["title"], *group]), p, d


_TRUNCATED = re.compile(
    r"(?:[，,：:→⇒∧∨∈≠≤≥=+÷×−（(]|其中|形式为?|如果存|与|或者?|仅依赖于|需要满足|出现下述|分别是|如下|以下|以及)$"
)


def _incomplete(text):
    """A stem, an unfinished equation or a lead-in alone is not a definition."""
    return bool(
        _TRUNCATED.search(text)
        or re.search(
            r"[\ufffd]|[A-Za-z\U0001d400-\U0001d7ff]\u059c|[\u0681\u0682][\U0001d400-\U0001d7ff]", text
        )
        or any(
            text.count(left) != text.count(right) for left, right in ("（）", "()", "[]", "{}", "“”", "「」")
        )
    )


_COMMENTARY = re.compile(
    r"是一门[^。，;；]{0,12}(?:课程|学科)|是(?:两个)?(?:不同|相同)的(?:概念|问题)|"
    r"是(?:一个|一种)?(?:非常|十分|最)?重要的?(?:因素|问题|部分)|"
    r"是(?:一种)?富有[“「]|是唯一的[,，](?:所以|因此)|"
    r"(?:是|:)(?:局限性极大|能力最强|虽有|很难|值得注意)|"
    r"是一个[^。，]{1,8},因此|^.{2,16}:(?:确定如下|.{1,10}确定如下|记.{1,25},转\d|转\d+[.。])"
)
_LISTING = re.compile(
    r"^(?://|/\*|#\s|(?:if|while|for|switch|return|goto)\s*[\s(]|"
    r"(?:int|char|double|float|short|long|bool|void|var|let|const)\s+\w+|"
    r"(?:[a-z_][a-z0-9_]*,\s*)+[a-z_][a-z0-9_]*\s*:\s*\w+|"
    r"[A-Za-z_]\w*\([^()]*\)\s*[.;]?$)",
    re.I,
)


def _illustration(name, quote):
    """A label on a listing, evaluation or worked substitution is not a definition."""
    text = normalize(quote).strip()
    if _COMMENTARY.search(text) or re.search(r"所产生的.+的全体$|^.+在某点|^.+在.+点\w的.+链$", name):
        return True
    _, sep, body = text.partition(":")
    if not sep:
        return False
    body = body.strip()
    return bool(
        _LISTING.match(body)
        or re.match(r"^[^一-龥]{1,30}[⟹⇒].*[⟹⇒]", body)
        or re.search(r"^(?:[^。；]{1,16}检测问题|确定.{2,10}表达式)$", body)
        or name.endswith(("的识别", "态确定"))
        and re.search(r"如下|这种|需要|只有", body)
        or re.match(r"^从[左右]向[左右]", name)
    )


_SET = re.compile(r"([一-龥]{2,10}):([A-Za-z]{2,15}_[A-Za-z])\(([A-Za-z])\)=\{[^{}]+\|[^{}]+\}[;。.]?")


def named_sets(page):
    """Retain both spellings only where the slide itself supplies both.

    Require parallel labelled set builders in aligned native math. A single
    subscript, an arbitrary code assignment, or an OCR line is insufficient.
    """
    labels = []
    for lo, hi, line, _ in page.get("passages", ()):
        match = _SET.fullmatch(SPACES.sub("", normalize(line)))
        if not match or _incomplete(line):
            continue
        name, symbol, arg = match.groups()
        flat = symbol.replace("_", "")
        original = SPACES.sub("", normalize("".join(page["text"].splitlines()[lo:hi])))
        if not original.startswith(name + ":" + flat + arg + "="):
            continue
        labels.append((name, (symbol, flat), line))
    if len({name for name, _, _ in labels}) == len({compact(v[1]) for _, v, _ in labels}) == len(labels) >= 2:
        return labels
    return []


def discover(decks: Iterable[dict], existing: list[dict], *, per_lecture=None) -> list[dict]:
    """Prefer definitions to mentions. Uncertain items are labelled as excerpts, not facts."""
    known = {compact(t) for term in existing for t in [term["name"], term["en"], *term["aliases"]]}
    items: dict[str, Candidate] = {}
    definitions = defaultdict(dict)
    appearances = defaultdict(set)
    lectures = []

    def offer(
        name,
        explanation,
        score,
        page,
        deck,
        alias="",
        explicit=False,
        scanned=False,
        signatures=(),
        paired=False,
    ):
        # Adjacent italic variables in a typeset example can look like a
        # Latin word after NFKC (e.g. b c d e f). They don't define a term.
        if (
            re.fullmatch("[\U0001d400-\U0001d7ff]+", name)
            and re.fullmatch(r"[A-Z][a-z]|[a-z]{2,8}", normalize(name))
            and normalize(explanation).startswith(normalize(name) + "是")
        ):
            return
        name = term_evidence.english_name(clean_label(name), explanation)
        if term_evidence.noise_label(name) or (
            re.fullmatch(r"(?i)(?:an? |the )?(?:function|matrix|set|vector|parameter) [a-z]", name)
            and re.search(r"[:：].{0,20}[→↦]", explanation)
        ):
            return
        bilingual = re.fullmatch(r"(.{2,})\(([A-Za-z][A-Za-z.\- ]{1,})\)(?:\s*[A-Z])?", name)
        if bilingual and not alias and re.search("[一-龥]", bilingual[1]):
            name, alias = bilingual[1].strip(), bilingual[2].strip()
        reverse = re.fullmatch(r"([A-Za-z][A-Za-z0-9+.\- ]+)\(([\u4e00-\u9fff]{2,16})\)", name)
        if reverse and not alias:
            alias, name = reverse[1].strip(), reverse[2]
        # In “数据库中的 SQL (Structured Query Language)”, the subject is
        # the acronym. Require matching initials, preserving the full quote.
        short = re.fullmatch(r"[一-龥]{2,10}中的\s*([A-Z]{2,})", name)
        if short and short[1] == "".join(w[0] for w in alias.split()).upper():
            name = short[1]
        if re.fullmatch(r"[a-zA-Z]\d+", name) and (
            not explicit or name[:1] in "LSB" or len(explanation) < 12
        ):
            return
        key = compact(name)
        single = (
            explicit
            and not scanned
            and name not in "解答问例注图表题"
            and re.fullmatch("[一-龥]", name)
            and any(normalize(v).strip() == name + ":" for v in page["emphasis"])
        )
        if (
            (not legal(name) and not single and not paired)
            or key in known
            or len(explanation) < 5
            or key == compact(explanation)
        ):
            return
        if scanned:
            score -= 0.6 if explicit else 0.35
        if not explicit and (LATIN.match(key[0]) or LATIN.match(key[-1])):
            text, breaks = _compact_line(explanation)
            if key in text and all(
                _embedded(text, breaks, *m.span()) for m in re.finditer(re.escape(key), text)
            ):
                return
        if (
            scanned
            and name not in page["text"]
            and (SCAN_NOISE.search(name) or len(name) <= 2 and name.isascii())
        ):
            return
        if explicit and not re.search(r"[a-zA-Z\u4e00-\u9fff]{2,}", explanation.replace(name, "")):
            explicit, score = False, 3
        if explicit and not scanned:
            explanation = page.get("extensions", {}).get(explanation, explanation)
            if (
                _incomplete(explanation)
                or _illustration(name, explanation)
                or term_evidence.comparison_caption(name, explanation, page["title"])
                or term_evidence.not_definition(name, explanation)
            ):
                # Paired symbolic labels are good lookup targets even
                # when we should not turn the formulas into cloze tests.
                explicit, score = False, 4.5 if signatures else 3
        # Chapter titles and mentions in long-form prose aren't definitions.
        if deck.get("kind") == "textbook":
            if not explicit or re.search(
                r"的(?:起点|特点|意义|好处|作用|优点|缺点|目的|原因|主要.+|结果|过程|功能|区别)$", name
            ):
                return
            if re.match(
                r"(?i)^(?:isbn|copyright|more reading|chapter|exercises?|figure|table|pages?)\b|^图\s*\d",
                name,
            ):
                return
        score += min(len(explanation), 65) / 130 + (0.35 if alias else 0)
        # A longer quotation from the textbook may win the glossary without
        # being the sentence the learner is looking at in a slide or a quiz.
        global_best = key not in items or items[key].score < score
        local_best = (
            per_lecture is not None
            and deck.get("kind") == "lecture"
            and explicit
            and not scanned
            and (deck["id"] not in definitions[key] or definitions[key][deck["id"]].score < score)
        )
        if global_best or local_best:
            alternatives = [s for s in (alias, *signatures) if s]
            if explicit and not scanned and (aka := ALSO_CALLED.search(explanation)):
                other = aka[1]
                if (
                    legal(other)
                    and compact(other) not in (key, compact(alias))
                    and compact(other) not in known
                    and "或" not in other
                ):
                    alternatives.append(other)
            entry = dict(
                name=name,
                en=alias,
                aliases=alternatives,
                meaning=explanation[:260] + ("…" if len(explanation) > 260 else ""),
                example="",
                tip="",
                page=page["n"],
                deck=deck["id"],
                source="scan" if scanned else "definition" if explicit else "excerpt",
            )
            if not scanned and any(s in explanation for _, _, s, _ in page.get("passages", ())):
                entry["aligned"] = True
            if global_best:
                items[key] = Candidate(score, entry)
            if local_best:
                definitions[key][deck["id"]] = Candidate(score, entry)

    for deck in decks:
        for page in deck["raw"]:
            if page["outline"]:
                continue
            page = term_layout.teaching_page(page)
            if page.get("passages"):
                page = dict(page, extensions=extensions(page))
            native = [s for s in _prose(page) if len(s) > 1]
            lines = native + [s for s in page.get("ocr", "").splitlines() if len(s) > 1]
            if not lines:
                continue
            equations = {
                quote: symbols
                for _, symbols, quote in named_sets(page)
                if not any(compact(s) in known for s in symbols)
            }
            for idx, line in enumerate(lines):
                if re.match(r"^\s*(?:【例|解[:：]|例[题子]?\d+|假设|如果|请|[①-⑳])", line):
                    continue
                scanned = idx >= len(native)
                if not scanned and (
                    one := re.match(r"^([一-龥])[:：](?:是指|指|对|由|即).{10,}[。；;]$", line)
                ):
                    offer(one[1], line, 5, page, deck, explicit=True)
                if not scanned and (signature := SIGNATURE.match(normalize(line))):
                    offer(
                        signature[1],
                        line,
                        5,
                        page,
                        deck,
                        explicit=True,
                        signatures=(signature[0].split(":")[0].strip(),),
                    )
                    continue
                m = DEFINITION.match(LEAD.sub("", line))
                if m:
                    evidence = line
                    # Some PowerPoint text boxes wrap definitions at a line ending.
                    if (
                        idx + 1 < len(lines)
                        and (not page.get("lines") or scanned)
                        and not re.search("[。；？！?!.;]$", line)
                        and not DEFINITION.match(lines[idx + 1])
                        and idx + 1 != len(native)
                        and len(line) >= 16
                        and re.match(r"^[\u4e00-\u9fffA-Za-z]", lines[idx + 1])
                    ):
                        evidence += (" " if line[-1].isascii() else "") + lines[idx + 1]
                    direct = not re.match(
                        r"(?:给定|请|假设|构造|写出|计算|判断|证明|列出|画出|练习|非常|比较困难|很难)",
                        m["def"],
                    ) and not re.search(
                        "的研究对象$|的优缺点$|的特点$|的作用$|的分类$|的目标$|的局限性$", m["name"]
                    )
                    symbols = equations.get(line, ()) if not scanned else ()
                    offer(
                        m["name"],
                        evidence,
                        5 if direct else 3,
                        page,
                        deck,
                        m["alias"] or "",
                        direct,
                        scanned,
                        signatures=symbols,
                    )
                for m in re.finditer(
                    r"(?:称为|叫做|简称|称作)[“「]?([\w\-]{2,16})[”」]?(?:\s*[(（]([a-zA-Z][a-zA-Z. -]+)[)）])?(?:[。；，]|$)",
                    line,
                ):
                    for variant in m[1].split("或"):
                        offer(variant, line, 4, page, deck, m[2] or "", True, scanned)
            if deck.get("kind") == "textbook":
                continue
            for line in page.get("ocr", "").splitlines():
                for label in term_evidence.scan_repetitions(normalize(line)):
                    offer(label, line, 3.75, page, deck, scanned=True)
                if m := re.match(r"^算法\s*\d+(?:\.\d+)*\s*.*?的([一-龥]{3,10}算法)\s*$", line):
                    offer(m[1], page["ocr"], 3.7, page, deck, scanned=True)
            # Raw pages can have thousands of glyphs. Retain only plain text
            # and typographic cues for cross-page phrase confirmation.
            if not re.match(
                r"^(?:【?作业|课后作业|课程(?:信息|安排|资源)|本章小结|实验要求|习题|目录)", page["title"]
            ):
                short = {
                    k: v for k, v in page.items() if k in ("title", "n", "section", "emphasis", "passages")
                }
                short["text"] = "\n".join(native)
                # A coloured phrase at a physical line break can be split
                # into two runs. Do not propose its continuation as a word.
                if len(native) < len(page["text"].splitlines()):
                    clipped = {s.rstrip("；。;，,") for s in page["text"].splitlines() if s not in native}
                    short["emphasis"] = [s for s in short["emphasis"] if s not in clipped]
                lectures.append((dict(id=deck["id"]), short))
                for label, excerpt in _paired_captions(page):
                    offer(label, excerpt, 3.55, page, deck)
                # A one-character structure name is credible with a matching
                # heading and independently stated inverse operations.
                if m := re.fullmatch(r"([一-龥])操作(?:指令|方法|命令)?", page["title"]):
                    subject = m[1]
                    enter = next((line for line in native if "入" + subject in line and len(line) > 6), None)
                    leave = next(
                        (
                            line
                            for line in native
                            if "出" + subject in line and len(line) > 6 and line != enter
                        ),
                        None,
                    )
                    if enter and leave:
                        offer(subject, enter + " " + leave, 3.4, page, deck, paired=True)
                for name, explanation in _signposted(native, page):
                    offer(name, explanation, 3.6, page, deck)
                for name, alias, explanation, defined in _inline_glosses(native, page):
                    offer(name, explanation, 5 if defined else 3.55, page, deck, alias, defined)
                for name, alias, explanation in term_evidence.attached_glosses(
                    native, page["title"], page.get("imprint", ())
                ):
                    offer(name, explanation, 4.25, page, deck, alias)
                for name, explanation in _small_headings(native, page):
                    offer(name, explanation, 3, page, deck)
            body = [s for s in lines if len(s) >= 5 and page["title"] != s]
            if body and not re.match(r"^第\s*\d+\s*页$", page["title"]):
                scan = any(s not in native for s in body[:3])
                # Flattening a typeset heading can join a function and its
                # argument. An example can repeat that heading after a scan.
                flat_title = any(
                    lo == 0
                    and re.search(r"[a-zA-Z]_[a-zA-Z]\(", restored)
                    and compact(page["title"]) == compact("".join(page["text"].splitlines()[lo:hi]))
                    and compact(restored) != compact(page["title"])
                    for lo, hi, restored, _ in page.get("passages", ())
                )
                if not flat_title:
                    offer(
                        term_layout.subject_title(page),
                        " ".join(body[:3]),
                        3.35 if scan else 3,
                        page,
                        deck,
                        scanned=scan,
                    )
                # Split a contrast heading only when the body supports both
                # names independently. Neither name is the other's alias.
                halves = re.split(r"[和与及、]", clean_label(page["title"]))
                if len(halves) == 2 and all(
                    3 <= len(w) <= 9 and _LABEL.fullmatch(w) and not _WEAK.search(w) for w in halves
                ):
                    for part in halves:
                        quote = next(
                            (
                                line
                                for line in body
                                if compact(part) in compact(line) and len(line) > len(part) + 4
                            ),
                            None,
                        )
                        if quote:
                            offer(part, quote, 3.4, page, deck, scanned=quote not in native)
            for label in page["emphasis"]:
                label = clean_label(label)
                if not legal(label):
                    continue
                evidence = next((s for s in body if label in s and len(s) > len(label) + 3), "")
                if evidence:
                    appearances[compact(label)].add((deck["id"], page["n"]))
                    offer(label, evidence, 1.4, page, deck, scanned=evidence not in native)
            # Reading Office math turns adjacent italic variables into ASCII.
            # Only count acronyms actually set as words in the glyph layer.
            for idx, line in enumerate(lines):
                for match in re.finditer(r"(?<![A-Za-z])[A-Z][A-Z0-9\-]{1,12}(?![A-Za-z])", line):
                    term = match[0]
                    if term_evidence.math_letters(match):
                        continue
                    if page.get("passages") and idx < len(native) and term not in page["text"]:
                        continue
                    if term in ("II", "III", "IV", "VI", "VII", "VIII") or re.search(r"\bUNIVERSITY\b", line):
                        continue
                    appearances[compact(term)].add((deck["id"], page["n"]))
                    if len(line) > len(term) + 5:
                        offer(term, line, 1.3, page, deck, scanned=idx >= len(native))
    reliable = {key for key, c in items.items() if c.term["source"] == "definition"}
    for name, line, page, deck, named in _mentioned(lectures, known | reliable):
        offer(name, line, 3.9 if named else 3.1, page, deck)
    for name, line, page, deck in _recurring_labels(lectures):
        if compact(name) not in items:
            offer(name, line, 3, page, deck)
    # A synonym should open its definition, not a standalone snippet. Give
    # distinct native definitions priority when both labels are defined.
    aliases = {
        compact(alias)
        for key, c in items.items()
        if c.score >= 3
        for alias in c.term["aliases"]
        if compact(alias) != key
        and (compact(alias) not in items or items[compact(alias)].term["source"] != "definition")
    }
    result = [
        c.term
        for key, c in items.items()
        if key not in aliases and (c.score >= 3 or len(appearances[key]) >= 2)
    ]
    term_evidence.improve(result, lectures)
    if per_lecture is not None:
        for term in result:
            if term["source"] != "definition":
                continue
            name = term["name"]
            for did, candidate in definitions.get(compact(name), {}).items():
                if did != term["deck"]:
                    per_lecture.setdefault(did, {})[name] = dict(candidate.term, name=name)
    return result


# Shared with inline highlights. The left and right contexts are compact,
# lower-case text, never an instruction or a guessed source-page index.
_SENSES = {s["key"]: s for s in json.loads((ROOT / "src" / "term-context.json").read_text(encoding="utf-8"))}
_UPPER = set(json.loads((ROOT / "src" / "term-case.json").read_text(encoding="utf-8")))
_GROUPS = {
    compact(s["group"]["title"]): tuple(map(compact, s["group"]["members"]))
    for s in _SENSES.values()
    if "group" in s
}


def group_labels(query):
    """A collective heading is a search key for both terms, not an alias of either."""
    text = compact(query)
    return [member for title, members in _GROUPS.items() if title in text for member in members]


class Matcher:
    """Match normalized strings; map matches back to actual glyphs, including wrapped text."""

    def __init__(self, terms):
        terms = list(terms)
        self.names = {}
        self.vocabulary = {t["name"] for t in terms}
        for term in terms:
            self.names[compact(term["name"])] = term["name"]
        for term in terms:
            for alias in [*term["aliases"], term["en"]]:
                if alias and len(alias) > 1:
                    self.names.setdefault(compact(alias), term["name"])
        # An upper-case alias such as IS must not link every English "is".
        # Ordinary acronyms retain case-insensitive matching, as does search.
        self.strict = {
            label.lower()
            for t in terms
            for label in (t["name"], *t["aliases"], t["en"])
            if label in _UPPER and self.names[label.lower()] == t["name"]
        }
        # Some LR formula fonts extract Go(I₀, X) as GoI(0), X.
        if self.names.get("goto") == "GOTO":
            self.names.setdefault("go", "GOTO")
        evidence = {t["name"]: t.get("meaning", "") for t in terms}
        self.rules = {
            key: rule
            for key, rule in _SENSES.items()
            if self.names.get(key) in rule["names"]
            and (not rule.get("when") or re.search(rule["when"], evidence[self.names[key]]))
        }
        keys = sorted((k for k in self.names if k), key=len, reverse=True)
        self.re = re.compile("|".join(map(re.escape, keys)) or r"(?!)")

    def in_text(self, text, context=""):
        """Allow a term like 'LR parser' but not the 'LR' inside 'SLR'."""
        original, breaks = _compact_line(text)
        return self.matches(original, breaks, compact(context), text)

    def matches(self, text, breaks, context, raw):
        spelling = None
        for m in self.re.finditer(text):
            token, i, j = m[0], m.start(), m.end()
            if LATIN.match(token[0]) and i and i not in breaks and LATIN.match(text[i - 1]):
                continue
            if token in self.strict:
                if spelling is None:
                    spelling = SPACES.sub("", normalize(raw))
                    if len(spelling) != len(text):
                        # Keep offsets after a casefold expansion such as ß → ss.
                        spelling = "".join(c * len(c.casefold()) for c in spelling)
                if not spelling[i:j].isupper():
                    continue
            if token == "go" and self.names[token] == "GOTO":
                if re.match(r"\(?i(?:\(|,|\d)", text[j:]):
                    yield i, j, "GOTO"
                continue
            name = self.names[token]
            redirected = False
            if rule := self.rules.get(token):
                tail = text[j : j + 32]
                suffix = bool("after" in rule and re.search(rule["after"], tail))
                if (
                    not ("unless" in rule and re.search(rule["unless"], tail))
                    and not ("except" in rule and re.search(rule["except"], context or text))
                    and (
                        suffix
                        or "before" in rule
                        and re.search(rule["before"], text[max(0, i - 32) : i])
                        or "context" in rule
                        and re.search(rule["context"], context or text)
                    )
                ):
                    name = rule["target"]
                    if name not in self.vocabulary:
                        name = rule.get("alternate")
                    redirected = suffix
                elif "fallback" in rule:
                    name = rule["fallback"]
                if name not in self.vocabulary:
                    continue
            if LATIN.match(token[-1]) and j < len(text) and j not in breaks and LATIN.match(text[j]):
                # FIRSTVT(P) is also printed as FirstVTP in some slide fonts.
                if not redirected and token not in ("firstvt", "lastvt", "first", "follow"):
                    continue
            if (
                token == "遍"
                and len(text) > 1
                and (i == 0 or text[i - 1] not in "一二三四五几多每0123456789")
            ):
                continue
            if token == "项目" and ("项目集" in text or "项目管理" in text):
                continue
            yield i, j, name

    def on_page(self, page: dict) -> dict:
        term_names = []
        seen = set()
        hits = []
        blocks = []
        context = compact(page["section"] + "\n" + page["text"] + "\n" + page.get("ocr", ""))
        footer = term_layout.footer_rows(page)
        for line_id, (text, boxes, white, block) in enumerate([*page["lines"], *page.get("banner", [])]):
            if not boxes or line_id in footer:
                continue
            # Join true continuations, not separate columns or list items.
            if blocks:
                prev = blocks[-1][-1]
                nxt = boxes[0]
                last = prev[1][-1]
                same_line = abs(last[1] - nxt[1]) < 50 and -25 <= nxt[0] - last[2] < 150
                wrapped = (
                    0 < nxt[1] - last[1] <= (last[3] - last[1]) * 1.75
                    and abs(prev[1][0][0] - nxt[0]) < 300
                    and len(prev[0]) >= 3
                    and not re.search(r"[；。？！：:]$", prev[0])
                    and (block == prev[3] or last[2] - nxt[0] > 1200)
                )
                if prev[4] != line_id - 1 or not (same_line or wrapped):
                    blocks.append([])
            else:
                blocks.append([])
            blocks[-1].append((text, boxes, white, block, line_id))
        for lines in blocks:
            plain, coords, breaks = [], [], set()
            for text, boxes, white, _, row in lines:
                # Word boundaries are still significant after removing spaces for matching.
                if coords:
                    breaks.add(len(coords))
                for char, rect in zip(text, boxes):
                    simple = compact(char)
                    if simple:
                        plain.append(simple)
                        coords.extend([(row, rect, white)] * len(simple))
                    else:
                        breaks.add(len(coords))
            raw = "".join(line[0] for line in lines) if self.strict else ""
            for i, j, name in self.matches("".join(plain), breaks, context, raw):
                if name not in seen:
                    seen.add(name)
                    term_names.append(name)
                by_row = defaultdict(list)
                for row, rect, white in coords[i:j]:
                    by_row[(row, white)].append(rect)
                for (_, white), boxes in by_row.items():
                    x, y = max(0, min(b[0] for b in boxes)), max(0, min(b[1] for b in boxes))
                    w, h = min(10000, max(b[2] for b in boxes)) - x, min(10000, max(b[3] for b in boxes)) - y
                    if w > 0 and h > 0:
                        hits.append([name, x, y, w, h, white])
        result = {k: page[k] for k in ("n", "title", "section", "text", "ratio", "outline")}
        if page.get("missingGlyphs"):
            result["missingGlyphs"] = page["missingGlyphs"]
        if page.get("ocr"):
            result["ocr"] = page["ocr"]
        if page["section"] and (
            re.fullmatch(r"[\w+*α-ω\-.:]{1,4}", normalize(page["title"]), re.ASCII)
            or page["title"] in ("【例】", "例", "例题", "举例")
        ):
            result["title"] = page["section"]
        return dict(**result, terms=term_names, hits=hits)


def cloze(page, glossary):
    """Mask a real definition, never synthesize a fact from an OCR result or title."""
    for name in page["terms"]:
        source = glossary.get(name)
        if not source or source["source"] != "definition":
            continue
        quote = source["meaning"]
        if (
            len(quote) > 165
            or quote.endswith("…")
            or _incomplete(quote)
            or _illustration(name, quote)
            # Don't make learners memorize incidental defaults or an example-specific assertion.
            or re.search(r"默认(?:按|用|向|采取|采用)|^(?:.{1,15}[:：])?[^。]{0,20}例如", quote)
        ):
            continue
        if compact(quote) not in compact(reading(page)):
            continue
        # Search in normalized text but mask spans in the original. NFKC
        # on the output would turn X₁, x² and ⇒⁺ into X1, x2 and ⇒+.
        forms = [normalize(s) for s in [name, source["en"], *source["aliases"]] if s]
        # One answer per item. In “X 又称 Y”, hiding both X and Y would ask
        # the learner to fill two *different* words with one choice. Keep
        # the other name as a hint; omit an adjacent English translation.
        pattern = re.escape(normalize(name))
        offsets = [i for i, c in enumerate(quote) for _ in normalize(c)]
        stem = quote
        for m in reversed(list(re.finditer(pattern, "".join(map(normalize, quote))))):
            stem = stem[: offsets[m.start()]] + "____" + stem[offsets[m.end() - 1] + 1 :]
        if source["en"]:
            stem = re.sub(
                r"____\s*[（(]\s*" + re.escape(source["en"]) + r"\s*[)）]", "____", stem, flags=re.I
            )
        if stem.count("____") > 1 and re.search(r"称[^。]{0,22}____", stem):
            stem = re.sub(r"^____\s*[：:]\s*", "", stem)
        if (
            "____" not in stem
            or len(re.findall(r"\w", stem.replace("_", ""))) < 6
            or re.fullmatch(r"____[：:]\s*(?:<[^>]+>\s*\S?\s*)+", normalize(stem))
        ):
            continue
        aliases = {compact(a) for a in forms}
        original = compact(quote)
        others = [
            t
            for t in glossary.values()
            if t["source"] == "definition"
            and t["deck"] == source["deck"]
            and t["name"] != name
            and compact(t["name"]) not in original
            and compact(t["name"]) not in aliases
        ]
        if len(others) < 2:
            continue
        others.sort(key=lambda t: (t["name"].isascii() != name.isascii(), abs(t["page"] - page["n"])))
        # Two aliases of a *distractor* are one choice as well. In
        # particular, don't put 正则表达式 and 正规式 in two different slots.
        options = []
        for term in others:
            labels = {compact(a) for a in (term["name"], term["en"], *term["aliases"]) if a}
            if labels.isdisjoint(aliases):
                options.append(term["name"])
                aliases.update(labels)
                if len(options) == 2:
                    break
        if len(options) < 2:
            continue
        answer = (len(stem) + page["n"]) % 3
        options.insert(answer, name)
        tip = "（各空填同一项）" if stem.count("____") > 1 else ""
        return dict(
            q=f"按原文填空{tip}：「{stem}」",
            options=options,
            answer=answer,
            why=f"第 {page['n']} 页{'原稿段落' if source.get('aligned') else '原文'}：{source['meaning']}",
        )
    return None


def key_pages(pages: list[dict], glossary: dict) -> list[dict]:
    """Reduce recurring outlines/build-up frames; keep one anchor for each semantic cluster."""
    groups = []
    last_text = ""
    for page in pages:
        if page["outline"] and len(pages) > 1:
            continue
        simple = compact(page["text"] + page.get("ocr", ""))
        # A shared header alone is not a duplicate: lectures often reuse it while
        # changing the entire example. Collapse reveals and near copies only.
        same = bool(
            groups and groups[-1][-1]["n"] == page["n"] - 1 and page["title"] == groups[-1][-1]["title"]
        )
        revealed = (
            same
            and min(len(last_text), len(simple)) >= 8
            and (simple.startswith(last_text) or last_text.startswith(simple))
        )
        similar = False
        if not revealed and min(len(simple), len(last_text)) >= 10:
            # Both quick ratios are upper bounds; discard an impossible match
            # before quadratic alignment, using the actual decision threshold.
            threshold = 0.64 if same else 0.88
            overlap = SequenceMatcher(None, simple[:500], last_text[:500], autojunk=False)
            similar = (
                overlap.real_quick_ratio() >= threshold
                and overlap.quick_ratio() >= threshold
                and overlap.ratio() >= threshold
            )
        if groups and simple and (similar or revealed or (same and simple == last_text)):
            groups[-1].append(page)
        else:
            groups.append([page])
        last_text = simple
    if not groups:
        groups = [[pages[0]]]
    guides = []
    observed = set()
    for cluster in groups:
        if len(groups) > 2 and len(cluster) == 1 and looks_like_cover(cluster[0]):
            continue

        def relevance(p):
            signal = len(set(p["terms"]) - observed)
            return (
                min(signal, 5) * 3
                + min(len(p["text"]), 300) / 45
                + 2 * bool(re.search("定义|例如|称为|是指|[：:]", p["text"]))
                + 0.001 * p["n"]
            )

        page = max(cluster, key=relevance)
        names = list(dict.fromkeys(page["terms"] + [t for p in cluster for t in p["terms"]]))
        observed.update(names)
        label = page["section"] or page["title"]
        guides.append(
            dict(
                section=label,
                title=page["title"],
                kind="extract",
                start=cluster[0]["n"],
                end=cluster[-1]["n"],
                anchor=page["n"],
                summary="",
                terms=names,
                steps=[],
                tip="",
                quiz=cloze(page, glossary),
            )
        )
    return guides
