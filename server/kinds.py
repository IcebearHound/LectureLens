"""Deterministic material recognition. A deck's source and the tasks inside it are independent."""

from pathlib import Path
import json
import re
import unicodedata

KINDS = ("lecture", "homework", "lab", "textbook")
LABELS = dict(zip(KINDS, ("课程课件", "作业", "实验", "教材原本")))
SOURCE = {
    ".c",
    ".h",
    ".cpp",
    ".hpp",
    ".cc",
    ".cxx",
    ".cs",
    ".java",
    ".py",
    ".rs",
    ".go",
    ".js",
    ".ts",
    ".sql",
    ".m",
    ".r",
    ".v",
    ".sv",
    ".scala",
    ".kt",
    ".asm",
}
TEXT = SOURCE | {".txt", ".md", ".markdown"}
IMAGES = {".png", ".jpg", ".jpeg", ".webp"}
SUPPORTED = TEXT | IMAGES | {".ppt", ".pptx", ".pdf", ".doc", ".docx", ".epub", ".zip"}

# Use the folder closest to a document. Never store a user's absolute directory.
CN_NUMBER = r"[零〇一二三四五六七八九十百两\d]+"
LAB = re.compile(
    r"实验(?!室|性|班|楼|科学|设计方法)|上机(?:任务|训练|指导|实践|报告|题|作业)?|实训|课程设计|"
    r"(?<![a-z])(?:labs?|laboratory|practicum|experiment)(?![a-z])",
    re.I,
)
WORK = re.compile(
    r"作业(?!系统|调度|队列|控制块|管理|进程|控制语言)|习题(?:集|课|册|解答)?|练习(?:册|题|卷)|思考题|"
    r"(?<![a-z])(?:hws?|home[ -]?work|assignments?|problem[ _-]?sets?|exercises?)(?![a-z])",
    re.I,
)
BOOK = re.compile(
    r"教材|课本|教科书|电子书|原著|原版书|参考书|书籍|图书|电子版原书|"
    r"(?<![a-z])(?:text[ _-]?books?|e-?books?|books?|handbooks?|isbn)(?![a-z])",
    re.I,
)
LECTURE = re.compile(
    r"课件|授课|课上|讲义|幻灯片|第"
    + CN_NUMBER
    + r"讲|(?<![a-z])(?:lectures?|slides?|ch(?:apter)?|pptx?)(?![a-z])",
    re.I,
)
CHAPTER = re.compile(r"^(?:第\s*" + CN_NUMBER + r"\s*[篇编章部]|(?:chapter|part)\s+[ivxlcdm\d]+\b)", re.I)
HEADING = re.compile(
    r"^(?:(?:第\s*"
    + CN_NUMBER
    + r"\s*[章讲节])(?:第?"
    + CN_NUMBER
    + r"次)?|(?:课后|课堂|本章|补充|附加|编程|课程|第"
    + CN_NUMBER
    + r"次))?(?:作业(?!系统|调度|管理|队列)|习题(?:集)?|练习题|思考题|实验(?!室|性|班|楼)|上机|实训|labs?|experiments?|assignments?|home[ -]?work|hw|exercises?|problem[ _-]?set)(?=$|[:：\s#(【\d._\-一二三四五六七八九十第要求报告任务内容指导目的题])",
    re.I,
)
QUESTION = re.compile(
    r"(?:[【〖\[(]\s*|^\s*)((?:作业|习题|实验|上机|lab|hw|homework|assignment|exercise)\s*#?\s*"
    + CN_NUMBER
    + r"(?:\s*[-.、]\s*\d+)*)(?:\s*[】〗\])]|(?=[:：\s]|$))",
    re.I | re.M,
)
BOOK_INFO = re.compile(
    r"\bisbn(?:-1[03])?[\s:：-]*\d|图书在版编目|版权所有\s*[，,。]|出版发行|copyright\s+©", re.I
)

# The browser uses the same cues to fill gaps in older course packages.
_RULES = Path(__file__).resolve().parents[1] / "src" / "homework-rules.json"
_HOMEWORK = {k: re.compile(v, re.I) for k, v in json.loads(_RULES.read_text(encoding="utf-8")).items()}


