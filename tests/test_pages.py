"""The public edition uses published materials without touching the local library."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

from server.web_course import build

ROOT = Path(__file__).resolve().parents[1]
ORIGINALS = json.loads((ROOT / "site/compiler-originals.json").read_bytes())


def reference_names():
    return {name for record in ORIGINALS.values() for name in (record["file"], Path(record["file"]).stem + ".pdf")}


class PublicEdition(unittest.TestCase):
    def test_build_does_not_initialise_the_private_library(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "private"
            subprocess.run(
                [sys.executable, "-X", "utf8", "-m", "server.web_course"],
                cwd=Path(__file__).resolve().parents[1],
                env={**os.environ, "LECTURELENS_HOME": str(home)},
                stdout=subprocess.DEVNULL,
                check=True,
            )
            self.assertFalse(home.exists())

    def test_published_course(self):
        course = build()
        lessons = [g for c in course["chapters"] for g in c["guides"]]
        self.assertEqual([len(c["guides"]) for c in course["chapters"]], [10, 9, 11, 18, 17, 15, 8, 4])
        self.assertEqual(len(course["terms"]), 315)
        extras = [note for g in lessons for note in g["extras"]]
        self.assertEqual(len(extras), 251)
        self.assertEqual(sum("sourcePage" in note for note in extras), 22)
        for guide in lessons:
            self.assertNotRegex(guide["section"], r"[?？]")
            self.assertNotRegex(guide["title"], r"[?？]")
            anchors = [note["anchor"] for note in guide["extras"]]
            self.assertEqual(len(anchors), len(set(anchors)))
            for note in guide["extras"]:
                if "sourcePage" in note:
                    self.assertIn(str(note["sourcePage"]), anchors)
                    self.assertEqual(note["anchor"], "p" + str(note["sourcePage"]))
                else:
                    self.assertTrue(note["anchor"].isdecimal())
            quiz = guide["quiz"]
            self.assertEqual(len(set(quiz["options"])), 3)
            self.assertIn(quiz["answer"], range(3))
            self.assertTrue(quiz["why"])
        for guide in lessons[:-4]:
            self.assertTrue(guide["extras"], guide["title"])
        body = json.dumps(course, ensure_ascii=False)
        self.assertNotRegex(body, r"(?i)(?:\.(?:docx?|pptx?|pdf|sqlite)\b|[A-Z]:[\\/]|@[a-z0-9.-]+\.[a-z]{2,}|/api/|必考)")
        self.assertNotIn("作业", body)
        self.assertNotIn("provider", body)
        # The 229 standalone examples must still work without the slides.
        for guide in lessons:
            guide["extras"] = [n for n in guide["extras"] if "sourcePage" not in n]
        body = json.dumps(course, ensure_ascii=False)
        self.assertNotRegex(body, r"原稿|原页|第\s*\d+\s*页")

    def test_compiler_reference_files_and_page_ranges(self):
        folder = ROOT / "public/compiler-originals"
        self.assertEqual({p.name for p in folder.iterdir()}, reference_names())
        chapters = {c["code"]: c["guides"] for c in build()["chapters"]}
        self.assertEqual(set(chapters), set(ORIGINALS))
        for code, record in ORIGINALS.items():
            with self.subTest(chapter=code):
                source = folder / record["file"]
                count = record["pages"]
                with source.with_suffix(".pdf").open("rb") as preview:
                    self.assertEqual(preview.read(5), b"%PDF-")
                if source.suffix == ".pptx":
                    with ZipFile(source) as pptx:
                        slides = [name for name in pptx.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)]
                        self.assertEqual(len(slides), count)
                for guide in chapters[code]:
                    self.assertTrue(1 <= guide["start"] <= guide["anchor"] <= guide["end"] <= count, guide["title"])
