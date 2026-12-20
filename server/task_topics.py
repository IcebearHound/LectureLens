"""Find a reading for each part of an assignment, using only local source text."""

from collections import Counter
from math import log
import re

from .indexer import DEFINITION, LEAD, compact, looks_like_cover
from .render import normalize
from .kinds import QUESTION, simple
from .task_routes import conversion_route, further_readings, operation_bonus, translation_examples

# Circled numbers must be read *before* NFKC normalization turns them into ordinary digits.
_ITEM = re.compile(
    r"[①-⑳]|(?:^|[；;。])\s*(?:[（(]\d{1,2}[)）]|\d{1,2}[、.]\s+)(?=\s*[A-Za-z\u3400-\u9fff])", re.M
)
_NEXT_ACTION = re.compile(r"(?:并(?:且)?|然[后後]|[,，;；]再)\s*(?=画出|写出|构造|计算|求出|绘制)")
_RUN = re.compile(r"[\u3400-\u9fff]{2,}|[a-zA-Z][a-zA-Z0-9_]+(?:\(\d+\))?")
_DROP = re.compile(
    r"要求|以下|所有|上述|对应|给出|求出|根据|写出|同一|说明|证明|表示|请问|这个|运用|利用|如下|其中|一个|如下所示|"
    r"如图|画出|试用|下面|中的|分析过程|各个|完成|本章|结果|分别|生成过程|相应|理解|通过|请|有关|如何|什么|"
    r"课程|作业|习题|题目|示例|实验报告|步骤|正确|例子|程序如下|并且|然后|有如下|的|比如|可以|各阶段|填写|连续|为运算|将其|"
    r"初始值|当识别|有两个|两个|每个|任意|从而|变量在|型和|的一个"
)
_STOP = frozenset(
    "简单 简要 初始化为 十进 运行 用于 以下 代码 规则 形式 过程 结论 资料 数据 符号 所有 确定 设计 需要 计算 数值 "
    "程序 构造 对应 类型 匹配 方式 语言 作用 注意 阶段 种类 定义 功能 格式 之间 情况 实现 为什么 比较 "
    "只有 两个 除了 之前 示例 进行 答案 转换 转换为 字符 分析 句子 包括 变量 "
    "the and write solve given explain assignment example homework exercise for of in is to it an or at on "
    "from use with if this that by as your you what how why which question answer include case int return proc endp ret".split()
)
_NON_TOPIC = re.compile(
    r"^(?:课程(?:基本信息|考核|安排|须知|资源|信息|群)|作业|第.{1,5}章$|目录|课后作业|实验要求|考核|考试题型|题型说明|参考资料|"
    r"扫码|群聊|微信群|邮箱|联系|教学安排|授课教师|评分|答疑|班级群|实验群|谢谢|致谢|结束|"
    r"本章小结|参考文献|chapter\s*\d+$|homework|assignment|contents$|summary$)",
    re.I,
)


def task_text(deck, task):
    """Use the text up to the next problem, never the shared page's bag of terms."""
    if deck["sourceCode"]:
        return task["title"]
    blocks = []
    for p in deck["pages"][task["n"] - 1 : task["end"]]:
        # Mark numbered subquestions before normalizing Word/PPT punctuation.
        block = simple(_ITEM.sub("\n• ", p["text"] + "\n" + p.get("ocr", "")))
        if p["n"] == task["n"]:
            markers = list(QUESTION.finditer(block))
            for i, m in enumerate(markers):
                if compact(m[1]) == compact(task["label"]):
                    stop = markers[i + 1].start() if i + 1 < len(markers) else len(block)
                    block = block[m.end() : stop]
                    break
        blocks.append(block)
    # Keep a title supplied by the student, but do not duplicate the question.
    body = "\n".join(blocks)
    return body if compact(task["title"]) in compact(body) else task["title"] + "\n" + body


