"""Choose evidence *for* a candidate, independently of how its name was spotted.

This pass only reads native lecture sentences.  Textbook and scan quotations have
their own, stricter provenance. Nothing here uses a course ID, teacher's terms,
a page number, or a model. A mention is useful for finding a page but not a fact
to memorise.
"""

from collections import defaultdict
from functools import lru_cache
import re

from .render import normalize

# Three useful negative examples: an administrative field, an English sentence
# split at 'is', and a title with a question rather than an answer.
_META = re.compile(
    r"^(?:(?:授课|实验|考试|上课|答疑|讨论课|办公|作业|交作业|课程|提交)(?:时间|地点|教师|学时|安排|方式|地址|助教)|"
    r"教师简介|授课人|教学计划|进度安排|联系人|考核方法|办学定位|培养目标|教学团队|"
    r"(?:lecture|lesson|chapter|class|part|unit|appendix|figure|table|eq\.?|slide|page|week|section|example|exercise|assignment|question)\s*[\dIVX]+[a-z]?|"
    r"office hours?|instructor|schedule|research interests?|teaching assistants?|recommended reading|"
    r"(?:course|lecture) (?:staff|overview|outline|schedule|materials|description|information)|e-?mail|fax|grading|"
    r"learning objectives?|last time|today's lecture|prerequisites|copyright|takeaways?|"
    r"lecture notes? (?:on|for) .+|(?:corollaries|theorem|proof|examples?) on page \d+|warm[ -]up|"
    r"(?:chapter|section|part)\s*\d+(?:[.-]\d+)+|(?:alternative|option|case|claim)\s*\d*|"
    r"(?:one|better|another) solution|typical goal|justification|"
    r"目标|动机|基本步骤|改进方法|主要区别|高级话题|一般情况下|迄今|上表|下表|除非|替代方案\s*\d+)$",
    re.I,
)
_CLAUSE = re.compile(
    r"^(?:(?:where|whose|which|whenever|given|thus|assume|suppose|recall|consider|let|note|since|hence|"
    r"such|then|each|every|both|any|some|what|all|many|most|another|these|those|find|show|explain|use|"
    r"choose|derive|define|determine|calculate|compute|specify|see|to|or|and|of|as|e\.g\.?|i\.e\.?)\b|"
    r"(?:a |an |the )?[\w-]+\s+(?:is|are|has|have|can|will|would|may|might|must|does|if|should|was|were)\b)|"
    r"\b(?:that|what|which|where|is|has|are|not|then|than|when|must|have|will|can|above|at|of|from|about|to|in|on|by|for|and|or|the|if|with|as|such|a|an)$",
    re.I,
)
_BROKEN = re.compile(
    r"[\ufffd\x00-\x08\u059c\u0d5d\u1200-\u137f\ue000-\uf8ff]|[\u0681\u0682][\U0001d400-\U0001d7ff]"
)
_FORWARD = re.compile(
    r"^(?:[^。;:]{0,8})?(?:如下(?:所示)?|见下图|问题|思考题|问题描述|示意图|如图.{0,6}|见表.{0,6}|略)[。.]*$|"
    r"^[一二三四五六七八九十两\d]+[种个类](?:格式|形式|写法|例子|问题|步骤|方法|情形|情况|阶段|条件)[。.]?$|"
    r"^(?:what|why|where|how|when|who|which|explain|discuss|suppose|compare|consider|find|given|assume|"
    r"overview|example|motivation|exercise|references?)\b|"
    r"[?？]$|^(?:不同的|相关的|一个)?(?:技术性|重要的)?问题",
    re.I,
)
_FRAGMENT = re.compile(
    r"(?:[,，:：→=≠<≤+]|其中|如下|以下|下述|分别为|如图所示|如下所示|计算如下|称为|主要有|有如下|要求存在[^。;；]{0,6}|"
    r"\b(?:a|an|the|of|between|for|that|when|and|or|are|is|of|to|by|if|with|at|on|every|from|where|as|in|such|into|on the other))$",
    re.I,
)
_EXAMPLE = re.compile(
    r"^(?:[①-⑳]?\s*[【(]*(?:例(?:题|子|如|[：:\d])|举例|示例|作业|思考|给定|例如|假设)|"
    r"examples?\b|for (?:instance|example)\b|e\.g\.)",
    re.I,
)
_COMMENT = re.compile(
    r"只有|暂时|致命|是一个技术性问题|富有[“「]|局限性|非常重要|问题在于|需要解决|在[^，,。]{1,16}(?:节|章|部分)介绍|"
    r"是否|很难|不考虑|较困难|^(?:参见|见图|如图|例如|老板)|"
    r"\b(?:for details|as follows|on page|see (?:also|figure|section|page|chapter))\b",
    re.I,
)
_DISCOURSE = re.compile(
    r"^(?:a|an|the|with|without|about|or|and|of|from|for|as|in|by|on|to|than|not|"
    r"course|appendix|office|basic|part|chapter|inputs?|outputs?|algorithm|instructions?|"
    r"categories|remark|task|option|drawback|weakness|advantages?|notes?|corollary|prerequisites?|problems?|suggested readings?|prerequisite courses?|"
    r"step|example|section|solution|theorem|definitions?|observations?|discussion|other|answers?|"
    r"some|is|are|with|when|why|what|how|who|since|or|assume|thus|because|questions?|overview|concepts?)\s*[\d.]*$|"
    r"^(?:(?:the )?(?:first|last|third|second|fourth) (?:term|part|equality|inequality)|"
    r"(?:choosing|limiting|reducing|applications of|steps to|basics of|introduction to|examples of|categories of|overview of|summary of|"
    r"theorem \d|lemma \d|appendix for|aim of|assum(?:ing|e)|given|goal of|our|recently|an? variant|"
    r"provides?|observes?|stop when|until |since|one (?:way|simple way|method)|measures?|their|"
    r"if|so|then|because|motivation behind|this|here|now|also|is|are|either|another|it|such|how|which)\b)|"
    r"\b(?:we|our|this|these|that|such|above|below|want|represents|since|holds|unless|when|if)\b|"
    r"\b(?:step|case|iteration|example|figure|question|part)\s*\d+\.?$|"
    r"^[a-z]\s*[\[(].*[\])]$|^.+\s+(?:and|or|vs\.?)\s+.$",
    re.I,
)
_SENTENCE_STEM = re.compile(
    r"^(?:an? |the )?(?:(?:important|interesting|natural|simple|crucial|useful|main|basic|key) "
    r"(?:difference|idea|distinction|point|question|observation|problem|example)|"
    r"(?:one|on|another) (?:simple |easy )?way|(?:more|less|smaller|larger|fewer) [a-z]+|"
    r"(?:existing|randomly (?:chosen|picked|selected)|previously|obviously) .+|"
    r'variants?|["“].+)$',
    re.I,
)