def simple(s):
    return unicodedata.normalize("NFKC", s).strip()


def preference(value):
    if value in ("", "auto", None):
        return ""
    if value not in KINDS:
        raise ValueError("请选择课程课件、作业、实验或教材原本。")
    return value


def keyword(s):
    """Names are stronger evidence than file format. '实验报告' is not ordinary homework."""
    s = simple(s)
    if re.search("教材配套(?:课件|PPT)|配套课件|课本配套课件|textbook[-_ ]+(?:slides?|lectures?)", s, re.I):
        return "lecture"
    if re.search("教材|教科书|电子书|课本|text[ -]?book", s, re.I) and not re.search(
        "配套|课件|作业|实验指导|习题", s
    ):
        return "textbook"
    if LAB.search(s):
        return "lab"
    if WORK.search(s):
        return "homework"
    if BOOK.search(s):
        return "textbook"
    if LECTURE.search(s):
        return "lecture"
    return ""


def folder_hint(path):
    for part in reversed(str(path or "").replace("\\", "/").split("/")):
        if category := keyword(part):
            return category
    return ""


def heading_kind(value):
    s = simple(value).lstrip("【〖[(#•●◆※ 0123456789.、-")
    if not s or len(s) > 110 or re.search("平均|课程要求", s) or _HOMEWORK["ignore"].search(s):
        return ""
    if HEADING.match(s) or re.fullmatch(r".{0,12}(?:章作业|章习题|次作业|次实验)", s):
        return "lab" if LAB.search(s) else "homework"
    return ""


def recognize(filename, hint="", pages=(), toc=()):
    """Return a category and an inspectable reason. Empty pages means a preview only."""
    file = Path(filename.replace("\\", "/"))
    ext = file.suffix.lower()
    explicit = keyword(file.stem)
    if explicit in ("lab", "homework", "textbook"):
        return explicit, "文件名"
    if ext == ".epub":
        return "textbook", "EPUB 电子书"
    if (
        not explicit
        and ext == ".pdf"
        and re.search(
            r"(?:第\s*" + CN_NUMBER + r"\s*版|\d+(?:st|nd|rd|th)\s+edition)\b", simple(file.stem), re.I
        )
    ):
        return "textbook", "书名与版次"
    if hint in ("lab", "homework", "textbook"):
        return hint, "所在文件夹"
    if ext in SOURCE or ext == ".zip":
        return "lab", "实验源码"
    if pages:
        first = pages[0]
        cover = simple(first.get("title", ""))
        first_lines = (first.get("text", "") + "\n" + first.get("ocr", "")).splitlines()[:5]
        text = "\n".join(p.get("text", "") + "\n" + p.get("ocr", "") for p in pages[:8])
        if BOOK_INFO.search(text) and ext not in (".ppt", ".pptx") and (len(pages) > 8 or not explicit):
            return "textbook", "版权页或 ISBN"
        front = [cover, *first_lines]
        # A chapter deck is not homework because of a single exercise near the end.
        task = next((heading_kind(v) for v in front if heading_kind(v)), "")
        if task and (not explicit or len(pages) <= 4 or heading_kind(cover)):
            return task, "首页任务标题"
        intro = " ".join(front)
        if re.search("实验(?:指导书|报告|任务书|教程|手册)|上机指导|lab (?:report|manual)", intro, re.I):
            return "lab", "实验说明"
        if (len(pages) <= 4 or (not explicit and ext not in (".ppt", ".pptx"))) and re.search(
            "作业(?:单|要求|题目|答案)|习题集|课后作业|homework|assignment\\s*\\d", intro, re.I
        ):
            return "homework", "作业说明"
        if len(set(re.findall(r"实验(?:目的|准备|步骤|内容|器材|原理|环境|要求|结果|报告|任务)", text))) >= 2:
            return "lab", "实验目的与步骤"
        if (
            ext not in (".ppt", ".pptx")
            and explicit != "lecture"
            and re.search(r"教材|教科书|textbook|高等教育出版社|机械工业出版社", intro, re.I)
        ):
            return "textbook", "书名页"
        if ext not in (".ppt", ".pptx") and not explicit:
            chapters = sum(bool(CHAPTER.match(simple(t["title"]))) for t in toc)
            portrait = sum(p.get("ratio", 1) < 0.94 for p in pages) / len(pages) >= 0.65
            if chapters >= 2 and (portrait or len(pages) >= 50):
                return "textbook", "多章书签目录"
            if portrait and (
                len(pages) >= 60
                or (len(pages) >= 12 and re.search(r"前\s*言|目\s*录|序\s*言|contents|preface", text, re.I))
            ):
                return "textbook", "竖版长文档或前言目录"
            if portrait and len(pages) >= 16 and sum(len(p["text"]) for p in pages[:16]) > 5500:
                return "textbook", "连续正文排版"
    if explicit or hint == "lecture":
        return "lecture", "文件名" if explicit else "所在文件夹"
    if ext in (".ppt", ".pptx"):
        return "lecture", "演示文稿"
    if not pages:
        return "", "导入后识别正文"
    if pages[0].get("ratio", 1) > 1.12:
        return "lecture", "横版课件"
    return "lecture", "未发现明确标识，暂归课件"


