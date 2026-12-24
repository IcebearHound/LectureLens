"""Lifecycle invariants of the optional Windows deployment, also runnable on Linux."""

import asyncio
from io import BytesIO
from pathlib import Path
import sqlite3
import tempfile
from threading import Event, Lock
from types import SimpleNamespace as State
import unittest
from unittest.mock import Mock, patch
from zipfile import ZipFile

from server import managed, win_runtime


class IdleClock(unittest.TestCase):
    def setUp(self):
        self.now = 0
        self.clock = managed.Activity(5, 7314, lambda: self.now)
        self.state = State(
            studio=State(events={}, downloads=State(thread=None)),
            imports=State(working=Event(), ready=Event()),
            exports=State(thread=None, lock=Lock(), jobs={}),
        )

    def test_status_checks_never_reset_the_deadline(self):
        for method in ("GET", "HEAD"):
            for path in (
                "/api/health",
                "/api/library",
                "/api/control",
                "/api/course/example/studio",
                "/api/course/example/lens/task",
                "/api/studio/offline-models",
                "/wake.js",
            ):
                with self.subTest(path=path), self.clock.request(method, path):
                    self.now += 30
                    self.assertEqual(self.clock.busy(self.state), [])
        self.assertTrue(self.clock.expired(self.state))
        self.clock.minutes = 0
        self.assertFalse(self.clock.expired(self.state))

    def test_user_actions_and_background_jobs_block_shutdown(self):
        for method, path in (
            ("GET", "/api/files/slides/page/1.png"),
            ("GET", "/api/course/c/lens/token/download"),
            ("POST", "/api/studio/offline-models"),
            ("POST", "/api/course/c/study"),
        ):
            with self.clock.request(method, path):
                self.now += 301
                self.assertEqual(["读写资料"], self.clock.busy(self.state))
                self.assertFalse(self.clock.expired(self.state))
            self.assertFalse(self.clock.expired(self.state))
        s = self.state
        alive = State(is_alive=lambda: True)
        for field, key, value, action in (
            (s.studio, "events", {("x", "job"): Event()}, "生成或翻译"),
            (s.studio.downloads, "thread", alive, "模型下载"),
            (s.exports, "thread", alive, "导出"),
        ):
            with patch.object(field, key, value):
                self.now += 301
                self.assertFalse(self.clock.expired(s))
                self.assertEqual(self.clock.busy(s), [action])
            self.assertFalse(self.clock.expired(s))
        for flag in (s.imports.ready, s.imports.working):
            flag.set()
            self.now += 301
            self.assertEqual(self.clock.busy(s), ["导入"])
            flag.clear()
            self.now += 299
            self.assertFalse(self.clock.expired(s))
            self.now += 1
            self.assertTrue(self.clock.expired(s))

    def test_pending_download_survives_idle_until_its_normal_expiry(self):
        self.state.exports.jobs["t"] = State(info={"state": "ready"})
        self.now = 301
        self.assertFalse(self.clock.expired(self.state))
        self.state.exports.jobs.clear()
        self.assertTrue(self.clock.expired(self.state))

    def test_lost_panel_does_not_cancel_an_import(self):
        server = State(should_exit=False)
        task = State(done=lambda: server.should_exit)
        work = self.state.imports.working
        work.set()

        def commands():
            yield ""
            self.assertFalse(self.clock.closing)
            self.assertFalse(server.should_exit)
            work.clear()

        with patch("builtins.print", side_effect=[None, BrokenPipeError()]) as report:
            asyncio.run(managed.supervise(server, task, commands(), self.clock, self.state))
        self.assertEqual(report.call_count, 2)
        self.assertFalse(work.is_set())
        self.assertTrue(server.should_exit)