def noise_label(name):
    """Do not keep instructions disguised as the left hand side of a definition."""
    if _META.match(name) or re.search(r"的(?:办学定位|培养目标|考核方式|教学内容)$", name):
        return True
    if _BROKEN.search(name) or re.fullmatch(r"\([a-zA-Z]+\)", name) or re.match(r"(?i)^(?:©|www\.)", name):
        return True
    # A short all-caps identifier may spell an ordinary English preposition.
    # Local sense/boundary checks, not a stop list, decide its occurrences.
    if re.fullmatch("[A-Z]{2,5}", name):
        return False
    if re.search(
        r"^[一-龥A-Za-z]{1,7}是[一-龥]|^(?:教学|课程)(?:教材|内容|特点|目标|组织|平台)|^第?[一二三四\d]+次签到|^(?:用法|形式|例|方法|条件|情况|版本|优点|缺点|常用|初始|版本|对.+后)\d*$|^对.+进行|^源于",
        name,
    ):
        return True
    if not re.search("[一-龥]", name) and (
        _DISCOURSE.search(name)
        or _SENTENCE_STEM.match(name)
        or re.search("[∈∫∃∀⇒]", name)
        or len(name.split()) > 8
    ):
        return True
    if re.search(
        r"(?i)^(?:where|what|how|given|recall|e\.g\.?|note|we|if|when|why|the following)\b|\b(?:is|are|that|which)\s+|\(cont(?:inued|d)?[.']?\)$|^(?:[–—•]|[∇∫∂])",
        name,
    ):
        return True
    if re.fullmatch(
        r"(?i)(?:goal|today|this lecture|next time|main idea|course|remark|review|approach|take-home message|conclusion|solution|idea|step|answer|exercise|motivation|intuition|observation|details|notation|figure|comments?|note|given|proof|how about|end|assumption|summary|questions?|q&a|problem|key idea|contd\.?)\s*\d*",
        name,
    ):
        return True
    if name.isascii() and " " in name:
        return bool(_CLAUSE.search(name) or re.search(r"\b[A-Za-z]\d+$", name))
    return False


