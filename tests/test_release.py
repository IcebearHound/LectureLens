"""Public release checks: run against the exact output of npm run build:pages."""

from pathlib import Path
import re
import json
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

from test_pages import reference_names
from server import updates

ROOT = Path(__file__).resolve().parents[1]
ZIP = ROOT / "dist-pages/LectureLens-Backend.zip"


class BackendRelease(unittest.TestCase):
    def setUp(self):
        if not ZIP.exists():
            if (ROOT / "dist-pages/index.html").exists():
                self.fail("Pages was built without the backend ZIP")
            self.skipTest("build:pages creates the backend ZIP")

    def test_file_inventory_and_references(self):
        with ZipFile(ZIP) as archive:
            self.assertIsNone(archive.testzip())
            names = set(archive.namelist())
            self.assertEqual(len(names), len(archive.filelist))
            self.assertTrue(
                all(n.startswith("LectureLens/") and ".." not in n and "\\" not in n for n in names)
            )
            files = {n.removeprefix("LectureLens/") for n in names}
            release = json.loads(archive.read("LectureLens/release.json"))
            with tempfile.TemporaryDirectory() as temp:
                candidate = updates.Release(release["version"], release["build"], ZIP.stat().st_size, "", "")
                updates.unpack(ZIP, Path(temp), candidate)
            self.assertCountEqual(release["files"], files - {"release.json"})
            self.assertRegex(release["version"], r"^[0-9a-f]{12}$")
            required = {
                "先读我.txt",
                "启动学习平台.cmd",
                "安装离线英译中.cmd",
                "PREBUILT",
                "start.py",
                "requirements.txt",
                "requirements-mt.txt",
                "server/lens.py",
                "server/lens_routes.py",
                "server/author.py",
                "server/control.py",
                "server/thumbnail_gpu.py",
                "server/win_runtime.py",
                "server/runtime.lock.json",
                "server/managed.py",
                "server/updates.py",
                "server/portable.py",
                "server/author_routes.py",
                "server/install_mt.py",
                "server/llama_translate.py",
                "server/pdf_layout.py",
                "server/narrative.py",
                "server/review_points.py",
                "docs/Agent编排.md",
                "docs/Windows部署.md",
                "server/ocr.ps1",
                "src/term-case.json",
                "src/term-context.json",
                "src/homework-rules.json",
                "server/lens_tutor.py",
                "materials/translation.tsv",
                "dist/index.html",
                "dist/mark.svg",
                "dist/wake.js",
                "dist/third-party.md",
                "dist/pdfjs/LICENSE",
                "scripts/THIRD-PARTY.txt",
            }
            self.assertFalse(required - files)
            for name in files:
                self.assertNotRegex(
                    name,
                    r"(?i)(?:^|/)(?:\.|_+pycache__|inbox|library|node_modules|deep/)|(?:\.pptx?|\.docx?|\.epub|\.pdf|\.sqlite.*|\.lens|\.key|\.env|\.pem|\.map|\.gz)$",
                )
                self.assertNotIn(name, {"materials/homework.tsv", "materials/compiler-hints.tsv"})
                if name.startswith("server/"):
                    self.assertEqual(archive.read("LectureLens/" + name), (ROOT / name).read_bytes(), name)
            entry = archive.read("LectureLens/dist/index.html").decode()
            self.assertIn(
                f'name="lecturelens-release" content="{release["version"]}" data-build="{release["build"]}"',
                entry,
            )
            self.assertIn(b"markdown-it", archive.read("LectureLens/dist/third-party.md"))
            scripts = re.findall(r'src="\./(assets/[^"]+\.js)"', entry)
            self.assertTrue(scripts)
            for js in scripts:
                self.assertIn("dist/" + js, files)
            self.assertTrue(any(n.startswith("dist/assets/pdf.worker") and n.endswith(".mjs") for n in files))
            self.assertNotIn(b"\n", archive.read("LectureLens/启动学习平台.cmd").replace(b"\r\n", b""))
            installer = archive.read("LectureLens/安装离线英译中.cmd")
            self.assertIn(b"requirements-mt.txt", installer)
            self.assertNotIn(b"server.install_mt", installer)
            pages = ROOT / "dist-pages"
            shared = {p.relative_to(pages).as_posix() for p in pages.rglob("*") if p.is_file() and p != ZIP}
            references = {name for name in shared if name.startswith("compiler-originals/")}
            self.assertEqual(references, {"compiler-originals/" + name for name in reference_names()})
            for name in references:
                self.assertEqual((pages / name).read_bytes(), (ROOT / "public" / name).read_bytes(), name)
            shared -= references
            catalog = json.loads((ROOT / "site/published-courses.json").read_bytes())
            staged = {name for name in shared if name.startswith("courses/")}
            published = {name for name in staged if name.endswith(".lens")}
            if staged:  # CI stages the release assets after the backend ZIP is built.
                expected = {
                    f"courses/{catalog['release']}/{item['slug']}.lens": item
                    for item in catalog["courses"]
                }
                self.assertEqual(published, set(expected))
                inventory = set(expected)
                for name, item in expected.items():
                    self.assertEqual((pages / name).stat().st_size, item["size"])
                    base = name.removesuffix(".lens") + "/"
                    inventory.add(base + "core.zip")
                    with ZipFile(pages / name) as full, ZipFile(pages / (base + "core.zip")) as core:
                        shared_json = {"manifest.json", "book.json", "atlas.json", "study.json"}
                        self.assertEqual(set(core.namelist()), shared_json | {"resources.json"})
                        for key in shared_json:
                            self.assertEqual(core.read(key), full.read(key), key)
                        resources = json.loads(core.read("resources.json"))
                        doc_files = {
                            key for key in full.namelist()
                            if re.fullmatch(r"docs/[a-z0-9-]+/(?:source\.[a-z]+|document\.pdf|frames\.pdf|steps\.json|translation\.json)", key)
                        }
                        self.assertEqual(set(resources["files"]), doc_files)
                        self.assertEqual(set(resources["layers"]), {
                            key for key in full.namelist() if key.endswith(("/raw.json.gz", "/scan.json.gz"))
                        })
                        for key, size in (resources["files"] | resources["layers"]).items():
                            target = base + re.sub(r"/source\.[a-z]+$", "/source.bin", key)
                            inventory.add(target)
                            self.assertEqual(size, full.getinfo(key).file_size)
                            self.assertEqual((pages / target).read_bytes(), full.read(key), key)
                        previews = set()
                        for deck in json.loads(core.read("book.json"))["decks"]:
                            numbers = {1}
                            for lesson in deck.get("lessons", []):
                                numbers.add(lesson["figure"]["page"])
                                numbers.update(s["page"] for s in lesson["steps"])
                            previews.update(f"docs/{deck['id']}/{n}.jpg" for n in numbers)
                        self.assertEqual(set(resources["previews"]), previews)
                        for key, size in resources["previews"].items():
                            inventory.add(base + key)
                            image = (pages / (base + key)).read_bytes()
                            self.assertEqual(len(image), size)
                            self.assertTrue(image.startswith(b"\xff\xd8"))
                self.assertEqual(staged, inventory)
                shared -= staged
            if "windows.json" in shared or "LectureLens-Launcher.exe" in shared:
                info = json.loads((pages / "windows.json").read_bytes())
                exe = pages / "LectureLens-Launcher.exe"
                self.assertEqual(info["format"], 1)
                self.assertEqual(info["version"], release["version"])
                self.assertEqual(info["build"], release["build"])
                self.assertRegex(info["version"], r"^[0-9a-f]{7,40}$")
                self.assertEqual(info["launcher"]["size"], exe.stat().st_size)
                self.assertEqual(info["backend"]["size"], ZIP.stat().st_size)
                self.assertEqual(exe.read_bytes()[:2], b"MZ")
                shared -= {"windows.json", "LectureLens-Launcher.exe"}
            self.assertEqual(shared, {name[5:] for name in files if name.startswith("dist/")})
            for name in shared:
                self.assertEqual((pages / name).read_bytes(), archive.read("LectureLens/dist/" + name), name)
            self.assertFalse(any(n.endswith((".gguf", ".spm.model", "model.bin")) for n in files))
            self.assertEqual({p.relative_to(pages).as_posix() for p in pages.rglob("*.lens")}, published)

    def test_bridges_need_no_node_modules(self):
        with tempfile.TemporaryDirectory() as folder, ZipFile(ZIP) as archive:
            for n in archive.namelist():
                if re.fullmatch(r"LectureLens/scripts/[\w-]+\.mjs", n):
                    archive.extract(n, folder)
            # No server or credentials: both programs must start and handle invalid input themselves.
            for bridge, code, message in [("model-client", 0, "connection"), ("lecture-mcp", 2, "--course")]:
                result = subprocess.run(
                    ["node", f"LectureLens/scripts/{bridge}.mjs"],
                    input="{}",
                    cwd=folder,
                    capture_output=True,
                    encoding="utf-8",
                    timeout=20,
                )
                self.assertEqual(code, result.returncode, result.stderr)
                self.assertIn(message, result.stderr + result.stdout)
