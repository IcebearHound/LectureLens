"""Layout regressions use generated text and geometry, not a course or font download."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch


def span(text, x, y, size=10, font="CMR10"):
    return dict(
        text=text,
        font=font,
        size=size,
        origin=(x, y),
        color=0,
        bbox=(x, y - size, x + len(text) * size * 0.55, y + size * 0.2),
    )


def line(*spans):
    return dict(
        dir=(1, 0),
        spans=spans,
        bbox=(
            min(s["bbox"][0] for s in spans),
            min(s["bbox"][1] for s in spans),
            max(s["bbox"][2] for s in spans),
            max(s["bbox"][3] for s in spans),
        ),
    )


def block(*lines):
    return dict(type=0, lines=list(lines), bbox=line(*(s for row in lines for s in row["spans"]))["bbox"])


class PDFLayout(TestCase):
    def test_products_and_indices_do_not_turn_into_separate_words(self):
        from server import pdf_layout as pl

        rows = [
            block(line(span("g =", 30, 42, font="CMMI10"))),
            block(line(span("M", 53, 42, font="CMMI10"), span("ij", 59, 44, 7, "CMMI7"))),
            block(line(span("+", 72, 42), span("const", 81, 42, font="CMMI10"), span("2", 109, 42))),
            block(line(span("where ", 25, 61), span("const", 60, 61, font="CMMI10"), span(" = 8", 92, 61))),
        ]
        (region,) = pl._regions(rows, pl.pdf.Rect(0, 0, 300, 400))
        self.assertEqual(region[:2], (0, 3))
        self.assertGreater(region[2].x1, 114)

    def test_display_operator_does_not_lose_its_upper_limit_to_prose(self):
        from server import pdf_layout as pl

        shared = block(
            line(span("We use", 28, 28)),
            line(span("r", 90, 33, 7, "CMMI7")),
            line(span("X", 90, 44, 12, "CMEX10")),
        )
        below = block(line(span("k=0", 90, 55, 7, "CMMI7")))
        blocks, groups = pl._display_boundary([shared, below], [["We use", "r", "X"], ["k=0"]])
        self.assertEqual(groups, [["We use"], ["r", "X"], ["k=0"]])
        (region,) = pl._regions(blocks, pl.pdf.Rect(0, 0, 300, 400))
        self.assertEqual(region[:2], (1, 3))
        self.assertLessEqual(region[2].y0, 26)
        shared["lines"][0]["spans"][0]["text"] = "and"
        blocks, groups = pl._display_boundary([shared, below], [["and r", "X"], ["k=0"]])
        self.assertEqual(groups, [["and r", "X"], ["k=0"]])
        (region,) = pl._regions(blocks, pl.pdf.Rect(0, 0, 300, 400))
        self.assertEqual(region[:2], (0, 2))

    def test_boundaries_keep_brackets_and_connectives_but_not_prose(self):
        from server import pdf_layout as pl

        blocks = [
            block(line(span("For each sample", 60, 20))),
            block(line(span("and", 60, 38)), line(span("u", 90, 51, font="CMMI10"), span(" = ", 98, 51))),
            block(line(span("x", 120, 51, font="CMMI10"), span("2", 126, 46, 7))),
            block(line(span("◆", 140, 51, font="CMEX10"))),
            block(line(span("This is a sentence.", 66, 70))),
            block(line(span("12", 150, 390))),
        ]
        equation, footer = list(pl._regions(blocks, pl.pdf.Rect(0, 0, 300, 400)))
        self.assertEqual(equation[:2], (1, 4))
        self.assertGreater(equation[2].x1, 144)
        self.assertLessEqual(equation[2].y1, 60)
        self.assertEqual(footer[:3], (5, 6, None))

    def test_stacked_scripts_are_one_clickable_equation_in_both_editions(self):
        from server import pdf_layout as pl, translation as tr

        b1 = block(line(span("Find ", 10, 40), span("d", 38, 40, font="CMMI10"), span("+", 44, 36, 7)))
        b2 = block(
            line(
                span("3", 44, 43, 7),
                span(" and ", 50, 40),
                span("d", 78, 40, font="CMMI10"),
                span("+", 84, 36, 7),
            ),
            line(span("5", 84, 43, 7), span(" here.", 92, 40)),
        )
        blocks = [b1, b2]

        class Page:
            rect = pl.pdf.Rect(0, 0, 300, 400)
            rotation_matrix = derotation_matrix = pl.pdf.Matrix(1, 1)

            def get_text(self, *args, **kwargs):
                return dict(blocks=blocks)

        idx = pl.analyze(Page(), blocks, [["Find d+"], ["3 and d+", "5 here."]])
        self.assertEqual(idx["rawJoins"], [1, 2])
        self.assertEqual(idx["joins"], [1, 2])
        self.assertEqual(idx["count"], 1)
        self.assertEqual([s[1] for s in idx["inline"]], ["d+3", "d+5"])
        self.assertEqual([s[0] for s in idx["rawInline"]], ["d+3", "d+5"])
        self.assertFalse(pl._stacked(b1["lines"][0], line(span("3", 44, 64, 7))))
        self.assertFalse(pl._stacked(b1["lines"][0], line(span("3", 86, 43, 7))))
        with patch.object(pl, "for_document", return_value={"1": idx}):
            for protect in (True, False):
                parts = [dict(en=s, type="text") for s in ("Find d+", "3 and d+", "5 here.")]
                if not protect:
                    for p, zh in zip(parts, ("求d+", "3和d+", "5。")):
                        p["zh"] = zh
                parts.append(dict(type="keep", en="scan", ocr=True))
                pages = [dict(n=1, parts=parts)]
                pl.apply_translations(pages, Path(), protect=protect)
                pl.apply_translations(pages, Path(), protect=protect)
                p, scan = pages[0]["parts"]
                self.assertTrue(scan["ocr"])
                self.assertEqual(p["en"], "Find d+3 and d+5 here.")
                self.assertEqual(len(p["mathRuns"]), 2)
                if protect:
                    self.assertNotIn("flag", p)
                    tpl, values, _ = tr.Rules(online=True).prepare(p["en"], p["mathRuns"])
                    self.assertEqual(values, ["d+3", "d+5"])
                    self.assertNotIn("d+", tpl)
                else:
                    self.assertEqual(p["zh"], "求d+3和d+5。")
                    self.assertTrue(p["reflow"])
                    self.assertEqual(pages[0]["issues"], 2)

    def test_inline_operator_keeps_both_limits_in_one_crop_across_editions(self):
        from server import pdf_layout as pl, translation as tr

        # A fraction precedes the operator. The PDF starts a block for
        # each of the denominator, the sum with upper limit, and the body.
        op = span("P", 64, 33, font="CMEX10")
        # A TeX extension font draws the large glyph below its origin.
        op["bbox"] = (64, 32, 70, 43)
        rows = [
            block(line(span("Mean ", 10, 40), span("f =", 38, 40, font="CMMI10"), span("1", 57, 36, 7))),
            block(line(span("n", 57, 44, 7, "CMMI7"))),
            block(line(op, span("n", 70, 36, 7, "CMMI7"))),
            block(
                line(span("i", 70, 44, 7, "CMMI7"), span("=1", 74, 44, 7), span("z", 83, 40, font="CMMI10"))
            ),
            block(line(span("Next topic", 105, 40))),
        ]

        class Page:
            rect = pl.pdf.Rect(0, 0, 300, 400)
            rotation_matrix = derotation_matrix = pl.pdf.Matrix(1, 1)

            def get_text(self, *args, **kwargs):
                return dict(blocks=rows)

        source = ["Mean f =1", "n", "Pn", "i=1z", "Next topic"]
        idx = pl.analyze(Page(), rows, [[s] for s in source])
        self.assertEqual(idx["rawJoins"], [1, 2, 3])
        self.assertEqual(idx["joins"], idx["rawJoins"])
        expression = "f =1nPni=1z"
        self.assertEqual(idx["inline"][0][1], expression)
        self.assertEqual(idx["rawInline"][0][0], expression)
        self.assertEqual(idx["joined"], [[0, "Mean " + expression]])
        for edition in (
            source,
            [source[0] + source[1], *source[2:]],
            [*source[:2], source[2] + source[3], source[4]],
        ):
            parts = [dict(en=s, type="text", zh="旧" + s) for s in edition]
            old = "".join(s["zh"] for s in parts[:-1])
            page = dict(n=1, parts=parts)
            with patch.object(pl, "for_document", return_value={"1": idx}):
                pl.apply_translations([page], Path())
                pl.apply_translations([page], Path())
            merged, next_part = page["parts"]
            self.assertEqual(merged["zh"], old)
            self.assertEqual(merged["flag"], "review")
            self.assertEqual(next_part["en"], "Next topic")
            self.assertEqual(tr.Rules(online=True).mask(merged["en"], merged["mathRuns"])[1], [expression])
        self.assertEqual(pl._pending_joins([{"en": "different"}] * 3, idx), [])
        self.assertFalse(pl._stacked(rows[0]["lines"][0], line(span("P", 200, 33, font="CMEX10"))))
        self.assertFalse(pl._stacked(rows[0]["lines"][0], line(span("P", 64, 65, font="CMEX10"))))

    def test_crop_uses_neighboring_ink_but_not_the_numerator_as_a_boundary(self):
        from server import pdf_layout as pl

        rect = pl.pdf.Rect(50, 89, 190, 111)
        ink = [
            pl.pdf.Rect(45, 78, 191, 93),
            pl.pdf.Rect(45, 103, 170, 115),
            pl.pdf.Rect(65, 90, 70, 93.5),
            pl.pdf.Rect(10, 102, 49, 115),
        ]
        result = pl._trim_neighbors(rect, 100, 10, ink)
        self.assertAlmostEqual(result.y0, 92.2, places=3)
        self.assertAlmostEqual(result.y1, 103.8, places=3)

    def test_roman_function_names_stay_with_their_math_arguments_and_indices(self):
        from types import SimpleNamespace
        from server import pdf_layout as pl, translation as tr

        page = SimpleNamespace(rect=pl.pdf.Rect(0, 0, 300, 400), rotation_matrix=pl.pdf.Matrix(1, 1))
        row = line(
            span("Find ", 10, 40),
            span("Cost(", 38, 40),
            span("z", 66, 40, font="CMMI10"),
            span(")", 72, 40),
            span(" and ", 78, 40),
            span("Gain", 106, 40),
            span("A", 128, 43, 7, "CMMI7"),
            span("(", 132, 40),
            span("x", 138, 40, font="CMMI10"),
            span(")", 144, 40),
            span(" here.", 150, 40),
        )
        runs = list(pl._inline(block(row), page))
        self.assertEqual([r[0] for r in runs], ["Cost(z)", "GainA(x)"])
        self.assertLessEqual(runs[0][1][0], 38 * 10000 / 300)
        for online in (True, False):
            tpl, values, _ = tr.Rules(online=online).prepare("Find Cost(z) and GainA(x) here.", runs)
            self.assertEqual(values, ["Cost(z)", "GainA(x)"])
            self.assertEqual(tpl, "Find [1] and [2] here.")
        # A word followed by a parenthesis across a word space is not a function.
        nearby = line(
            span("sample", 10, 40), span("(", 48, 40), span("v", 54, 40, font="CMMI10"), span(")", 60, 40)
        )
        self.assertFalse(pl._call_head(nearby["spans"], 0))

    def test_legacy_translation_may_reorder_formulas_but_not_change_a_sign(self):
        from server import pdf_layout as pl

        a, b = [10, 20, 50, 60, 1], [50, 20, 90, 60, 2]
        runs = [["a", a], ["a+b", b]]
        self.assertEqual(pl._translated_runs("把 a + b 换成 a。", runs), [["a + b", b], ["a", a]])
        info = dict(count=1, translated=[], inline=[[0, *r] for r in runs])
        part = dict(en="Replace a with a+b", zh="用 a-b 代替 a", type="text")
        page = dict(n=1, parts=[part])
        with patch.object(pl, "for_document", return_value={"1": info}):
            pl.apply_translations([page], Path())
        self.assertTrue(part["mathMissing"])
        self.assertEqual(part["flag"], "review")
        self.assertEqual(page["issues"], 1)

    def test_roman_ligatures_are_repaired_before_translation_not_inside_math(self):
        from server import pdf_layout as pl

        src = [block(line(span("di↵erent shu✏e", 10, 25), span("x↵y", 90, 25, font="CMMI10")))]
        repairs = list(pl._repairs(src))
        self.assertEqual(repairs, [("di↵erent", "different"), ("shu✏e", "shuffle")])
        info = dict(count=1, translated=[], inline=[], repairs=repairs)
        with patch.object(pl, "for_document", return_value={"1": info}):
            for protect in (True, False):
                part = dict(en="A di↵erent shu✏e", type="text", broken=True)
                pl.apply_translations([dict(n=1, parts=[part])], Path(), protect=protect)
                self.assertEqual(part["en"], "A different shuffle")
                self.assertEqual(part.get("repaired", False), not protect)
                self.assertEqual(part.get("broken", False), not protect)
                self.assertEqual(part.get("flag"), None if protect else "review")

    def test_real_pdf_translation_preserves_display_and_long_math(self):
        from server import translation as tr, pdf_layout as pl

        with TemporaryDirectory() as tmp:
            folder = Path(tmp) / "sample"
            folder.mkdir()
            with pl.pdf.open() as doc:
                page = doc.new_page(width=300, height=400)
                page.insert_text((20, 30), "Enter a distance in metres.")
                page.insert_text((80, 84), "u = 2x + 1")
                page.insert_text((20, 130), "How long is the path?")
                doc.save(folder / "document.pdf")
            with patch.object(tr, "ASSETS", Path(tmp)):
                (page,) = tr.read_deck(dict(id="sample", sourceCode=False, pages=[dict(n=1, text="")]))
            self.assertEqual(page["mathBlocks"][0][:2], [1, 2])
            self.assertEqual(page["parts"][1]["type"], "keep")
            self.assertEqual(page["parts"][2]["type"], "text")
            self.assertTrue((folder / "pdf-layout.json.gz").is_file())
        long_math = "$$" + "a + b + " * 120 + "c$$"
        pieces = list(tr._pieces("One line. " + long_math + " Final sentence."))
        self.assertTrue(any(long_math in p for p in pieces))
        self.assertTrue(pieces[-1].endswith("Final sentence."))
        self.assertEqual(
            tr.Rules().prepare("Substitute $r^2$ into $g(r)=4r$."), ("", [], "把$r^2$代入$g(r)=4r$。")
        )

    def test_pdf_export_does_not_orphan_chinese_punctuation(self):
        from server import parallel_pdf as out

        bounds = out.pdf.Rect(0, 0, 300, 400)
        font = out.pdf.Font("cjk")
        for text, runs in [
            ("例" * 30 + "。下一句", []),
            ("例" * 29 + "x，继续。", [["x", [100, 100, 200, 300, 1]]]),
            ("例" * 29 + "（下一行）", []),
        ]:
            rows = list(out._lines(text, runs, font, bounds))
            self.assertGreater(len(rows), 1)
            for row, height in rows:
                self.assertGreater(height, 0)
                self.assertFalse(str(row[0][1]).startswith(("。", "，")))
                self.assertFalse(str(row[-1][1]).endswith("（"))
