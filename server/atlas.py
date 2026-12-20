"""Classify pages and assemble contiguous teaching segments without model calls.

'In a guide range', 'has a targeted note' and 'readable' are separate facts.
Never drop a page for lack of text or coalesce a sequence of visual states.
"""

from collections import Counter, defaultdict
from dataclasses import dataclass
import re

from .atlas_links import assessments, course_code, is_lecture
from .atlas_plan import ACTIONS, match_examples, plan
from .content import MATERIALS
from .indexer import compact
from .priorities import first_look
from .render import normalize
from . import action_check, claim_check, diagrams, flow, lr_items, table_rules

VERSION = 38
ROLES = {
    "concept": "概念",
    "method": "算法",
    "reason": "公式推导",
    "example": "例题",
    "step": "演示步骤",
    "diagram": "图表",
    "code": "代码",
    "analogy": "教学类比",
    "task": "作业实验",
    "exam": "题型",
    "recap": "小结",
    "aside": "拓展",
    "outline": "目录",
    "cover": "过渡",
    "admin": "教务",
    "unknown": "待识别",
}
PRIORITY = {"key": "重点", "normal": "基础", "extra": "拓展", "meta": "非教学"}
SKIP = {"admin", "cover", "outline"}
STANDALONE = SKIP | {"task", "aside", "recap", "exam"}
ISSUES = {
    "unlinked": "精讲范围外",
    "scan": "图片正文待核",
    "notation": "公式或代码待核",
    "unclear": "缺少文字线索",
    "fragment": "上下文不明",
    "marked": "个人待查",
    "thin": "片段缺少讲解锚点",
    "layers": "叠层内容待核",
    "dense": "复杂图表或长演示待核",
    "reorder": "高亮层字序待核",
    "constraint": "优先函数与关系表不符",
    "connections": "原图箭头与表中关系不符",
    "flow": "数据流复算与原稿不同",
    "move": "项目移点与原标记不符",
    "contrast": "限定词与其他页的定义待对照",
    "variant": "原稿中的写法不一致",
    "version": "不同版本的语法需分开核对",
}
CONTACT = re.compile(
    r"群聊|加群|班级群|微信群|答疑群|QQ群|群号|课程群|二维码|联系方式|联系电话|授课教师|邮箱|手机号|[^\s@]+@[a-z0-9.-]+\.[a-z]+|(?<!\d)1[3-9]\d{9}(?!\d)",
    re.I,
)
ADMIN = re.compile(
    r"^(?:课程(?:基本信息|资源|信息|安排|考核|评分|群|要求|须知)|教学(?:安排|进度)|评分标准|考核方式|群聊|联系方式|课程大纲|office hours|join our class|course policies)",
    re.I,
)
COVER = re.compile(
    r"^(?:第[一二三四五六七八九十百\d\s]+[章篇讲]|chapter\s*\d+|lecture\s*\d+|谢谢|致谢|本章结束|the\s*end|thank\s*you)",
    re.I,
)
ENDING = re.compile(r"^(?:谢谢|致谢|本章结束|the\s*end|thank\s*you)", re.I)
RECAP = re.compile(
    r"((?:本[章节]|第.{1,6}章)?(?:内容)?[小总]结|本章回顾|知识回顾|summary|key takeaways|recap)", re.I
)
ALGO = re.compile(
    r"算法\s*[\d一二三四五六七八九十][.．\d]|算法\s*[&．.]\s*\d+|(?:算法|伪代码|algorithm|pseudocode)\s*[:：]|\balgorithm\s+\d",
    re.I,
)
PSEUDO = re.compile(r"for\s*each|do\s+while|while\s*\(|end\s*(?:for|while|if)|←|repeat\b|until\b", re.I)
EXAMPLE = re.compile(
    r"(?:[【\[(](?:续例|例|解)|示例|例题|举例|^例(?:\d|[:：.、 ])|^例子|^解[:：]|^\b(?:worked example|example|solution)\b)",
    re.I | re.M,
)
NUMBERED = re.compile(
    r"(?:【例|〖例|\[例|(?:^|\n)\s*例|示例|例题|(?:^|\n)\s*(?:worked )?example)[^\S\r\n]*"
    r"(\d+(?:[.．-]\d+)*|[一二三四五六七八九十]+)",
    re.I,
)
PROOF = re.compile(r"证明[：:]|推导过程|推导如下|证[：:]|^定理|^(?:derivation|proof|theorem)\b", re.I | re.M)
ANALOGY = re.compile(
    r"打个比方|类比(?!较)|可以想象|把.+比作|好比|就像|类推到|analogy|"
    r"用.{2,15}(?:找出|模拟|描述|建模).{1,15}(?:方案|现象|场景)|将.{2,18}看作.{1,12}(?:状态|结点|节点)",
    re.I,
)
FAMILIAR = re.compile(r"生活中|自动售货机|交通信号灯|自然语言的翻译|排队买票|过马路")
STORY = re.compile(
    r"趣闻|趣事|题外话|花絮|历史故事|课间休息|冷知识|小故事|bug\s*和\s*debug|fun fact|anecdote", re.I
)
CODE = re.compile(
    r"\b(?:int|float|double|char|struct|static|function|def|class|return|void|while|for)\s+[\w(]|\#include\s*<|;\s*\}",
    re.I,
)
SNIPPET = re.compile(
    r"\b(?:var|float|int|double|void|char|class|def|function|func|procedure|struct|namespace|public|return)(?![a-z])\s*[\w*(]+[;(\[\s{,]"
    r"|\b(?:if|while|for|foreach|switch|case|else|goto)(?![a-z])\s*(?:\(|\w{1,6}\s*[:;]?)"
    r"|(?:^|\n)\s*(?:\(?\d+\)?[ .:、]*)?\.?(?:code|data|stack|mov|push|pop|xor|idiv|fld|cmp|lea|ret|jmp|add|sub)\b"
    r"|\bend;|\b(?:begin|program)\s+|\w{2,}\s*[:=]\s*\w+\s*;|//|#include",
    re.I,
)
PROGRAM = re.compile(
    r"\bse[l1]ect\b.{0,80}\bfrom\b|\b(?:create|alter)\s+table\b|"
    r"\\u[0-9a-fA-F]{4}|\[[A-Za-z]-[A-Za-z]|"
    r"\((?:defun|lambda|define|cond|let)\s*\(|(?:^|\n)[a-z]\w+\(.*?\)\s*:-",
    re.I,
)
TASK = re.compile(
    r"^(?:第.{1,4}次)?(?:课后作业|作业[一二三四五六七八九十\d:：]|实验任务|上机要求|homework|assignment)",
    re.I,
)
JUNK = re.compile(
    r"^(?:第\s*\d+\s*页|page\s*\d+|(?:续|接上页|继续|同上|如图|示例|举例|例题|【例】|解|例|continued)[：:.\s\d]*|\W*\d+\W*|[a-z]\d?)$",
    re.I,
)
SECTION = re.compile(r"^\s*(?:第.{1,6}[节讲]|(?:\d+\.)+\d+(?:\.)?)\s*")
SYMBOLS = re.compile(r"[\u2190-\u22ff\u0370-\u03ff=<>∅ε{}+/∑×*′]")
CLEAN = re.compile(r"(?:[\ufffd□峥丿脒忉]|[亻扌犭氵]|(?:[\u3400-\u9fff][^\u3400-\u9fff\s]{1,2}){3,})")