def _phrases(text):
    for match in _RUN.finditer(_DROP.sub(" ", simple(text))):
        word = match[0]
        if word.isascii():
            if word.lower() not in _STOP and not re.fullmatch(r"([a-z])\1+|[a-zA-Z]\d+", word):
                yield word.lower(), word
            continue
        for i in range(len(word) - 1):
            for size in range(2, min(8, len(word) - i) + 1):
                w = word[i : i + size]
                if (
                    w not in _STOP
                    and w[0] not in "是为在将与对或把并由"
                    and w[-1] not in "为是和在并将后或对中前与"
                ):
                    yield w, w


def _tokens(text):
    return {key for key, _ in _phrases(text)}


def _defined(text):
    """A definition under a broad heading can be the only lesson on a small course."""
    for line in normalize(text).splitlines():
        match = DEFINITION.match(LEAD.sub("", line.strip()))
        if not match or re.match(r"(?:给定|请|假设|构造|写出|计算|判断|证明|列出|画出|练习)", match["def"]):
            continue
        # Exact labels, not every substring of the left-hand side. "Lisp
        # 语言" defines Lisp, whereas "使用 Lisp 编程" does not.
        name = match["name"].strip()
        if len(name) <= 16:
            yield compact(name)
        if match["alias"]:
            yield compact(match["alias"])
        if latin := re.fullmatch(
            r"([A-Za-z][\w.+-]{2,})\s*(?:语言|协议|模型|算法|系统|架构)", name, re.ASCII
        ):
            yield compact(latin[1])


def _distinct(words):
    # Chinese candidates are at most eight glyphs. Exclude their fragments in
    # linear time in the number of candidates, even for a long assignment.
    keep = []
    covered = set()
    for k in sorted(words, key=lambda s: (-len(s), s)):
        if k not in covered:
            keep.append(k)
            if not k.isascii():
                covered.update(k[i:j] for i in range(len(k) - 1) for j in range(i + 2, len(k) + 1))
    return keep


def _equations(text):
    """Look for repeated symbolic structure, never a lone variable name.

    The same worked example may annotate E→E+T as E→E₁+T. This is a
    retrieval cue only; case, operators, and the source text stay intact.
    """
    result = set()
    for line in normalize(text).splitlines():
        line = re.sub(r"\s+", "", line)
        for m in re.finditer(r"(?<![A-Za-z])([A-Za-z]′?)(→|:=)([A-Za-z0-9′+*/\-().|]{1,36})", line):
            rhs = re.sub(r"(?<=[A-Z])[0-9](?=[+*/\-]|$)", "", m[3])
            if rhs and not rhs.isdigit():
                result.add(m[1] + m[2] + rhs)
    return result


def _trace_table(page, request):
    """Use table columns, not a coincidental mention of a parser or variable."""
    if not re.search("每步|逐步|分析过程|归约步骤|表分析|分析句子|分析符号串", request):
        return False
    body = page["text"] + "\n" + page.get("ocr", "")
    return bool(
        re.search("输入串|剩余输入|未读输入", body)
        and re.search("状态栈|符号栈|分析栈|属性栈", body)
        and body.count("#") >= 3
    )


def _readings(deck):
    # A focused reading unit can span many original pages. Each one can be
    # evidence for a different subquestion, with its own title and terms.
    for i, g in enumerate(deck["guides"], 1):
        if g.get("contextOnly"):
            continue
        if "trail" in g:
            for p in deck["pages"][g["start"] - 1 : g["end"]]:
                yield i, p, p
        else:
            yield i, g, deck["pages"][g["anchor"] - 1]