class ManagedRuntime(unittest.TestCase):
    def test_update_snapshot_includes_committed_wal_and_not_future_writes(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "课程 #1.sqlite"
            db = sqlite3.connect(path)
            try:
                db.execute("PRAGMA journal_mode=WAL")
                db.execute("CREATE TABLE note(value)")
                db.execute("INSERT INTO note VALUES ('original')")
                db.commit()
                managed.snapshot(path)
                db.execute("INSERT INTO note VALUES ('later')")
                db.commit()
                previous = sqlite3.connect(path.with_name("before-update.sqlite"))
                try:
                    self.assertEqual(previous.execute("select * from note").fetchall(), [("original",)])
                finally:
                    previous.close()
                self.assertEqual(db.execute("select count(*) from note").fetchone(), (2,))
            finally:
                db.close()

    def test_base_never_installs_models(self):
        recipe = win_runtime.RECIPE
        entries = [recipe["python"], recipe["node"], *recipe["base"]]
        for item in [*entries, *win_runtime.addon_items(False), recipe["hy"]]:
            self.assertRegex(item["url"], r"^https://[^?]+(?:\.whl|\.zip)$")
            self.assertRegex(item["sha256"], r"^[0-9a-f]{64}$")
            self.assertGreater(item["size"], 0)
        self.assertFalse(any(item in entries for item in [*recipe["quickmt"], recipe["hy"]]))
        for item in entries:
            self.assertNotRegex(
                item["url"].lower(), "huggingface|llama|ctranslate|sentencepiece|gguf|onnxruntime|numpy|pyyaml"
            )

    def test_legacy_quickmt_can_still_use_its_base_dependencies(self):
        recipe = win_runtime.RECIPE
        with tempfile.TemporaryDirectory() as root:
            tools = Path(root)
            expected = [*recipe["base"], recipe["node"]]
            self.assertEqual(win_runtime.base_items(tools), expected)
            addon = tools / win_runtime.ADDONS["quickmt"]
            addon.mkdir()
            (addon / ".ready").touch()
            self.assertEqual(
                win_runtime.base_items(tools), [*recipe["base"], *recipe["quickmt_deps"], recipe["node"]]
            )
            (addon / "numpy").mkdir()
            self.assertEqual(win_runtime.base_items(tools), expected)
            self.assertEqual(win_runtime.addon_items(False)[-2:], recipe["quickmt_deps"])

    def test_large_downloads_are_dispatched_first_but_extracted_in_recipe_order(self):
        pool = Mock()
        pool.submit.side_effect = lambda fn, item, *_: State(result=lambda: item["size"])
        items = [{"size": size} for size in (2, 50, 1, 20)]
        with tempfile.TemporaryDirectory() as root, patch.object(win_runtime, "ThreadPoolExecutor") as executor:
            executor.return_value.__enter__.return_value = pool
            self.assertEqual(win_runtime.install(items, Path(root), Mock(), Event()), [2, 50, 1, 20])
        self.assertEqual([call.args[1]["size"] for call in pool.submit.call_args_list], [50, 20, 2, 1])

    def test_verified_stream_is_committed_without_rereading_temporary_file(self):
        from hashlib import sha256

        url = "https://files.pythonhosted.org/pkg.whl"
        content = b"accepted download"
        response = BytesIO(content)
        response.geturl = lambda: url
        item = dict(url=url, size=len(content), sha256=sha256(content).hexdigest())
        with tempfile.TemporaryDirectory() as root:
            cache = Path(root)
            with (
                patch.object(win_runtime, "urlopen", return_value=response),
                patch.object(win_runtime, "_verified", return_value=False) as cache_check,
            ):
                path = win_runtime.fetch(item, cache, Mock(), Event())
            cache_check.assert_called_once_with(cache / "pkg.whl", item)
            self.assertEqual(path.read_bytes(), content)

    def test_bad_transport_and_partial_downloads_are_not_installed(self):
        class Response(BytesIO):
            def geturl(self):
                return "https://files.pythonhosted.org/pkg.whl"

        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            item = dict(size=3, url=Response().geturl(), sha256="0" * 64)
            (folder / "pkg.whl").write_bytes(b"old")
            with patch.object(win_runtime, "urlopen", return_value=Response(b"bad")):
                with self.assertRaisesRegex(ValueError, "校验"):
                    win_runtime.fetch(item, folder, lambda *_: None, Event())
            self.assertEqual((folder / "pkg.whl").read_bytes(), b"old")
            self.assertFalse(list(folder.glob("*.part")))
            cancel = Event()
            cancel.set()
            with self.assertRaises(InterruptedError):
                win_runtime.fetch(item, folder, lambda *_: None, cancel)
            with self.assertRaisesRegex(ValueError, "来源"):
                win_runtime.fetch(
                    {**item, "url": "http://files.pythonhosted.org/pkg.whl"}, folder, print, Event()
                )

    def test_only_selected_payloads_are_unpacked(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            archive = folder / "runtime.zip"
            with ZipFile(archive, "w") as bundle:
                bundle.writestr("node-win/node.exe", b"node")
                bundle.writestr("node-win/node_modules/npm/file", b"npm")
                bundle.writestr("llama-server.exe", b"server")
                bundle.writestr("llama-bench.exe", b"bench")
                bundle.writestr("lib/ggml.dll", b"ggml")
            for kind, kept in (("node", {"node.exe"}), ("hy", {"ggml.dll", "llama-server.exe"})):
                target = folder / kind
                win_runtime.unpack(archive, target, kind)
                self.assertEqual({p.name for p in target.iterdir()}, kept)
            with ZipFile(archive, "w") as bundle:
                bundle.writestr("../other.txt", "no")
            with self.assertRaisesRegex(ValueError, "无效路径"):
                win_runtime.unpack(archive, folder / "python")
            self.assertFalse((folder / "other.txt").exists())