def flat(text):
    return re.sub(r"\s+", " ", normalize(text)).strip()


def caption(page):
    raw = flat(page["section"])
    if not raw or COVER.match(raw):
        return ""
    name = SECTION.sub("", raw)
    return name if not JUNK.fullmatch(name) else ""


def clean_heading(label):
    label = flat(label)
    if (
        not 2 <= len(label) <= 49
        or JUNK.fullmatch(label)
        or re.match(r"^(?:[\d.()\s]+[,=:(]|\d+[.)]\s+\(|[【(]例|[↑↓=→]|[A-Za-z]\s*[→=])", label)
        or len(SYMBOLS.findall(label)) >= 5
        or label.count(",") >= 3
        or label.endswith(("，", "。", "；", ",", "、"))
    ):
        return ""
    return label


def _chargrams(words):
    return {words[i : i + 3] for i in range(len(words) - 2)}


def overlap(a, b):
    if not a or not b:
        return 0
    if a == b:
        return 100
    if min(len(a), len(b)) < 6:
        return 0
    x, y = _chargrams(a), _chargrams(b)
    return round(200 * len(x & y) / (len(x) + len(y)))


def operation_pattern(native, ocr, title, section):
    """Find procedural structure even without the word 'algorithm' on the slide."""
    text = native + "\n" + ocr
    branches = len(re.findall(r"\bif\b[^\n]{1,90}?then\b", text, re.I))
    if (
        branches >= 2
        and re.search(r"\belse\s+if\b|\bend\b|\bendif\b", text, re.I)
        and re.search(r"[←]|(?<![=<>!])=(?!=)|\breturn\b", text, re.I)
    ):
        return "多分支条件与伪代码结构"
    if (
        re.search(r"(?:^|\n)\s*(?:while|for\s+each)\s*[\u4e00-\u9fff]", native, re.I)
        and re.search(r"[=←][^;；\n]+[;；]", native)
        and re.search(r"(?:^|\n)\s*}", native)
    ):
        return "自然语言条件和循环内赋值"
    if len(re.findall(r"(?:^|\n)\s*\(\d+\)", native)) >= 2 and (
        re.search(r"(?:转|跳转至|回到|重复)(?:到|步骤)?\s*\(\d+\)", native)
        or re.search(r"算法|伪代码", section)
        and re.search(r"若|如果|重复|直到", native)
    ):
        return "编号步骤与条件转移"
    if re.search("求法|求解|构造|计算方法|计算步骤", title) and (
        len(re.findall(r"(?:^|\n)\s*\d+[^\d\n]", native)) >= 2
        and re.search(r"[→∀∈=]", native)
        and re.search("对任意|若|对于|如果|给定|对∀", native)
    ):
        return "分步构造与条件规则"
    return ""


def structured_role(native, ocr, title, layout):
    """Recover roles from repeated structure, even in a slide with no subtitle."""
    # A listing of pairs/tuples is frequently the *output* of the example.
    # An isolated line that looks like code does not take precedence over it.
    if native.count("→") >= 3 and len(re.findall(r"风格[^:\n]{0,12}:", native)) >= 2:
        return "example", "用多种语言的写法对照产生式"
    if ocr and (
        re.search(r"^(?:关键字|类别|指标|项目|参数|跳转条件)\s*\n", ocr)
        and ocr.count("\n") >= 8
        or re.search(r"(?:^|\n)(?:类别|属性|类型|单位|规格)\n", ocr)
        and title.endswith("表")
        or re.search(r"图示|结构图|图表示|流程图|关系图", title)
    ):
        return "diagram", "图中有分类表头或图示标题"
    if (
        len(re.findall(r"(?:^|\n)\s*\(\d+\)\s*\([^)\n]*,", ocr)) >= 3
        and len(re.findall(r"\b(?:mov|push|pop|call|add|sub|jmp)\s+\w+", ocr, re.I)) < 3
    ):
        return "example", "图中按序给出了多组处理结果"
    if layout["paths"] >= 60 and re.search(r"(?mi)^\s*(?:gen|use)\s+(?:killed|kill|def)\s", native):
        return "diagram", "数据流集合对照表"
    if (
        len(re.findall(r"^[0-9]{2,4}\.\s*\(?\s*[^,\n]{1,6},[^,\n]{1,9},", native, re.M)) >= 3
        or layout.get("steps", 0) >= 4
        and "的识别过程" in native
        or re.search("输入串|剩余输入", native)
        and re.search("状态栈|符号栈|分析栈", native)
        and native.count("#") >= 3
        or layout.get("steps", 0) >= 8
        and "action" in native.lower()
        and "goto" in native.lower()
        and re.search(r"\b[rs]\d+", native, re.I)
    ):
        return "example", "有编号的指令序列或分析表推演"
    lines = native.splitlines()
    if (
        layout["paths"] >= 18
        and len(lines) >= 18
        and sum(len(s) <= 4 for s in lines) >= 0.85 * len(lines)
        and max(map(len, lines)) <= 12
    ):
        return "diagram", "大量短标签分布在连线或表格中"
    if (
        re.search(r"(?:^|\n)\s*=\s*\S", native)
        and len(SYMBOLS.findall(native)) >= 6
        or "方程" in title
        and re.search("[∩∪⋂⋃⊆⊇]", native)
    ):
        return "reason", "连续等式或集合关系"
    return None