class TaskTopics:
    """A small, course-scoped phrase index. No textbook, code or adjacent problem is a candidate answer."""

    def __init__(self, books):
        todo = {
            (d["id"], t["label"], t["n"]): task_text(d, t)
            for d, tasks in books
            for t in tasks
            if not t["lessons"]
        }
        self.todo = todo
        self.topics = []
        self.anchors = {}
        self.freq = Counter()
        if not todo:
            return
        needed = {w for text in todo.values() for w in _tokens(text)}
        for d, tasks in books:
            if d["kind"] != "lecture" or d["sourceCode"]:
                continue
            skip = {n for t in tasks for n in range(t["n"], t["end"] + 1)}
            for i, g, p in _readings(d):
                if (
                    p["n"] in skip
                    or p["outline"]
                    or _NON_TOPIC.match(p["title"])
                    or _NON_TOPIC.match(p["text"])
                    or "小结" in (p["text"] or p.get("ocr", ""))[:32]
                ):
                    continue
                heading = (_tokens(g["title"] + " " + p["title"]) | set(_defined(p["text"]))) & needed
                section = _tokens(p["section"]) & needed
                tags = {compact(t) for t in g["terms"]} & needed
                source = _tokens(p["text"] + "\n" + p.get("ocr", "")) & needed
                if looks_like_cover(p) and len(d["pages"]) > 1:
                    continue
                self.anchors[d["id"], i, p["n"]] = p
                words = heading | section | tags | source
                if not words:
                    continue
                self.freq.update(words)
                scores = {
                    key: 3.0 if key in heading else 2.4 if key in section else 1.4 if key in tags else 1
                    for key in words
                }
                self.topics.append(
                    (
                        d["id"],
                        i,
                        p["n"],
                        scores,
                        p,
                        _equations("\n".join([p["text"], *p.get("formulas", ())])),
                    )
                )

    def for_question(self, d, t):
        text = self.todo[d["id"], t["label"], t["n"]]
        head, *items = text.split("•")
        local_anchors = {k: p for k, p in self.anchors.items() if k[0] == d["id"]}
        if not items and (route := conversion_route(local_anchors, head)):
            return [dict(deck=k[0], guide=k[1], n=k[2], match=terms, cue=cue) for k, terms, cue in route], []
        # A single unnumbered question may still require two different
        # operations. Preserve the original numbering in the interface.
        clauses = not items and len(chunks := _NEXT_ACTION.split(head)) > 1
        if clauses:
            items = chunks
        parts = [dict(_phrases(item)) for item in items]
        prompt = dict(_phrases(head))
        formulas = _equations(head)
        conversion = bool(re.search("转换为|转为|变换成|convert", head, re.I))
        focus = {k: w for part in parts for k, w in part.items()}
        vocabulary = prompt | focus
        scores = {}
        strong = {}
        context = {}
        examples = {}
        for did, i, n, words, p, equations in self.topics:
            hits = words.keys() & vocabulary.keys()
            if not hits:
                continue
            # A task's subquestions generally say what to learn; the first line
            # often just names the variable, dataset or case being worked on.
            close = did == d["id"]
            local = (2.2 if n < t["n"] else 1.4) if close else 1
            if re.search("阶段|流程|组成|框架|概述|简述", text) and re.search(
                "框架|流程|阶段|组成|概述", p["title"]
            ):
                local *= 1.65
            if "例" in p["title"] and not re.search("举例|示例|例子|例如", text):
                local *= 0.88
            terms = {}
            for w in hits:
                weight = 1 + log((len(self.topics) + 1) / (1 + self.freq[w]))
                length = min(4, len(w) - 1) if not w.isascii() else min(3, len(w))
                if words[w] == 1 and (length == 1 and not close or w.isascii() and len(w) <= 2):
                    continue
                quality = (
                    words[w]
                    if w.isascii()
                    else max(
                        words.get(w[i:j], 1) for i in range(len(w) - 1) for j in range(i + 2, len(w) + 1)
                    )
                )
                # 'X to Y' is a poor match for the reverse operation. Only
                # infer direction from a question that actually asks to convert.
                direction = 1
                if w in focus and conversion:
                    caption = compact(p["section"])
                    if re.search("转(?:为|换为|成)?" + re.escape(w), caption):
                        direction = 1.8
                    elif w + "转" in caption:
                        direction = 0.3
                terms[w] = (
                    local
                    * direction
                    * length
                    * weight
                    * (words[w] + 0.28 * (quality - words[w]))
                    * (1.25 if w in focus else 1)
                )
            if terms:
                scores[did, i, n] = terms
                strong[did, i, n] = {w for w in terms if words[w] > 1}
                context[did, i, n] = sum(
                    sorted((terms[w] for w in _distinct(terms.keys() & prompt.keys())), reverse=True)[:2]
                )
                examples[did, i, n] = p, sorted(formulas & equations)

        used = set()
        results = []

        # Cover different requests before repeating a popular phrase.
        def best(part, original, index=0):
            choices = []
            for key, values in scores.items():
                # Only prune subphrases *inside this question*. A longer
                # expression in the header should not suppress a later part.
                matches = [w for w in _distinct(part.keys() & values.keys()) if w not in used or len(w) >= 3]
                if not matches or not any(
                    len(w) >= 3 or w in strong[key] or values[w] >= 10 for w in matches
                ):
                    continue
                if (
                    d["kind"] == "lecture"
                    and key[0] != d["id"]
                    and not any(w in strong[key] and (len(w) >= 4 or w.isascii()) for w in matches)
                ):
                    continue
                matches.sort(key=lambda w: (-values[w], w))
                # Give the operation precedence over incidental identifiers.
                score = sum(values[w] * (0.48 if w in used else 1) for w in matches[:3]) + 0.08 * context[key]
                page, common = examples[key]
                title = compact(page["title"])
                request = compact(original).strip(",;。.")
                # Prefer a method where the *same subject* occurs in the
                # heading, e.g. a DAG for a basic block vs a DAG for scheduling.
                heading = _tokens(page["title"] + " " + page["section"])
                named_method = {w for w in part if w.isascii() and len(w) >= 3 and part[w].isupper()}
                if named_method:
                    if named_method & heading:
                        if any(len(w) >= 3 for w in prompt.keys() & heading if w not in named_method):
                            score *= 3
                        if key[0] == d["id"] and any(
                            len(w) >= 3 and not w.isascii() for w in part.keys() & heading
                        ):
                            score *= 1.9
                    elif matches and not named_method.intersection(matches):
                        score *= 0.62
                if (
                    not conversion
                    and len(request) >= 4
                    and (title.startswith(request) or request.startswith(title) and len(title) >= 4)
                ):
                    score *= 1.65
                # Repeated equations help locate the right worked example,
                # but only when the subquestion itself has textual support.
                if len(common) >= 2 and any(len(eq) > 3 for eq in common):
                    score *= 1 + 0.55 * min(4, len(common))
                if _trace_table(page, request):
                    score *= 1.65
                    if "属性" in request and "属性栈" in page["text"]:
                        score *= 1.7
                if key[0] == d["id"]:
                    score *= operation_bonus(page, original, head, matches)
                if results and len(matches) == 1 and len(matches[0]) == 2 and not matches[0].isascii():
                    # A generic two-character suffix ("优化" in "窥孔优化")
                    # need not relate to the previous question's subject.
                    if (
                        len(part) == 1
                        and len(title) > 2
                        and not (clauses and matches[0] in title and re.match("画出|构造|绘制|计算", request))
                        and not any(w in compact(page["text"] + page["section"]) for w in used if len(w) >= 3)
                    ):
                        continue
                choices.append((score, key, matches))
            if not choices:
                return
            score, (did, i, n), matches = max(choices, key=lambda row: row[0])
            if (
                score < 7
                or (did != d["id"] and d["kind"] == "lecture" and score < 15)
                or len(matches) == 1
                and len(matches[0]) <= 2
                and matches[0] not in strong[did, i, n]
            ):
                return
            item = dict(deck=did, guide=i, n=n, match=[vocabulary[w] for w in matches[:3]])
            page, common = examples[did, i, n]
            if _trace_table(page, compact(original)):
                item["trace"] = True
            if (
                d["kind"] == "lecture"
                and did != d["id"]
                and len(matches) == 1
                and matches[0] not in _tokens(page["title"] + " " + page["section"])
            ):
                item["background"] = True
            if len(common) >= 2 and any(len(eq) > 3 for eq in common):
                item["shared"] = sorted(common, key=lambda s: -len(s))[:3]
            if index:
                item["part"] = index
            results.append(item)
            del scores[did, i, n]
            used.update(matches[:3])

        def follow_up(original, idx):
            """'Show the process' inherits the preceding named method, not unrelated prose."""
            if not results or results[-1].get("part") != idx - 1:
                return
            previous = results[-1]
            method = next((w for w in previous["match"] if len(w) >= 3 and re.search(r"[A-Za-z]", w)), None)
            if not method:
                return
            # For an elliptical "write the optimized code", require the
            # preceding method, the operation AND the exercise's subject.
            if re.search(r"优化后|改写后|转换后", original):
                verb = re.search(r"优化|改写|转换", original)[0]
                choices = []
                for key in scores:
                    page = examples[key][0]
                    heading = _tokens(page["title"] + " " + page["section"])
                    if not {compact(method), verb} <= heading:
                        continue
                    if not (clauses and key[0] == d["id"]) and not any(
                        len(w) >= 3 and not w.isascii() for w in prompt.keys() & heading
                    ):
                        continue
                    choices.append(("例" in page["title"], key))
                if choices:
                    key = max(choices, key=lambda row: row[0])[1]
                    results.append(
                        dict(
                            deck=key[0],
                            guide=key[1],
                            n=key[2],
                            match=[method, verb],
                            part=idx,
                            inherited=True,
                        )
                    )
                    scores.pop(key)
                return
            if not re.search("分析过程|计算过程|求解过程|运行步骤|运行过程|执行过程", original):
                return
            verb = re.search(r"分析|计算|求解|运行|执行", original)[0]
            for key in scores:
                page = examples[key][0]
                if (
                    key[0] != previous["deck"]
                    or key[2] <= previous["n"]
                    or compact(method) not in compact(page["section"] + " " + page["title"])
                ):
                    continue
                if re.search(r"(?:例|示例|演示).{0,12}" + verb, page["text"][:90]):
                    results.append(
                        dict(deck=key[0], guide=key[1], n=key[2], match=[method], part=idx, inherited=True)
                    )
                    scores.pop(key)
                    return

        def another_name(original, idx):
            # Do not treat simplification and minimization as synonyms in
            # general. This equivalence is specific to finite automata.
            if "最小化" not in original or not re.search(r"自动机|(?<![a-z])[nd]fa(?![a-z])", text, re.I):
                return
            choices = []
            for key, page in self.anchors.items():
                if any(key[0] == x["deck"] and key[2] == x["n"] for x in results):
                    continue
                heading = compact(page["title"] + " " + page["section"])
                if "化简" in heading and re.search(r"(?<![a-z])dfa(?![a-z])|确定有限自动机", heading):
                    score = (
                        "化简" in page["title"],
                        key[0] == d["id"],
                        "算法" in page["text"] + page.get("ocr", ""),
                    )
                    choices.append((score, key))
            if choices:
                key = max(choices, key=lambda row: row[0])[1]
                results.append(
                    dict(deck=key[0], guide=key[1], n=key[2], match=["化简"], part=idx, also="最小化")
                )
                scores.pop(key, None)

        def add_readings(readings, idx=0):
            for (did, guide, n), terms, cue in readings:
                if any(r["deck"] == did and r["n"] == n for r in results):
                    continue
                item = dict(deck=did, guide=guide, n=n, match=terms, cue=cue)
                if idx:
                    item["part"] = idx
                results.append(item)
                scores.pop((did, guide, n), None)
                used.update(compact(w) for w in terms)

        unresolved = []
        for idx, part in enumerate(parts, 1):
            before = len(results)
            original = items[idx - 1]
            elliptical = bool(
                re.match(r"^\s*(?:(?:请|再)?(?:给出|写出|列出))?\s*(?:优化后|改写后|转换后)", original)
            )
            add_readings(translation_examples(local_anchors, head, original), idx)
            if elliptical and before == len(results):
                follow_up(original, idx)
            if before == len(results):
                best(part, original, idx)
            if before == len(results) and not elliptical:
                follow_up(original, idx)
            if before == len(results):
                another_name(original, idx)
            add_readings(further_readings(local_anchors, head, original), idx)
            if (
                not clauses
                and original.strip()
                and not any(not x.get("background") for x in results[before:])
            ):
                unresolved.append(idx)
        if not results:
            if not items:
                add_readings(translation_examples(local_anchors, head, text))
            if not results:
                best(vocabulary, text)
        if clauses:
            for item in results:
                item.pop("part", None)
        return results, unresolved
