"""Small, synthetic lectures used for local integration checks (no course data needed)."""

from pathlib import Path
from io import BytesIO
from zipfile import ZipFile

import pymupdf


def teaching_pdf() -> bytes:
    pages = [
        ("操作系统", ["进程管理"]),
        ("目录", ["1.1 地址空间", "1.2 进程管理", "1.3 文件系统"]),
        ("存储层次", ["高速缓存（Cache）：存储最近访问的数据副本。", "什么是缓存命中？"]),
        (
            "存储层次",
            ["高速缓存（Cache）：存储最近访问的数据副本。", "什么是缓存命中？", "示例：读取最近的页面。"],
        ),
        (
            "存储层次",
            ["虚拟内存是指为进程提供的逻辑地址空间。", "分页机制能把有限的物理内存映射为更大的地址空间。"],
        ),
        (
            "Scheduling",
            [
                "A scheduler chooses the next process to execute.",
                "Round robin is a scheduling policy with fixed time slices.",
            ],
        ),
    ]
    with pymupdf.open() as doc:
        for title, lines in pages:
            page = doc.new_page(width=840, height=480)
            font = "helv" if title.isascii() else "china-s"
            page.insert_text((52, 80), title, fontsize=32, fontname=font, color=(0.23, 0.19, 0.82))
            for i, s in enumerate(lines):
                page.insert_text((52, 168 + i * 54), s, fontsize=19, fontname=font)
        return doc.tobytes(garbage=3, deflate=True)


def textbook_pdf(bookmarks=True, extra_pages=0) -> bytes:
    """Portrait book. The last page contains exercises, not assigned homework."""
    chapters = [
        ("程序翻译方法", ["编译原理 · 实验用阅读样本", "ISBN 978-0-000-00000-0"]),
        (
            "第一章 从源程序到目标程序",
            ["编译器把源程序翻译成等价的目标程序。", "高速缓存（Cache）是指存储最近访问的数据副本的设备。"],
        ),
        (
            "1.1 词法分析",
            [
                "词法分析器从前往后扫描字符流，组合出有意义的单词。",
                "例如，变量名 sum 和赋值运算符属于不同的单词类别。",
            ],
        ),
        (
            "第二章 语法分析",
            ["预测分析器根据当前的输入符号，选择一条匹配的产生式。", "推导的起点是开始符号。"],
        ),
        ("习题", ["【作业2-1】画出表达式对应的语法树。"]),
    ]
    with pymupdf.open() as doc:
        for i, (title, lines) in enumerate(chapters):
            page = doc.new_page(width=520, height=744)
            page.draw_rect(
                (0, 0, 520, 744), color=None, fill=(0.95, 0.96, 1) if i == 0 else (0.998, 0.998, 0.995)
            )
            page.draw_line((45, 49), (475, 49), width=1, color=(0.25, 0.22, 0.58))
            page.insert_text(
                (45, 120), title, fontsize=30 if i == 0 else 21, fontname="china-s", color=(0.15, 0.14, 0.4)
            )
            for j, text in enumerate(lines):
                page.insert_text(
                    (45, 180 + 32 * j),
                    text,
                    fontsize=13,
                    fontname="china-s" if not text.isascii() else "helv",
                )
            page.insert_text((257, 702), str(i + 1), fontsize=11)
        for i in range(extra_pages):
            page = doc.new_page(width=520, height=744)
            page.insert_text((45, 65), f"More reading: {i + 1}", fontsize=18)
            page.insert_text(
                (45, 110),
                ("词法分析器从输入中读取字符流，返回单词的种别和属性。\n" * 25),
                fontsize=12,
                fontname="china-s",
                lineheight=1.8,
            )
        if bookmarks:
            doc.set_toc([[1, chapters[1][0], 2], [2, chapters[2][0], 3], [1, chapters[3][0], 4]])
        return doc.tobytes(garbage=3, deflate=True)