def math_letters(match):
    """A run of capitals next to a derivative or matrix product is weak evidence.

    Only filter frequency-based nominations. Definitions and named symbols
    can still introduce an acronym which also occurs in an equation.
    """
    line = match.string
    left, right = line[: match.start()].rstrip(), line[match.end() :].lstrip()
    if re.search(r"[∇▽∂∈∉∑∏×±−+α-ωΑ-Ω=]$", left) or re.match(
        r"(?:[∈∉∼∝≤≥∇▽∂±×α-ωΑ-Ω]|/?[+−-]\s*(?:\d|[a-zA-Z]\b)|=\s*[α-ωΑ-Ω∇▽∂(])", right
    ):
        return True
    if re.fullmatch("T[A-Z]", match[0]) and re.search(r"(?:^|[^a-zA-Z])[A-Z]$", left):
        return True  # a flattened transpose followed by a vector: X TX
    return bool(re.search(r"(?:tr|det)\($", left) and re.search(r"[∇▽∂=]", line))


def comparison_caption(name, text, title):
    """A repeated row label in an X vs Y slide often introduces an attribute."""
    if not re.search(r"(?i)\b(?:vs\.?|versus)\s|比较|对比|区别", title):
        return False
    left, colon, right = normalize(text).partition(":")
    if not colon or _flat(name) not in _flat(left) or _flat(name) not in _flat(title):
        return False
    return not re.match(
        r"(?i)^(?:是|指的是|全称|即|定义为|一种|一类|(?:如果|若|当|对任意).+(?:则|满足|称)|"
        r"an? |the |defined as |refers to |[a-z]{3,}ing (?:an? |the ))",
        right.strip(),
    )


def _caption_only(name, body):
    """A colon is common in headings, contrasts and lists of instances.

    Preserve those entries for retrieval, but don't label them as facts or
    mask them for self-tests. Evaluate the *right hand side*, not a leading
    bullet, page number, uppercase typography or frequency.
    """
    body = body.rstrip(" ;")
    if re.search(r"\.{3}$|示例$|^(?:[12]\d{3}年|\d{2}年代)", body):
        return True
    contrast = re.split(r"(?i)\b(?:vs\.?|versus)\s+", body)
    if len(contrast) > 1:
        # Two names alone give no definition. Two fully specified function
        # signatures or equations still describe each alternative.
        return not all(re.search(r"\S\s*[=→↦]\s*\S", side) for side in contrast)
    if re.match(r"^[A-Z][\w -]{1,20}:", body) and re.search(r"\b(?:19|20)\d\d\b", body):
        return True  # Name: product (release year)
    if not re.search("[一-龥]", body):
        # Compact formulae (including inequalities and set builders) follow
        # their own checks; never confuse a list of proper names with prose.
        if re.search(r"[=<>≥≤∈{}⇒→]", body):
            return False
        if re.fullmatch(r"(?:[a-zA-Z_]\w*\s*\([^()]+\)\s*)+[a-zA-Z_]*", body):
            return True
        if re.fullmatch(r"[A-Za-z][\w.+-]*(?:\s*[,/;、]\s*[\w.+-]+)*[.]?", body):
            return True
        if len(body.split(",")) >= 3 and all(
            re.fullmatch(r"\s*[\w.+-]+(?:\s+[\w.+-]+)?\s*", v) for v in body.split(",")
        ):
            return True
        if re.match(r"(?i)^(?:an?|the)\s", body):
            # "A Primal Form" and a description of a particular fitted
            # example don't tell the learner what the label means.
            if (
                len(body.split()) < 4
                or re.fullmatch(r"(?:An?|The)(?: [A-Z][A-Za-z-]+){2,}", body)
                or re.search(r"(?i)\b(?:trained|tested|evaluated) (?:by|on|with)\b", body)
            ):
                return True
        return bool(re.search(r"(?i)\b(?:becomes?|remains?) (?:difficult|hard|impossible|unclear)\b", body))

    if re.fullmatch(r"[A-Z]{2,}", name) and (other := re.match(r"([A-Z]{2,})\s*[一-龥]", body)):
        if name != other[1] and not re.search(r"简称|称为|是指|全称", body):
            return True
    if re.match(r"^(?:是|指|由|即|为|将|把|在|若|当|对|用|以|凡|负责|设|表示|给定|定义|一个|一种)", body):
        return False
    if re.search(r"[、,]", body) and not re.search(
        r"[。!()=→]|[一-龥]{9}|是|表示|称为|得到|组成|负责|分别|包括|可以|用于|用来|记录|保存|具有|发生|满足|指向|执行|如果|则|默认|采用|属于",
        body,
    ):
        return True
    return False


