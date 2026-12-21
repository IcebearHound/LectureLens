"""Exercise the exact file allowlist without downloading model weights."""

from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import Mock, patch


class Downloads(unittest.TestCase):
    def sample(self, root):
        from server import install_mt

        self.enterContext(patch.object(install_mt, "HOME", Path(root)))
        return install_mt.Model("test", "test", "test", "a/b", "rev", {"model.bin": 4})

    def test_short_and_cancelled_files_never_become_ready(self):
        from server import install_mt

        with TemporaryDirectory() as root:
            model = self.sample(root)
            event = Event()
            with patch.object(install_mt, "urlopen", return_value=BytesIO(b"bad")):
                with self.assertRaisesRegex(ValueError, "不完整"):
                    install_mt.download(model, Mock(), event)
            self.assertFalse(model.installed())
            event.set()
            with patch.object(install_mt, "urlopen", return_value=BytesIO(b"test")):
                with self.assertRaises(InterruptedError):
                    install_mt.download(model, Mock(), event)
            self.assertFalse(model.installed())

    def test_correct_size_publishes_once(self):
        from server import install_mt

        with TemporaryDirectory() as root:
            model = self.sample(root)
            progress = []
            with patch.object(install_mt, "urlopen", return_value=BytesIO(b"test")) as get:
                install_mt.download(model, progress.append, Event())
                install_mt.download(model, progress.append, Event())
                get.assert_called_once()
                self.assertEqual(
                    get.call_args.args[0].full_url, "https://huggingface.co/a/b/resolve/rev/model.bin"
                )
            self.assertTrue(model.installed())
            self.assertEqual(progress, [0, 4, 4])


class HyMT(unittest.TestCase):
    def test_native_translation_prompt_and_truncation(self):
        from server import install_mt, llama_translate

        model = install_mt.model_for("hy-mt3-7b")
        client = Mock()
        client.post.return_value.json.side_effect = [
            {"choices": [{"message": {"content": "可得 [1]"}, "finish_reason": "stop"}]},
            {"choices": [{"message": {"content": "未完成"}, "finish_reason": "length"}]},
        ]
        out = llama_translate.run_batch(client, model, ["It gives [1]", "Given", "It gives [1]"])
        self.assertEqual(out, {"It gives [1]": ("可得 [1]", 0.0), "Given": ("", 0.0)})
        first = client.post.call_args_list[0]
        self.assertEqual(first.args, ("/v1/chat/completions",))
        self.assertEqual(first.kwargs["json"]["model"], "hy-mt3-7b")
        self.assertIn("It gives [1]", first.kwargs["json"]["messages"][0]["content"])