def textbook_epub() -> bytes:
    output = BytesIO()
    with ZipFile(output, "w") as book:
        book.writestr("mimetype", "application/epub+zip")
        book.writestr(
            "META-INF/container.xml",
            """<?xml version="1.0"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>
        <rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>""",
        )
        book.writestr(
            "book.opf",
            """<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="id" version="2.0">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>翻译程序设计</dc:title>
          <dc:language>zh</dc:language><dc:identifier id="id">example</dc:identifier></metadata>
          <manifest><item id="nav" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
          <item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>
          <item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest>
          <spine toc="nav"><itemref idref="a"/><itemref idref="b"/></spine></package>""",
        )
        table = ""
        for i, (key, title, body) in enumerate(
            [
                ("a", "第一章 编译器", "源程序经过多次转换，成为目标程序。"),
                ("b", "第二章 词法分析", "词法分析器向语法分析器提供单词序列。"),
            ],
            1,
        ):
            book.writestr(
                key + ".xhtml",
                f"""<html xmlns="http://www.w3.org/1999/xhtml" lang="zh">
                <head><title>{title}</title></head><body><h1>{title}</h1><p>{body}</p></body></html>""",
            )
            table += f'<navPoint id="p{i}" playOrder="{i}"><navLabel><text>{title}</text></navLabel><content src="{key}.xhtml"/></navPoint>'
        book.writestr(
            "toc.ncx",
            f"""<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
                       <docTitle><text>翻译程序设计</text></docTitle><navMap>{table}</navMap></ncx>""",
        )
    return output.getvalue()


def studio_story():
    """A hand-checkable response for the three storage pages of teaching_pdf()."""
    return dict(
        title="缓存命中与重复读取的耗时",
        question="重复读取同一页面时，有效的缓存副本可以缩短第二次访问的耗时。",
        bridge="先想清楚访问的是哪个地址，再看数据是否已经在更近的地方。",
        takeaway="命中取决于所需副本仍然有效，地址存在并不保证命中。",
        kind="trace",
        figure=dict(page=3, caption="先找高速缓存中的副本，再看能否命中。"),
        steps=[
            dict(
                title="确认地址",
                mark="地址 → 目标",
                page=5,
                quote="为进程提供的逻辑地址空间",
                body="进程看到的是逻辑地址，不是缓存中的位置。先确定要访问的内容。",
                why="知道访问目标，才有办法判断缓存里有没有对应的副本。",
            ),
            dict(
                title="检查副本",
                mark="第一次未命中",
                page=3,
                quote="存储最近访问的数据副本",
                body="假设一开始缓存为空，那么第一次查询不到副本，需要从较慢的存储层取回数据。",
                why="若这次把取回的数据放入缓存，后一次就有机会直接读取它。",
            ),
            dict(
                title="再次读取",
                mark="命中 → 返回",
                page=4,
                quote="读取最近的页面",
                body="若副本还在且有效，第二次访问可以直接返回缓存里的内容。",
                why="省掉一次向下一层寻找的过程，这是这次访问变快的原因。",
            ),
        ],
        example=dict(
            given="容量为一页，依次读甲、乙、甲。",
            work=["读甲后留下甲。", "读乙时需要放入新的副本，因为只能保存一页，所以用乙替换甲。"],
            result="再读甲时没有命中。",
        ),
        terms=[
            dict(
                name="高速缓存",
                en="Cache",
                meaning="保存可能要复用的数据副本的较快存储层。",
                example="一页甲的副本。",
                page=3,
                quote="数据副本",
            ),
            dict(
                name="替换策略",
                en="",
                meaning="容量不够时决定移走哪一项的规则。",
                example="容量为一，读乙替换甲。",
                page=4,
                quote="读取最近的页面",
            ),
        ],
        quiz=dict(
            q="初始为空、容量一，读甲、甲，共命中几次？",
            options=["零次", "一次", "两次"],
            answer=1,
            why="第一次取回副本，第二次才命中。",
        ),
        trap="不要混淆逻辑地址和缓存位置。",
        doubts=[],
        tables=[
            dict(
                title="同一地址连读两次",
                columns=["读取", "读取前", "结果"],
                rows=[
                    dict(step=2, cells=["第一次", "空", "未命中"]),
                    dict(step=3, cells=["第二次", "甲", "命中"]),
                ],
            )
        ],
    )


def generated_story():
    """The live generator owes the student checks and must account for unrelated pages."""
    return dict(
        studio_story(),
        checks=[
            dict(
                step=3,
                question="缓存初始为空，连续两次读取甲，什么时候第二次会命中？",
                answer="第一次读取装入甲，若第二次查到同一个仍有效的副本，就直接命中一次。",
                mistake="只看地址相同会漏掉失效的情况，还要核对有效状态。",
            )
        ],
        doubts=[dict(page=6, reason="调度例子没有说明缓存状态，不能由此判断命中情况。")],
    )


if __name__ == "__main__":
    import sys

    Path(sys.argv[1]).write_bytes(teaching_pdf())