def not_definition(name, text):
    """Clues which rule out a standalone explanation regardless of its rank."""
    if _BROKEN.search(text) or _FRAGMENT.search(text.rstrip()):
        return True
    # A use case, one implementation, or a formula with quantified side
    # conditions is not a safe fill-in-the-blank definition on its own.
    if re.search(
        r"是根据.{1,42}(?:因此|然后|从而)|[∀∃].{0,36}⇒|[:：]\s*由.+组成的[一-龥]{2,10}。?$|"
        r"是.{1,15}(?:必须具备的性质|的一种手段|的一部分)[。.]?$",
        text,
    ):
        return True
    body = normalize(text).partition(":")[2].strip()
    if re.match(r"^\s*[A-Za-z][A-Za-z0-9_]*:\s*(?:19|20)\d{2}\b", normalize(text)):
        return True  # standard edition number, not a defining colon
    if body and (
        _caption_only(name, body)
        or _FORWARD.search(body)
        or re.match(r"^(?:如[^(果)]|e\.g\.|such as\b|including\b)", body, re.I)
    ):
        return True
    if re.search("技术性问题|是一个值得|可以分为以下|见下[图表]|如图所示|…+\\s*$", text) or text.endswith(
        ("?", "？")
    ):
        return True
    if re.search(r"[A-Za-z]{3,}", text) and not re.search(r"[一-龥]", text):
        if re.search(
            r"(?i)\b(?:contd|continued|cont)\.?\)?$|[.]{3}|[a-z]-\s+[a-z]|(?:\bw\.r\.t\.|\be\.g\.|\bi\.e\.|,|-|\bwith|\bwhose|\bsuch|\ban?|\bthe)$",
            text,
        ):
            return True
        # Statements about one particular object/parameter and comparisons
        # can be useful context but do not define the subject on the left.
        if re.search(
            r"(?i)\b(?:is|are)\s+(?:explicitly|implicitly|generally|usually|provided|to\b|of\b|not\b|always|"
            r"how\b|why\b|relative|approximately|relevant|reasonable|needed|performed|represented|drawn|"
            r"more\b|less\b|generated|about\b|stated|unknown|like\b|as\b|large\b|small\b|in\b)|"
            r"\bif and only if\b|\bif\b.+\b(?:and|or)\b.+\bif\b|\b(?:such that|defined as)\s*$",
            text,
        ):
            return True
        if body and re.search(
            r"(?i)^(?:an? (?:closer|simple|small|\d+D)|different (?:choices|values)|possible (?:choices|values)|choose\b|see\b)|\b(?:e\.g\.|for (?:instance|example)|such as)\b",
            body,
        ):
            return True
        if (
            not body
            and re.search(r"\bis\b", text, re.I)
            and not re.search(
                r"(?i)\bis\s+(?:an? |the |defined\b|called\b|equivalent to\b)|\b(?:denotes?|means?|refers? to)\b",
                text,
            )
        ):
            return True
        if re.search(r"(?i)\b(?:is|means)\s+(?:a |the )?[^.;,]+(?:solely|only|rather than|such as)\b", text):
            return True
        if re.search(
            r"(?i)\b(?:is|means)\s+(?:the )?(?:goal\b|approach\b|case\b)|\b(?:is|are) [a-z]+ if ", text
        ):
            return True
        if re.search(
            r"(?i)\bis (?:not |very |also )?(?:given|shown|used |known as|plotted|computed|calculated|obtained|called |equal to|independent|associated)\b",
            text,
        ):
            return True
        if body and not re.search(
            r"(?i)\b(?:is|are|means|refers?|defined|describes?|represents?|the|a|an)\b", body
        ):
            if len(body.split()) < 7 or not body.endswith("."):
                return True
    return False


def scan_repetitions(line):
    """An OCR line may lose isolated variables. Two local mentions of the same
    noun after a predicate and a quantifier are an index clue, not a definition.
    """
    for m in re.finditer(
        r"(?:是|称为|表示)[一-龥]{0,6}?([一-龥]{2,6})[,，。;；]\s*(?:当|若|如|每)?(?:有|每|对|这些|多个|一个)"
        r"[^一-龥]{0,4}(?:个|条|种)?\1(?=就|时|都|可|需|应|的|必须|将|分别|则)",
        line,
    ):
        yield m[1]


def _flat(s):
    return "".join(normalize(s).lower().split())


def _english_or_chinese(s):
    return bool(re.search(r"[一-龥]{2}|[a-zA-Z]{3}", s))


def _boundary(s, start, stop):
    for i in (start, stop):
        if 0 < i < len(s) and all(c.isascii() and (c.isalnum() or c == "_") for c in s[i - 1 : i + 1]):
            return False
    return True


