"""The portable updater can only stage an exact release and replace its own files."""

from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
from zipfile import ZipFile, ZipInfo

from server import portable, updates


def example(version, build, extras):
    files = dict.fromkeys(updates.REQUIRED, version.encode())
    files.update(extras)
    files["release.json"] = json.dumps(dict(version=version, build=build, files=list(files))).encode()
    return files


class PortableUpdate(unittest.TestCase):
    def setUp(self):
        area = tempfile.TemporaryDirectory()
        self.addCleanup(area.cleanup)
        self.root = Path(area.name)
        self.job = self.root / ".updates/job"
        self.stage = self.job / "new"
        self.job.mkdir(parents=True)
        self.release = updates.Release("fedcba987654", 10, 4, "0" * 64, "新版本")
        self.new = example(self.release.version, 10, {"dist/assets/new.js": b"new"})
        self.old = example("123456789abc", 9, {"dist/assets/old.js": b"old"})
        for name, data in {
            **self.old,
            ".local/notes": b"private",
            ".venv/user": b"user",
            "dist/assets/private.js": b"mine",
        }.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)

    def unpack(self, files):
        archive = BytesIO()
        with ZipFile(archive, "w") as out:
            for name, data in files.items():
                out.writestr("LectureLens/" + name if isinstance(name, str) else name, data)
        updates.unpack(archive, self.stage, self.release)

    def test_owned_switch_and_interrupted_update_recovery(self):
        self.unpack(self.new)
        updates.switch(self.root, self.job)
        self.assertFalse((self.root / "dist/assets/old.js").exists())
        self.assertTrue((self.job / "pending").is_file())
        self.assertEqual((self.root / "start.py").read_bytes(), self.new["start.py"])
        updates.restore(self.root, self.job)
        self.assertFalse((self.root / "dist/assets/new.js").exists())
        for name, data in self.old.items():
            self.assertEqual((self.root / name).read_bytes(), data)
        self.assertEqual((self.root / ".local/notes").read_bytes(), b"private")
        self.assertEqual((self.root / ".venv/user").read_bytes(), b"user")
        self.assertEqual((self.root / "dist/assets/private.js").read_bytes(), b"mine")

    def test_unmanaged_collision_and_source_tree(self):
        self.unpack(self.new)
        self.assertTrue(portable.supported(self.root))
        (self.root / ".git").touch()
        self.assertFalse(portable.supported(self.root))
        (self.root / "dist/assets/new.js").write_bytes(b"mine")
        with self.assertRaisesRegex(ValueError, "未覆盖"):
            updates.switch(self.root, self.job)
        self.assertFalse((self.job / "pending").exists())
        self.assertEqual((self.root / "dist/assets/new.js").read_bytes(), b"mine")

    def test_archive_must_match_its_inventory_and_version(self):
        with self.assertRaisesRegex(ValueError, "版本不匹配"):
            self.unpack(self.old)

    def test_zip_rejects_unowned_paths_and_links(self):
        link = ZipInfo("LectureLens/server/link.py")
        link.external_attr = 0o120777 << 16
        for name in ["../note", ".local/study.sqlite", ".venv/install", "server/../note", link]:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "无效"):
                self.unpack({name: b"invalid"})
        with self.assertRaisesRegex(ValueError, "清单不符"):
            self.unpack({**self.new, "server/extra.py": b"unexpected"})

    def test_transport_digest_and_length_required(self):
        for chunk in [b"bad", b"fake", b"too long"]:
            with patch.object(updates, "_open", return_value=BytesIO(chunk)), self.assertRaises(ValueError):
                updates.download(self.release, self.job / str(len(chunk)), Mock())
        for digest in ["", "0" * 63, "x" * 64]:
            data = dict(format=1, build=1, version="1234567", backend=dict(size=42, sha256=digest))
            with patch.object(updates, "_open", return_value=BytesIO(json.dumps(data).encode())):
                with self.assertRaises(ValueError):
                    updates.latest()


class UpdateGate(unittest.IsolatedAsyncioTestCase):
    async def test_no_downgrade_or_unconfirmed_or_busy_switch(self):
        state = SimpleNamespace(activity=Mock(closing=False))
        state.activity.busy.return_value = []
        server = SimpleNamespace(should_exit=False)
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            (root / "release.json").write_text('{"version":"ab12345","build":10}')
            (root / ".updates").mkdir()
            worker = portable.Updater(root, state, server, "1")
            install = dict(action="install", version="fedcba9")
            with self.assertRaises(ValueError):
                worker.command(install)
            for build in [9, 10, 11]:
                info = updates.Release("fedcba9", build, 100, "0" * 64, "summary")
                with patch.object(updates, "latest", return_value=info):
                    worker.command(dict(action="check"))
                    with self.assertRaises(ValueError):
                        worker.command(dict(action="check"))
                    await worker.task
                self.assertEqual(bool(worker.info), build > 10)
            state.activity.busy.return_value = ["生成或翻译"]
            with self.assertRaisesRegex(ValueError, "生成或翻译"):
                worker.command(install)
            state.activity.busy.side_effect = [[], ["导入"]]
            with patch.object(worker, "stage"):
                worker.command(install)
                await worker.task
            self.assertIn("导入", worker.message)
            self.assertFalse(server.should_exit)
            self.assertFalse(state.activity.closing)
            state.activity.busy.side_effect = None
            state.activity.busy.return_value = []
            with (
                patch.object(updates, "latest", return_value=info),
                patch.object(updates, "download", side_effect=lambda i, p, progress: progress(1)),
            ):
                worker.command(install)
                worker.command(dict(action="cancel"))
                await worker.task
            self.assertIn("已取消", worker.message)
            self.assertFalse(server.should_exit)
            self.assertFalse((root / ".updates/next").exists())