def outline_for(pages, toc):
    """Retain PDF / EPUB bookmarks. Fall back to actual chapter headings, not invented titles."""
    if toc:
        return toc
    entries = []
    previous = None
    for p in pages:
        if p.get("outline"):
            continue
        options = [p["title"], *(p.get("text", "") or p.get("ocr", "")).splitlines()[:3]]
        for value in options:
            title = simple(value)
            if len(title) > 68 or title.endswith(("。", "；", "，")):
                continue
            chapter = CHAPTER.match(title)
            section = re.match(r"^(?:第\s*" + CN_NUMBER + r"\s*节|\d+\.\d+(?:\.\d+)?\s*)[^\d.]", title)
            if chapter or section:
                if title != previous:
                    entries.append(dict(n=p["n"], title=title, level=1 if chapter else 2))
                    previous = title
                break
    return entries


def project_title(name, pages, course):
    """A project folder often has no separate lab handout. Use visible evidence in its source."""
    if course != "compiler":
        return name, []
    sample = "\n".join(p["text"] for p in pages)
    if "divideBlocks" in sample and "regName" in sample:
        return name + " · 目标代码生成", [("08", 1), ("11", 3), ("11", 5)]
    if "computeFirst" in sample and "backpatch" in sample:
        return name + " · 语法分析与中间代码生成", [("04", 13), ("07", 10), ("07", 13)]
    if "词法分析" in sample or ("identifier" in sample.lower() and "keyword" in sample.lower()):
        return name + " · 词法分析", [("03", 1), ("03", 2), ("03", 11)]
    return name, []


def embedded_work(text):
    """Find assignments below a slide's main topic, without classifying the entire deck."""
    lines = list(dict.fromkeys(s.strip() for s in text.splitlines() if s.strip()))
    hits = []
    for i, line in enumerate(lines):
        if _HOMEWORK["ignore"].search(line):
            continue
        match = _HOMEWORK["label"].search(line)
        if match:
            hits.append((i, match[1], line[match.end():].lstrip(" 】]:、.-")))
        elif not hits and _HOMEWORK["directive"].match(line):
            hits.append((i, "课后作业", line))
    for index, (i, label, first) in enumerate(hits):
        end = hits[index + 1][0] if index + 1 < len(hits) else len(lines)
        parts = [first, *lines[i + 1:end]] if first != lines[i] else [first]
        body = [s for s in parts if s and not _HOMEWORK["skipLine"].fullmatch(s)]
        # Some PPT text boxes are stored in drawing order, with the title last.
        if not body and i and any(c in lines[i - 1] for c in "?？"):
            body = lines[max(i - 2, 0):i]
        if not body and len(hits) > 1:
            continue
        # Split actual lists, not wrapped lines, page numbers or formulas.
        starts = [j for j, part in enumerate(body) if _HOMEWORK["item"].match(part)]
        if len(starts) < 2 or starts[0] != 0:
            starts = [0]
        for j, start in enumerate(starts, 1):
            part = body[start:starts[j] if j < len(starts) else len(body)]
            title = re.sub(r"(?<=[一-龥]) +(?=[一-龥])", "", " ".join(part))
            if len(starts) > 1:
                title = _HOMEWORK["item"].sub("", title)
            yield label if j == 1 else f"{label} · {j}", title[:180] or label