@lru_cache(maxsize=4096)
def _relations(key):
    name = re.escape(key)
    return tuple(
        (v, re.compile(r))
        for v, r in [
            (
                8,
                r"(?:则称|称其为|称之为|叫做|称为|称作|简称)(?:[^,;。:]{0,24}(?:是|的|为))?(?:一[个种条类]|该)?"
                + name
                + r"(?:[。,(;:]|$)",
            ),
            (
                7,
                r"(?:定义(?:其|该)?"
                + name
                + r"为|(?:称|叫)(?:为|作|做|其为|其作|之为)?(?:这[种个]|一个|该)?"
                + name
                + r"(?:[。,;(:]|$))",
            ),
            (
                8,
                r"(?:^|[。,;:])(?:一个|一种|所谓)?"
                + name
                + r"(?:\([a-z._-]{2,}\)|[a-z])?(?:,?(?:是指|指的是|定义为|又称|是一[个种类]|用来|指|即|表示)|:(?:是指|是|指|由|表示|用于|用来|对|当|如果))",
            ),
            (8, r"^" + name + r"在\d{4}年由.{1,16}提出,.*(?:是|指|为)"),
            (7, r"^" + name + r"或者是[^。,;]+,或者"),
            (
                5,
                r"(?:^|[。;:,]|一个|的|某个)"
                + name
                + r"(?:值|的值|的作用)?(?:由|用来|是指|是一个|是一种|表示|描述(?!数组|表|对象)|决定)",
            ),
            (4, r"^" + name + r"(?::|是|由|就是|主要是|包括|代表|可以用|通常用)"),
        ]
    )


def _direct(key, s):
    """Strength of the relation, not of the term's frequency on a page."""
    for v, pattern in _relations(key):
        if pattern.search(s):
            return v
    return 0


def _support(text, key):
    if (
        _BROKEN.search(text)
        or _FRAGMENT.search(text.rstrip())
        or text.endswith("…")
        or re.search(
            r"[:：]\s*//|^\w+\s+\w+/\w+/|正确的.{0,8}应该是\s*[，,]|[a-zA-Z]\^[A-Z].*∪|以下(?:情况|信息)$",
            text,
        )
    ):
        return "fragment"
    short = _flat(text)
    if (
        short.endswith(("(略)", "略"))
        or re.fullmatch(r"[0-9.]*[一-龥a-z-]{0,24}" + re.escape(key) + r"[一-龥a-z-]{0,12}", short)
        and len(short) <= len(key) + 12
        and not re.search("是|为|指|把|叫|称|表示|由|得到|通过|进入|选择|跳出|合并", short)
    ):
        return "mention"
    if _EXAMPLE.match(text) or _COMMENT.search(text) or text.endswith(("?", "？")):
        return "context"
    if (
        not _english_or_chinese(text)
        or len(short) < 6
        or key not in short
        and re.search(r"[→⇒={}|]", text)
        and len(re.findall("[一-龥]", text)) < 6
    ):
        return "mention"
    if (body := short.partition(":")[2]) and "→" in body and not re.search("[一-龥]{2}", body):
        return "mention"  # A symbolic demonstration alone is not prose about the name.
    if key not in short or _direct(key, short):
        return "context"
    if key + ",包括" in short:
        return "context"
    if (
        re.match(r"^[^。:]{1,24}:", short)
        and not short.startswith(key)
        or re.search(r"参见|等等|的问题|另见|是.+的一个例子", short)
    ):
        return "mention"
    return "context"


def english_name(value, line):
    """Strip indefinite articles in a definition, not in arbitrary proper names."""
    if not re.search(r"(?i)\b(?:is|means|refers to|denotes|represents|are)\s", line):
        return value
    if not re.match(r"^(?:A|An|The)\s+[A-Za-z]", value):
        return value
    return value.split(" ", 1)[1].strip()


