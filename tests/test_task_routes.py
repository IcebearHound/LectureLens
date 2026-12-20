"""The local matching engine should explain why it offers a reading."""

import unittest

from server.task_routes import conversion_route, translation_examples
from server.task_topics import TaskTopics


def pages(*lines):
    return [
        dict(n=i, section=title, outline=False, title=title, text=body)
        for i, (title, body) in enumerate(lines, 1)
    ]


def anchors(*items):
    return {("d", p["n"], p["n"]): p for p in pages(*items)}


class TaskRoutes(unittest.TestCase):
    def test_direction_is_evidence_not_an_association(self):
        a = anchors(
            ("2.1 十进制转二进制", "定义"),
            ("2.1 十进制转二进制", "【例】十进制小数转换"),
            ("二进制转八进制", "接上页"),
            ("八进制转十进制", "反方向"),
        )
        result = conversion_route(a, "将十进制数转换为八进制数")
        self.assertEqual([key[2] for key, _, _ in result], [2, 3])
        self.assertEqual(conversion_route(a, "比较十进制与八进制"), [])
        self.assertEqual(conversion_route(a, "将八进制转换为十进制")[0][0][2], 4)
        a["d", 5, 5] = dict(title="十进制转十六进制", section="", text="例")
        a["d", 6, 6] = dict(title="十六进制转八进制", section="", text="例")
        self.assertEqual(conversion_route(a, "将十进制转换为八进制"), [])

    def test_same_subheading_and_wrong_control_statement(self):
        a = anchors(
            ("if 和 while语句", "【例】if (x) y = 0; 10.(j,x,-,12)"),
            ("while循环", "【例】while (x) y--;"),
            ("if 和 while语句", "示例：while (x) x--; 10.(jnz,x,-,12)"),
            ("数组访问", "【例】y=b[i,k]; 1.(+,x,k,$1)"),
        )
        prompt = "while (i > 0) c[i,j] = j;"
        question = "写出四元式，c是数组。"
        refs = translation_examples(a, prompt, question)
        self.assertEqual([key[2] for key, _, _ in refs], [4, 3])
        self.assertEqual(translation_examples(a, prompt, "计算循环次数"), [])
        self.assertEqual(translation_examples(a, "Meanwhile (x) y--;", question), [])

    def test_coordinated_actions_do_not_create_new_question_numbers(self):
        group = pages(
            ("记录", "如何记录活动的参与人。"),
            ("构造流图", "流图构造算法。"),
            ("划分基本块", "用入口划分基本块。"),
            ("课堂作业", "【作业2-1】请划分基本块并画出流图。"),
        )
        d = dict(
            id="d",
            kind="lecture",
            sourceCode=False,
            pages=group,
            guides=[dict(anchor=p["n"], title=p["title"], terms=[]) for p in group],
        )
        q = dict(n=4, end=4, title="划分基本块", label="作业2-1", lessons=[])
        refs, gaps = TaskTopics([(d, [q])]).for_question(d, q)
        self.assertEqual([r["n"] for r in refs], [3, 2])
        self.assertFalse(any("part" in r for r in refs))
        self.assertFalse(gaps)