def printed_role(page, layout, native, ocr, title, section, task, exam):
    t = flat(page["title"])
    intro = flat(native[:100] or ocr[:100])
    first = compact(intro)[:56]
    scan = compact(ocr[:180])
    body = native + "\n" + ocr
    algorithm = (
        ALGO.search(first)
        or ALGO.search(scan)
        or (
            "输入" in first + scan
            and "输出" in first + scan
            and (re.search(r"算法|while|for|return|end", body, re.I) or PSEUDO.search(body))
        )
    )
    example = EXAMPLE.search(native[:190]) or EXAMPLE.search(t)
    if task or TASK.match(intro):
        return "task", "任务清单或作业标题"
    if exam or t in {"题型说明", "考试题型", "试卷结构"}:
        return "exam", "考核要求"
    if ADMIN.match(t) or ADMIN.match(intro) or re.match("^(?:扫码|群聊)", first):
        return "admin", "课程事务或联络信息"
    if (
        re.fullmatch(r"(?:目录|提纲|outline|contents|table of contents)", t, re.I)
        or page["outline"]
        and not (example or algorithm or layout.get("steps", 0) > 3)
    ):
        return "outline", "章节列表"
    if RECAP.search(first[:22]) or RECAP.search(t[:20]):
        return "recap", "小结标题或图片文字"
    front = page["n"] == 1 and layout["contact"] and len(compact(native)) < 48
    if (
        ENDING.match(first)
        or (COVER.match(first) or COVER.match(t))
        and (
            front
            or len(compact(body)) < (54 if page["n"] == 1 else 23)
            and len(native.splitlines()) <= 5
            and not re.search("[:：]", native)
        )
        and not section
        and not example
        and not algorithm
        and not re.search("定义|是指|包括|应当|定理", native)
    ):
        return "cover", "章首页或结束页"
    if algorithm:
        return "method", "算法编号或输入输出结构"
    if ANALOGY.search(native[:320]) or (FAMILIAR.search(native[:180]) and (page["terms"] or section)):
        return "analogy", "具体事物与课程概念同时出现"
    if STORY.search(t + " " + intro):
        return "aside", "背景故事或课外补充"
    if example:
        return "example", "例题、示例或解题标记"
    if re.search(r"算法|伪代码|\balgorithm\b", t, re.I) and not re.search("算法分析|特点|复杂度|比较", t):
        return "method", "标题指向算法"
    if sequence := operation_pattern(native, ocr, t, section):
        return "method", sequence
    if PROOF.search(native[:200]):
        return "reason", "推导或证明标记"
    if structure := structured_role(native, ocr, t, layout):
        return structure
    if page.get("tables") and page.get("connectors", 0) >= 2:
        return "diagram", "有带行列标题的原稿表格及连接线"
    if (
        ocr
        and layout["picture"] >= 6
        and (
            PROGRAM.search(ocr)
            or (
                len(re.findall(r"\b[A-Za-z_]\w{2,}\s*\(", ocr)) >= 2
                and re.search("语言|程序|代码|指令", native[:100])
            )
            or len(SNIPPET.findall(ocr + "\n")) >= 2
            or (
                SNIPPET.search(ocr + "\n")
                and re.search("语句|声明|代码|指令|函数|指针|语言|程序", native[:60])
            )
        )
    ):
        return "code", "图片文字中出现程序结构"
    if len(CODE.findall(native)) >= 2:
        return "code", "程序语句与代码结构"
    if not native and not ocr:
        return (
            ("diagram", "无正文，存在图形或图片")
            if layout["ink"] > 1.5 or layout["picture"] > 4
            else ("unknown", "没有可靠文字或画面")
        )
    if layout["picture"] > 18 and (len(compact(native)) <= 32 or len(ocr) > 50):
        return "diagram", "版面以图片为主"
    if page.get("connectors", 0) >= 2 and len(native.splitlines()) >= 8:
        return "diagram", "原稿含多条指向或连接关系"
    if len(SYMBOLS.findall(native)) >= max(6, len(native) * 0.105):
        return "reason", "公式或推导符号密集"
    if layout["paths"] > 65 and len(compact(native)) < 500:
        return "diagram", "矢量连线或表格密集"
    return "concept", "正文或知识定义"


@dataclass
class PageInfo:
    raw: dict
    result: dict
    heading: str
    section: str
    join: bool
    split: bool