def attached_glosses(lines, title, imprint=()):
    """Prefer an adjacent explanation to a repeated slide header.

    These are excerpts, not synthetic definitions. Do not pool an acronym's
    initials across pages or use OCR to create a new synonym.
    """
    for i, raw in enumerate(lines):
        line = normalize(raw)
        if match := re.search(
            r"[一-龥]{5,}\s*\(([A-Z]{2,8}),\s*([A-Za-z][A-Za-z -]{2,55})(?:,[^()]{1,40})?\)\s*[。;]?$",
            line,
        ):
            short, full = match.groups()
            # Some names are compounds. Demand the letters in order, starting
            # at the same character, and an explicit short/long pair.
            letters = iter(full.upper()[1:])
            if full[0].upper() == short[0] and all(c in letters for c in short[1:]):
                yield short, full, raw
        if i + 1 >= len(lines):
            continue
        after = lines[i + 1]
        if re.fullmatch(r"[A-Z]{2,8}\([A-Za-z -]{4,50}\)", line):
            parts = lines[i + 1 : i + 3]
            if len(parts) == 2 and all(
                re.match(r"^[-–•]\s*[一-龥]{5,}.*\([A-Z]+,", normalize(v)) for v in parts
            ):
                yield line.split("(")[0], "", " ".join([raw, *parts])
        if _flat(line) != _flat(title):
            continue
        if question := re.fullmatch(r"(?i)what (?:is|are) ([A-Za-z][A-Za-z -]{2,46}?)\s*\?", line):
            # Only take an uninterrupted, complete explanatory first sentence.
            if _EXAMPLE.match(after) or _FORWARD.search(after):
                continue
            passage = " ".join(lines[i + 1 : i + 5])
            answer = re.match(r"^[^:?!;•\[\]]{25,235}?\.(?=\s|$)", passage)
            if answer and re.search(r"(?i)\b(?:is|are|means?|refers? to)\b", answer[0]):
                yield question[1], "", raw + " " + answer[0]
        if re.fullmatch(r"[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+){1,5}", line) and re.match(
            r"^(?:An?|The) .{5,90}\b(?:defined by|that|which|used to|of)\b.{4,}", after
        ):
            yield line, "", raw + " " + after
            abbr = "".join(w[0] for w in line.split())
            # An exact standalone abbreviation on this page can confirm
            # initials of an independently explained title. Never quote the
            # imprint itself or treat its other labels as teaching content.
            if len(abbr) >= 3 and (abbr in lines or abbr in imprint):
                yield abbr, "", raw + " " + after


def _plus(lines, i, quote):
    """Complete a printed rule, preserving the source spelling and symbol choices."""
    tail = lines[i + 1 : i + 9]
    if not tail:
        return quote
    # A run of explicitly parallel branches or an ordered list is part of
    # the rule. A numbered exercise, a new subheading or a table is not.
    first = tail[0]
    follow = []
    if re.match(r"^(?:若|如果|当|对|则|[①-⑳])", first):
        for extra in tail:
            if not re.match(r"^(?:若|如果|当|对|则|[①-⑳])", extra) or _BROKEN.search(extra):
                break
            follow.append(extra)
        if len(follow) < 2 or any(re.search("应该是\\s*[，,]|打不出", x) for x in follow):
            follow = []
    elif re.match(r"(?:这种|这一|其含义|该.+是指|也就是说|换句话说)", first) and ":" in normalize(first):
        follow = [first]
    elif re.search(r"[a-zA-Z]\([^()]*\)\s*=\s*\{.+\}", normalize(quote)) and first.startswith("特别"):
        follow = [first]
    elif re.search(r"[:：]\s*$", quote) and re.match(r"[a-zA-ZΑ-ω𝑎-𝑧].*[∈=<>→]", first):
        follow = [first]
    result = " ".join([quote, *follow])
    return result if len(result) <= 320 else quote


def _acronym_evidence(keys, line):
    """Prefer an explanation of a named method to a list mentioning it."""
    for quote in re.split(r"(?<=[.!?])\s+", line):
        if not 20 <= len(quote) <= 240 or not re.search(r"[\w)]\.$", quote):
            continue
        purpose = re.search(
            r"\b(?i:(?:basic |main |key )?(?:idea|purpose) (?:of|behind) (?:the )?)"
            r"([A-Z]{2,7}) (?i:(?:algorithm|method|model) is to )",
            quote,
        )
        if purpose and (term := keys.get(purpose[1].lower())):
            if term["name"] == purpose[1] and term["source"] != "definition":
                yield purpose[1].lower(), 7, quote
        for m in re.finditer(r"\(([A-Z]{2,7})\)", quote):
            key = m[1].lower()
            term = keys.get(key)
            if not term or term["name"] != m[1] or term["source"] == "definition":
                continue
            phrase = re.split("[^A-Za-z -]", quote[: m.start()])[-1]
            words = re.findall(r"[A-Za-z]+", phrase)[-len(key) :]
            if "".join(w[0].lower() for w in words) != key:
                continue
            if re.match(
                r"^(?:, also known as [^,.]{3,65},)? (?:is (?:an? |the )|means |refers to )",
                quote[m.end() :],
                re.I,
            ):
                yield key, 8, quote
            elif (
                re.match(r" (?:model|method|algorithm), ", quote[m.end() :], re.I)
                and _support(term["meaning"], key) == "fragment"
            ):
                yield key, 5, quote


