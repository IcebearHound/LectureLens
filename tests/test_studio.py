"""Portable checks for the adapters, with a loopback MCP peer and no model accounts."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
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
                value = {"tools": [tool("talk", ["messages", "model"])]}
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
                self.assertEqual([v["name"] for v in options["tools"]], ["ask", "talk"])
                self.assertFalse(any(r["method"] == "tools/call" for r in peer.seen))
                with self.assertRaisesRegex(p.ProviderError, "模型名"):
                    p.mcp_request(config, messages)
                self.assertFalse(any(r["method"] == "tools/call" for r in peer.seen))
                self.assertEqual(p.mcp_request(dict(config, mcpModel="fixture"), messages), "只传文字")
                self.assertEqual(p.mcp_request(dict(config, name="ask"), messages), "段落")
                calls = [r["params"] for r in peer.seen if r["method"] == "tools/call"]
                self.assertEqual(len(calls), 2)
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
                p.codex_request([dict(role="user", content=private)], [b"illustration"], SCHEMA), "校验结果"
            )
        self.assertTrue(all(not p.exists() for p in workdirs))
        with patch.object(p, "codex_executable", return_value=None):
            self.assertFalse(p.codex_status()["ready"])
            with self.assertRaises(p.ProviderError):
                p.codex_request([], [], None)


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
        for items in ([], ["误加数字 3 [1][2]"], ["漏一个 [1]"], ["复制[1][1][2]"], ["空", "另一句"]):
            with self.assertRaises(lessons.BadOutput):
                mt.validate(json.dumps({"items": items}), batch)
        self.assertEqual(
            "".join(mt._paragraphs(["A probabilistic classifi-", "cation method."])),
            "A probabilistic classification method.",
        )
        text = "We keep this text. " * 100 + "Here is the last sentence."
        self.assertTrue(list(mt._pieces(text))[-1].endswith("the last sentence."))
