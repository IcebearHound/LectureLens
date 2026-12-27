"""Exercise the actual public chapter and an isolated writer. No local library or API key."""

from copy import deepcopy
import json
from pathlib import Path
import tempfile
from unittest import TestCase

import pymupdf as pdf

from fixtures import generated_story


class ReviewPoints(TestCase):
    def test_markers_and_exclusions(self):
        from server import review_points

        def cues(text):
            return review_points.targets(3, dict(role="concept"), text)

        self.assertEqual(cues("考试重点：声明、赋值；浮点运算不考")["items"], ["声明", "赋值"])
        self.assertEqual(cues("浮点运算不讲，标志位无需记忆")["kind"], "extra")
        self.assertEqual(cues("不考虑空串时的计算过程")["kind"], "basic")
        self.assertEqual(cues("Example 1.1\nExample 1.10")["items"], ["Example 1.1", "Example 1.10"])
        self.assertEqual(cues("【例1.1】算术 【例1.2】比较")["items"], ["【例1.1】", "【例1.2】"])
        self.assertEqual(cues("考点：加法、乘法（不考）")["items"], ["加法"])
        self.assertEqual(cues("不属于考试重点：浮点栈")["kind"], "extra")
        self.assertFalse(cues("举例一元负号的两种用法")["items"])
        self.assertFalse(cues("算法\n(1) 初始化\n(2) 扩展")["items"])
        parts = cues("练习 3\n（1）从图中构造正规式\n（2）判断是否接受空串")
        self.assertEqual(parts["items"], ["（1）", "（2）"])

        target = cues("例1.1\n例1.10")
        s = dict(page=3, quote="例1.10", title="求值", body="先处理加法", mark="a b +", why="先算括号")
        self.assertEqual(review_points.missing_items(parts, [s, dict(s, title="② 验证")]), ["（1）"])
        self.assertEqual(review_points.missing_items(target, [s]), ["例1.1"])
        # A step referring back to another example cannot cover both by itself.
        both = dict(s, title="比较例1.1和例1.10")
        self.assertEqual(len(review_points.missing_items(target, [both])), 1)
        self.assertEqual(review_points.missing_items(target, [both, dict(s, quote="例1.1")]), [])

    def test_disclosure_only_uses_exam_objective_names_not_task_text(self):
        from server import studio_plan

        index = dict(
            course="compiler",
            objectives=[
                dict(kind="homework", title="私密作业内容"),
                dict(kind="exam", basis="题型说明", title="默画编译过程"),
            ],
        )
        rows = [dict(role="diagram", targets=[0, 1], metrics={}, edit=dict(note="私人笔记"))]
        pages = [dict(n=1, title="阶段图", text="词法分析器\n语法分析器\n中间代码优化器")]
        packets, _ = studio_plan.plan(
            dict(id="compiler-01", kind="lecture", pages=pages),
            dict(pages=rows),
            exam_targets=studio_plan.exam_links(index),
        )
        material = packets[0]["material"]
        self.assertNotIn("私", str(material))
        self.assertEqual(material["reviewTargets"][0]["goals"], ["默画编译过程"])
        self.assertEqual(material["reviewTargets"][0]["kind"], "exam")
        self.assertEqual(material["reviewTargets"], packets[0]["reviewTargets"])

    def test_office_grouping_and_operator_lines_survive_new_and_cached_indexes(self):
        from server import atlas_vision, expressions, render, studio_plan

        base = Path(__file__).resolve().parents[1] / "public/compiler-originals"
        path = next(base.glob("*Ch01*.pptx"))
        with pdf.open(path.with_suffix(".pdf")) as doc:
            self.assertEqual(len(doc), 140)
            pages = [dict(n=n, text="", outline=True) for n in range(1, 141)]
            for n in (67, 101, 108, 109, 112):
                page = doc[n - 1]
                self.assertFalse(atlas_vision.page_layout(page)["contact"])
                pages[n - 1] = render.extract(page, n)
            with tempfile.TemporaryDirectory() as temporary:
                folder = Path(temporary)
                with pdf.open() as old:
                    for n in (67, 108, 109):
                        old.insert_pdf(doc, from_page=n - 1, to_page=n - 1)
                    old.save(folder / "document.pdf")
                rows = atlas_vision.refresh_contacts(folder, [dict(contact=True) for _ in range(3)])
                self.assertTrue(all(r["notation"] and not r["contact"] for r in rows))
                filtered = []
                for i, n in enumerate((67, 108, 109), 1):
                    lines = [s for s in pages[n - 1]["text"].splitlines() if "@" not in s]
                    filtered.append(dict(n=i, title="汇编与中间代码", text="\n".join(lines)))
                # Existing snapshots collapse some paragraphs before disclosure.
                filtered[2]["passages"] = [[1, 3, "合并后的段落", 3]]
                plan, _ = studio_plan.plan(
                    dict(id="test", kind="lecture", pages=filtered),
                    dict(pages=[dict(metrics=row, role="code") for row in rows]),
                    folder=folder,
                )
                evidence = {i: value[0] for packet in plan for i, value in packet["evidence"].items()}
                self.assertIn("、@、", evidence[1])
                self.assertEqual(evidence[2].count("(@,"), 2)
                self.assertEqual(evidence[3].count("(@,"), 2)
                self.assertIn("合并后的段落", evidence[3])
        expressions.attach(path, pages)
        slide = pages[100]
        lines = studio_plan._lines(slide)
        self.assertIn("<(a+b)^(c*d)^e>", lines)
        self.assertIn("<(a+b)^(c*d)^e>", studio_plan._lines(dict(slide, passages=[])))
        diagram = pages[111]["diagram"]
        from server import review_points

        links = review_points.diagram_links(diagram, pages[111]["text"])
        self.assertEqual(len(links), 4)
        self.assertEqual(links[0], ["词法分析器", "语法分析器"])
        self.assertEqual(links[-1], ["中间代码优化器", "目标代码生成器"])
        labels = review_points.diagram_labels(links, "\n".join(studio_plan._lines(pages[111])))
        self.assertEqual(
            set(labels), {"单词符号", "语法单位", "中间代码", "源程序", "目标代码", "错误处理", "符号表管理"}
        )
        cue = review_points.targets(101, dict(role="example"), "\n".join(lines), linked_exam=True)
        self.assertEqual(cue["items"], ["【例1.1】", "【例1.2】", "【例1.3】", "【例1.4】"])
        self.assertEqual(cue["kind"], "exam")
        self.assertEqual(render.strip_private("𝑔𝑒𝑛@, −, E.val"), "𝑔𝑒𝑛@, −, E.val")
        for s in (
            "student@university.example",
            "a+b@d.cn",
            "user@host",
            "(@,c,-) contact@example.com",
            "https://example.com",
            "13800000000",
        ):
            self.assertEqual(render.strip_private(s), "")

    def test_refuse_lost_work_instead_of_counting_a_term_or_doubt(self):
        from server import lessons

        story = generated_story()
        evidence = {s["page"]: (s["quote"] + " 数据副本", "") for s in story["steps"]}
        evidence[6] = ("调度的算法", "")
        targets = [dict(page=n, kind="exam" if n == 4 else "basic", items=[]) for n in evidence]
        packet = dict(
            start=3,
            end=6,
            pages=[3, 4, 5, 6],
            evidence=evidence,
            figures=[],
            material=dict(reviewTargets=targets),
        )

        def check(data):
            return lessons.validate(json.dumps(data), packet, require_checks=True)

        self.assertEqual(check(story)["checks"][0]["kind"], "exam")
        with self.assertRaisesRegex(lessons.BadOutput, "第 6 页"):
            check(dict(story, doubts=[]))
        with self.assertRaisesRegex(lessons.BadOutput, "自查题"):
            check(dict(story, checks=[]))
        with self.assertRaisesRegex(lessons.BadOutput, "自查题"):
            check(dict(story, checks=[dict(story["checks"][0], step=5)]))
        with self.assertRaisesRegex(lessons.BadOutput, "自查题"):
            check(dict(story, checks=[dict(story["checks"][0], answer="看上文")]))
        with self.assertRaisesRegex(lessons.BadOutput, "自查题"):
            check(dict(story, checks=story["checks"] * 2))
        with self.assertRaisesRegex(lessons.BadOutput, "第 4 页"):
            broken = deepcopy(story)
            broken["steps"][2].update(page=3, quote="数据副本")
            broken["doubts"].append(dict(page=4, reason="略过"))
            check(broken)
        target = next(t for t in targets if t["page"] == 4)
        target["items"] = ["例1.1", "例1.2"]
        story["steps"][2]["title"] = "例1.1和例1.2"
        with self.assertRaisesRegex(lessons.BadOutput, "独立推导"):
            check(story)
        story["steps"].append(
            dict(
                story["steps"][2],
                title="例1.2",
                body="如果甲已被另一页乙替换，再访问甲，需要回到慢速存储层取数。",
            )
        )
        with self.assertRaisesRegex(lessons.BadOutput, "缺自查题"):
            check(story)
        story["checks"].append(
            dict(
                step=4,
                question="读甲、乙、甲，缓存容量只有一页，最后能命中吗？",
                answer="乙替换了原有的甲，因此最后访问甲时没有命中。",
                mistake="不能忽略容量限制和中途发生的替换。",
            )
        )
        self.assertEqual(len(check(story)["checks"]), 2)
        target["arrows"] = [["高速缓存", "主存"]]
        with self.assertRaisesRegex(lessons.BadOutput, "结点说明"):
            check(story)
        story["steps"][3]["body"] += "主存中的数据需要重新复制到高速缓存。"
        self.assertEqual(len(check(story)["checks"]), 2)
        target["labels"] = ["装入", "命中", "替换代价"]
        with self.assertRaisesRegex(lessons.BadOutput, "替换代价"):
            check(story)