def _proposals(keys, lines, heading):
    """Find strong alternatives only. All strings refer to the current page."""
    flat_heading = _flat(heading)
    for i, line in enumerate(lines):
        if len(line) > 320 or _BROKEN.search(line) or _EXAMPLE.match(line):
            continue
        s = _flat(line)
        if not s:
            continue
        if "." in line and re.search(r"[A-Z]{2,}", line):
            yield from _acronym_evidence(keys, line)
        # Acronyms whose letters are explained one by one: the whole series
        # is stronger than an isolated occurrence in a comparison.
        if (
            i + 3 < len(lines)
            and re.match("第一个.{1,3}表示", lines[i + 1])
            and "表示" in lines[i + 2]
            and "表示" in lines[i + 3]
        ):
            for k in keys.matches(line):
                if k.isascii() and re.search(r"[a-z]{2}", k) and k in flat_heading:
                    yield k, 10, " ".join(lines[i : i + 4])
        # An explicit count must be satisfied completely.
        if m := re.search(r"包括以下([二三四五六七八])种(?:情况|类型|方式|形式)(?:之一)?:$", s):
            n = "〇一二三四五六七八".index(m[1])
            body = lines[i + 1 : i + 1 + n]
            if (
                len(body) == n
                and all(t.endswith(("；", ";", "。")) for t in body)
                and sum(map(len, body)) < 230
            ):
                if k := max((k for k in keys.matches(line) if k + ",包括" in s), key=len, default=""):
                    yield k, 9, " ".join([line, *body])
        # Parallel symbol/description pairs. Both sides of the 'respectively'
        # relation are needed to understand either symbol.
        if re.search(r"(?:和|与).+[,;]分别(?:记录|代表|表示|对应|描述)", s):
            for k in keys.matches(line):
                if k.isascii() and k in s.split("分别", 1)[0]:
                    yield (
                        k,
                        9,
                        " ".join(
                            lines[i - 1 : i + 1] if i and lines[i - 1].endswith((";", "；")) else [line]
                        ),
                    )
        # A formula followed by a full set of cases can supply a missing
        # definition. Never synthesize formulas by combining unmatched boxes.
        if m := re.fullmatch(r"([a-z]{3,16})\([a-z]\)=\{[^{}]+\|[^{}]+\}[.;。]?", s):
            if m[1] in keys and i and _english_or_chinese(lines[i - 1]):
                yield m[1], 9, lines[i - 1] + " " + _plus(lines, i, line)
        # A title such as '入口与出口' can use shorter nouns in the two
        # definitions. Only expand when both halves are explicitly defined.
        if i == 0 and (parts := re.fullmatch(r"(?:[0-9.]+)?([一-龥]{3,8})[与和]([一-龥]{2,6})", s)):
            a, b = parts.groups()
            heads = {_flat(x).split(":", 1)[0]: x for x in lines[1:] if ":" in normalize(x) and len(x) >= 8}
            if b in heads and a in keys:
                for k, v in heads.items():
                    if len(k) >= 2 and a.endswith(k):
                        yield a, 8, v
        if match := re.search(r"(?:左\(右\)|右\(左\)|前\(后\)|上\(下\)|高\(低\)|正\(负\))", s):
            # Keep the full original text. Do not invent two distinct rules
            # from a single parenthetical expression without parallel wording.
            if s.count(match[0]) >= 2 and "称" in s:
                for char in (match[0][0], match[0][2]):
                    expanded = s.replace(match[0], char)
                    for k in re.findall(r"(?:称为|称作)([一-龥]{2,10})[。;]?", expanded):
                        if k in keys:
                            yield k, 9, line
        if len(s) < 6 or len(s) > 300:
            continue
        for m in keys.matches(line):
            k = m
            value = _direct(k, s)
            if k in flat_heading and re.match(re.escape(k) + r"(?:递归|形式化|的)?定义:", s):
                value = 8
            if not value:
                if (
                    k.isascii()
                    and " " in line
                    and re.match(
                        r"^(?:a |an |the )?[a-z][a-z -]{2,42} (?:is|refers to|means|denotes) (?:an? |the )",
                        line,
                        re.I,
                    )
                    and s.startswith((k + "is", "a" + k + "is", "an" + k + "is", "the" + k + "is"))
                ):
                    value = 7
                elif (
                    k in flat_heading
                    and re.search(re.escape(k) + r"(?:数组|结构|的值|值|模型)", s)
                    and re.search("记录|存放|保存|表示|计算|确定", s)
                ):
                    value = 4
                elif (
                    re.match(re.escape(k) + r"\[[^\]]{1,16}\]的", s)
                    and i + 1 < len(lines)
                    and re.match("^[①-⑳]", lines[i + 1])
                ):
                    value = 7
                elif re.match(r"^(?:在|在随后的)" + re.escape(k) + r"(?:期间|阶段)", s):
                    value = 6
                else:
                    continue
            quote = _plus(lines, i, line)
            if re.search(r"(?:如下|以下)[二两三四五\d]个条件", s) and quote != line:
                continue
            if i and re.search(r"称为该.{1,8}的" + re.escape(k), s) and lines[i - 1].endswith(("：", ":")):
                quote = lines[i - 1] + " " + quote
            if re.search(r"[一-龥]\s*[IVX]+\.$", quote):
                quote = re.sub(r"\s*[IVX]+\.$", "", quote)
            if "上述" in quote and i and lines[i - 1].endswith(("?", "？")):
                quote = lines[i - 1] + " " + quote
            if (
                "称为" in s
                and "简写" in s
                and i + 2 < len(lines)
                and all("→" in x for x in lines[i + 1 : i + 3])
            ):
                quote += " " + " ".join(lines[i + 1 : i + 3])
            if not_definition(k, quote) or len(quote) < len(k) + 4:
                continue
            if _COMMENT.search(line) and not re.search(r"(?:称|定义)", line):
                value -= 4
            if k in flat_heading:
                value += 1
            if quote != line:
                value += 3
            if re.search(r"[,;。]", s):
                value += 0.5
            if re.search("称为.+的[一-龥]{2,6}。$", s) and not s.endswith(k + "。"):
                value -= 3
            if value >= 5:
                yield k, value, quote