def classify(deck, geometry, edits, marks, annotations, linked_guides, targets):
    tasks = {t["n"] for t in deck["tasks"]}
    guided = {
        n: i
        for i, g in enumerate(deck["guides"], 1)
        if g["kind"] != "extract"
        for n in range(g["start"], g["end"] + 1)
    }
    anchors = {g["anchor"]: i for i, g in enumerate(deck["guides"], 1)}
    prev_text = ""
    pages = []
    # A slide template can itself contain many decorative paths. Require a
    # substantial excess over the deck's quieter pages, not just a raw count.
    baseline = sorted(x["paths"] for x in geometry)[len(geometry) // 4] if geometry else 0
    for p, layout in zip(deck["pages"], geometry, strict=True):
        item_trace = layout.get("itemTrace")
        if item_trace:
            layout = {k: v for k, v in layout.items() if k != "itemTrace"}
        n = p["n"]
        native, ocr = normalize(p["text"]).strip(), normalize(p.get("ocr", "")).strip()
        words = compact(native)
        title = clean_heading(p["title"])
        section = caption(p)
        if section and (not title or compact(SECTION.sub("", title)) == compact(section)):
            title = section
        task = marks.get(str(n), {}).get("kind")
        is_task = task in {"lab", "homework"} if task else n in tasks
        role, reason = printed_role(p, layout, native, ocr, title, section, is_task, deck["code"] == "exam")
        if task == "skip" and role == "task":
            role, reason = "example", "已取消本页任务标记"
        private = bool(
            layout["contact"]
            or CONTACT.search(native + "\n" + ocr)
            or role in {"admin", "cover", "task"}
            or n in tasks
            or deck["sourceCode"]
        )
        why = [reason]
        issues = []
        auto_role = role
        visual = annotations.get(n)
        if visual:
            role, title = visual["role"], visual["title"]
            why.append("已对照原稿核读")
        edit = edits.get(n, {})
        if edit.get("role"):
            role = edit["role"]
        if edit.get("title"):
            title = edit["title"]
        private |= role == "admin"
        guide = guided.get(n, 0)
        similar = overlap(prev_text, words)
        prev_text = words
        if n > 1 and similar >= 72 and layout["change"] >= 1:
            why.append("文字相近，画面有变化")
        linked = guide in linked_guides
        if layout.get("steps"):
            why.append(f"原稿有 {layout['steps']} 组分步变化")
        if formulas := p.get("formulas"):
            if any(compact(s) not in words for s in formulas):
                why.append("PPTX 公式与导出文字不完全一致，可对照原稿公式")
        if layout.get("overprint", 0) >= 10:
            why.append("文字位置重叠，静态图可能省略过程")
        if layout.get("swaps"):
            why.append("同一位置的异色文字改变了字符顺序，请对照前后步骤")
        elif layout.get("overlays"):
            why.append("同一位置的异色文字有变化，可能是逐步更新")
        if layout.get("inline") and not ocr:
            why.append("正文内有独立小图，未识别出图中文字")
        if targets.get(n):
            why.append("题型或任务的学习落点")
        violations = table_rules.failures_on(p)
        diagram = p.get("diagram") or {}
        edges = diagram.get("edges", ())
        wrong = table_rules.wrong_edges(p)
        proof = table_rules.graph_check(p)
        if proof:
            why.append(
                f"按同页关系表验算，图中缺 {len(proof['missing'])} 条边，另有 {len(proof['extra'])} 条不符"
                if wrong
                else "原生连线与同页优先关系表逐一符合"
            )
        disputed = {
            t["table"]
            for check in p.get("precedence", ())
            for t in check["functions"]
            if t["n"] == n and t["failures"]
        }
        if p.get("precedence"):
            why.append(
                "已按终结符名称对齐并复算优先关系"
                if not violations
                else f"按终结符对齐后，{len(violations)} 格优先关系不符"
            )
        elif linked and role not in SKIP:
            why.append("有作业或实验关联")
        # A long build on a dense slide usually encodes a worked derivation.
        # A short decorative animation alone is not a reason to promote it.
        diagram_trace = layout.get("steps", 0) >= 15 and layout["paths"] >= max(30, baseline + 22)
        demonstration = (layout.get("steps", 0) >= 10 and layout.get("overprint", 0) >= 10) or diagram_trace
        if demonstration and role not in STANDALONE:
            why.append(
                "多步图形推演" if diagram_trace and layout.get("overprint", 0) < 10 else "多步叠层推演"
            )
        rank = (
            "meta"
            if role in SKIP
            else "extra"
            if role == "aside"
            else "key"
            if (
                targets.get(n)
                or role in {"method", "recap", "exam", "task"}
                or demonstration
                or violations
                or wrong
                or layout.get("swaps")
                or n in anchors
                and guide
                or (linked and role in {"example", "reason", "code"})
                or re.search("必考|重点掌握|重要定理", native)
            )
            else "normal"
        )
        risk = (
            layout.get("inline")
            and not ocr
            or len(words) <= 24
            and (layout["picture"] >= 12 or not words or len(ocr) > 50 or layout["paths"] >= 35)
            or layout["picture"] >= 22
            and len(words) < 62
            or layout["picture"] >= 18
            and len(ocr) > 30
            and role in {"method", "code", "reason", "diagram"}
            or (
                len(ocr) > 60
                and len(words) < 85
                and (role in {"method", "code", "reason"} or CLEAN.search(ocr))
            )
        )
        if role not in SKIP and role != "aside" and not visual:
            if role == "unknown" or (not words and not ocr):
                issues.append("unclear")
            elif risk:
                if role in {"method", "code", "reason"} or (
                    ocr and (CLEAN.search(ocr) or len(SYMBOLS.findall(ocr)) > 5)
                ):
                    issues.append("notation")
                else:
                    issues.append("scan")
            if (
                not title
                and not section
                and not p["terms"]
                and not p["outline"]
                and "unclear" not in issues
                and not risk
                and role == "concept"
            ):
                issues.append("fragment")
            if layout.get("overprint", 0) >= 10:
                issues.append("layers")
            elif diagram_trace or layout["paths"] >= max(120, baseline + 80) or layout.get("steps", 0) >= 28:
                issues.append("dense")
            if layout.get("swaps"):
                issues.append("reorder")
            if violations:
                issues.append("constraint")
            if wrong:
                issues.append("connections")
        if not words and role not in SKIP:
            why.append("正文只能看图" if not ocr else "只有图片识字结果")
        if edit:
            why.append("个人校正")
        info = dict(
            n=n,
            role=role,
            originalRole=auto_role,
            priority=edit.get("priority") or rank,
            guide=guide,
            targets=targets.get(n, []),
            anchor=anchors.get(n, 0),
            protected=private,
            why=why,
            issues=issues,
            metrics=dict(
                **layout,
                native=len(words),
                ocr=len(compact(ocr)),
                similar=similar,
                formulas=len(p.get("formulas", ())),
                connectors=p.get("connectors", 0),
                arrows=len(edges),
                inconsistentArrows=wrong,
                tables=len(p.get("tables", ())),
                tableAnswers=sum(bool(c) for t in p.get("tables", ()) for row in t[1:] for c in row[1:]),
                drillCells=sum(
                    bool(c)
                    for i, t in enumerate(p.get("tables", ()), 1)
                    if i not in disputed
                    for row in t[1:]
                    for c in row[1:]
                ),
                tableChecks=len(p.get("precedence", ())),
                ruleViolations=len(violations),
            ),
            checked=bool(visual),
            edit=edit or None,
            label=title,
            note=(visual or {}).get("note", ""),
        )
        if visual and visual.get("references"):
            info["references"] = visual["references"]
        if item_trace and not private and role not in STANDALONE:
            info["itemTrace"] = item_trace
            why.append(lr_items.describe(item_trace))
            if lr_items.differences(item_trace):
                if not visual:
                    issues.append("move")
                if not edit.get("priority"):
                    info["priority"] = "key"
        if edges and not private:
            by_step = {e["step"] for e in edges if e.get("step")}
            if by_step:
                info["arrowSteps"] = {
                    str(i): (table_rules.graph_reason(p, i) or diagrams.describe(diagram, i))[:480]
                    for i in sorted(by_step)
                }
        if role in SKIP and not edit.get("title") and private:
            info["label"] = "课程事务" if role == "admin" else "章节首页或结束页"
        pages.append(
            PageInfo(p, info, title, section, edit.get("join") == "previous", edit.get("join") == "start")
        )
    _recover_context(pages)
    public = [x.raw for x in pages if not x.result["protected"] and x.result["role"] not in STANDALONE]
    previous = None
    for raw in public:
        row = pages[raw["n"] - 1].result
        if not row["checked"] and (change := claim_check.version_change(raw)):
            row["versionScope"] = change
            row["why"].append(
                f"同一处比较了 {change['before']} 和 {change['after']} 的语法，不能当作通用写法"
            )
            row["issues"].append("version")
            if not (row["edit"] or {}).get("priority"):
                row["priority"] = "key"
        trace = flow.analyze(raw, previous)
        previous = raw
        if not trace:
            continue
        row["flow"] = trace
        why = row["why"]
        why.append(f"按 P{trace['origin']} 四元式复算{trace['checks'][0]['name']}")
        if not row["checked"] and not row["edit"]:
            it = trace["checks"][0].get("iteration")
            row["label"] = trace["checks"][0]["name"] + (f" · 第 {it} 轮" if it else " · 复算")
        if diff := flow.mismatches(trace):
            row["avoidTables"] = sorted({r["table"] for r in diff if r["table"]})
            row["metrics"]["drillCells"] -= sum(
                bool(c) for i in row["avoidTables"] for r in raw["tables"][i - 1][1:] for c in r[1:]
            )
            why.append(f"有 {len(diff)} 处集合与复算结果不符")
            if not row["checked"]:
                row["issues"].append("flow")
            if not (row["edit"] or {}).get("priority"):
                row["priority"] = "key"
    conflicts = claim_check.compare((p["n"], p["text"]) for p in public)
    variants = claim_check.symbols(public) | action_check.compare(public)
    for n, (kind, comparisons) in variants.items():
        if n not in conflicts:
            pages[n - 1].result["variant"] = kind
            conflicts[n] = comparisons
    for n, comparisons in conflicts.items():
        row = pages[n - 1].result
        row["contrasts"] = comparisons
        row["why"].append(
            row["variant"] + "有不同写法" if row.get("variant") else "限制性表述与其他页有不同说法"
        )
        if not row["checked"]:
            row["issues"].append("variant" if row.get("variant") else "contrast")
        if not (row.get("edit") or {}).get("priority"):
            row["priority"] = "key"
    return pages


def _formula_continuation(pages, i):
    """A worked example may reuse a stale header just before an outline.

    Require a return to an actual previous heading *and* at least three
    long, distinct equations lifted from the immediate setup. Do not count
    formulas that also occurred under the old heading.
    """
    prev, cur = pages[i - 1], pages[i]
    if (
        not cur.section
        or cur.result["guide"] != prev.result["guide"]
        or prev.result["edit"]
        or cur.result["protected"]
        or prev.result["protected"]
        or not cur.result["metrics"].get("steps")
        or (i + 1 < len(pages) and pages[i + 1].result["role"] not in SKIP)
    ):
        return 0

    def number(x):
        m = re.match(r"^(\d+(?:\.\d+)+)", flat(x.raw["section"]))
        return tuple(map(int, m[1].split("."))) if m else ()

    old, new = number(cur), number(prev)
    if not old or not new or old[0] != new[0] or old >= new:
        return 0

    def equations(x):
        return {
            value
            for line in x.raw.get("formulas", ())
            if len(value := compact(line)) >= 12 and re.search(r"[=→⇒]", value)
        }

    shared = equations(prev) & equations(cur)
    if len(shared) < 3:
        return 0
    prior = [x for x in pages[: i - 1] if x.section == cur.section and not x.result["protected"]]
    for x in prior:
        shared -= equations(x)
    return len(shared) if prior and len(shared) >= 3 else 0


def _recover_context(pages):
    """Restore a copied running header only with independent supporting evidence."""
    for i, x in enumerate(pages):
        if not i or x.result["role"] in STANDALONE or x.result["edit"]:
            continue
        left = pages[i - 1]
        if not left.section or x.section == left.section or left.result["role"] in STANDALONE:
            continue
        if shared := _formula_continuation(pages, i):
            x.section = left.section
            x.result["restoredSection"] = left.section
            x.result["why"].append(f"页眉回退，按上页沿用的 {shared} 条公式还原主题")
            if not x.result["checked"]:
                x.heading = x.result["label"] = left.section
            continue
        j = i
        while j < len(pages) and pages[j].section == x.section and j - i < 3:
            j += 1
        if j >= len(pages) or pages[j].section != left.section or pages[j].result["role"] in STANDALONE:
            continue
        run = pages[i:j]
        if any(
            y.result["role"] in STANDALONE or y.result["guide"] != left.result["guide"] or y.result["edit"]
            for y in run
        ):
            continue
        # A genuine new title printed as a whole line is stronger than
        # neighbouring headers, even when the next slide returns to the old topic.
        if any(
            y.section
            and any(
                compact(SECTION.sub("", line)) == compact(y.section)
                for line in y.raw["text"].splitlines()[:2]
            )
            for y in run
        ):
            continue
        if not all(
            not clean_heading(y.raw["title"])
            or compact(left.section) in compact(y.raw["text"])
            or flat(y.raw["section"]) == flat(y.raw["title"])
            or not y.result["metrics"]["native"]
            for y in run
        ):
            continue
        for y in run:
            y.section = left.section
            y.result["restoredSection"] = left.section
            y.result["why"].append("按前后页和正文还原主题")
            if not y.result["checked"]:
                y.heading = left.section
                y.result["label"] = left.section


def together(prev, cur):
    """Use boundaries first; visual resemblance alone must not erase a new topic."""
    a, b = prev.result, cur.result
    if cur.join:
        return True
    if cur.split or a["role"] in STANDALONE or b["role"] in STANDALONE:
        return False
    same_section = bool(prev.section and prev.section == cur.section)
    if prev.section and cur.section and not same_section:
        return False
    same_head = bool(prev.heading and prev.heading == cur.heading)
    same_text = b["metrics"]["similar"] >= 56 and min(a["metrics"]["native"], b["metrics"]["native"]) >= 24
    if same_text:
        return True
    if same_section:
        return not (a["guide"] and b["guide"] and a["guide"] != b["guide"])
    if same_head and not JUNK.fullmatch(cur.heading):
        return True
    if b["guide"] and b["guide"] == a["guide"]:
        return True
    if cur.section and not prev.section and prev.result["role"] == "unknown":
        return False
    carried = bool(
        re.match(
            r"^(?:继续|接上页|[【〖\[]?(?:续例|解)[：:】〗\]]|续[（(]|continued|solution\b|step\s*\d)",
            cur.raw["text"],
            re.I,
        )
    )
    if carried:
        return True
    if b["metrics"]["heading"] > 1.18 and cur.heading and cur.heading != prev.heading:
        return False
    shared = set(prev.raw["terms"]) & set(cur.raw["terms"])
    weak = not cur.heading or (
        not cur.section
        and b["metrics"]["heading"] <= 1.10
        and (
            b["metrics"]["picture"] > 18
            or b["metrics"]["paths"] > 35
            or b["role"] in {"example", "code", "reason", "step"}
        )
    )
    return (
        weak
        and (
            bool(shared) or b["metrics"]["native"] < 30 or b["role"] in {"diagram", "reason", "code", "step"}
        )
    ) or (bool(shared) and b["metrics"]["similar"] >= 30)


def _example_no(page):
    found = NUMBERED.search(normalize(page.raw["title"] + "\n" + page.raw["text"][:105]))
    return found[1] if found else ""


def _method_step(prev, cur):
    if not cur.heading or cur.heading != prev.heading or prev.result["originalRole"] != "method":
        return False

    # Numbered procedures often share a heading. Several slides can explain
    # the same step; a new step 1 or a separate "Algorithm 2" is not a continuation.
    def number(page):
        m = re.search(r"^(?:步骤\s*|step\s*)?(\d{1,2})[、.．]\s*\D", page.raw["text"][:115], re.I | re.M)
        return int(m[1]) if m else 0

    a, b = number(prev), number(cur)
    return a > 0 and b > 1 and b in {a, a + 1}


def _groups(pages):
    groups = []
    current = ""
    for page in pages:
        number = _example_no(page)
        # The same slide heading is reused across different numbered examples.
        # Remember the id across an answer page or an unnumbered visual.
        fresh = number and number != current and not page.join
        if not groups or fresh or not together(groups[-1][-1], page):
            groups.append([])
            current = ""
        if number:
            current = number
        groups[-1].append(page)
    return groups


def group_title(group, deck):
    first = group[0]
    row = first.result
    if (row["edit"] or {}).get("title"):
        return first.heading
    if row["role"] == "exam" and row["anchor"]:
        return deck["guides"][row["anchor"] - 1]["title"]
    if row["role"] == "outline":
        return "章节目录"
    if row["role"] == "admin":
        return "课程信息"
    if row["role"] == "cover":
        return deck["title"] if row["n"] == 1 else "章节过渡"
    if row["role"] == "recap":
        if row["checked"] or RECAP.search(first.heading):
            return first.heading
        intro = clean_heading(first.raw["text"].splitlines()[0]) if first.raw["text"] else ""
        return intro if RECAP.search(intro) else deck["title"] + " · 小结"
    if (
        row["role"] in {"task", "aside", "analogy"} or (len(group) == 1 and row["checked"])
    ) and first.heading:
        return first.heading
    if example := _example_no(first):
        if first.heading and (row["checked"] or NUMBERED.search(first.heading)):
            return first.heading
        return (first.section or first.heading or deck["title"]) + " · 例 " + example
    headings = [x.heading for x in group if x.heading]
    labels = [x.section for x in group if x.section]
    if labels:
        return labels[0]
    if headings:
        return headings[0]
    if not row["protected"]:
        function = re.match(
            r"^\s*(?:(?:static|public|private|inline)\s+)*(?:void|int|bool|float|double|def|function|fn)"
            r"\s+([a-zA-Z_]\w{0,47})\s*\([^)\n]*\)\s*(?:\{|:|->|$)",
            first.raw["text"][:280],
            re.M,
        )
        if function:
            return function[1] + " 函数"
    tags = Counter(t for x in group for t in x.raw["terms"])
    return "、".join(t for t, _ in tags.most_common(2)) or "第 " + str(row["n"]) + " 页 · 待命名"


def segment_deck(d, pages, cards, tasks):
    parts = []
    has_guides = any(g["kind"] != "extract" for g in d["guides"])
    # A page in a chapter range may be an outline, exercise or story. Do not
    # attach an unrelated recall card to it. Explicit joins take precedence.
    starts = {c["start"] for c in cards}
    for x in pages:
        row = x.result
        n = row["n"]
        row["cards"] = (
            [k for k, c in enumerate(cards) if c["start"] <= n <= c["end"]]
            if row["role"] not in STANDALONE
            else []
        )
        if n in starts:
            x.split = True
    for group in _groups(pages):
        start, end = group[0].raw["n"], group[-1].raw["n"]
        name = group_title(group, d)
        anchors = [x.result["anchor"] for x in group if x.result["anchor"]]
        guide_ids = list(dict.fromkeys([x.result["guide"] for x in group if x.result["guide"]] + anchors))
        related = list(dict.fromkeys(k for x in group for k in x.result["cards"]))
        for k in related:
            guide = cards[k]["guide"]
            if guide and guide not in guide_ids:
                guide_ids.append(guide)
        refs = list(
            dict.fromkeys(
                [key for x in group for key in x.result["targets"]]
                + [key for i in guide_ids for key in tasks.get(i, [])]
            )
        )
        topics = Counter(term for x in group for term in x.raw["terms"])
        topic_names = sorted(topics, key=lambda t: (t not in name, -topics[t]))
        for i, x in enumerate(group):
            row = x.result
            row["segment"] = start
            row["lead"] = not i
            if (
                i
                and row["role"] == "method"
                and not row["edit"]
                and not row["checked"]
                and _method_step(group[i - 1], x)
            ):
                row["role"] = "step"
                row["why"].append("同一算法的连续编号步骤")
            if (
                i
                and row["role"] not in STANDALONE
                and not row["edit"]
                and not row["checked"]
                and row["role"] not in {"method", "step"}
            ):
                if (row["metrics"]["similar"] >= 70 and row["metrics"]["native"] >= 20) or (
                    not x.heading
                    and row["metrics"]["heading"] <= 1.12
                    and row["role"] not in {"example", "unknown"}
                ):
                    row["role"] = "step"
                    row["why"].append("延续本片段的推演")
            if not row["label"] or (row["role"] == "step" and not x.section):
                row["label"] = name
            if len(group) > 1 and ("fragment" in row["issues"]):
                row["issues"].remove("fragment")
                row["why"].append("前后页给出主题")
            if has_guides and not row["guide"] and not row["cards"] and row["role"] not in STANDALONE:
                row["issues"].append("unlinked")
            elif (
                has_guides
                and not related
                and not anchors
                and not i
                and row["guide"]
                and row["role"] not in STANDALONE
            ):
                row["issues"].append("thin")
            if row["role"] in SKIP:
                row["coverage"] = "meta"
            elif row["role"] in {"aside", "recap", "task"}:
                row["coverage"] = "context"
            elif row["cards"]:
                row["coverage"] = "note"
            elif row["guide"]:
                row["coverage"] = "guide"
            else:
                row["coverage"] = "source"
            if row["edit"]:
                state = row["edit"].get("state")
                if state == "checked":
                    row["issues"] = []
                elif state == "pending":
                    row["issues"].append("marked")
            row["confidence"] = (
                "low"
                if any(
                    s in row["issues"]
                    for s in (
                        "fragment",
                        "unclear",
                        "notation",
                        "layers",
                        "reorder",
                        "constraint",
                        "connections",
                        "flow",
                        "version",
                        "move",
                        "contrast",
                        "variant",
                    )
                )
                else "medium"
                if row["issues"] or not (x.section or x.heading) and not row["checked"] and not row["edit"]
                else "high"
            )
            if row["issues"]:
                # Rank by instructional value × uncertainty, never discard low scores.
                value = {"key": 4, "normal": 2, "extra": 1, "meta": 1}[row["priority"]]
                risk = 3 if row["confidence"] == "low" else 2 if "unlinked" in row["issues"] else 1
                row["rank"] = 100 if "marked" in row["issues"] else value * risk
            else:
                row["rank"] = 0
        lead = max(
            group,
            key=lambda x: (
                x.result["role"] == "method",
                x.result["priority"] == "key",
                bool(x.result["targets"]),
                bool(x.result["anchor"]),
                len(x.raw["terms"]),
                len(x.raw["text"]),
            ),
        )
        parts.append(
            dict(
                start=start,
                end=end,
                title=name,
                anchor=lead.raw["n"],
                guides=guide_ids,
                cards=related,
                terms=topic_names,
                links=refs,
                priority="key"
                if any(x.result["priority"] == "key" for x in group)
                else group[0].result["priority"],
                pending=sum(bool(x.result["issues"]) for x in group),
            )
        )
    repeated = Counter(s["title"] for s in parts)
    for s in parts:
        p = pages[s["start"] - 1].result
        if not p["edit"] and repeated[s["title"]] > 1 and len(s["cards"]) == 1:
            card = cards[s["cards"][0]]
            if s["start"] == card["start"]:
                s["title"] = card["title"]
                continue
        if (
            p["role"] not in STANDALONE
            and not p["edit"]
            and repeated[s["title"]] > 1
            and len(s["guides"]) == 1
        ):
            g = d["guides"][s["guides"][0] - 1]
            if g["kind"] != "extract" and s["start"] <= g["anchor"] <= s["end"]:
                s["title"] = g["title"]
    match_examples(pages)
    return parts


def _rows(filename, length):
    for line in (MATERIALS / filename).read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        fields = [v.strip() for v in line.split("|")]
        if len(fields) != length:
            raise ValueError(f"{filename} 字段不完整：{line[:28]}")
        start, _, end = fields[1].partition("-")
        yield fields[0], int(start), int(end or start), fields[2:]


def course_notes(book):
    """Human notes are overlays for the original source IDs, never templates for other courses."""
    annotated = defaultdict(dict)
    supplements = defaultdict(list)
    if book["id"] != "compiler":
        return annotated, supplements
    for code, start, end, (role, title, note) in _rows("compiler-visual.tsv", 5):
        if role not in ROLES:
            raise ValueError(f"无效的页面类型：{role}")
        for n in range(start, end + 1):
            if n in annotated[code]:
                raise ValueError(f"核图记录重复：{code}/{n}")
            annotated[code][n] = dict(role=role, title=title, note=note)
    for code, start, end, (title, url) in _rows("compiler-sources.tsv", 4):
        if (
            start != end
            or start not in annotated[code]
            or not title
            or not re.fullmatch(r"https://[a-z0-9.-]+/[^\s]+", url)
        ):
            raise ValueError(f"补充资料链接或页码有误：{code}/{start}")
        annotated[code][start].setdefault("references", []).append(dict(title=title, url=url))
    for code, start, end, (guide, title, body, question, answer) in _rows("compiler-notes.tsv", 7):
        supplements[code].append(
            dict(
                start=start,
                end=end,
                guide=int(guide),
                title=title,
                body=body,
                question=question,
                answer=answer,
            )
        )
    return annotated, supplements


def implicit_terms(book, decks=None):
    """Reference readings for concepts illustrated rather than named in the original lectures."""
    if book["id"] != "compiler":
        return {}
    output = {}
    sources = {(t["deck"], t["page"], t["name"]) for t in book.get("terms", ()) if t["source"] == "course"}
    # The tutor also runs directly against a course snapshot, before the
    # map is opened. Only authored readings for the original decks qualify.
    eligible = decks if decks is not None else (d for d in book["decks"] if is_lecture(d))
    named = {d["code"]: d for d in eligible if course_code(book, d)}
    for code, n, _, (name, place, kind, reason, check, answer) in _rows("compiler-implicit.tsv", 8):
        d = named.get(code)
        if not d or (d["id"], n, name) not in sources:
            continue
        page, _, step = place.partition(":")
        i, j = int(page), int(step or 0)
        if (
            name in output
            or not (1 <= i <= d["count"] and j >= 0)
            or (decks is not None and j > d["pages"][i - 1]["metrics"]["steps"])
        ):
            raise ValueError(f"概念对照位置无效：{name} {place}")
        output[name] = dict(
            deck=d["id"], n=i, step=j, kind=kind, reason=reason, question=check, answer=answer
        )
    return output


def stats(decks):
    pp = [p for d in decks for p in d["pages"]]
    return dict(
        pages=len(pp),
        segments=sum(len(d["segments"]) for d in decks),
        lessons=sum(d["guideCount"] for d in decks),
        cards=sum(len(d["cards"]) for d in decks),
        teaching=sum(s["priority"] != "meta" for d in decks for s in d["segments"]),
        pending=sum(bool(p["issues"]) for p in pp),
        priority=sum(p["priority"] == "key" and bool(p["issues"]) for p in pp),
        replayFirst=sum(p.get("action") in {"replay", "compare"} for p in pp),
        paired=sum(bool(p.get("examplePage")) for p in pp),
        exampleFirst=sum(p.get("action") == "example" for p in pp),
        vision=sum(bool(p.get("batch")) for p in pp),
        batches=max((p.get("batch", 0) for p in pp), default=0),
        roles=dict(Counter(p["role"] for p in pp)),
        coverage=dict(Counter(p["coverage"] for p in pp)),
        nativeEmpty=sum(not p["metrics"]["native"] for p in pp),
        staged=sum(bool(p["metrics"].get("steps")) for p in pp),
        steps=sum(p["metrics"].get("steps", 0) for p in pp),
        overprint=sum(p["metrics"].get("overprint", 0) >= 10 for p in pp),
        cautions=sum(p["note"].startswith("原稿疑点") for p in pp),
        contrastPages=sum(bool(p.get("contrasts")) for p in pp),
        ocr=sum(bool(p["metrics"]["ocr"]) for p in pp),
        mathPages=sum(bool(p["metrics"].get("formulas")) for p in pp),
        formulas=sum(p["metrics"].get("formulas", 0) for p in pp),
        connected=sum(p["metrics"].get("connectors", 0) >= 2 for p in pp),
        arrows=sum(p["metrics"].get("arrows", 0) for p in pp),
        diagramPages=sum(bool(p["metrics"].get("arrows")) for p in pp),
        arrowSteps=sum(len(p.get("arrowSteps", {})) for p in pp),
        itemPages=sum(bool(p.get("itemTrace")) for p in pp),
        itemMoves=sum(len(p["itemTrace"]["moves"]) for p in pp if p.get("itemTrace")),
        itemMarksOff=sum(len(lr_items.differences(p["itemTrace"])) for p in pp if p.get("itemTrace")),
        tablePages=sum(bool(p["metrics"].get("tables")) for p in pp),
        tables=sum(p["metrics"].get("tables", 0) for p in pp),
        tableAnswers=sum(p["metrics"].get("tableAnswers", 0) for p in pp),
        drillCells=sum(p["metrics"].get("drillCells", 0) for p in pp),
        checkedRelations=sum(bool(p["metrics"].get("tableChecks")) for p in pp),
        ruleViolations=sum(p["metrics"].get("ruleViolations", 0) for p in pp),
        reviewed=sum(p["checked"] for p in pp),
        manual=sum(bool(p["edit"]) for p in pp),
        guided=sum(bool(p["guide"]) for p in pp),
    )


def build(book, geometry, *, edits=None, marks=None, annotated=True):
    readings, notes = course_notes(book) if annotated else ({}, {})
    marks = marks or {}
    objectives, links, targets = assessments(book, marks)
    decks = []
    for d in book["decks"]:
        if not is_lecture(d):
            continue
        key = d["id"]
        code = course_code(book, d)
        cards = notes.get(code, [])
        for card in cards:
            if not 1 <= card["start"] <= card["end"] <= d["count"] or not 0 <= card["guide"] <= len(
                d["guides"]
            ):
                raise ValueError(f"补讲引用无效：{code}/{card['start']}")
        pages = classify(
            d,
            geometry[key],
            (edits or {}).get(key, {}),
            marks.get(key, {}),
            readings.get(code, {}),
            links[key],
            targets[key],
        )
        parts = segment_deck(d, pages, cards, links[key])
        decks.append(
            dict(
                id=key,
                code=code,
                title=d["title"],
                guideCount=sum(g["kind"] != "extract" for g in d["guides"]),
                count=d["count"],
                segments=parts,
                pages=[p.result for p in pages],
                cards=cards,
            )
        )
    batches = plan(decks)
    return dict(
        course=book["id"],
        plan=batches,
        actions=ACTIONS,
        decks=decks,
        implicit=implicit_terms(book, decks) if annotated else {},
        objectives=objectives,
        firstLook=first_look(book, decks),
        stats=stats(decks),
        roles=ROLES,
        priorities=PRIORITY,
        issues=ISSUES,
    )
