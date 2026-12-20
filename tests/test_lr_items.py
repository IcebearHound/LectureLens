"""Small, unrelated build sequences for the original-item checker."""

from unittest import TestCase

from server import lr_items as lr


def sample(lines):
    return (
        dict(text="\n".join(lines), formulas=list(lines)),
        dict(frames=[[dict(action="in", text=x)] for x in lines]),
    )


class ItemEvidence(TestCase):
    def setUp(self):
        self.simple = [
            "I⁽⁰⁾=Closure(H′→∙H): H′→∙H,H→∙q",
            "I⁽¹⁾=Go(I⁽⁰⁾,H):H′→H∙",
            "I⁽²⁾=Go(I⁽⁰⁾,q):H→q∙",
        ]
        self.group = [
            "[H′→∙H,#]\n[H→∙q,#]\nI⁽⁰⁾",
            "H\n[H′→H∙,#]\nI⁽¹⁾",
            "[H→q∙,#]\nz\nI⁽²⁾",
        ]

    def test_read_equations_and_derive_the_grammar(self):
        evidence = lr.analyze(*sample(self.simple))
        self.assertEqual((evidence["mode"], evidence["grammar"], evidence["word"]), ("LR(0)", "H → q", "q"))
        self.assertEqual(evidence["states"][0]["edges"], {"H": 1, "q": 2})
        self.assertEqual([row["accept"] for row in evidence["states"]], [False, True, False])
        self.assertIn("# 时接受", lr.answer(evidence, "I1 是否可以接受？"))
        self.assertEqual(evidence["states"][2]["reductions"], {"H→q": ["#", "q"]})
        self.assertEqual(lr.differences(evidence), [])
        self.assertIn("I0 沿 q 到 I2", lr.answer(evidence, "I₀ 到 I₂ 怎么走？"))
        self.assertEqual(lr.answer(evidence, "I2 到 I1"), "")
        self.assertEqual(lr.answer(evidence, "I11 的项目"), "")
        evidence["moves"].pop()
        derived = lr.answer(evidence, "I0 到 I2")
        self.assertIn("I0 沿 q 到 I2", derived)
        self.assertIn("未单独确认", derived)

    def test_label_check_never_overwrites_source(self):
        page, slides = sample(self.group)
        evidence = lr.analyze(page, slides)
        self.assertEqual(evidence["states"][2]["reductions"], {"H→q": ["#"]})
        [bad] = lr.differences(evidence)
        self.assertEqual(
            (bad["step"], bad["start"], bad["end"], bad["symbol"], bad["printed"]), (3, 0, 2, "q", "z")
        )
        self.assertEqual(bad["pairs"], [["[H→·q,#]", "[H→q·,#]"]])
        self.assertIn("标的是 z", lr.answer(evidence, "第3步"))
        self.assertIn("I0 沿 q", lr.describe(evidence, 3))
        self.assertIn("\nz\n", slides["frames"][2][0]["text"])
        # A stray character outside the group can't identify a transition.
        slides["frames"][2][0]["text"] = self.group[-1].replace("z\n", "")
        slides["frames"][2].append(dict(action="in", text="z"))
        self.assertIsNone(lr.analyze(page, slides))

    def test_negative_boundaries(self):
        page, slides = sample(self.group)
        self.assertIsNone(lr.analyze(dict(page, text="", ocr=page["text"]), slides))
        self.assertIsNone(lr.analyze(dict(page, formulas=[]), slides))
        self.assertIsNone(lr.analyze(dict(page, formulas=page["formulas"][:-1]), slides))
        self.assertIsNone(lr.analyze(page, dict(slides, skipped=1)))
        for mutation in [
            self.simple[:-1],
            self.simple + ["I⁽³⁾=Go(I⁽⁰⁾,q):H→q∙"],
            self.group[:-1] + [self.group[-1].replace(",#", ",d")],
            self.group[:-1] + [self.group[-1].replace("q∙", "∙q")],
            self.group[:-1] + [self.group[-1].replace("q∙", "∙")],
            self.group[:-1] + [self.group[-1].replace("²", "³")],
            self.group + [self.group[-1].replace("q∙", "p∙")],
        ]:
            with self.subTest(mutation=mutation):
                self.assertIsNone(lr.analyze(*sample(mutation)))

    def test_parentheses_are_symbols_and_repeated_marks_are_not_new_moves(self):
        # Two literal parentheses on the right, with different dot positions.
        lines = [
            "I(0)=Closure(R′→·R):R′→·R,R→·()",
            "I(1)=Go(I(0),R):R′→R·",
            "I(2)=Go(I(0),():R→(·)",
            "I(3)=Go(I(2),)):R→()·",
            "I(2)=Go(I(0),()",
        ]
        answer = lr.analyze(*sample(lines))
        self.assertEqual([m["symbol"] for m in answer["moves"]], ["R", "(", ")"])
        self.assertEqual(answer["states"][2]["edges"], {")": 3})

    def test_an_existing_shift_conflict_is_not_a_merge_conflict(self):
        example = dict(
            mode="LR(1)",
            states=[
                dict(items=["R→r·"], edges={}, reductions={}, conflicts={"t": ["移进 I2", "归约 R→r"]}),
                {},
            ],
            merges=[dict(states=[0, 1], added=[])],
            moves=[],
        )
        self.assertIn("移进 I2", lr.answer(example, "I0 怎么冲突了"))
        self.assertIn("没有新增", lr.answer(example, "合并 I0 和 I1 的同心集"))
