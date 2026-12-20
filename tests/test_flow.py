"""Properties of the local data-flow check, independent of the bundled course."""

from copy import deepcopy
from unittest import TestCase
from server import flow


def program():
    return dict(
        n=9,
        section="4.2 到达定值分析",
        text="一个带自环的程序",
        connectors=3,
        diagram={
            "nodes": [
                dict(id="aa", label="13.(+,i,1,i)\n14.(j<,i,n,13)"),
                dict(id="bb", label="10.(proc,f,-,-)\n11.(def,-,-,n)\n12.(=,1,-,i)"),
                dict(id="cc", label="15.(endp,f,-,-)"),
            ],
            "edges": [dict(start="bb", end="aa"), dict(start="aa", end="cc")],
        },
        tables=[
            [
                ["", "in", "out"],
                ["B₂", "{13,12,11}", "{11,13}"],
                ["B₁", "∅", "{12,11}"],
                ["B₃", "{11,13}", "{11,13}"],
            ]
        ],
        formulas=["ud(13,i)={13,12}", "du(12,i)={13}", "du(13,i)={14,13}"],
    )


class Dataflow(TestCase):
    def test_self_loop_and_use_before_definition(self):
        p = program()
        x = flow.analyze(p)
        self.assertEqual(x["edges"][1], dict(start=1, end=1, bound=False, reason="14 跳到 13"))
        c = x["checks"][0]
        self.assertEqual(len(c["rounds"]), 2)
        self.assertEqual(c["rounds"][0][1], ["{11,12}", "{11,13}"])
        self.assertEqual(c["rounds"][1][1], ["{11,12,13}", "{11,13}"])
        self.assertFalse(flow.mismatches(x))
        self.assertEqual(sum(v.get("match", False) for v in x["ud"] + x["du"]), 3)
        self.assertIn("上次循环", flow.answer(x, "UD（13，i）"))
        self.assertIn("{13,14}", flow.answer(x, "du(13,i)"))
        self.assertTrue(flow.answer(x, "in(B₂)").endswith("第2轮 {11,12,13}"))
        self.assertEqual(
            {(s["n"], s["v"], d) for s in x["ud"] for d in s["links"]},
            {(u, s["v"], s["n"]) for s in x["du"] for u in s["links"]},
        )
        p["tables"][0][1][1] = "{11,12}"
        self.assertEqual(flow.mismatches(flow.analyze(p))[0]["derived"], "{11,12,13}")
        p["tables"][0][1][1] = ""
        self.assertIsNone(flow.analyze(p))

    def test_branch_targets_missing_connections_and_unrecognized_instructions(self):
        for old, new in [("13.(+", "14.(+"), ("13.(+", "13.(call"), ("n,13", "n,12"), ("n,13", "n,10")]:
            p = program()
            v = p["diagram"]["nodes"][0]
            v["label"] = v["label"].replace(old, new)
            self.assertIsNone(flow.analyze(p))
        p = program()
        p["diagram"]["edges"][0]["end"] = "cc"
        self.assertIsNone(flow.analyze(p))
        p = program()
        p["connectors"] += 1
        self.assertIsNone(flow.analyze(p))

    def test_external_exit_condition_is_not_a_transcription_error(self):
        p = program()
        p["section"] = "任意路径反向流分析"
        p["tables"] = [
            [["基本块", "in", "out"], ["B1", "∅", "{i,n}"], ["B2", "{i,n}", "{i,n}"], ["B3", "∅", "∅"]],
            [
                ["基本块", "in", "out"],
                ["B1", "{c}", "{i,n,c}"],
                ["B2", "{i,n,c}", "{c,i,n}"],
                ["B3", "{c}", "{c}"],
            ],
        ]
        data = flow.analyze(p)
        self.assertEqual([x["boundary"] for x in data["checks"]], ["∅", "{c}"])
        self.assertFalse(flow.mismatches(data))
        self.assertEqual([x["compared"] for x in data["checks"]], [5, 5])

    def test_join_rounds_only_with_a_matching_matrix_and_exact_numbering(self):
        first = program()
        first["text"] = "求未初始化变量集合第1轮迭代"
        first["tables"] = []
        first["formulas"] = ["in(B₁)={n,i}", "out(B₁)=∅", "in(B₂)=∅", "out(B₂)=∅", "in(B₃)=∅", "out(B₃)=∅"]
        second = dict(
            n=10,
            text="求未初始化变量集合第2轮迭代",
            formulas=first["formulas"][2:],
            tables=[
                [["", "gen", "killed"], ["B₁", "", "{i}"], ["B₂", "", "{i}"], ["B₃", "", ""]],
                [["", "in", "out"], ["B₁", "{i,n}", "∅"], ["B₂", "∅", "∅"], ["B₃", "∅", "∅"]],
            ],
        )
        self.assertEqual(flow.analyze(first)["checks"][0]["equations"], 6)
        derived = flow.analyze(second, first)
        diff = flow.mismatches(derived)
        self.assertEqual(len(diff), 1)
        self.assertEqual(diff[0]["substitution"], "{n}")
        self.assertEqual(diff[0]["derived"], "{i,n}")
        for edit in [dict(n=11), dict(text="求活跃变量集合第2轮迭代")]:
            self.assertIsNone(flow.analyze(second | edit, first))
        altered = deepcopy(second)
        altered["tables"][1][2][1] = "{i}"
        self.assertIsNone(flow.analyze(altered, first))
        self.assertIsNone(flow.analyze(second))

    def test_assignment_to_operand_disqualifies_availability_not_anticipability(self):
        p = program()
        p["tables"] = [[["", "inAe", "outAe"], ["B1", "∅", "∅"], ["B2", "∅", "∅"], ["B3", "∅", "{(+,i,1)}"]]]
        result = flow.analyze(p)["checks"][0]
        self.assertEqual(result["effects"][1], ["∅", "{(+,i,1)}"])
        p["tables"][0][0] = ["", "inVb", "outVb"]
        result = flow.analyze(p)["checks"][0]
        self.assertEqual(result["effects"][1], ["{(+,i,1)}", "∅"])
        self.assertEqual(result["rounds"][-1][1], ["{(+,i,1)}", "∅"])
