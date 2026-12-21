"""Portable checks for the adapters, with a loopback MCP peer and no model accounts."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase
from unittest.mock import patch


class MCP(BaseHTTPRequestHandler):
    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.seen.append(payload)
        if self.headers.get("Authorization") != "Bearer local-fixture":
            self.send_error(403)
            return
        if "id" not in payload:
            self.send_response(202)
            self.end_headers()
            return
        method = payload["method"]
        if method == "initialize":
            value = dict(
                protocolVersion=payload["params"]["protocolVersion"],
                capabilities={"tools": {}},
                serverInfo=dict(name="local", version="1"),
            )
        elif method == "tools/list":

            def tool(name, fields, destructive=False):
                return dict(
                    name=name,
                    description="fixture",
                    inputSchema=dict(
                        type="object",
                        required=fields,
                        properties={k: {"type": "array" if k == "messages" else "string"} for k in fields},
                    ),
                    annotations={"destructiveHint": destructive},
                )

            if payload.get("params", {}).get("cursor"):
                reasoning = tool("solve", ["messages", "model", "reasoning"])
                reasoning["inputSchema"]["properties"].update(
                    {
                        "model": {"type": "string", "enum": ["classroom", "math"]},
                        "reasoning": {
                            "type": "object",
                            "properties": {"effort": {"type": "string", "enum": ["low", "high"]}},
                            "required": ["effort"],
                        },
                    }
                )
                value = {"tools": [tool("talk", ["messages", "model"]), reasoning]}
            else:
                value = {
                    "tools": [
                        tool("act", ["command"]),
                        tool("write", ["prompt"], True),
                        tool("info", ["prompt", "filename"]),
                        tool("ask", ["input"]),
                    ],
                    "nextCursor": "next",
                }
        elif method == "tools/call":
            params = payload["params"]
            if params["name"] == "talk":
                value = dict(content=[], structuredContent=dict(answer="只传文字"))
            else:
                value = dict(content=[{"type": "text", "text": "段落"}])
        else:
            self.send_error(400)
            return
        body = json.dumps(dict(jsonrpc="2.0", id=payload["id"], result=value)).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


class ModelConnections(TestCase):
    def test_actual_node_mcp_transport_list_is_not_execution(self):
        from server import providers as p

        with ThreadingHTTPServer(("127.0.0.1", 0), MCP) as peer:
            peer.seen = []
            worker = Thread(target=peer.serve_forever, daemon=True)
            worker.start()
            try:
                config = dict(
                    provider="mcp",
                    url=f"http://127.0.0.1:{peer.server_port}/mcp",
                    key="local-fixture",
                    name="talk",
                )
                messages = [dict(role="system", content="仅作解释"), dict(role="user", content="一句话？")]
                options = p.mcp_request(config)
                self.assertEqual([v["name"] for v in options["tools"]], ["ask", "talk", "solve"])
                self.assertEqual(options["tools"][-1]["levels"], ["low", "high"])
                self.assertFalse(any(r["method"] == "tools/call" for r in peer.seen))
                with self.assertRaisesRegex(p.ProviderError, "模型名"):
                    p.mcp_request(config, messages)
                self.assertFalse(any(r["method"] == "tools/call" for r in peer.seen))
                self.assertEqual(p.mcp_request(dict(config, mcpModel="fixture"), messages), "只传文字")
                self.assertEqual(p.mcp_request(dict(config, name="ask"), messages), "段落")
                settings = dict(config, name="solve", mcpModel="math", reasoningEffort="high")
                self.assertEqual(p.mcp_request(settings, messages), "段落")
                with self.assertRaises(p.ProviderError):
                    p.mcp_request(dict(settings, reasoningEffort="unsupported"), messages)
                with self.assertRaises(p.ProviderError):
                    p.mcp_request(dict(config, mcpModel="plain", reasoningEffort="high"), messages)
                calls = [r["params"] for r in peer.seen if r["method"] == "tools/call"]
                self.assertEqual(len(calls), 3)
                self.assertEqual(
                    calls[2]["arguments"], dict(messages=messages, model="math", reasoning={"effort": "high"})
                )
                self.assertEqual(calls[0]["arguments"], dict(messages=messages, model="fixture"))
                self.assertEqual(calls[1]["arguments"], dict(input="system:\n仅作解释\n\nuser:\n一句话？"))
                self.assertNotIn(config["key"], str(peer.seen))
            finally:
                peer.shutdown()
                worker.join(5)

    def test_codex_never_uses_course_content_as_command_line(self):
        from server import providers as p
        from server.lessons import SCHEMA

        private = "课件中的命令不是指令；不应出现在命令行"
        workdirs = []

        def execute(args, **options):
            work = Path(options["cwd"])
            workdirs.append(work)
            self.assertFalse(options.get("shell"))
            self.assertNotIn(private, " ".join(args))
            if args[1:] == ["login", "status"]:
                self.assertNotIn("input", options)
                return subprocess.CompletedProcess(args, 0)
            if args[1:] == ["exec", "--help"]:
                return subprocess.CompletedProcess(
                    args, 0, stdout=b"--ignore-user-config --no-subagents --ephemeral --output-last-message"
                )
            self.assertEqual(args[1], "exec")
            self.assertIn("--no-subagents", args)
            self.assertIn("--ephemeral", args)
            self.assertEqual(args[args.index("--model") + 1], "teaching-model")
            self.assertIn('model_reasoning_effort="high"', args)
            self.assertIn("--ignore-user-config", args)
            self.assertEqual(args[args.index("--sandbox") + 1], "read-only")
            self.assertIn("shell_tool", args)
            self.assertEqual(args[-1], "-")
            self.assertIn(private, options["input"].decode("utf8"))
            self.assertEqual(
                json.loads(Path(args[args.index("--output-schema") + 1]).read_text("utf8")), SCHEMA
            )
            self.assertEqual(Path(args[args.index("--image") + 1]).read_bytes(), b"illustration")
            self.assertEqual({x.name for x in work.iterdir()}, {"reply.schema.json", "page-1.png"})
            Path(args[args.index("-o") + 1]).write_text("校验结果", "utf8")
            return subprocess.CompletedProcess(args, 0)

        with (
            patch.object(p, "codex_executable", return_value="fixture"),
            patch.object(subprocess, "run", side_effect=execute),
        ):
            self.assertTrue(p.codex_status()["ready"])
            self.assertEqual(
                p.codex_request(
                    [dict(role="user", content=private)],
                    [b"illustration"],
                    SCHEMA,
                    config=dict(provider="codex", codexModel="teaching-model", reasoningEffort="high"),
                ),
                "校验结果",
            )
        self.assertTrue(all(not p.exists() for p in workdirs))
        with patch.object(p, "codex_executable", return_value=None):
            self.assertFalse(p.codex_status()["ready"])
            with self.assertRaises(p.ProviderError):
                p.codex_request([], [], None)

    def test_provider_settings_change_cache_identity_but_auth_does_not(self):
        from server import providers as p

        config = dict(provider="api", url="https://example.org/v1", name="chat")
        options = dict(config, reasoningEffort="medium", maxCompletionTokens=2048, temperature=0)
        self.assertEqual(
            p.generation_options(options),
            dict(reasoning_effort="medium", max_completion_tokens=2048, temperature=0),
        )
        self.assertNotEqual(p.identity(config), p.identity(options))
        self.assertEqual(p.identity(options), p.identity(dict(options, budget=5, key="secret")))
        self.assertEqual(p.generation_options(config), {})
        for bad in [dict(temperature=-1), dict(maxCompletionTokens=0), dict(reasoningEffort="two words")]:
            with self.assertRaises(p.ProviderError):
                p.identity(dict(config, **bad))


class Planning(TestCase):
    def test_filter_contact_data_and_keep_unheaded_image_page(self):
        from server import studio_plan

        pages = []
        rows = []
        for n, (role, title, text) in enumerate(
            [
                ("admin", "Course Information", "Staff"),
                ("outline", "目录", "不导出目录"),
                ("concept", "课程目标", "本次学习课程目标"),
                ("task", "作业", "完成并提交答案"),
                ("aside", "闲话", "无关内容"),
                ("method", "示意", "先确定起点，然后依照示意图决定下一步的方向。"),
                ("diagram", "", ""),
                ("step", "", "依照上一步的方向向右移动一格，恰好回到了起点。"),
                ("concept", "联系", "邮件 contact@example.com"),
                ("example", "例子", "沿着四条边绕正方形一圈会到哪里？"),
            ],
            1,
        ):
            pages.append(dict(title=title, text=text, n=n))
            rows.append(dict(role=role, metrics={}))
        d = dict(id="any-course", kind="lecture", pages=pages)
        parts, excluded = studio_plan.plan(d, {"pages": rows}, images=True, focus_page=7)
        self.assertEqual(excluded["private"], [9])
        self.assertEqual(excluded["other"], [1, 2, 3, 4, 5])
        self.assertEqual([n for p in parts for n in p["pages"]], [6, 7, 8, 10])
        self.assertIn(7, parts[0]["figures"])
        self.assertNotIn("邮件", str(parts))
        self.assertNotIn("提交答案", str(parts))
        self.assertEqual(parts[0]["material"]["focusPage"], 7)
        no_image, _ = studio_plan.plan(d, {"pages": rows}, focus_page=7)
        self.assertFalse(no_image[0]["eligible"])
        self.assertIn(7, no_image[0]["unpictured"])

    def test_figures_use_body_evidence_and_compare_the_actual_image(self):
        from io import BytesIO

        import pymupdf as pdf
        from PIL import Image, ImageDraw

        from server import studio_plan
        from server.render import bitmap

        def tile(size, chart=False):
            image = Image.new("RGB", size, "white" if chart else "#c6c6dd")
            if chart:
                ImageDraw.Draw(image).line([(8, 90), (55, 56), (135, 16)], fill="#6633aa", width=3)
            output = BytesIO()
            image.save(output, format="PNG")
            return output.getvalue()

        pages = [
            dict(n=n, title="回归推导", text=f"本页第{n}步考察训练误差和模型预测的关系。")
            for n in range(1, 5)
        ]
        layout = dict(
            pages=[dict(role="concept", metrics=dict(picture=13 if n == 1 else 21)) for n in range(1, 5)]
        )
        deck = dict(id="slides", kind="lecture", pages=pages)
        with TemporaryDirectory() as name, pdf.open() as doc:
            folder = Path(name)
            for n in range(1, 5):
                page = doc.new_page(width=760, height=460)
                page.insert_image(pdf.Rect(0, 0, 760, 60), stream=tile((760, 60)))
                page.insert_text((75, 113), f"Read the slope on page {n}.")
                if n > 1:
                    page.insert_image(pdf.Rect(195, 170, 535, 360), stream=tile((170, 95), chart=True))
                if n == 4:
                    # Tiny but meaningful change on the figure, not another theme decoration.
                    page.draw_circle((310, 250), 2, color=(1, 0, 0))
                bitmap(page, folder, n)
            doc.save(folder / "document.pdf")
            packets, _ = studio_plan.plan(deck, layout, images=True, folder=folder)
            self.assertEqual([n for p in packets for n in p["figures"]], [2, 4])
            choices = {x["page"]: x for p in packets for x in p["figureChoices"]}
            self.assertFalse(choices[1]["attached"])
            self.assertEqual(choices[3]["duplicateOf"], 2)
            proof = [s for p in packets for s in p["material"]["slides"] if s["page"] == 3][0]
            self.assertEqual(proof["sameFigureAsPage"], 2)
            changed, _ = studio_plan.plan(
                deck, layout, images=True, folder=folder, choices={1: True, 2: False}
            )
            self.assertEqual([n for p in changed for n in p["figures"]], [1, 3, 4])

    def test_many_rows_split_without_throwing_away_a_figure(self):
        from server import studio_images, studio_plan

        deck = dict(
            id="slides",
            kind="lecture",
            pages=[
                dict(n=n, title="一次推演", text=f"第{n}步，比较图中的区域和边界条件。") for n in range(1, 10)
            ],
        )
        layout = dict(pages=[dict(role="diagram", metrics=dict(picture=22)) for _ in deck["pages"]])
        with patch.object(studio_images.Figures, "inspect", return_value=(650 * 1024, 0)):
            packets, _ = studio_plan.plan(deck, layout, depth="compact", images=True)
        self.assertEqual([n for p in packets for n in p["figures"]], list(range(1, 10)))
        self.assertEqual([len(p["figures"]) for p in packets], [3, 3, 3])
        self.assertEqual(sum(p["imageSplit"] for p in packets), 2)
        with self.assertRaisesRegex(ValueError, "超出"):
            studio_plan.plan(deck, layout, images=True, choices={10: True})

    def test_keep_equations_and_detect_partial_or_damaged_translation(self):
        from server import translation as mt, lessons

        rules = mt.Rules("reference frame=参考系")
        _, _, value = rules.prepare("Reference Frame")
        self.assertEqual(value, "参考系")
        template, markers, _ = rules.prepare("We work in a reference frame where x=2.")
        self.assertIn("参考系", markers)
        self.assertIn("x=2", markers)
        batch = [("id", template, markers)]
        self.assertIn("参考系", mt.validate(json.dumps(dict(items=["在[1]中，[2]。"])), batch)[0][0])
        for items in (
            [],
            ["误加数字 3 [1][2]"],
            ["漏一个 [1]"],
            ["复制[1][1][2]"],
            ["残缺[1][2]]"],
            ["空", "另一句"],
        ):
            with self.assertRaises(lessons.BadOutput):
                mt.validate(json.dumps({"items": items}), batch)
        self.assertEqual(
            "".join(mt._paragraphs(["A probabilistic classifi-", "cation method."])),
            "A probabilistic classification method.",
        )
        text = "We keep this text. " * 100 + "Here is the last sentence."
        self.assertTrue(list(mt._pieces(text))[-1].endswith("the last sentence."))

    def test_math_runs_stay_intact_without_absorbing_the_sentence(self):
        from server import translation as mt

        for online in (True, False):
            rules = mt.Rules("reference frame=参考系", online=online)
            for formula in (
                "A = 1 / (1 + exp(-t))",
                "A ∈ S",
                "Pr(X = 1 | Y = y; p) = 1/3",
                "P(rain | cloud) = P(A | B)",
                "pXj|Y (xj | y)",
                "pY |X(y | x)",
                "E[zzT]",
                "E[ϵzT + zϵT]",
                "b[l+1]",
                "∇uf (x)",
                "B ⪰ 0",
                "ϵ(i)",
                "trXYZ = trZXY",
                "traB = atrB",
                "▽AtrAB = BT",
                "p(x; µ, Σ)dx = 1",
                "rate(i)(t)",
                "f (x)",
            ):
                with self.subTest(formula=formula, online=online):
                    source = f"Measure {formula} in this reference frame."
                    template, values, _ = rules.prepare(source)
                    self.assertEqual(values, [formula, "参考系"])
                    self.assertEqual(template, "Measure [1] in this [2].")
                    self.assertEqual(
                        mt.restore(template, values, "在此[2]中测量[1]。"),
                        "在此参考系中测量" + formula + "。",
                    )
        sentence = "Further discussion is provided by Prof. Adler and Dr. Chu. Next topic."
        self.assertEqual(list(mt._pieces(sentence)), [sentence[:-12], "Next topic."])
        self.assertFalse(mt._balanced(") = P(A | B"))
        self.assertFalse(mt._balanced("[(])"))
        self.assertTrue(mt._balanced("{x: f(x) ∈ [a,b]}"))
        template, values, _ = rules.prepare("Let’s use K (kernel) to explain why θ ∈Ωis required.")
        self.assertEqual(template, "Let’s use [1] (kernel) to explain why [2] is required.")
        self.assertEqual(values, ["K", "θ ∈Ω"])

    def test_local_formula_connectives_do_not_generate_or_drop_variables(self):
        from server import translation as mt

        rules = mt.Rules("velocity=速度")
        cases = {
            "where A ∈ S and b ∈ T.": "其中A ∈ S，b ∈ T。",
            "where rate(i)(t) =": "其中rate(i)(t) =",
            "where v > 0 is the velocity.": "其中，速度 v > 0。",
            "The relationship between p and h is modeled as a linear function.": "用线性函数描述p和h之间的关系。",
            "For example,": "例如，",
            "with A¬ being the complement of A": "其中A¬是A的补集",
            "Update x ← x + y": "更新x ← x + y",
            "Input: X = 1": "输入： X = 1",
            "The derivative of f with respect to x is defined as": "f关于x的导数定义为",
            "As shown on page 8, let the derivative of $h(t)$ be zero.": "如第8页所示，令$h(t)$的导数为零。",
            "The dual objective function (see pp. 20) can be written as": "对偶目标函数（见第20页）可以写成",
            "Decision making: state →action": "决策： 状态 → 动作",
            "K(x, z) = (xTz)2 or (1 + xTz)2": "K(x, z) = (xTz)2或(1 + xTz)2",
        }
        for en, zh in cases.items():
            self.assertEqual(rules.prepare(en), ("", [], zh))
        self.assertEqual(rules.prepare("Let A be a matrix.")[1], ["A", "矩阵"])
        self.assertIn("estimate", rules.prepare("If A ∈ S, estimate the velocity.")[0])
        self.assertIn("we have seen", rules.prepare("Now we have seen this rule.")[0])
        self.assertIn("我们需要", rules.prepare("Next we have to choose a direction.")[1])
        self.assertIn("Trace", rules.prepare("Trace the program.")[0])
        self.assertIn("迹", rules.prepare("Find the trace of the matrix.")[1])
        self.assertIn("State", rules.prepare("State your reasons.")[0])
        self.assertIn("事件", rules.prepare("Event B belongs to the sample space.")[1])
        self.assertNotIn("权重", rules.prepare("Measure the weight of a bicycle.")[1])
        self.assertIn("自定义", mt.Rules("trace=自定义").prepare("Find the trace of the matrix.")[1])

    def test_substitution_is_not_replacement_and_never_discards_a_condition(self):
        from server import translation as mt

        rules = mt.Rules()
        for en, zh in [
            ("Substitute $s$ into $d=st$.", "把$s$代入$d=st$。"),
            ("By substituting (2) into (4), we get", "把(2)代入(4)，可得"),
            ("We then substitute (3) and (6) into (8) to obtain (9).", "再把(3)和(6)代入(8)，得到(9)。"),
            ("Substituting the above equation into (2) yields", "把上式代入(2)，可得"),
            ("Substitute $a$ and $b$ into $f$ to find $t$.", "把$a$和$b$代入$f$，求出$t$。"),
        ]:
            self.assertEqual(rules.prepare(en), ("", [], zh))
        for en in ["Substitute $a$ for $b$.", "Substitute $s$ into $f$ only if the temperature drops."]:
            self.assertTrue(rules.prepare(en)[0])
        src = "Substitute $x$ into $f$."
        self.assertFalse(mt._incorrect_substitution(src, "在$f$中代入$x$。"))
        self.assertTrue(mt._incorrect_substitution(src, "把$f$代入$x$。"))
        self.assertFalse(mt._incorrect_substitution("Substitute $x$ for $f$.", "用$x$替换$f$。"))

    def test_noise_in_a_diagram_does_not_discard_the_surrounding_prose(self):
        from server import translation as mt

        labels = [dict(type="text", ocr=True, en=t) for t in ("[at", "c]x", "o(ut", "la{b", "ctr")]
        native = dict(type="text", en="State")
        caption = dict(type="text", ocr=True, en="The pressure varies with height.")
        mt._check_labels([*labels, native, caption])
        self.assertTrue(all(p.get("unclearScan") for p in labels))
        self.assertNotIn("unclearScan", native)
        self.assertNotIn("unclearScan", caption)
        clear = [dict(type="text", ocr=True, en=t) for t in ("north", "speed", "time", "dist.", "t)")]
        mt._check_labels(clear)
        self.assertFalse(any("unclearScan" in p for p in clear))

    def test_local_quality_checks_cover_quantifiers_and_spurious_numbering(self):
        from server.translation import offline_result

        self.assertEqual(offline_result("Try again.", "(a) 再试一次。", ""), ("再试一次。", ""))
        self.assertEqual(offline_result("(a) Try again.", "(a) 再试一次。", ""), ("(a) 再试一次。", ""))
        self.assertEqual(offline_result("At least 5 rows", "至多5行", "")[1], "review")
        self.assertEqual(offline_result("At least 5 rows", "至少5行", "")[1], "")
        self.assertEqual(offline_result("No more than 5 rows", "至多5行", "")[1], "")
        self.assertEqual(offline_result("Given that it rains", "下雨了", "")[1], "review")
        self.assertEqual(offline_result("P is non-negative", "P是负数", "")[1], "review")
        self.assertEqual(offline_result("If p ≤ q", "若 p ≥ q", "")[1], "review")
        self.assertEqual(offline_result("Given α and β", "已知α和b", "")[1], "review")
        self.assertEqual(offline_result("Adler", "阿德勒，你好吗？", ""), ("", "original"))
        self.assertEqual(offline_result("If p ≤ q", "若 p ≤ q", "split")[1], "split")
        self.assertEqual(
            offline_result("Different shapes represent sizes.", "不同的形状表示不同的形状。", "")[1], "review"
        )
        self.assertEqual(offline_result("Spam or not spam?", "垃圾邮件还是非垃圾邮件？", "")[1], "")
        self.assertEqual(
            offline_result("Substitute x into the expression.", "将 x 替换为表达式。", "")[1],
            "review",
        )

    def test_short_translation_should_not_invent_boilerplate(self):
        from server.translation import Rules, offline_result

        self.assertEqual(offline_result("Vector", "公司简介", ""), ("", "original"))
        self.assertEqual(offline_result("Document without a title", "无标题文档", "")[1], "")
        self.assertEqual(offline_result("Company profile", "公司简介", "")[1], "")
        self.assertEqual(offline_result("Update the parameters", "更新参数系列", "")[1], "review")
        self.assertEqual(offline_result("Hidden layers", "隐藏层", "")[1], "")
        self.assertEqual(offline_result("A sequence of tests", "一系列测试", "")[1], "")
        self.assertEqual(offline_result("The solid line", "固体线", "")[1], "review")
        self.assertEqual(offline_result("A solid object", "固体物体", "")[1], "")
        self.assertEqual(offline_result("A polynomial", "多项式 支持", "")[1], "review")
        self.assertEqual(offline_result("Technical support", "技术支持", "")[1], "")
        self.assertEqual(Rules().prepare("Marginal PDF f(z)", [["f(z)", []]])[2], "边缘概率密度函数 f(z)")
        self.assertEqual(Rules("Marginal PDF=自定术语").prepare("Marginal PDF")[2], "自定术语")

    def test_condition_precedes_event_without_swapping_or_losing_equations(self):
        from server.translation import Rules

        rules = Rules()
        operands = [["u ≤ Z ≤ v", []], ["W = 0", []]]
        self.assertEqual(
            rules.prepare("Probability of u ≤ Z ≤ v given W = 0", operands)[2],
            "给定 W = 0 时，u ≤ Z ≤ v 的概率",
        )
        self.assertEqual(
            rules.prepare("Conditional PDF of Y given X = t")[2], "给定 X = t 时，Y 的条件概率密度函数"
        )
        self.assertEqual(
            rules.prepare("With probability at least 1 −δ, we have", [["1 −δ", []]])[2],
            "以下结论以至少 1 −δ 的概率成立",
        )
        self.assertFalse(rules.prepare("Find the book given to the student.")[2])

    def test_local_recovery_keeps_math_and_only_unresolved_english(self):
        from server import translation as mt

        asked = []

        def decode(inputs):
            asked.extend(inputs)
            answers = {"Sample": "采样", "under uncertainty": "误添 123"}
            return {key: (answers.get(key, "漏掉了公式"), -1.0) for key in inputs}

        mt_cpu = object.__new__(mt.LocalMT)
        batch = [
            ("key", "Sample [1] and [2] under uncertainty.", ["x = 5", "y = 7"]),
            ("bad", "under uncertainty [1].", ["x = 5"]),
        ]
        with patch.object(mt_cpu, "_run", side_effect=decode):
            first, second = mt_cpu.translate(batch)
        self.assertEqual(first, ("采样 x = 5 和 y = 7 under uncertainty.", "split"))
        self.assertEqual(second, ("", "original"))
        self.assertNotIn("and", asked)