class _Names(dict):
    """Small prefix index with explicit Latin boundaries, including inline math."""

    def __init__(self, terms):
        super().__init__((_flat(t["name"]), t) for t in terms)
        self.prefix = defaultdict(list)
        for key in self:
            if len(key) >= 2:
                self.prefix[key[:2]].append(key)

    def matches(self, line):
        s = normalize(line).lower()
        index = [i for i, c in enumerate(s) if not c.isspace()]
        compact = "".join(s[i] for i in index)
        seen = set()
        for start in range(len(compact) - 1):
            for word in self.prefix.get(compact[start : start + 2], ()):
                if (
                    word not in seen
                    and compact.startswith(word, start)
                    and _boundary(s, index[start], index[start + len(word) - 1] + 1)
                ):
                    seen.add(word)
                    yield word


def improve(terms, lectures):
    """Revisit the *same blind nominations* with full paragraphs, not titles."""
    allowed = {d["id"] for d, _ in lectures}
    names = _Names(t for t in terms if t["deck"] in allowed)
    winners = {}
    for key, term in names.items():
        q = term["meaning"]
        if term["source"] == "definition":
            if m := re.match(r"^([\w\-]+\([^()]+\)\s*[:：].{10,}?[。])(?:当|若|假设|以|例如|如|比如)", q):
                term["meaning"] = q = m[1]
            baseline = 9.5 if len(q) > 28 else 6
        elif term["source"] == "scan":
            baseline = 3
        elif _support(q, key) in {"fragment", "mention"}:
            baseline = 3
        else:
            baseline = max(5, _direct(key, _flat(q)))
        winners[key] = baseline + min(len(q), 100) / 200
    for deck, p in lectures:
        lines = p["text"].splitlines()
        for key, value, quote in _proposals(names, lines, p["title"]):
            t = names[key]
            score = value + min(len(quote), 100) / 200
            if score <= winners[key] or t.get("en") and t["deck"] != deck["id"]:
                continue
            # Do not turn the new explanation into a quiz or discard a real
            # full definition in favour of a shorter mention elsewhere.
            if t["source"] == "definition":
                same = t["page"] == p["n"] and t["deck"] == deck["id"]
                extended = same and t["meaning"] in quote and len(t["meaning"]) < len(quote)
                if not extended and (t["aliases"] or value < 7 or len(quote) <= len(t["meaning"]) + 4):
                    continue
                if _flat(t["name"]) not in _flat(quote):
                    continue
                if not extended:
                    t["source"] = "excerpt"  # evidence, not a newly minted cloze answer
            winners[key] = score
            t.update(meaning=quote, deck=deck["id"], page=p["n"])
            if t["source"] == "scan":
                t["source"] = "excerpt"
            t.pop("aligned", None)
            if any(s in quote for _, _, s, _ in p.get("passages", ())):
                t["aligned"] = True
    for key, t in names.items():
        if t["source"] == "definition":
            if _support(t["meaning"], key) == "fragment" or not_definition(t["name"], t["meaning"]):
                t["source"] = "excerpt"
            else:
                continue
        t["support"] = "scan" if t["source"] == "scan" else _support(t["meaning"], key)