def tasks_for(d, course, descriptions):
    kind = d["kind"]
    if kind == "textbook":
        # End-of-chapter exercises in a book are not assigned work.
        return []
    pages = d["pages"]
    whole = kind in ("homework", "lab")
    tasks = []
    for p in pages:
        if p["outline"]:
            continue
        text = simple(p["text"] + "\n" + p.get("ocr", ""))
        intro = text.splitlines()[:2]
        tag = next((heading_kind(s) for s in [p["title"], *intro] if heading_kind(s)), "")
        markers = list(QUESTION.finditer(text))
        if not whole and tag != "lab":
            # Keep explicit question IDs and their curated lesson links. A
            # generic marker can instead occur anywhere, even after a summary.
            numbered = markers and (
                tag or any(m.group().rstrip().endswith(("】", "〗", "]", ")")) for m in markers)
            )
            if not numbered:
                work = list(embedded_work(text))
                seen = set()
                for label, title in work:
                    if tag and not seen:
                        label = p["title"]  # preserve existing completion keys
                    if label in seen:
                        continue
                    seen.add(label)
                    tasks.append(
                        dict(n=p["n"], end=p["n"], label=label, title=title, kind="homework", lessons=[])
                    )
                if work or not tag:
                    continue
        if whole and not markers:
            continue
        # Drop a title like "作业4" when the page contains precise question ids ("作业3-2").
        if len(markers) > 1 and any(re.search(r"\d[-.]\d", m[1]) for m in markers):
            markers = [
                m
                for m in markers
                if re.search(r"\d[-.]\d", m[1]) or m.group().lstrip().startswith(("【", "〖", "["))
            ]
        if not markers and tag:
            label = p["title"]
            tasks.append(
                dict(
                    n=p["n"],
                    end=p["n"],
                    label=label,
                    title=(intro[-1] if len(intro) > 1 else label)[:72],
                    kind=tag,
                    lessons=[],
                )
            )
        for i, match in enumerate(markers):
            label = re.sub(r"\s+", "", match[1])
            category = kind if whole else ("lab" if LAB.search(label) else "homework")
            if any(x["n"] == p["n"] and x["label"] == label for x in tasks):
                continue
            question = text[match.end() : markers[i + 1].start() if i + 1 < len(markers) else None].strip(
                " :：.、\n"
            )
            title = next((s for s in question.splitlines() if len(s) > 2), label)[:72]
            info = descriptions.get((d["code"], p["n"], label)) if d["code"] else None
            lessons = []
            if info:
                title, lessons = info
            tasks.append(dict(n=p["n"], end=p["n"], label=label, title=title, kind=category, lessons=lessons))
    if whole:
        if not tasks or (kind == "lab" and d["filename"].lower().endswith(".zip")):
            tasks = [dict(n=1, end=d["count"], label=d["title"], title=d["title"], kind=kind, lessons=[])]
        for idx, task in enumerate(tasks):
            task["end"] = max(task["n"], tasks[idx + 1]["n"] - 1 if idx + 1 < len(tasks) else d["count"])
        if len(tasks) == 1:
            tasks[0]["n"] = 1
            if kind == "lab":
                tasks[0]["title"] = d["title"]
                if d.get("related"):
                    tasks[0]["lessons"] = d["related"]
            source = simple(pages[0]["text"]).lower()
            if course == "compiler" and kind == "homework" and "nxq" in source and "backpatch" in source:
                tasks[0].update(
                    title="翻译模式：符号表与中间代码", lessons=[("07", 8), ("07", 13), ("07", 14)]
                )
    return tasks
