"""The public edition must build without a database or any course originals."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from server.web_course import build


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
        self.assertEqual(sum(len(g["extras"]) for g in lessons), 229)
        for guide in lessons:
            anchors = [note["anchor"] for note in guide["extras"]]
            self.assertEqual(len(anchors), len(set(anchors)))
            self.assertTrue(all(n.isdecimal() for n in anchors))
            quiz = guide["quiz"]
            self.assertEqual(len(set(quiz["options"])), 3)
            self.assertIn(quiz["answer"], range(3))
            self.assertTrue(quiz["why"])
        for guide in lessons[:-4]:
            self.assertTrue(guide["extras"], guide["title"])
        body = json.dumps(course, ensure_ascii=False)
        self.assertNotRegex(
            body,
            r"(?i)(?:\.(?:docx?|pptx?|pdf|sqlite)\b|[A-Z]:[\\/]|@[a-z0-9.-]+\.[a-z]{2,}|/api/|(?:原稿|原页|第\s*\d+\s*页|必考))",
        )
        self.assertNotIn("作业", body)
        self.assertNotIn("provider", body)
