"""Run with python -m unittest discover -s tests. Only a throwaway DB is writable."""

# ruff: noqa: E402
# Select the scratch directory before any module can open the user's database.
import asyncio
import base64
from io import BytesIO
import json
import os
from pathlib import Path
import tempfile
from xml.etree import ElementTree as ET
from zipfile import ZipFile
from unittest import TestCase
from unittest.mock import patch

import httpx
from PIL import Image

from fixtures import teaching_pdf, textbook_pdf, textbook_epub

scratch = tempfile.TemporaryDirectory(prefix="lecturelens-tests-")
os.environ["LECTURELENS_HOME"] = scratch.name

from server import api, importer, store, tutor, atlas, atlas_store, atlas_vision, atlas_steps, storyboard
from server.bootstrap import PAGES
from server.config import ASSETS, DB, INBOX
from server.content import read_terms, guides_for
from server.indexer import Matcher, discover
from server import kinds, table_rules
from server.atlas_plan import plan
from server.task_topics import TaskTopics, task_text
from server.documents import project_archive, safe_member
from server.ocr import line_boxes
from server.expressions import visible_math, structures
from server.render import strip_private, visible_hits


def setUpModule():
    if DB.parent != Path(scratch.name).resolve():
        raise RuntimeError("Tests require an isolated LectureLens home.")
    store.init()


def tearDownModule():
    scratch.cleanup()


def request(path, **kwargs):
    async def run():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=api.app), base_url="http://127.0.0.1:7316"
        ) as session:
            method = "POST" if {"json", "files", "data"}.intersection(kwargs) else "GET"
            return await session.request(method, path, **kwargs)

    return asyncio.run(run())


def course():
    return api.manage("course", dict(gid="default", name=store.uid()))["id"]


def job(ident):
    with store.database() as db:
        return dict(db.execute("SELECT * FROM jobs WHERE id=?", (ident,)).fetchone())


def upload(cid, name="01 系统.pdf"):
    did = importer.ingest(cid, name, BytesIO(teaching_pdf()))
    importer.process(job(did))
    importer.publish_ready()
    return did


class SlideClipboard(TestCase):
    def test_only_local_explicit_requests_copy_slides(self):
        header = {"X-LectureLens": "1"}
        route = "/api/clipboard/slides/"
        data = {"deck": "missing"}
        with patch("server.slide_clipboard.copy") as copy:
            self.assertEqual(request(route + "1", data=data).status_code, 403)
            self.assertEqual(request(route + "0", data=data, headers=header).status_code, 400)
            self.assertEqual(request(route + "1", data=data, headers=header).status_code, 404)
            copy.assert_not_called()
            copy.side_effect = lambda name, source, n: self.assertEqual(
                (name, source.read(), n), ("公开课.pptx", b"from lens", 3)
            )
            files = {"slide": ("公开课.pptx", b"from lens")}
            self.assertEqual(request(route + "3", files=files, headers=header).json(), {"copied": 3})
            copy.assert_called_once()

    def test_invalid_format_does_not_open_office(self):
        from server import slide_clipboard

        with patch.object(slide_clipboard.sys, "platform", "win32"), patch("subprocess.run") as process:
            for name in ("a.pdf", "a.ppt", "a.pptx"):
                with self.assertRaises(ValueError):
                    slide_clipboard.copy(name, BytesIO(b"not a deck"), 1)
            process.assert_not_called()


class PackageRegion(TestCase):
    def test_region_only_sends_selected_png_and_question(self):
        headers = {"X-LectureLens": "1"}
        path = "/api/lens/region"
        png = BytesIO()
        Image.new("RGB", (97, 42), "red").save(png, format="PNG")
        payload = dict(
            model=dict(enabled=True, image=True),
            png=base64.b64encode(png.getvalue()).decode(),
            question="解释选区里的公式",
            history=[{"role": "user", "content": "个人提问"}],
            excerpt="其他课件文字",
        )
        with patch.object(tutor, "complete", return_value=("讲解", "model")) as complete:
            for change in [dict(model=dict(enabled=True)), dict(png="bad"), dict(question="")]:
                self.assertEqual(request(path, headers=headers, json={**payload, **change}).status_code, 400)
            complete.assert_not_called()
            self.assertEqual(request(path, headers=headers, json=payload).json()["text"], "讲解")
            course_id, config, messages = complete.call_args.args
            self.assertIsNone(course_id)
            self.assertTrue(config["image"])
            self.assertEqual([m["content"] for m in messages], [tutor.REGION_PROMPT, payload["question"]])
            with Image.open(BytesIO(complete.call_args.kwargs["attach"])) as img:
                self.assertEqual(img.size, (97, 42))


class TextRecovery(TestCase):
    def test_read_embedded_cmap_on_rotated_pdf_without_tounicode(self):
        import pymupdf as pdf
        from server import render, ocr, pdf_text, pdf_layout

        title = "测量误差与重复试验"
        with pdf.open() as doc:
            page = doc.new_page(width=640, height=430)
            xref = page.insert_font(fontname="F1", fontbuffer=pdf.Font(fontname="china-s").buffer)
            page.insert_text((52, 68), title, fontname="F1", fontsize=24)
            page.set_rotation(90)
            doc.xref_set_key(xref, "ToUnicode", "null")
            data = doc.tobytes()
        with pdf.open(stream=data, filetype="pdf") as doc:
            page = doc[0]
            self.assertIn("\ufffd", page.get_text(flags=0))
            rec = render.extract(page, 1)
            self.assertEqual(rec["title"], title)
            self.assertEqual(rec["text"], title)
            self.assertEqual(len(rec["lines"][0][1]), len(title))
            self.assertEqual(
                pdf_text.blocks(page, pdf_layout.FLAGS)[0]["lines"][0]["spans"][0]["text"], title
            )
            self.assertFalse(ocr.needs_scan(rec, page))
            with patch.object(pdf_text, "_positions", return_value={}):
                rec = render.extract(page, 1)
            self.assertEqual(rec["missingGlyphs"], len(title))
            self.assertEqual(rec["title"], "第 1 页")
            self.assertTrue(ocr.needs_scan(dict(rec, text="other words" * 50), page))
            self.assertTrue(ocr.needs_scan(dict(text="\ufffd" * 500, outline=True), page))
            lines = list(line_boxes(dict(w=100, h=100, lines=[[[title, 3, 10, 20, 60]]]), rec))
            self.assertEqual(ocr.merge_page(rec, lines)["title"], title)
            self.assertEqual(rec["ocr"], title)

    def test_different_glyphs_and_ocr_holes(self):
        import pymupdf as pdf
        from server import pdf_text

        f = pdf.Font(fontname="china-s")
        gid = f.has_glyph(ord("测"))
        self.assertTrue(pdf_text._equivalent(f, f, gid))
        self.assertFalse(pdf_text._equivalent(f, pdf.Font(fontname="helv"), 50))
        raw = dict(
            lines=[["AB  CD", [[n * 1000, 0, n * 1000 + 999, 1000] for n in range(6)], 0, 0]], missingGlyphs=2
        )
        scan = dict(w=100, h=100, lines=[[["ABCD", 0, 1, 18, 8], ["误差", 21, 1, 18, 8]]])
        self.assertEqual([r[0] for r in line_boxes(scan, raw)], ["误差"])

    def test_upgrade_keeps_page_identity_records_and_originals_and_rolls_back(self):
        import gzip
        from server import repair_text, render

        cid = course()
        did = upload(cid)
        folder = ASSETS / did
        path = folder / "raw.json.gz"
        original = (folder / "document.pdf").read_bytes()
        pages = list(render.native_pages(folder))
        clean = pages[2]["text"]
        pages[2]["title"] = pages[2]["text"] = "\ufffd" * 40
        path.write_bytes(gzip.compress(store.dumps(pages).encode()))
        store.save(cid, {"notes": {"kept": "my note"}})
        with store.database() as db:
            db.execute(
                "UPDATE lesson_paths SET path=replace(path,?,?) WHERE deck=?", ("存储层次", "\ufffd" * 8, did)
            )
            store.rebuild(cid, db)
        old = store.snapshot(cid)
        self.assertIn("\ufffd", old)
        with (
            patch.object(store, "rebuild", side_effect=ValueError("index failed")),
            self.assertRaises(ValueError),
        ):
            repair_text.repair(cid)
        self.assertEqual(list(render.native_pages(folder)), pages)
        self.assertEqual(store.snapshot(cid), old)
        with store.database() as db:
            db.execute(
                "INSERT INTO studio_jobs(id,course,status,info) VALUES (?,?,'running','{}')",
                (store.uid(), cid),
            )
        url = f"/api/course/{cid}/repair-text"
        headers = {"X-LectureLens": "1"}
        self.assertEqual(request(url, json={}).status_code, 403)
        self.assertEqual(request(url, json={}, headers=headers).status_code, 400)
        with store.database() as db:
            db.execute("UPDATE studio_jobs SET status='stopped' WHERE course=?", (cid,))
        self.assertEqual(request(url, json={}, headers=headers).json(), {"pages": 1, "unresolved": 0})
        self.assertEqual(repair_text.repair(cid)["pages"], 0)
        deck = json.loads(store.snapshot(cid))["decks"][0]
        self.assertEqual(deck["id"], did)
        self.assertEqual(deck["pages"][2]["text"], clean)
        self.assertEqual((folder / "document.pdf").read_bytes(), original)
        self.assertEqual(store.study(cid)["notes"], {"kept": "my note"})
        self.assertEqual(
            [(g["anchor"], g["start"], g["end"]) for g in deck["guides"]],
            [(g["anchor"], g["start"], g["end"]) for g in json.loads(old)["decks"][0]["guides"]],
        )

    def test_smart_images_and_explicit_selection_only_use_disclosed_slides(self):
        from server import studio_plan

        rows = [dict(role="diagram", metrics={}) for _ in range(7)]
        pages = [dict(n=i + 1, title="\ufffd" * 8, text="\ufffd" * 200) for i in range(7)]
        pages[-1]["text"] = "hello@example.org"
        pages[2]["ocr"] = "识别到的图示"
        deck = dict(id="any", kind="lecture", pages=pages)

        def plan(images=True, **kw):
            return studio_plan.plan(deck, dict(pages=rows), images=images, **kw)[0][0]

        smart = plan()
        self.assertNotIn("\ufffd", str(smart))
        self.assertEqual(smart["title"], "识别到的图示")
        pages[0]["title"] = "fx"
        self.assertEqual(plan()["title"], "识别到的图示")
        self.assertIn("fx", plan()["titles"])
        self.assertEqual(smart["figures"], list(range(1, 7)))
        self.assertFalse(smart["unpictured"])
        self.assertEqual(smart["figures"], smart["material"]["figures"])
        self.assertEqual(plan(choices={1: False, 4: False, 5: False})["figures"], [2, 3, 6])
        self.assertEqual(plan(False)["figures"], [])
        self.assertFalse(plan(False)["eligible"])
        for value in ({7: True}, {True: True}, {0: True}, {"3": True}, {1: 1}, {99: True}, [1]):
            with self.assertRaises(ValueError):
                plan(choices=value)
        with self.assertRaises(ValueError):
            plan(False, choices={4: True})

    def test_independent_figure_batches_do_not_rely_on_images_in_other_requests(self):
        from server.studio_images import slices

        def image(n, key, keep=False):
            return dict(n=n, attach=True, imageBytes=650 * 1024, repeatKey=("region", key), keep=keep)

        groups = slices(
            [image(1, 1), image(2, 1), image(3, 2), image(4, 3), image(5, 4), image(6, 1), image(7, 1, True)]
        )
        self.assertEqual([[p["n"] for p in g if p["attach"]] for g in groups], [[1, 3, 4], [5, 6, 7]])
        self.assertEqual(groups[0][1]["sameImage"], 1)

    def test_large_photo_fits_single_request_without_altering_original(self):
        from server import studio_images

        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            image = Image.effect_noise((720, 480), 120).convert("RGB")
            image.save(folder / "1.png")
            original = (folder / "1.png").read_bytes()
            self.assertEqual(studio_images.attachment(folder, 1), original)
            with patch.object(studio_images, "MAX_PNG", 65000):
                data = studio_images.attachment(folder, 1)
                self.assertEqual(data, studio_images.attachment(folder, 1))
            self.assertLessEqual(len(data), 65000)
            with Image.open(BytesIO(data)) as preview:
                self.assertAlmostEqual(preview.width / preview.height, 1.5, delta=0.01)
            self.assertEqual(original, (folder / "1.png").read_bytes())


class Pairing(TestCase):
    def test_pages_first_shortcuts_forward_only_port_and_intent(self):
        with patch.object(api.app.state, "pages_first", True, create=True):
            for path, intent in (("/", "backend"), ("/?backend&launch", "backend"),
                                 ("/index.html?new=ppt&secret=never", "new=ppt"), ("/?lens", "lens")):
                response = request(path)
                self.assertEqual(response.status_code, 307)
                self.assertEqual(response.headers["location"], api.READER + "?" + intent + "#local=7316")
            self.assertNotIn("location", request("/?backend=updates").headers)

    def test_desktop_confirmation_requires_explicit_consent(self):
        from server import control

        headers = {"X-LectureLens": "1", "origin": control.PAGES, "sec-fetch-site": "cross-site"}
        links = control.Links()
        def confirm(number="123456", origin=control.PAGES):
            return request(control.JOIN, json={"confirm": number}, headers={**headers, "origin": origin})

        with (patch.object(api.app.state, "links", links, create=True),
              patch.object(control, "PAIRING", "desktop"),
              patch.object(control, "confirm_desktop", return_value=False) as prompt):
            self.assertEqual(confirm(origin="https://invalid.example").status_code, 403)
            self.assertEqual(confirm("numbers?").status_code, 400)
            prompt.assert_not_called()
            self.assertEqual(confirm().status_code, 400)
            self.assertEqual(confirm().status_code, 400)
            prompt.assert_called_once_with("123456")
            self.assertEqual(links.count(), 0)
            links.next_prompt = 0
            prompt.side_effect = lambda _: links.revoke() or True
            self.assertEqual(confirm().status_code, 400)
            self.assertEqual(links.count(), 0)
            prompt.side_effect = None
            prompt.return_value = True
            links.next_prompt = 0
            token = confirm().json()["token"]
            grant = {**headers, "X-LectureLens-Link": token}
            self.assertEqual(request("/api/library", headers=grant).status_code, 200)
            self.assertEqual(request("/api/lens/ask", json={}, headers=grant).status_code, 400)
            self.assertEqual(request(control.ADMIN, json={"action": "issue"}, headers=grant).status_code, 403)
            self.assertEqual(request(control.UPDATE, json={"action": "check"}, headers=grant).status_code, 403)
            self.assertEqual(request("/api/control/leave", json={}, headers=grant).status_code, 200)
            self.assertFalse(links.valid(token))

    def test_terminal_code_is_delivered_out_of_band(self):
        from server import control

        headers = {"X-LectureLens": "1", "origin": control.PAGES}
        links = control.Links()
        with (patch.object(api.app.state, "links", links, create=True),
              patch.object(control, "PAIRING", "terminal"), patch.object(control.sys, "stderr") as terminal):
            response = request(control.JOIN, json={"terminal": True}, headers=headers)
            self.assertEqual(response.json(), {"terminal": True})
            self.assertIn(links.code, str(terminal.write.call_args_list))
            self.assertEqual(links.count(), 0)
            joined = request(control.JOIN, json={"code": links.code}, headers=headers)
            self.assertEqual(links.permission(joined.json()["token"]), "terminal")

    def test_loopback_issues_only_once_and_can_revoke(self):
        from server import control

        local = {"X-LectureLens": "1"}
        remote = {**local, "origin": control.PAGES, "sec-fetch-site": "cross-site"}
        with patch.object(api.app.state, "links", control.Links(), create=True):
            probe = request("/probe", headers=remote)
            self.assertEqual(probe.json(), {"app": "LectureLens", "reader": True, "pairing": control.PAIRING})
            self.assertEqual(probe.headers["access-control-allow-origin"], control.PAGES)
            self.assertNotIn("access-control-allow-origin", request("/probe", headers={"origin": "https://example.org"}).headers)
            code = request(control.ADMIN, json={"action": "issue"}, headers=local).json()["code"]
            self.assertRegex(code, r"^[0-9]{8}$")
            self.assertEqual(request("/api/library", headers=remote).status_code, 401)
            self.assertEqual(
                request(control.JOIN, json={"code": code}, headers={"origin": control.PAGES}).status_code, 403
            )
            wrong = request(
                control.JOIN, json={"code": code}, headers={**remote, "origin": control.PAGES + ".invalid"}
            )
            self.assertEqual(wrong.status_code, 403)
            self.assertNotIn("Access-Control-Allow-Origin", wrong.headers)
            joined = request(control.JOIN, json={"code": code}, headers=remote)
            self.assertEqual(joined.headers.get("Access-Control-Allow-Origin"), control.PAGES)
            grant = {**remote, "X-LectureLens-Link": joined.json()["token"]}
            self.assertEqual(request("/api/lens/ask", json={}, headers=grant).status_code, 403)
            self.assertEqual(request("/api/lens/region", json={}, headers=grant).status_code, 403)
            self.assertEqual(request("/api/clipboard/slides/1", json={}, headers=grant).status_code, 403)
            self.assertEqual(request(control.JOIN, json={"code": code}, headers=remote).status_code, 400)
            self.assertEqual(request("/api/library", headers=grant).status_code, 200)
            self.assertEqual(request(control.ADMIN, json={"action": "issue"}, headers=grant).status_code, 403)
            with patch.object(api.app.state, "updater", create=True) as updater:
                for headers in (grant, local, {"origin": "http://127.0.0.1:7316"}):
                    self.assertEqual(request(control.UPDATE, json={"action": "check"}, headers=headers).status_code, 403)
                updater.command.assert_not_called()
                updater.status.return_value = {"phase": "check"}
                accepted = request(control.UPDATE, json={"action": "check"},
                                   headers={**local, "origin": "http://127.0.0.1:7316"})
                self.assertEqual(accepted.status_code, 202)
                updater.command.assert_called_once_with({"action": "check"})
            self.assertEqual(
                request(control.ADMIN, json={"action": "revoke"}, headers=local).status_code, 200
            )
            self.assertEqual(request("/api/library", headers=grant).status_code, 401)

    def test_attempt_limit_and_expiration(self):
        from server import control

        links = control.Links()
        now = links.started
        with patch.object(control, "monotonic", return_value=now) as seconds:
            code = links.issue()["code"]
            for _ in range(5):
                with self.assertRaises(ValueError):
                    links.join("no")
            with self.assertRaises(ValueError):
                links.join(code)
            code = links.issue()["code"]
            seconds.return_value = now + control.CODE_LIFETIME
            with self.assertRaises(ValueError):
                links.join(code)
            session = links.join(links.issue()["code"])
            seconds.return_value += control.SESSION_LIFETIME
            self.assertFalse(links.valid(session["token"]))
            self.assertEqual(links.count(), 0)


class PortableCourses(TestCase):
    def setUp(self):
        self.cid = course()
        self.did = upload(self.cid)
        self.target = DB.parent / (self.cid + ".lens")
        self.path = "/api/course/" + self.cid + "/lens"
        self.headers = {"X-LectureLens": "1"}

    def test_exact_sources_indexes_and_opt_in_records(self):
        from server import lens, studio
        from fixtures import studio_story

        story = dict(studio_story(), start=3, end=5)
        studio.save_lesson(self.cid, self.did, "api", "visible", story)
        hidden = studio.save_lesson(
            self.cid, self.did, "api", "removed", dict(story, title="excluded-lesson")
        )
        studio.hide(self.cid, hidden, True)
        note = "note:" + self.did + ":page:3"
        store.save(
            self.cid,
            {
                note: "personal-note",
                "ink:" + self.did + ":3": [{"id": "sample", "kind": "pen", "color": 1, "points": [10, 12]}],
                "bookmark:" + self.did + ":page:3": 1,
                "ll:model": "private-model",
                "pageMarks": {self.did: {"4": {"kind": "lab", "title": "已核定练习"}}},
            },
        )
        with store.database() as db:
            db.execute(
                "INSERT INTO answers(course,provider,prompt,content) VALUES (?,?,?,?)",
                (self.cid, "api", "private-prompt", "private-response"),
            )
            db.execute(
                "INSERT INTO studio_translations VALUES(?,?,?,?)",
                (
                    self.did,
                    6,
                    "offline",
                    store.dumps(dict(n=6, issues=0, parts=[dict(type="text", en="Task", zh="任务")])),
                ),
            )
        for personal in (False, True):
            dest = self.target.with_name(str(personal) + self.target.name)
            with patch.object(tutor, "request_model", side_effect=AssertionError("unexpected model call")):
                meta = lens.write_course(self.cid, dest, personal=personal)
            self.assertEqual((1, 1), (meta["counts"]["lessons"], meta["counts"]["translatedPages"]))
            folder = ASSETS / self.did
            prefix = f"docs/{self.did}/"
            with ZipFile(dest) as z:
                self.assertIsNone(z.testzip())
                self.assertEqual(json.loads(z.read("manifest.json")), meta)
                self.assertEqual(json.loads(z.read("book.json")), studio.decorate(self.cid))
                self.assertEqual(json.loads(z.read("atlas.json"))["stats"]["pages"], 6)
                self.assertIn(self.did, json.loads(z.read("indexes.json"))["readingOrder"])
                self.assertEqual(
                    json.loads(z.read(prefix + "translation.json")),
                    studio.translation_pages(self.cid, self.did),
                )
                records = json.loads(z.read("study.json"))
                self.assertIn(self.did, records["pageMarks"])
                self.assertEqual(personal, note in records)
                self.assertEqual(personal, ("ink:" + self.did + ":3") in records)
                for name in ("document.pdf", "raw.json.gz"):
                    self.assertEqual(z.read(prefix + name), (folder / name).read_bytes())
                self.assertEqual([n for n in z.namelist() if n.endswith(".pdf")], [prefix + "document.pdf"])
                self.assertFalse(any(n.endswith((".png", ".webp", ".sqlite")) for n in z.namelist()))
                contents = b"".join(z.read(n) for n in z.namelist())
                for secret in [b"private-model", b"private-prompt", b"private-response", b"excluded-lesson"]:
                    self.assertNotIn(secret, contents)
                self.assertEqual(personal, b"personal-note" in contents)
            with self.assertRaisesRegex(ValueError, "同名"):
                lens.write_course(self.cid, dest)

    def test_abort_or_missing_original_never_leaves_a_partial_backup(self):
        from server import lens

        def cancel(label, current, total):
            if total:
                raise InterruptedError()

        with self.assertRaises(InterruptedError):
            lens.write_course(self.cid, self.target, progress=cancel)
        self.assertFalse(self.target.exists())
        (ASSETS / self.did / "document.pdf").unlink()
        with self.assertRaisesRegex(ValueError, "缺少课程文件"):
            lens.write_course(self.cid, self.target)
        self.assertFalse(self.target.exists())
        self.assertFalse(list(DB.parent.glob(".packing-*")))

    def test_download_is_local_ephemeral_and_course_scoped(self):
        from server import lens_routes

        pool = lens_routes.Exports()
        api.app.state.exports = pool
        self.addCleanup(delattr, api.app.state, "exports")
        self.addCleanup(pool.close)
        self.assertEqual(403, request(self.path, json={}).status_code)
        self.assertEqual(400, request(self.path, json={"personal": "no"}, headers=self.headers).status_code)
        response = request(self.path, json={}, headers=self.headers)
        self.assertEqual(response.status_code, 202)
        token = response.json()["token"]
        pool.thread.join(60)
        state = request(self.path + "/" + token).json()
        self.assertEqual(state["state"], "ready", state)
        self.assertEqual(state["total"], state["done"])
        link = self.path + "/" + token + "/download"
        self.assertEqual(request(link.replace(self.cid, course())).status_code, 400)
        self.assertEqual(request(link, headers={"Sec-Fetch-Site": "cross-site"}).status_code, 403)
        result = request(link)
        self.assertIn(".lens", result.headers["content-disposition"])
        self.assertEqual(len(result.content), state["size"])
        with ZipFile(BytesIO(result.content)) as z:
            self.assertEqual(json.loads(z.read("manifest.json"))["course"]["id"], self.cid)
        pool.expire(pool.jobs[token])
        self.assertEqual(request(link).status_code, 400)


class CoursePack(TestCase):
    def test_current_question_or_distinctive_notation_before_loose_topic_match(self):
        from server.lookup import correction

        reviewed, _ = atlas.course_notes(dict(id="compiler"))
        cases = [
            ("指针变量的右值是一个存储单元吗？", ("01", 45), ("01", 45)),
            ("Fortran 90 的相等是 = 还是 ==？", ("04", 5), ("03", 15)),
            ("FIST 默认向上舍入吗？", ("01", 9), ("01", 89)),
            ("C→Ab 还是 C→bA？", ("01", 9), ("03", 118)),
            ("I5 的弧标记有问题吗？", ("04", 157), ("04", 157)),
            ("属性文法不可能只有综合属性吗", ("07", 16), ("07", 16)),
            ("怎么求 FIRST 集", ("07", 16), None),
            ("本页的综合属性是什么？", ("07", 16), None),
            ("帮我出一道题", ("04", 157), None),
            ("这页有问题吗？", ("02", 8), None),
        ]
        for question, current, expected in cases:
            with self.subTest(question=question):
                self.assertEqual(correction(question, current, reviewed), expected)

    def test_local_guided_answers(self):
        data = {"decks": [], "terms": []}
        for code, count in PAGES.items():
            did = "compiler-" + code
            data["terms"].extend(read_terms(code, did))
            pages = [dict(n=i + 1, outline=False, title="", text="", terms=[]) for i in range(count)]
            data["decks"].append(dict(id=did, code=code, guides=guides_for(code), pages=pages))
        target = dict(deck="compiler-01", page=11, guided=True, selected="编译器")
        cases = [
            ("编译器有几个阶段？", "五个阶段", [("01", 8)]),
            ("如何把 NFA 转换为 DFA？", "子集构造", [("03", 6)]),
            ("怎么求 FIRST 和 FOLLOW？", "FOLLOW 集的计算", [("04", 4), ("04", 5)]),
            ("如何把正规式转为 DFA？", "子集构造", [("07", 5), ("03", 6)]),
            ("DFA 怎么转正规式？", "消去一个中间状态", [("03", 8)]),
            ("期末会考哪些题型？", "寄存器分配", [("exam", i) for i in range(1, 5)]),
            ("总结本页要点", "编译器的定义与输入输出", []),
            ("一步步解释这里的推导", "编译器的定义与输入输出", []),
        ]
        with (
            patch.object(tutor, "snapshot", return_value=json.dumps(data)),
            patch.object(tutor, "request_model") as send,
        ):
            for q, expected, lessons in cases:
                with self.subTest(q=q):
                    result = tutor.ask("compiler", dict(target, question=q))
                    self.assertIn(expected, result["text"])
                    self.assertEqual(lessons, [(s["deck"][9:], s["n"]) for s in result["lessons"]])
                    self.assertLessEqual(len(result["refs"]), 3)
            pair = tutor.ask("compiler", dict(target, question="首尾终结符集是什么？"))
            for name in ("FIRSTVT", "LASTVT"):
                self.assertIn(name, pair["text"])
            send.assert_not_called()

    def test_local_definitions_stay_in_one_lecture_and_preserve_overloads(self):
        def page(n, text, section="A"):
            return dict(n=n, outline=False, title="", text=text, terms=[], section=section)

        def lecture(did, pages, **extra):
            return dict(id=did, pages=pages, guides=[], kind="lecture") | extra

        intro = lecture("intro", [page(1, "导言")])
        operators = lecture(
            "ops",
            [
                page(1, "makeBox(parent)：开辟一张新表，指向父表。"),
                page(2, "logBox(table, name, child, size)：在父表登记子表。\nlogBox()的size不是width。"),
                page(3, "logBox(table, name, type, child, width, size)：增加了返回值的信息。", "B"),
            ],
        )
        decoy = "makeBox(foo)：这不是定义。\nlogBox(bar)：不要采纳。"
        data = dict(
            id="sample",
            terms=[],
            decks=[
                intro,
                operators,
                lecture("tasks", [page(1, "练习"), page(2, decoy)], tasks=[dict(n=1, end=2)]),
                lecture("scan", [dict(page(1, "图像"), ocr=decoy)]),
                lecture("code", [page(1, decoy)], sourceCode=True),
                lecture("lab", [page(1, decoy)], kind="lab"),
            ],
        )
        with (
            patch.object(tutor, "snapshot", side_effect=lambda _: json.dumps(data)),
            patch.object(tutor, "request_model") as send,
        ):
            query = "makeBox 和 logBox 有什么区别？"
            pair = tutor.ask("sample", dict(deck="intro", page=1, question=query))
            self.assertEqual(
                [(r["deck"], r["page"]) for r in pair["refs"]], [("intro", 1), ("ops", 1), ("ops", 2)]
            )
            self.assertIn("第 1 页 [2]", pair["text"])
            self.assertIn("makeBox(parent)：开辟一张新表，指向父表。", pair["text"])
            self.assertIn("在父表登记子表", pair["text"])
            self.assertNotIn("返回值", pair["text"])
            versions = tutor.ask("sample", dict(deck="intro", page=1, question="logBox 的参数怎么不同？"))
            self.assertIn("多了 type、width", versions["text"])
            self.assertIn("P2 原文：logBox()的size不是width。", versions["text"])
            self.assertIn("第 3 页 [3]", versions["text"])
            # Neither a page-bounded query nor two valid but competing lectures
            # should quietly acquire a definitive answer from elsewhere.
            self.assertIsNone(
                tutor.lookup.declarations("本页" + query, data["decks"], intro, intro["pages"][0], [])
            )
            data["decks"].append(lecture("other", [page(1, decoy)]))
            self.assertIsNone(tutor.lookup.declarations(query, data["decks"], intro, intro["pages"][0], []))
            here = tutor.ask("sample", dict(deck="ops", page=3, question=query))
            self.assertIn("在父表登记子表", here["text"])
            self.assertNotIn("不要采纳", here["text"])
            self.assertNotIn("返回值", here["text"])
            send.assert_not_called()

    def test_alias_definition_requires_matching_source_heading(self):
        entry = dict(
            name="LR 分析",
            aliases=["LR文法"],
            deck="rules",
            page=1,
            en="",
            meaning="自下而上的分析。",
            source="course",
            example="",
            tip="",
        )
        intro = dict(
            id="intro",
            kind="lecture",
            pages=[dict(n=1, outline=False, title="开篇", text="引言", terms=[])],
            guides=[],
        )
        rule = dict(n=1, outline=False, title="LR 文法", text="每个入口均唯一时，称为LR文法。", terms=[])
        data = dict(
            id="sample",
            decks=[intro, dict(id="rules", kind="lecture", pages=[rule], guides=[])],
            terms=[entry],
        )

        def answer():
            q = "LR文法是什么？"
            return tutor.local_answer(q, *tutor.evidence(data, q, "intro", 1, False, None))

        self.assertIn("每个入口均唯一", answer())
        entry.update(source="user", meaning="自己的解释")
        self.assertIn("自己的解释", answer())
        entry.update(source="course", meaning="自下而上的分析。")
        rule["title"] = "其他文法"
        self.assertIn("自下而上的分析", answer())

    def test_guide_and_term_integrity(self):
        terms = {}
        for code, limit in PAGES.items():
            for item in read_terms(code, "compiler-" + code):
                self.assertNotIn(item["name"], terms)
                self.assertTrue(item["meaning"] and item["example"])
                self.assertTrue(1 <= item["page"] <= limit)
                terms[item["name"]] = item
        self.assertEqual(315, len(terms))
        guides = 0
        for code, limit in PAGES.items():
            seen = set()
            for g in guides_for(code):
                guides += 1
                self.assertTrue(1 <= g["start"] <= g["anchor"] <= g["end"] <= limit)
                self.assertNotIn(g["anchor"], seen)
                seen.add(g["anchor"])
                self.assertFalse(set(g["terms"]) - terms.keys())
                self.assertEqual(3, len(set(g["quiz"]["options"])))
                self.assertTrue(g["quiz"]["q"] and g["quiz"]["why"])
                self.assertIn(g["quiz"]["answer"], (0, 1, 2))
        self.assertEqual(92, guides)

    def test_matching_boundaries_and_aliases(self):
        m = Matcher(
            iter(
                [
                    dict(name="DFA", aliases=["确定自动机"], en="deterministic finite automaton"),
                    dict(name="NFA", aliases=[], en=""),
                ]
            )
        )
        self.assertEqual([n for *_, n in m.in_text("Is a DFA an NFA?")], ["DFA", "NFA"])
        self.assertEqual([n for *_, n in m.in_text("确定自动机和ＤＦＡ")], ["DFA", "DFA"])
        self.assertEqual(list(m.in_text("DFAs NFAabc DDFAs")), [])
        self.assertEqual([n for *_, n in m.in_text("A deterministic finite automaton.")], ["DFA"])
        self.assertEqual(strip_private("教师邮箱：me@example.org\n电话 13900000000\n课程内容"), "课程内容")

    def test_uppercase_alias_is_not_an_english_verb(self):
        m = Matcher(
            [
                dict(name="共享意向锁", aliases=["IS"], en=""),
                dict(name="AND", aliases=[], en=""),
                dict(name="CPU", aliases=[], en=""),
            ]
        )
        self.assertEqual(list(m.in_text("Is it small and fast?")), [])
        source = "Straße is a name and IS 与 AND，cpu"
        self.assertEqual([n for *_, n in m.in_text(source)], ["共享意向锁", "AND", "CPU"])
        boxes = [[100 * i, 1200, 100 * i + 95, 1400] for i in range(len(source))]
        page = dict(
            n=1, title="测试", section="", outline=False, ratio=1, text=source, lines=[[source, boxes, 0, 1]]
        )
        hits = m.on_page(page)["hits"]
        self.assertEqual([h[1] for h in hits], [source.index(s) * 100 for s in ("IS", "AND", "cpu")])

    def test_footer_is_not_glossary_evidence_or_a_hotspot(self):
        from server.term_layout import teaching_page

        def row(s, y, block):
            return [s, [[i * 95, y, i * 95 + 90, y + 200] for i in range(len(s))], 0, block]

        lines = [
            row("Author (XYZ)", 9620, 0),
            row("Cache and CPU", 9600, 0),
            row("May 4, 2025", 9600, 0),
            row("1 / 30", 9600, 0),
            row("Cache: A fast memory for temporary storage.", 1500, 1),
            row("CPU stalls", 9600, 2),
            row("1 / 2", 9700, 3),
            row("© Example Press", 9250, 4),
        ]
        src = "\n".join(s for s, *_ in lines)
        p = dict(
            n=1,
            title="Cache",
            section="",
            ratio=1,
            outline=False,
            emphasis=["XYZ", "Cache"],
            lines=lines,
            passages=[[4, 5, lines[4][0], 5]],
            text=src,
        )
        body = teaching_page(p)
        self.assertEqual(body["text"], "\n".join(s for s, *_ in lines[4:7]))
        self.assertEqual(body["passages"], [[0, 1, lines[4][0], 1]])
        self.assertEqual(body["emphasis"], ["Cache"])
        terms = discover([dict(id="d", raw=[p, dict(p, n=2)], kind="lecture")], [])
        self.assertNotIn("XYZ", [t["name"] for t in terms])
        self.assertEqual(p["text"], src)
        match = Matcher([dict(name=k, aliases=[], en="") for k in ("XYZ", "Cache", "CPU")]).on_page(p)
        self.assertEqual(match["text"], src)
        self.assertEqual([(h[0], h[2]) for h in match["hits"]], [("Cache", 1500), ("CPU", 9600)])
        # OCR boxes are appended to the native rows. A footer must never
        # promote scanned prose to a native definition or a quiz answer.
        scan = "栈：一种只允许从一端插入和删除元素的数据结构。"
        mixed = dict(p, lines=[*lines, row(scan, 3000, 6)], ocr=scan)
        self.assertEqual(teaching_page(mixed)["text"], body["text"])
        self.assertEqual(teaching_page(mixed)["ocr"], scan)
        self.assertEqual(teaching_page(dict(mixed, text="", passages=[]))["text"], "")

    def test_matrix_products_and_coloured_outline_words_are_not_terms(self):
        title = "Matrix Products 2"
        heading = [title, [[i * 230, 350, i * 230 + 200, 830] for i in range(len(title))], 0, 0]
        p = dict(
            n=1,
            title=title,
            outline=False,
            emphasis=[],
            lines=[heading],
            text=title + "\nA function f : Rn → R\n∇AT tr(ABATC) = BTATC T + BATC\n"
            "The matrix X TX has full rank\nMeet the SVD algorithm.\n(a) horizontal axis",
        )
        toc = dict(
            n=2,
            title="Course units",
            outline=False,
            text="Course units\n1\nLittle Endian\n2\nBig Endian\n3\nData types",
            emphasis=["Little", "Big", "Endian", "Data", "types"],
        )
        pages = [p, toc, dict(p, n=3), dict(toc, n=4)]

        def discover_names():
            return {t["name"] for t in discover([dict(id="d", kind="lecture", raw=pages)], [])}

        words = discover_names()
        self.assertTrue({"SVD", title} <= words)
        self.assertFalse(
            {"AT", "ABATC", "BTATC", "BATC", "TX", "(a)", "A function f", "Little", "Big"} & words
        )
        heading[1][-1][1::2] = [260, 570]  # raised footnote, not part of the title
        self.assertIn("Matrix Products", discover_names())

    def test_decimal_axis_labels_do_not_hide_teaching_prose(self):
        from server.render import _outline

        self.assertFalse(_outline("Objective function", ["0.1", "0.2", "0.3", "0.4", "0.5", "A summary."]))
        self.assertTrue(_outline("介绍", ["1.1背景", "1.2 Main result", "1.2.1", "Examples"]))
        self.assertTrue(_outline("Contents", ["Methods", "Results"]))

    def test_instructor_bio_is_not_a_definition_but_database_example_is_kept(self):
        from server.learning import lecture_prose

        bio = dict(title="Instructor", text="Professor A\nOffice: B-525\nResearch Interests: Timing")
        relation = dict(title="Instructor", text="Instructor: A relation with id, name and address columns.")
        self.assertEqual(list(lecture_prose([bio, relation])), [relation])

    def test_scan_layer_excludes_native_and_contact_lines(self):
        scan = dict(
            w=1000,
            h=1000,
            lines=[
                [["原有", 15, 15, 35, 12]],
                [["新", 40, 110, 15, 15], ["词", 55, 110, 15, 15]],
                [["教师邮箱", 70, 180, 50, 10], ["a@example.org", 135, 180, 90, 10]],
            ],
        )
        page = {"lines": [["原有", [[100, 100, 400, 300], [400, 100, 560, 300]], 0, 0]]}
        supplement = list(line_boxes(scan, page))
        self.assertEqual([line[0] for line in supplement], ["新词"])
        self.assertEqual(supplement[0][1], [[400, 1100, 550, 1250], [550, 1100, 700, 1250]])

    def test_invisible_powerpoint_headers_have_no_phantom_underline(self):
        from PIL import Image

        paper = Image.new("RGB", (320, 240), "white")
        paper.putpixel((160, 120), (7, 12, 72))
        out = BytesIO()
        paper.save(out, "PNG")
        visible = ["GOTO", 4600, 4600, 1100, 1100, 0]
        item = dict(terms=["隐形", "GOTO"], hits=[["隐形", 100, 100, 900, 400, 1], visible, visible])
        self.assertEqual(visible_hits(item, out)["hits"], [visible])
        self.assertEqual(item["terms"], ["隐形", "GOTO"])
        matcher = Matcher([dict(name="GOTO", aliases=[], en="")])
        self.assertEqual([n for *_, n in matcher.in_text("Go 语言；GoI(0),E；Go(I,X)")], ["GOTO", "GOTO"])

    def test_automatic_words_keep_technical_names(self):
        raw = [
            dict(
                n=1,
                outline=False,
                title="第 1 页",
                emphasis=[],
                text="\n".join(
                    [
                        "对象是指一个具有状态和行为的实体。",
                        "5G：第五代移动通信技术。",
                        "进程（Process）是正在运行的程序。",
                        "什么是虚拟内存？",
                        "下面是一个示例。",
                        "Cache（高速缓存）：存储最近使用的数据。",
                        "课程资源：本章课件与课后作业。",
                        "This is an example.",
                        "归纳得：这是一个普通的段落。",
                        "L1：跳转到循环开头。",
                    ]
                ),
            )
        ]
        terms = discover([dict(id="sample", raw=raw)], [])
        self.assertEqual([t["name"] for t in terms], ["对象", "5G", "进程", "高速缓存"])
        self.assertEqual(terms[-1]["en"], "Cache")

    def test_signatures_and_alternating_captions(self):
        raw = [
            dict(
                n=1,
                title="操作",
                outline=False,
                emphasis=[],
                text="makeQueue(head, tail)：创建一个新的队列。\nPL→t·\n完整项目；\nPL→·z\n未完成项目，其中z是终结符。",
            ),
            dict(n=2, title="公式示例", outline=False, emphasis=[], text="x=y+1\n下一行说明；"),
        ]
        entries = discover([dict(id="sample", raw=raw)], [])
        found = {t["name"]: t for t in entries}
        self.assertEqual(found["makeQueue"]["source"], "definition")
        self.assertIn("makeQueue(head, tail)", found["makeQueue"]["aliases"])
        self.assertEqual(found["完整项目"]["source"], "excerpt")
        self.assertIn("PL→·z", found["未完成项目"]["meaning"])
        self.assertFalse({"head", "tail", "下一行说明"} & found.keys())

    def test_fill_in_keeps_distinct_synonyms_and_distinct_choices(self):
        from server.indexer import cloze

        sentence = "分析器(Parser)，又称解析器，记录每个状态的 2^S 种选择。"
        p = dict(n=1, text=sentence, terms=["分析器"])

        def term(name, page, en="", aliases=()):
            return dict(
                name=name, en=en, aliases=aliases, page=page, deck="a", source="definition", meaning=sentence
            )

        glossary = {
            t["name"]: t
            for t in (
                term("分析器", 1, "Parser", ["Parser", "解析器"]),
                term("解析器", 1),
                term("正规式", 2),
                term("正则表达式", 2, aliases=["正规式"]),
                term("预测表", 3),
                term("分析工具", 1, "Parser"),
            )
        }
        q = cloze(p, glossary)
        self.assertEqual(q["q"].count("____"), 1)
        self.assertNotIn("Parser", q["q"])
        self.assertIn("又称解析器", q["q"])
        self.assertIn("2^S", q["q"])
        self.assertIn(sentence, q["why"])
        self.assertEqual(q["options"][q["answer"]], "分析器")
        self.assertEqual(set(q["options"]), {"分析器", "正规式", "预测表"})
        del glossary["预测表"]
        self.assertIsNone(cloze(p, glossary))

    def test_bilingual_acronym_does_not_absorb_its_subject(self):
        source = "网络中的TCP（Transmission Control Protocol）是一种面向连接的传输协议。"
        page = dict(n=1, text=source, title="运输层", outline=False, emphasis=[])
        terms = {t["name"]: t for t in discover([dict(id="d", raw=[page])], [])}
        self.assertEqual(terms["TCP"]["meaning"], source)
        self.assertEqual(terms["TCP"]["source"], "definition")
        self.assertNotIn("网络中的TCP", terms)

    def test_examples_and_opinions_do_not_become_fill_in_definitions(self):
        from server.indexer import cloze

        samples = [
            "课程甲是一门算法密集型课程；",
            "第一种表示和第二种表示是不同的概念。",
            "过程定义：int sum(int x, int y) {...}",
            "test:if T=c1 goto L1",
            "间接型：// 需要先取地址。",
            "复合型：记Node(x)=node，转4",
            "形式化定义：一个文法是一个四元式。",
            "定义示范：对文法G，如果有S⇒⁎α且A⇒⁺β，则称其满足条件。",
            "形式参数：以逗号分隔，每个参数需指定类型，形式为：type id。",
            "非终结符号：能被替换的文法符号。",
        ]
        pages = [
            dict(text=s, n=i, title="示例", outline=False, emphasis=[]) for i, s in enumerate(samples, 1)
        ]
        glossary = {t["name"]: t for t in discover([dict(id="d", raw=pages)], [])}
        self.assertEqual(
            {k for k, t in glossary.items() if t["source"] == "definition"},
            {"定义示范", "非终结符号", "形式参数"},
        )
        for p in pages[:-3]:
            self.assertIsNone(cloze(dict(p, terms=list(glossary)), glossary))
        quiz = cloze(dict(pages[-3], terms=list(glossary)), glossary)
        self.assertIn("A⇒⁺β", quiz["q"])

    def test_colon_headings_and_lists_remain_searchable_not_quiz_answers(self):
        from server.indexer import clean_label

        captions = {
            "Detector": "Detector: A Primal Form",
            "Model": "Model: a compact three-layer network trained by backpropagation",
            "Rendering": "Rendering: geometric intuition becomes difficult beyond two dimensions.",
            "LAN": "LAN：WAN还可以跨越多个城市",
            "资料格式": "资料格式：SVG, JPEG, PNG",
            "常见协议": "常见协议：HTTP、FTP、SMTP",
            "早期版本": "早期版本：Vendor:System A (1981); Sample B",
            "网络性能": "2.1网络性能：光纤 vs 铜缆",
            "insert": "3.10.2insert：两种格式",
            "数据格式": "数据格式：M(x,y,z)",
        }
        valid = {
            "流量整形": "1.23.8流量整形：用于使输出速率符合约定的流量特征。",
            "Battery": "Battery: A device that stores chemical energy.",
            "UDP": "UDP：一种无连接的数据报传输协议。",
            "3NF": "3NF：一种关系模式的规范化形式。",
            "变换规则": "变换规则：A f:X→Y vs. B f:X→Z。",
        }
        pages = [
            dict(text=s, n=i, title="专题", outline=False, emphasis=[])
            for i, s in enumerate([*captions.values(), *valid.values()], 1)
        ]
        terms = {t["name"]: t for t in discover([dict(id="other", kind="lecture", raw=pages)], [])}
        for name, text in captions.items():
            self.assertEqual(terms[name]["source"], "excerpt", name)
            self.assertEqual(terms[name]["meaning"], text)
        self.assertEqual({k for k, v in terms.items() if v["source"] == "definition"}, valid.keys())
        self.assertEqual(clean_label("1.2V"), "1.2V")
        self.assertEqual(clean_label("2D"), "2D")
        # A contrast can still provide actual criteria for each side.
        page = dict(
            n=1,
            title="对称关系与反对称关系的区别",
            text="对称关系：如果任意相关的两个元素交换顺序后仍相关，则称这种关系是对称的。",
            emphasis=[],
            outline=False,
        )
        relation = discover([dict(id="r", kind="lecture", raw=[page])], [])
        self.assertEqual(next(t["source"] for t in relation if t["name"] == "对称关系"), "definition")

    def test_primary_gloss_beats_comparison_and_acronym_footer(self):
        def pg(n, title, *body):
            return dict(text="\n".join([title, *body]), n=n, title=title, outline=False, emphasis=[])

        pages = [
            pg(1, "IPC vs RPC", "IPC：开销相对较低，服务更加灵活", "RPC：需要额外处理通信超时"),
            pg(2, "组件", "– 不同进程之间传递数据的机制(IPC, Interprocess Communication)"),
            pg(3, "AIO: A New Form", "Optimization Background"),
            pg(4, "Asynchronous Input Output", "A mechanism that avoids blocking the caller.", "AIO"),
            pg(
                5,
                "What is flow control?",
                "A sender is said to obey flow control when it prevents",
                "buffer overrun.",
            ),
            pg(6, "What is concurrency?", "Example 1", "This is only an example.", "RPC"),
            pg(7, "Fast Packet Router", "A component that forwards packets."),
            pg(8, "FPR", "A different abbreviation."),
            pg(9, "词名", "– 与括号内英文完全不对应的名称(XYZ, Example List)"),
        ]
        items = {t["name"]: t for t in discover([dict(id="d", kind="lecture", raw=pages)], [])}
        self.assertEqual(items["IPC"]["en"], "Interprocess Communication")
        self.assertEqual(items["IPC"]["page"], 2)
        self.assertEqual(items["RPC"]["source"], "excerpt")
        self.assertEqual(items["AIO"]["page"], 4)
        self.assertIn("avoids blocking", items["AIO"]["meaning"])
        self.assertIn("prevents buffer overrun.", items["flow control"]["meaning"])
        self.assertNotIn("concurrency", items)
        self.assertNotIn("forwards packets", items.get("FPR", {}).get("meaning", ""))
        self.assertFalse(items.get("XYZ", {}).get("aliases"))
        self.assertFalse(any(t["source"] == "definition" for t in items.values()))

    def test_initials_need_an_explicit_expansion_and_complete_explanation(self):
        from server.term_evidence import improve

        lines = [
            "Algorithms: QPS, RST, ABW, BML, others.",
            "Quick Packet Search (QPS), also known as fast search, is a way to find a packet.",
            "Quick Packet Search (RST) is a name printed next to an unrelated code.",
            "Automatic Burst Window (ABW) is a way to",
            "The basic idea of the BML algorithm is to send each block once (first pass).",
        ]
        pages = [(dict(id="r"), dict(n=i, title="Topics", text=s)) for i, s in enumerate(lines, 1)]
        items = {
            k: dict(name=k, source="excerpt", meaning=lines[0], page=1, deck="r")
            for k in ("QPS", "RST", "ABW", "BML")
        }
        improve(items.values(), pages)
        self.assertEqual(items["QPS"]["meaning"], lines[1])
        self.assertEqual(items["QPS"]["page"], 2)
        self.assertEqual(items["RST"]["meaning"], lines[0])
        self.assertEqual(items["ABW"]["meaning"], lines[0])
        self.assertEqual(items["BML"]["meaning"], lines[4])

    def test_labels_inside_sentences_and_interrupted_enumerations(self):
        def lecture(*lines):
            return dict(
                n=2,
                title="讲义",
                outline=False,
                emphasis=["①出队", "Queue", "同步-异步模型", "优先级", "②入队", "ByteCode"],
                text="\n".join(lines),
            )

        slides = [
            lecture(
                "进程的队列（Queue",
                "）规则为：",
                "任务从队头取出，从队尾追加。",
                "①出队(out)：取出首个任务。",
                "②入队(in)：在末尾追加。",
            ),
            lecture("系统的服务模式分为以下3种：", "类型甲：第一种。", "类型乙：第二种。"),
            lecture(
                "系统的访问策略分为以下3种：",
                "只读访问：允许读取。",
                "写入访问：允许写入，",
                "并且保留版本。",
                "管理访问：可以授权。",
            ),
            lecture("Java ByteCode：虚拟机可以执行的字节指令。"),
        ]
        terms = {t["name"]: t for t in discover([dict(id="d", raw=slides)], [])}
        self.assertEqual(terms["队列"]["en"], "Queue")
        self.assertEqual(terms["队列"]["source"], "excerpt")
        self.assertTrue({"出队", "入队", "ByteCode"} <= terms.keys())
        self.assertNotIn("服务模式", terms)
        self.assertTrue(terms["访问策略"]["meaning"].endswith("只读访问、写入访问、管理访问"))

    def test_discover_labels_with_separate_evidence_and_few_characters(self):
        def page(n, text, *marks):
            return dict(n=n, title="过程演示", outline=False, emphasis=list(marks), text=text)

        slides = [
            page(
                1, "遍：对源程序或中间程序从头到尾扫描一次。\n例：对这个程序做以下两种处理。", "遍：", "例："
            ),
            page(2, "𝑏𝑐𝑑𝑒𝑓是进入该段时的活跃变量。\n跟随 ε 弧可以直接到达终态。"),
            page(3, "沿 ε 弧到达的状态也要加入集合。"),
            *[page(n, "序号\n缓冲队列\n等待时间\n输出串") for n in (4, 5, 6)],
        ]
        entries = {t["name"]: t for t in discover([dict(id="new", raw=slides)], [])}
        self.assertEqual(entries["遍"]["source"], "definition")
        self.assertNotIn("例", entries)
        self.assertNotIn("bcdef", entries)
        self.assertEqual(entries["缓冲队列"]["source"], "excerpt")
        self.assertIn("等待时间", entries["缓冲队列"]["meaning"])

    def test_formulae_and_program_names_do_not_swallow_unrelated_meanings(self):
        m = Matcher(t for code in PAGES for t in read_terms(code, "compiler-" + code))
        for sentence, names in [
            ("集合 Set 与 set(pvar,int,4) 有什么不同？", ["集合", "集合", "set 操作"]),
            ("比较 GOTO 表和 goto L", ["GOTO", "goto 语句"]),
            ("{Action} 和 ACTION[i,a]", ["语义动作", "ACTION"]),
            ("gen(+,a,b,t) 与 gen(B) 一样吗？", ["gen", "GEN 集"]),
            ("genB5 ∪ (outB5 − killedB5)", ["GEN 集", "KILL 集"]),
            ("gen(Bi) 和 gen(+,x,y,z)", ["GEN 集", "gen"]),
            ("无用符号和无用产生式", ["无用符号", "无用产生式"]),
            ("寄存器指派和寄存器分配", ["寄存器指派", "寄存器分配"]),
        ]:
            with self.subTest(sentence=sentence):
                self.assertEqual([n for *_, n in m.in_text(sentence)], names)
        self.assertEqual([n for *_, n in m.in_text("Goto", "Action Goto b 7 8 9")], ["GOTO"])
        self.assertEqual([n for *_, n in m.in_text("Goto", "三地址代码")], ["goto 语句"])
        self.assertEqual([n for *_, n in m.in_text("gen", "活跃变量分析")], ["GEN 集"])
        # An imported course with a different vocabulary must not inherit a lecture-specific label.
        custom = Matcher([dict(name="集函数", aliases=["set"], en="")])
        self.assertEqual([n for *_, n in custom.in_text("set(x)")], ["集函数"])

    def test_assembly_move_is_not_an_nfa_operation(self):
        matcher = Matcher([dict(name="move 运算", en="Move", aliases=["move"])])
        self.assertEqual(
            [t for _, _, t in matcher.in_text("MOV e, R3；𝑀𝑂𝑉𝑒,𝑅𝑥；move({0}, a)")],
            ["move 运算"],
        )

    def test_word_sense_depends_on_the_definition_and_the_local_phrase(self):
        def matches(meaning):
            m = Matcher([dict(name="连接", meaning=meaning, en="", aliases=[])])
            return [i for i, _, _ in m.in_text("连接主义，连接硬件，用ε弧连接到终态。串的连接")]

        self.assertEqual(
            matches("把两个符号串首尾拼在一起。"), [len("连接主义，连接硬件，用ε弧连接到终态。串的")]
        )
        self.assertEqual(len(matches("两个设备的通信关系")), 4)
        m = Matcher([dict(name="LASTVT", aliases=["尾终结符集", "LastV_T"], en="")])
        self.assertEqual(list(m.in_text("首尾终结符集构造")), [])
        self.assertEqual([t for _, _, t in m.in_text("构造尾终结符集。LastV_T(P)")], ["LASTVT", "LASTVT"])

    def test_cross_page_terms_wrapped_synonyms_and_mixed_ocr(self):
        def pg(n, title, text, **extra):
            return dict(
                n=n,
                outline=False,
                title=title,
                section="",
                text=text,
                emphasis=extra.pop("emphasis", []),
                **extra,
            )

        wrapped = ["翻译程序(Translator)：负责执行输入到输出的转换，目", "标语言可以不同，又称翻译器。"]
        lines = [
            [s, [[300, 200 + i * 170, 370, 350 + i * 170], [5100, 200 + i * 170, 5200, 350 + i * 170]], 0, i]
            for i, s in enumerate(wrapped)
        ]
        p = [
            pg(1, "转换流程", "\n".join(wrapped), lines=lines),
            pg(
                2,
                "删除公共子表达式",
                "消除公共子表达式之前，要确认运算数的值仍然相同。",
                ocr="public class Student:Person\nV ar: test123",
            ),
            pg(3, "算式", "计算公共子表达式时可以复用已保存的结果。"),
            pg(
                4,
                "队列",
                "调度规则：为等待队列中的请求确定服务顺序。\n该策略是否公平？",
                ocr="扫描词条：来自图片的清楚定义。",
            ),
        ]
        terms = discover([dict(id="synthetic", kind="lecture", raw=iter(p))], [])
        by_name = {t["name"]: t for t in terms}
        self.assertIn("翻译器", by_name["翻译程序"]["aliases"])
        self.assertIn("目标语言", by_name["翻译程序"]["meaning"])
        self.assertEqual(by_name["公共子表达式"]["source"], "excerpt")
        self.assertEqual(by_name["调度规则"]["source"], "definition")
        self.assertEqual(by_name["扫描词条"]["source"], "scan")
        self.assertFalse(set(by_name) & {"V ar", "public class Student", "该策略", "标语言可以不同"})
        book = discover([dict(id="book", kind="textbook", raw=p)], [])
        self.assertNotIn("公共子表达式", [t["name"] for t in book])

    def test_section_name_does_not_borrow_evidence_from_another_acronym(self):
        def read(lines):
            rows = [
                dict(
                    n=i,
                    outline=False,
                    title="队列比较",
                    text=line,
                    section="3.4 AB(1)队列",
                    emphasis=["AB(1)队列"],
                )
                for i, line in enumerate(lines, 1)
            ]
            return {
                t["name"]: t["meaning"] for t in discover([dict(id="queues", kind="lecture", raw=rows)], [])
            }

        wrong = ["数据进入较长的XAB(1)队列后需要等待一段时间。", "YAB(1)队列调度时会选择最小的编号。"]
        right = ["调度 AB(1)队列时保留次序。", "把请求插入AB(1)队列。"]
        self.assertNotIn("AB(1)队列", read(wrong))
        self.assertIn(read(wrong + right)["AB(1)队列"], right)

    def test_set_labels_require_both_aligned_formulas_and_matching_glyphs(self):
        from server.indexer import named_sets

        first = "前驱集合： Prev_N(p)={q|q→p}"
        second = "后继集合： Next_N(p)={q|p→q}"
        page = dict(
            n=1,
            title="邻接关系",
            section="",
            outline=False,
            emphasis=[],
            text="前驱集合：PrevNp={q|q→p}\n后继集合：NextNp={q|p→q}",
            passages=[[0, 1, first, 1], [1, 2, second, 2]],
        )
        self.assertFalse(named_sets(dict(page, passages=page["passages"][:1])))
        self.assertFalse(named_sets(dict(page, text=page["text"].replace("NextN", "OtherN"))))
        self.assertFalse(named_sets(dict(page, text="", ocr=page["text"])))

        def algorithm(n, body, scan=""):
            return dict(
                page,
                n=n,
                title="构造PrevNp算法",
                text="构造PrevNp算法" + body,
                passages=[[0, 1, "构造Prev_N(p)算法", 1]],
                ocr=scan,
            )

        scanned = algorithm(2, "", "输入节点，沿反向边查找其他节点")
        example = algorithm(3, "\n【例】构造有向图的前驱集合")
        entries = discover([dict(id="g", kind="lecture", raw=[page, scanned, example])], [])
        by_name = {t["name"]: t for t in entries}
        self.assertNotIn("构造PrevNp算法", by_name)
        self.assertEqual(by_name["前驱集合"]["aliases"], ["Prev_N", "PrevN"])
        self.assertEqual(by_name["后继集合"]["meaning"], second)
        self.assertEqual(
            [name for *_, name in Matcher(entries).in_text("Prev_N(p) 和 NextN(r)")], ["前驱集合", "后继集合"]
        )


class Library(TestCase):
    def test_ppt_first_survives_reindex_and_clean_export(self):
        from server import lens

        c = course()
        data = teaching_pdf()
        with self.assertRaisesRegex(ValueError, "PPT"):
            importer.ingest(c, "test.txt", BytesIO(b"text"), ppt_first=True)
        did = importer.ingest(c, "作业.pdf", BytesIO(data), ppt_first=True)
        importer.process(job(did))
        importer.publish_ready()
        self.assertEqual("done", job(did)["status"])
        api.manage("clear-jobs", {})
        store.rebuild(c)
        dest = DB.parent / (c + ".lens")
        lens.write_course(c, dest)
        with ZipFile(dest) as z:
            deck = json.loads(z.read("book.json"))["decks"][0]
            self.assertTrue(deck["pptFirst"])
            self.assertEqual("lecture", deck["kind"])
            self.assertFalse(deck.get("lessons"))
            self.assertEqual([1, 2, 3, 4, 5, 6], [p["n"] for p in deck["pages"]])
            self.assertEqual(data, z.read("docs/" + did + "/document.pdf"))


    def test_background_progress_across_courses_and_cleanup(self):
        a, b = course(), course()
        data = teaching_pdf()
        with self.assertRaisesRegex(ValueError, "批次"):
            importer.ingest(a, "不合法.pdf", BytesIO(data), batch="../invalid")
        first = importer.ingest(a, "已完成.pdf", BytesIO(data), batch="test-group")
        second = importer.ingest(b, "处理中.pdf", BytesIO(data), batch="test-group")
        importer.process(job(first))
        importer.publish_ready()
        importer.status(second, "active", "核对", 10, 20, percent=70)
        importer.status(second, "active", "重试", 1, 20, percent=5)
        api.manage("clear-jobs", {})
        selected = {j["id"]: j["percent"] for j in store.catalog()["jobs"] if j["batch"] == "test-group"}
        self.assertEqual(selected, {first: 100, second: 70})
        importer.process(job(second))
        self.assertEqual(next(j["percent"] for j in store.catalog()["jobs"] if j["id"] == second), 94)
        importer.publish_ready()
        api.manage("clear-jobs", {})
        with store.database() as db:
            self.assertFalse(db.execute("SELECT * FROM import_progress WHERE batch='test-group'").fetchall())
            self.assertEqual(
                db.execute("SELECT count(*) FROM materials WHERE id IN (?,?)", (first, second)).fetchone()[0],
                2,
            )
        self.assertEqual(len(json.loads(store.snapshot(b))["decks"]), 1)

    def test_worker_order_duplicate_recovery_and_deferred_images(self):
        import pymupdf as pdf
        from server import render
        from time import monotonic, sleep

        c = course()
        with pdf.open() as doc:
            for i in range(15):
                p = doc.new_page(width=800, height=600)
                p.insert_text((60, 80), f"Index structure {i}")
                p.insert_text((60, 120), "A search tree is an ordered data structure.")
            data = doc.tobytes()
            expected = render._pixels(doc[6]).tobytes("png")
        ids = [
            importer.ingest(c, str(i) + ".pdf", BytesIO(src), batch="parallel")
            for i, src in enumerate([data, teaching_pdf(), data, data + b"\n"])
        ]
        importer.status(ids[0], "active", "上次中断")
        with patch.dict(os.environ, {"LECTURELENS_IMPORT_WORKERS": "2", "LECTURELENS_GPU": "off"}):
            queue = importer.ImportQueue()
            queue.start()
            try:
                deadline = monotonic() + 50
                while monotonic() < deadline and any(
                    job(i)["status"] in {"waiting", "active", "staged"} for i in ids
                ):
                    sleep(0.08)
            finally:
                queue.stop()
        self.assertEqual([job(i)["status"] for i in ids], ["done", "done", "duplicate", "done"])
        self.assertEqual([d["id"] for d in json.loads(store.snapshot(c))["decks"]], [ids[0], ids[1], ids[3]])
        folder = ASSETS / ids[0]
        self.assertFalse((folder / "7.png").exists())
        self.assertTrue((folder / "7.webp").exists())
        self.assertEqual(request(f"/api/files/{ids[0]}/7.png").content, expected)
        self.assertEqual(
            atlas_vision.measure(folder, 15),
            [
                {k: v for k, v in row.items() if k != "steps"}
                for row in atlas_store.features(dict(id=ids[0], count=15))
            ],
        )

    def test_thumbnail_without_opencl_returns_to_pillow(self):
        from server import thumbnail_gpu as gpu
        from types import SimpleNamespace

        image = SimpleNamespace(width=1920, height=1080, n=3, stride=5760)
        with (
            patch.object(gpu, "_enabled", True),
            patch.object(gpu, "_engine", None),
            patch.object(gpu, "Prefilter", side_effect=OSError("not supported")) as loader,
        ):
            self.assertIsNone(gpu.reduce(image))
            self.assertIsNone(gpu.reduce(image))
            loader.assert_called_once()

    def test_folder_destinations_are_atomic_and_reusable(self):
        parent = store.uid()
        entries = [
            dict(group=parent, course="编译原理"),
            dict(group=parent, course="操作系统"),
            dict(group=store.uid(), course="编译原理"),
        ]
        ids = api.manage("folder-courses", dict(courses=entries))["ids"]
        self.assertEqual(3, len(set(ids)))
        self.assertEqual(ids, api.manage("folder-courses", dict(courses=entries))["ids"])
        with self.assertRaisesRegex(ValueError, "已变更"):
            api.manage("folder-courses", dict(courses=[dict(entries[0], id=ids[2])]))
        api.manage("archive", dict(id=ids[1], type="course", archived=True))
        other = dict(group=store.uid(), course="应一同回滚")
        with self.assertRaisesRegex(ValueError, "恢复"):
            api.manage("folder-courses", dict(courses=[other, *entries]))
        self.assertFalse(any(g["name"] == other["group"] for g in store.catalog()["groups"]))

    def test_batched_import_and_recovery(self):
        c = course()
        data = teaching_pdf()
        a = importer.ingest(c, "01 系统.pdf", BytesIO(data))
        b = importer.ingest(c, "重复.pdf", BytesIO(data))
        d = importer.ingest(c, "失败.pptx", BytesIO(b"xyz"))
        e = importer.ingest(c, "02 Scheduling.pdf", BytesIO(teaching_pdf() + b"\n"))
        importer.process(job(a))
        importer.publish_ready()
        self.assertEqual("staged", job(a)["status"])
        self.assertEqual([], json.loads(store.snapshot(c))["decks"])
        with self.assertRaises(ValueError):
            api.manage("archive", dict(id=c, type="course", archived=True))
        importer.process(job(b))
        self.assertEqual("duplicate", job(b)["status"])
        with self.assertLogs("server.importer", level="WARNING"):
            importer.process(job(d))
        self.assertEqual("error", job(d)["status"])
        self.assertFalse((ASSETS / d).exists())
        importer.process(job(e))
        importer.publish_ready()
        self.assertEqual([job(i)["status"] for i in (a, e)], ["done", "done"])
        self.assertFalse(list(INBOX.iterdir()))
        self.assertEqual(1, next(row for row in store.catalog()["courses"] if row["id"] == c)["revision"])
        result = json.loads(store.snapshot(c))
        self.assertEqual([d["id"] for d in result["decks"]], [a, e])
        self.assertEqual(len(result["terms"]), len(set(t["name"] for t in result["terms"])))
        first = result["decks"][0]
        self.assertEqual([3, 5, 6], [g["start"] for g in first["guides"]])
        self.assertEqual(4, first["guides"][0]["anchor"])
        fill = first["guides"][0]["quiz"]
        self.assertIn("____", fill["q"])
        self.assertNotIn("Cache", fill["q"])
        self.assertEqual("高速缓存", fill["options"][fill["answer"]])
        self.assertEqual(6, first["count"])
        self.assertTrue((ASSETS / a / "6.png").exists())
        self.assertTrue((ASSETS / a / "6.webp").exists())
        names = {t["name"] for t in result["terms"]}
        self.assertTrue({"虚拟内存", "高速缓存", "Round robin"} <= names)
        self.assertFalse({"什么", "目录", "示例"} & names)
        self.assertEqual(first["pages"][2]["terms"][0], "高速缓存")
        self.assertIn("Round robin", first["pages"][5]["terms"])
        self.assertGreater(len([h for h in first["pages"][2]["hits"] if h[0] == "高速缓存"]), 1)
        api.manage("order", dict(course=c, decks=[e, a]))
        self.assertEqual(e, json.loads(store.snapshot(c))["decks"][0]["id"])
        with self.assertRaises(ValueError):
            api.manage("order", dict(course=c, decks=[a, a]))

    def test_reject_unsupported_or_missing(self):
        for name, body in [("abc.exe", b"foo"), ("~$foo.pptx", b"..."), ("empty.pdf", b"")]:
            with self.assertRaises(ValueError):
                importer.ingest(course(), name, BytesIO(body))

    def test_records_edits_and_archive(self):
        c = course()
        d = upload(c)
        self.assertEqual(request(f"/api/files/{d}/source").status_code, 200)
        layer = request(f"/api/files/{d}/3.lines.json").json()
        self.assertEqual(layer[1][0], "高速缓存（Cache）：存储最近访问的数据副本。")
        self.assertEqual(len(layer[1][0]), len(layer[1][1]))
        self.assertEqual(request(f"/api/files/{d}/7.lines.json").status_code, 404)
        other = course()
        store.save(c, {"note": "note", "rating": 2})
        store.save(c, {"rating": None})
        self.assertEqual(store.study(c), {"note": "note"})
        self.assertEqual(store.study(other), {})
        term = dict(
            name="页面置换",
            meaning="自定义释义",
            en="",
            deck=d,
            page=1,
            tip="",
            source="user",
            aliases=[],
            example="",
        )
        with self.assertRaises(ValueError):
            store.define(other, term)
        store.define(c, term)
        self.assertIn("页面置换", json.loads(store.snapshot(c))["decks"][0]["pages"][0]["terms"])
        with self.assertRaises(ValueError):
            store.ignore(c, "页面置换", True)
        store.ignore(c, "高速缓存", True)
        self.assertNotIn("高速缓存", json.loads(store.snapshot(c))["decks"][0]["pages"][2]["terms"])
        self.assertEqual(json.loads(store.snapshot(c))["ignored"], ["高速缓存"])
        store.ignore(c, "高速缓存", False)
        self.assertIn("高速缓存", json.loads(store.snapshot(c))["decks"][0]["pages"][2]["terms"])
        with self.assertRaises(ValueError):
            store.define(c, dict(term, name="Cache"))
        api.manage("archive", dict(id=d, type="deck", archived=True))
        self.assertEqual(request(f"/api/files/{d}/1.png").status_code, 404)
        self.assertEqual(request(f"/api/files/{d}/3.lines.json").status_code, 404)
        self.assertEqual(json.loads(store.snapshot(c))["decks"], [])
        api.manage("archive", dict(id=d, type="deck", archived=False))
        self.assertEqual(request(f"/api/files/{d}/1.png").status_code, 200)
        self.assertEqual(store.study(c), {"note": "note"})
        store.define(c, term, True)
        self.assertNotIn("页面置换", store.snapshot(c))

    def test_term_edits_reuse_layout_and_restore_original_reading_order(self):
        c = course()
        upload(c)
        b = importer.ingest(c, "教材.pdf", BytesIO(textbook_pdf()))
        importer.process(job(b))
        importer.publish_ready()
        original = json.loads(store.snapshot(c))
        old = next(t for t in original["terms"] if t["name"] == "高速缓存")
        self.assertEqual(b, old["deck"])
        self.assertIn("的设备", old["meaning"])
        # The book's fuller definition must not erase the first lesson or quiz.
        first = original["decks"][0]["guides"][0]
        self.assertEqual((3, 4, 4), (first["start"], first["end"], first["anchor"]))
        self.assertEqual(first["quiz"]["options"][first["quiz"]["answer"]], "高速缓存")
        self.assertNotIn("的设备", first["quiz"]["why"])
        self.assertIn("第 4 页原文：高速缓存", first["quiz"]["why"])
        edit = dict(old, meaning="仅修改释义并指向另一页。", deck=b, page=5, source="user")
        with patch.object(store, "raw_pages", side_effect=AssertionError("unnecessary source pass")):
            store.define(c, edit)
        updated = json.loads(store.snapshot(c))
        self.assertIn("高速缓存", updated["decks"][1]["pages"][4]["terms"])
        self.assertEqual(updated, store.rebuild(c))
        self.assertEqual(first["quiz"], updated["decks"][0]["guides"][0]["quiz"])
        with patch.object(store, "raw_pages", side_effect=AssertionError("unnecessary source pass")):
            store.define(c, edit, remove=True)
        self.assertEqual(original, json.loads(store.snapshot(c)))

        # Changing an alias really does require new matches. Neither saved
        # highlights nor a user's explicit link may survive removing it.
        store.define(c, dict(edit, en="scheduler"))
        aliased = json.loads(store.snapshot(c))
        self.assertIn("高速缓存", aliased["decks"][0]["pages"][5]["terms"])
        self.assertEqual(aliased, store.rebuild(c))
        store.define(c, edit, remove=True)
        self.assertEqual(original, json.loads(store.snapshot(c)))

        # On a pre-cache installation, bootstrap the reading order on the
        # first edit without decoding all the existing page thumbnails.
        with store.database() as db:
            db.execute("DELETE FROM index_inputs WHERE course=?", (c,))
        with patch.object(store, "visible_hits", side_effect=AssertionError("unnecessary thumbnail pass")):
            store.define(c, edit)
        self.assertEqual(updated, json.loads(store.snapshot(c)))
        api.manage("archive", dict(type="deck", id=b, archived=True))
        self.assertEqual(json.loads(store.snapshot(c)), store.rebuild(c))

    def test_loopback_and_write_guard(self):
        good = request("/api/library")
        self.assertTrue(good.is_success)
        self.assertIn("font-src", good.headers["content-security-policy"])
        self.assertNotIn(api.SYNC_ENDPOINT, good.headers["content-security-policy"])
        self.assertNotIn(api.PUBLIC_COURSES, good.headers["content-security-policy"])
        policy = request("/?launch").headers["content-security-policy"]
        for resource in (api.READER + "index.html", api.READER + "assets/"):
            self.assertNotIn(resource, good.headers["content-security-policy"])
            self.assertIn(resource, policy.split("connect-src", 1)[1])
            self.assertNotIn(resource, policy.split("connect-src", 1)[0])
        self.assertIn(api.PUBLIC_COURSES, request("/").headers["content-security-policy"])
        self.assertIn("connect-src 'self' " + api.SYNC_ENDPOINT, request("/").headers["content-security-policy"])
        self.assertEqual(request("/api/library", headers={"Host": "example.org"}).status_code, 400)
        self.assertEqual(request("/api/library", headers={"Origin": "https://example.org"}).status_code, 403)
        self.assertEqual(request("/api/manage/group", json={"name": "test"}).status_code, 403)
        self.assertEqual(
            request("/api/manage/group", json={"name": "test"}, headers={"X-LectureLens": "1"}).status_code,
            200,
        )
        self.assertEqual(request("/.local/study.sqlite").status_code, 404)


class Materials(TestCase):
    def test_homework_anywhere_in_slides(self):
        def slide(n, text, ocr=""):
            return dict(n=n, title=text.splitlines()[0], text=text, ocr=ocr, outline=False)

        pages = [
            slide(1, "课程介绍\n平时作业占 20%\n作业、考试、论坛"),
            slide(2, "二分查找\n例题\n本周作业：完成教材第 7 题。"),
            slide(3, "作业调度算法\nAssignment Problem\nProof (see Problem Set 2)"),
            slide(4, "图像示例", "课后练习：绘制一条直线"),
            slide(5, "图形学\n今日小结\nHomework:\n- Render a cube\nin wireframe\n- Review the pipeline"),
        ]
        deck = dict(kind="lecture", code="", pages=pages, filename="第1章.pptx", count=len(pages))
        self.assertEqual(kinds.recognize(deck["filename"], pages=pages)[0], "lecture")
        tasks = kinds.tasks_for(deck, "intro", {})
        self.assertEqual([t["n"] for t in tasks], [2, 4, 5, 5])
        self.assertTrue(all(t["kind"] == "homework" and t["end"] == t["n"] for t in tasks))
        self.assertEqual([t["title"] for t in tasks], [
            "完成教材第 7 题。", "绘制一条直线", "Render a cube in wireframe", "Review the pipeline"
        ])
        self.assertNotEqual(tasks[-2]["label"], tasks[-1]["label"])
        self.assertFalse(kinds.tasks_for({**deck, "kind": "textbook"}, "intro", {}))

    def test_recognition_signals_and_false_friends(self):
        files = [
            ("作业6.docx", "homework"),
            ("01 章节课件.ppt", "lecture"),
            ("实验二 报告.doc", "lab"),
            ("上机指导.pdf", "lab"),
            ("lab3.zip", "lab"),
            ("compiler.epub", "textbook"),
            ("编译原理教科书.pdf", "textbook"),
            ("hw_4.JPG", "homework"),
            ("作业调度.pptx", "lecture"),
            ("实验室简介.pptx", "lecture"),
            ("教材配套课件.pdf", "lecture"),
            ("Lecture 01.pdf", "lecture"),
            ("01.pdf", ""),
        ]
        preview = request(
            "/api/classify", json=dict(files=[dict(name=f) for f, _ in files]), headers={"X-LectureLens": "1"}
        )
        self.assertEqual([v["kind"] for v in preview.json()], [kind for _, kind in files])
        self.assertEqual("lab", kinds.folder_hint("大三上/编译原理/实验/lab1/doc"))
        self.assertEqual("homework", kinds.folder_hint("课件/课后作业"))
        self.assertEqual("textbook", kinds.folder_hint("模拟电路/参考书/原版"))

        def what(text, title=""):
            return kinds.recognize("无标题.pdf", "", [dict(title=title, text=text, ratio=0.76)])[0]

        self.assertEqual("homework", what("作业一\n请给出定义"))
        self.assertEqual("lab", what("实验目的\n熟悉编译原理\n实验步骤\n阅读代码"))
        self.assertEqual("textbook", what("第一版\nISBN 978-1-234567-8-0"))
        self.assertEqual("lecture", what("作业调度算法\n操作系统课程"))
        self.assertEqual("lecture", what("实验室介绍\n课程要求、考核方式"))
        self.assertEqual(
            "lecture",
            kinds.recognize("课程.pptx", "", [dict(title="课程", text="参考教材：xxx", ratio=1.6)])[0],
        )
        self.assertRaises(ValueError, kinds.preference, "unrecognized")

    def test_pdf_bookmarks_original_lazy_pages_and_correction(self):
        c = course()
        data = textbook_pdf(extra_pages=38)
        did = importer.ingest(c, "程序翻译方法.pdf", BytesIO(data))
        with patch.object(tutor, "request_model") as send:
            importer.process(job(did))
            importer.publish_ready()
            send.assert_not_called()
        self.assertEqual("done", job(did)["status"])

        def deck():
            return json.loads(store.snapshot(c))["decks"][0]

        info = deck()
        self.assertEqual((info["kind"], info["detected"], info["manual"]), ("textbook", "textbook", False))
        self.assertIn("ISBN", info["basis"])
        self.assertEqual([2, 3, 4], [e["n"] for e in info["toc"]])
        self.assertEqual([1, 2, 1], [e["level"] for e in info["toc"]])
        self.assertEqual([], info["tasks"])
        self.assertEqual([], info["guides"])
        self.assertIn("高速缓存", info["pages"][1]["terms"])
        self.assertNotIn("推导的起点", info["pages"][3]["terms"])
        self.assertTrue((ASSETS / did / "43.webp").is_file())
        self.assertFalse(list((ASSETS / did).glob("*.png")))
        self.assertEqual(request(f"/api/files/{did}/source").content, data)
        page = request(f"/api/files/{did}/43.png")
        self.assertEqual(page.status_code, 200)
        with Image.open(BytesIO(page.content)) as img:
            self.assertEqual(img.height, 1920)
        self.assertEqual(request(f"/api/files/{did}/44.png").status_code, 404)
        answer = tutor.ask(c, dict(deck=did, page=2, question="提取文字", region=[100, 300, 9600, 9500]))
        self.assertIn("高速缓存", answer["text"])
        self.assertEqual(answer["mode"], "local")
        key = "note:" + did + ":page:3"
        store.save(c, {key: "abc"})
        api.manage("category", dict(id=did, category="lecture"))
        self.assertEqual("lecture", deck()["kind"])
        self.assertTrue(deck()["manual"])
        self.assertTrue(deck()["tasks"])
        api.manage("category", dict(id=did, category="auto"))
        self.assertEqual(info["toc"], deck()["toc"])
        self.assertEqual("textbook", deck()["kind"])
        self.assertEqual("abc", store.study(c)[key])
        with self.assertRaises(ValueError):
            api.manage("category", dict(id=did, category="wrong"))

    def test_epub_chapters_and_missing_pdf_outline(self):
        c = course()
        a = importer.ingest(c, "电子版.epub", BytesIO(textbook_epub()))
        b = importer.ingest(c, "B.pdf", BytesIO(textbook_pdf(bookmarks=False)), choice="textbook")
        for did in (a, b):
            importer.process(job(did))
        importer.publish_ready()
        epub, book = json.loads(store.snapshot(c))["decks"]
        self.assertEqual("textbook", epub["kind"])
        self.assertEqual([1, 2], [e["n"] for e in epub["toc"]])
        self.assertIn("词法分析器", epub["pages"][1]["text"])
        self.assertTrue((ASSETS / a / "on-demand").is_file())
        self.assertTrue(book["manual"])
        self.assertEqual([2, 3, 4], [e["n"] for e in book["toc"]])
        self.assertEqual([], book["tasks"])
        self.assertEqual([[], []], [d["guides"] for d in [epub, book]])

    def test_lab_text_only_deterministic_and_no_model_leakage(self):
        for entry in (
            "../main.cpp",
            "lab/script.ps1",
            "run.exe",
            "/path/a.txt",
            "C:/lab/file.h",
            ".env",
            "a/.cache/temp.md",
            "secrets.txt",
            "node_modules/a.js",
        ):
            self.assertFalse(safe_member(entry), entry)
        one = ("src/main.cpp", b"int main() {\n    int labOnlyPhrase = 42;\n}")
        two = ("README.md", "# 本地实验\n课后阅读。".encode())

        def zipped(*parts):
            with project_archive((n, BytesIO(text)) for n, text in parts) as z:
                return z.read()

        self.assertRaises(ValueError, zipped, one, one)
        self.assertEqual(zipped(one, two), zipped(two, one))
        c = course()
        d = upload(c)
        raw = BytesIO()
        with ZipFile(raw, "w") as z:
            for n, text in [
                one,
                two,
                ("run.exe", b"not-used"),
                ("node_modules/ignore.js", b"not-used"),
                ("../ignored.py", b"not-used"),
                ("run.ps1", b"not-used"),
            ]:
                z.writestr(n, text)
        raw.seek(0)
        new = importer.ingest(c, "lab2.zip", raw)
        importer.process(job(new))
        importer.publish_ready()
        data = json.loads(store.snapshot(c))
        lab = data["decks"][1]
        self.assertEqual(lab["kind"], "lab")
        self.assertEqual(2, lab["count"])
        self.assertEqual([e["title"] for e in lab["toc"] if e["level"] == 1], ["README.md", "src/main.cpp"])
        self.assertEqual(1, len(lab["tasks"]))
        self.assertEqual(one[1].decode(), lab["pages"][1]["source"]["text"])
        self.assertNotIn("not-used", str(data))
        self.assertFalse(any(t["deck"] == new for t in data["terms"]))
        _, refs, *_ = tutor.evidence(data, "labOnlyPhrase", d, 1, False, None)
        self.assertNotIn(new, [r["deck"] for r in refs])

    def test_mixed_tasks_and_legacy_migration(self):
        c = course()
        s = "第一讲 数据系统\n\n【作业1-1】请回答问题一。\n【作业1-2】请回答问题二。"
        a = importer.ingest(c, "课程讲义.txt", BytesIO(s.encode()), choice="lecture")
        b = importer.ingest(c, "A.md", BytesIO("请解答下列问题。".encode()), parent="大学/课程/课后作业")
        for did in (a, b):
            importer.process(job(did))
        importer.publish_ready()
        entries = json.loads(store.snapshot(c))["decks"]
        self.assertEqual(["lecture", "homework"], [entry["kind"] for entry in entries])
        self.assertEqual(["作业1-1", "作业1-2"], [t["label"] for t in entries[0]["tasks"]])
        self.assertEqual(1, len(entries[1]["tasks"]))
        with store.database() as db:
            self.assertEqual(
                "homework", db.execute("SELECT hint FROM materials WHERE id=?", (b,)).fetchone()[0]
            )
        old = course()
        did = upload(old)
        store.save(old, {"old-record": 42})
        data = json.loads(store.snapshot(old))
        del data["decks"][0]["kind"]
        with store.database() as db:
            db.execute("DELETE FROM materials WHERE id=?", (did,))
            db.execute("UPDATE snapshots SET payload=? WHERE course=?", (store.dumps(data), old))
        store.init()
        self.assertEqual("lecture", json.loads(store.snapshot(old))["decks"][0]["kind"])
        self.assertEqual(42, store.study(old)["old-record"])

    def test_image_input_as_homework(self):
        c = course()
        image = BytesIO()
        Image.new("RGB", (420, 600), "white").save(image, "PNG")
        image.seek(0)
        did = importer.ingest(c, "作业截图.png", image)
        with (
            patch("server.ocr.recognize", return_value=[(1, [["图片题", [[50, 50, 90, 90]] * 3, 0, 1]])]),
            patch("server.ocr.sys.platform", "win32"),
        ):
            importer.process(job(did))
        importer.publish_ready()
        info = json.loads(store.snapshot(c))["decks"][0]
        self.assertEqual("homework", info["kind"])
        self.assertEqual("图片题", info["pages"][0]["ocr"])
        self.assertEqual(1, len(info["tasks"]))


class AtlasTests(TestCase):
    headers = {"X-LectureLens": "1"}

    def test_math_cmap_recovery_requires_corresponding_native_math(self):
        from server.expressions import passages

        def blocks(markup):
            tree = ET.fromstring(
                '<spTree><sp><xfrm><off x="2" y="1"/><ext cx="60" cy="12"/></xfrm>'
                "<txBody><p><t>推导：</t>" + markup + "</p></txBody></sp></spTree>"
            )
            return passages(tree, (100, 50), "推导：𝑆\u059c\n+\n𝛽")

        self.assertEqual(
            blocks("<oMath><t>S⇒</t><sup><t>+</t></sup><t>β</t></oMath>"), [[0, 3, "推导：S⇒⁺β", 3]]
        )
        self.assertEqual(blocks("<t>S⇒+β</t>"), [])
        self.assertEqual(blocks("<oMath><t>S→+β</t></oMath>"), [])

    def test_same_equations_can_disambiguate_a_stale_section_but_not_by_number_alone(self):
        def classify(previous=(), marked=None):
            shared = ["T→A₁+A₂+A₃+A₄", "First(A)={B,C}", "Follow(T)={X,Y}"]

            def page(n, title, formulas):
                return dict(
                    n=n,
                    title=title,
                    section=title,
                    text=title + "\n下面列出三条等式。",
                    terms=[],
                    formulas=formulas,
                    outline=False,
                )

            raw = [page(1, "1.1 旧例", previous), page(2, "1.2 新例", shared), page(3, "1.1 旧例", shared)]
            deck = dict(pages=raw, code="", tasks=[], guides=[], sourceCode=False)
            layout = [
                dict(heading=1, picture=0, paths=0, change=0, contact=False, steps=n) for n in (0, 1, 5)
            ]
            return atlas.classify(deck, layout, marked or {}, {}, {}, {}, {})[-1]

        fixed = classify()
        self.assertEqual(fixed.raw["section"], "1.1 旧例")
        self.assertEqual(fixed.result["restoredSection"], "新例")
        self.assertNotIn("restoredSection", classify(["First(A)={B,C}"]).result)
        self.assertNotIn("restoredSection", classify(marked={3: {"title": "手动回顾"}}).result)

    def test_same_paragraph_proof_keeps_levels_and_holds_incomplete_questions(self):
        from server.expressions import passages, reading, extensions
        from server.indexer import cloze

        def shape(script="sup", hidden="0", x=2):
            return f"""<sp><cNvPr hidden="{hidden}"/><xfrm><off x="{x}" y="1"/><ext cx="60" cy="12"/></xfrm>
              <txBody>
                <p><r><t>解的数量：形如</t></r><oMath><t>2</t><{script}><t>N</t></{script}></oMath><r><t>，其中：</t></r></p>
                <p><pPr lvl="1"/><r><t>每位有两种选择；</t></r></p>
                <p><pPr lvl="1"/><r><t>各位相互独立。</t></r></p>
                <p><r><t>另外的话题。</t></r></p>
              </txBody></sp>"""

        def align(content, original):
            return passages(ET.fromstring("<spTree>" + content + "</spTree>"), (100, 50), original)

        text = "解的数量：形如2\nN，其中：\n①每位有两种选择；\n②各位相互独立。\n另外的话题。"
        p = dict(n=3, text=text, title="枚举", section="", emphasis=[], outline=False, terms=["解的数量"])
        p["passages"] = align(shape() + shape("sub", hidden="1") + shape("sub", x=150), text)
        self.assertEqual(p["passages"], [[0, 2, "解的数量：形如2^N，其中：", 4]])
        self.assertEqual(p["text"], text)
        self.assertIn("2^N", reading(p))
        quote = next(iter(extensions(p).values()))
        self.assertEqual(quote, "解的数量：形如2^N，其中： ①每位有两种选择； ②各位相互独立。")
        q = dict(name="解的数量", en="", aliases=[], page=3, source="definition", deck="test", meaning=quote)
        terms = {k: dict(q, name=k) for k in ("解的数量", "解的个数上界", "状态数")}
        self.assertIn("2^N", cloze(p, terms)["q"])
        terms["解的数量"]["meaning"] = "解的数量：形如2^N，其中："
        self.assertIsNone(cloze(p, terms))
        for value in (
            text.replace("2\nN", "2\nM"),
            text.replace("数量", "个数"),
            "假设" + text,
            text + "\n" + text,
        ):
            self.assertFalse(align(shape(), value))
        self.assertFalse(align(shape() + shape("sub"), text))
        self.assertFalse(align(shape(hidden="1"), text))
        self.assertFalse(align(shape(x=150), text))
        self.assertFalse(align(shape(), text.replace("2\nN", "2_N")))
        self.assertFalse(align(shape(), text.replace("2\nN", "2∈N")))
        self.assertFalse(
            align(
                shape()
                .replace("<oMath>", "")
                .replace("</oMath>", "")
                .replace("<sup><t>N</t></sup>", "<t>^N</t>"),
                text,
            )
        )

    def test_version_scope_requires_a_real_syntax_change_in_the_same_sentence(self):
        from server.claim_check import version_change

        sample = "在 Python 2 中，示例语句在 Python 3 改为函数。"
        self.assertEqual(
            version_change(dict(text=sample)), dict(before="Python 2", after="Python 3", quote=sample)
        )
        self.assertIsNone(version_change(dict(text="另见下图", ocr=sample)))
        for case in (
            "BasicBlock 的语句从 B1 改为 B2。",
            "Java 9 的语法在 Python 3 改为函数。",
            "Python 2 中的语句在 Python 2 改为函数。",
            "Python 2 与 Python 3 的语句是否改为函数？",
            "Python 2 与 Python 3 的语句没有改为函数。",
            "Python 2 与 Python 3 的语句一样。下例改用循环。",
            "Python 2 改为 Python 3 的图标。",
            "讨论语法。Python 2 改为 Python 3 的图标。",
        ):
            with self.subTest(case=case):
                self.assertIsNone(version_change(dict(text=case)))

    def test_priority_keeps_assessed_alias_but_not_merge_contrasting_terms(self):
        from server.priorities import first_look

        names = ["正规式", "正则表达式", "FIRST", "FOLLOW"]
        terms = [
            dict(
                name=name,
                en="Rule" if i == 1 else "",
                aliases=["正规式"] if i == 1 else [],
                page=1,
                deck="d",
                source="definition",
                meaning="正则表达式又称正规式。" if i < 2 else "比较 FIRST 和 FOLLOW。",
            )
            for i, name in enumerate(names)
        ]
        pages = [dict(terms=names, section="", title=" ".join(names), text=" ".join(names)) for _ in range(2)]
        pages.append(dict(terms=["正规式"], title="", section="", text="请写出正规式"))
        info = [dict(role="concept", segment=i, coverage="source") for i in range(2)]
        info.append(dict(role="task", segment=2, coverage="context"))
        result = first_look(dict(terms=terms, decks=[dict(id="d", pages=pages)]), [dict(id="d", pages=info)])
        self.assertEqual(set(result), {"正规式", "FIRST", "FOLLOW"})
        self.assertIn("同一定义也称正则表达式", result["正规式"])

    def test_priority_accepts_a_single_defining_slide_not_echoes_or_partial_names(self):
        from server.priorities import first_look

        def rank(name, pages, kind="excerpt", meaning="描述一个例子。", separate=False):
            word = dict(name=name, en="", aliases=[], source=kind, deck="d", page=1, meaning=meaning)
            raw = [dict(title=t, section=s, text=b, terms=[name]) for t, s, b in pages]
            info = [
                dict(role="concept", coverage="source", segment=i if separate else 0) for i in range(len(raw))
            ]
            result = first_look(
                dict(terms=[word], decks=[dict(id="d", pages=raw)]), [dict(id="d", pages=info)]
            )
            return result.get(name, [])

        sentence = "断点：调试时指定的程序暂停位置。"
        page = ("4.2 断点", "4 调试", sentence)
        self.assertIn("单列标题并在同页定义", rank("断点", [page], "definition", sentence))
        self.assertFalse(rank("断点", [page], "definition", "另一门课的定义。"))
        self.assertFalse(rank("断点", [page], "scan", sentence))
        self.assertIn("单列标题并在同页定义", rank("断点", [page], "course"))
        self.assertFalse(rank("断点", [("断点", "调试", "下面看一个断点的例子。")], "course"))
        # Five segments that only inherit the same running section header.
        echoes = [("不同的例子" + str(n), "3.1 FIFO 队列", "入队后改变队尾。") for n in range(5)]
        self.assertFalse(rank("FIFO", echoes, separate=True))
        one = ("过程", "3.1 FIFO 队列", "FIFO 总是先取最早入队的元素。")
        two = ("比较", "3.1 FIFO 队列", "使用 FIFO 可以保持接收顺序。")
        self.assertFalse(rank("FIFO", [one, one]))
        self.assertIn("小节标题中的记号，另有多页原文", rank("FIFO", [one, two]))
        variants = [("QX(2) 实例", "3.2 AQX(2) 的设计", "AQX(2) 有多个选项。")] * 5
        self.assertFalse(rank("QX", variants, separate=True))

    def test_symbol_contrasts_need_evidence_not_ocr_or_similar_variable_names(self):
        from server.claim_check import symbols

        def row(n, label, text):
            return dict(n=n, text=text, formulas=[label], ocr="记录参数 wrietLog")

        pool = [row(i, "G=(A_U,A_Z,P)", "函数 writeLog") for i in range(2, 6)]
        first = row(1, "G=(A_U,A^Z,P)", "函数 wrietLog")
        self.assertEqual(symbols([first, *pool])[1][0], "上下标")
        first["formulas"] = ["A^Z"]
        self.assertFalse(symbols([first, *pool]))
        first["text"] += " 后面改用 writeLog"
        self.assertEqual(symbols([first, *pool])[1][0], "标识符拼写")
        self.assertFalse(symbols([first, *pool[:1]]))
        first["text"] = "函数 writeLong 也可调用 writeLog"
        self.assertFalse(symbols([first, *pool]))

    def test_method_followed_by_demo_is_an_option_not_a_resolution(self):
        from types import SimpleNamespace
        from server.atlas_plan import match_examples

        def item(n, role="method", head="3.2 栈", protected=False, chars=8):
            return SimpleNamespace(
                raw={"section": head},
                result=dict(
                    n=n,
                    role=role,
                    protected=protected,
                    priority="key",
                    targets=[],
                    issues=["notation"] if role == "method" else [],
                    metrics=dict(steps=6 if role == "example" else 0, native=chars, ocr=10),
                    rank=4,
                    segment=1,
                ),
            )

        group = [item(1, chars=0), item(2), item(3, "example", chars=150)]
        match_examples(group)
        pages = [q.result for q in group]
        self.assertEqual(pages[2]["methodPages"], [1, 2])
        self.assertEqual(plan([dict(id="new", pages=pages)])[0]["pages"], [1])
        self.assertEqual(pages[1]["action"], "example")
        self.assertEqual(pages[1]["issues"], ["notation"])
        for mid in [item(2, "task"), item(2, head="3.3 队列"), item(2, protected=True)]:
            source = item(1)
            match_examples([source, mid, item(3, "example", chars=150)])
            self.assertNotIn("examplePage", source.result)

        group = [item(1), item(2), item(3), item(4, "example", chars=110)]
        match_examples(group)
        self.assertEqual(group[-1].result["methodPages"], [1, 2, 3])
        first, alternative, demo = item(1), item(2), item(3, "example", chars=145)
        for rule, name in [(first, "sum"), (alternative, "equal"), (demo, "sum")]:
            rule.raw["passages"] = [[i, i + 1, f"emit({name},stack[i],t_{i})"] for i in range(5)]
        alternative.raw["passages"][:1] = first.raw["passages"][:1]
        match_examples([first, alternative, demo])
        self.assertEqual(demo.result["methodPages"], [1])
        self.assertNotIn("examplePage", alternative.result)
        source, copy = item(1), item(2, "example", head="3.5 向量", chars=140)
        copy.result["restoredSection"] = source.section = copy.section = "栈"
        copy.result["segment"] = 2
        match_examples([source, copy])
        self.assertNotIn("examplePage", source.result)
        copy.result["segment"] = 1
        match_examples([source, copy])
        self.assertEqual(source.result["examplePage"], 2)
        a, b, c, d = item(1), item(2), item(3, "example", chars=90), item(4, "example", chars=100)
        a.raw["ocr"] = "算法 4.8 构建"
        b.raw["text"] = "算法 4.9 连接"
        c.raw["text"] = "施行算法4.8"
        d.raw["text"] = "执行算法 4.9"
        match_examples([a, b, c, d])
        self.assertEqual(c.result["methodPages"], [1])
        self.assertEqual(d.result["methodPages"], [2])

    def test_path_numbers_remain_attached_to_the_same_original_after_edits(self):
        c = course()
        did = upload(c)

        def path():
            d = next(d for d in json.loads(store.snapshot(c))["decks"] if d["id"] == did)
            return [(g["anchor"], g["start"], g["end"], g["trail"]) for g in d["guides"]]

        original = path()
        self.assertEqual([p[1] for p in original], [3, 5, 6])
        self.assertEqual(original[0][0], 4)
        self.assertIn(4, [s["n"] for s in original[0][3]])
        record = {"bookmark:" + did + ":guide:1": True, "note:" + did + ":guide:1": "复习第一次的例子"}
        store.save(c, record)
        t = next(t for t in json.loads(store.snapshot(c))["terms"] if t["name"] == "高速缓存")
        with patch("server.learning.make_path", side_effect=AssertionError("existing guide moved")):
            store.define(c, dict(t, source="user", page=5, meaning="我自己的解释"))
            self.assertEqual(original, path())
        self.assertEqual(store.study(c), record)

    def test_qualifiers_need_a_related_positive_definition(self):
        from server.claim_check import compare

        readings = [
            (1, "一个图形结构不可能只含有蓝色边或绿色边。"),
            (2, "仅含蓝色边的结构称为蓝图。"),
            (3, "不允许只含有蓝色边的结构。"),
            (4, "单色集合：只含蓝色边的集合。"),
            (5, "只含有红色边的结构称为红图。"),
            (6, "假设一个图形结构不可能只含有蓝色边。"),
            (7, "这种图形结构不可能只含有蓝色边吗？"),
        ]
        contrasts = compare(readings)
        self.assertEqual(list(contrasts), [1])
        self.assertEqual([x["n"] for x in contrasts[1]], [1, 2])
        self.assertFalse(compare(readings[2:]))

    def test_colour_copy_with_symbol_permutation_not_a_normal_fill(self):
        box = atlas_vision.pdf.Rect(15, 22, 120, 42)
        detect = atlas_vision._overprint
        result = detect([(box, "C → bA", 0), (box, "C→Ab", 255), (box, "C→Ab", 128)])
        self.assertEqual((result["swaps"], result["overlays"]), (1, 1))
        self.assertTrue(all(type(value) is int for value in result.values()))
        backpatch = detect([(box, "goto 10", 0), (box, "goto 16", 255)])
        self.assertEqual((backpatch["swaps"], backpatch["overlays"]), (0, 1))
        self.assertEqual(detect([(box, "C→bA", 0), (box, "C→bA", 255)])["overlays"], 0)

    def test_vision_plan_prioritizes_local_replay_and_never_adds_context_silently(self):
        pages = [
            dict(
                n=n,
                issues=["scan"],
                segment=1,
                priority="normal",
                rank=2,
                protected=False,
                role="diagram",
                metrics=dict(native=0, ocr=0, steps=0),
                targets=[],
            )
            for n in range(1, 17)
        ]
        pages[1]["protected"] = True
        pages[2].update(issues=["layers"], metrics=dict(steps=5))
        pages[3].update(issues=["reorder"], metrics=dict(steps=2))
        pages[4].update(issues=["notation"], rank=12)
        pages[5]["issues"] = []
        pages[6]["role"] = "task"
        pages[14]["segment"] = 15
        pages[15].update(issues=["notation"], metrics=dict(steps=0, native=125, ocr=30))
        batches = plan([dict(id="doc", pages=pages)])
        self.assertEqual([b["pages"] for b in batches], [[5], [1], [8, 9, 10, 11, 12, 13], [14], [15]])
        self.assertEqual(batches[0]["mode"], "detail")
        self.assertEqual(pages[2]["action"], "replay")
        self.assertEqual(pages[3]["action"], "compare")
        self.assertEqual(pages[15]["action"], "source")
        self.assertEqual(pages[6]["action"], "local")
        self.assertNotIn("batch", pages[5])

    def test_different_numbered_examples_split_but_keep_answers(self):
        self.assertIsNone(atlas.NUMBERED.search("基本块划分示例\n100. (proc, x, -, -)"))
        self.assertEqual(atlas.NUMBERED.search("示例 2.1：基本块")[1], "2.1")
        lines = [
            "算法 1.1",
            "【例1.1】第一题",
            "【解】根据前提推导",
            "【例1.2】第二题",
            "继续计算",
            "代码截图",
        ]
        pages = [
            dict(n=i, title="状态模型", section="1.1 状态模型", text=t, outline=False, terms=[])
            for i, t in enumerate(lines, 1)
        ]
        pages[-1]["ocr"] = "(1)push ebp\n(2)mov ebp,esp\n(3)ret"
        d = dict(
            id="d",
            code="",
            sourceCode=False,
            title="讲义",
            kind="lecture",
            pages=pages,
            count=len(pages),
            tasks=[],
            guides=[],
        )
        geo = [dict(picture=0, paths=0, heading=1, ink=8, change=0, contact=False, steps=0) for p in pages]
        geo[-1].update(picture=33)
        geo[2]["swaps"] = 1
        data = atlas.build(dict(id="c", decks=[d]), {"d": geo})
        result = data["decks"][0]["pages"]
        self.assertEqual([p["segment"] for p in result], [1, 2, 2, 4, 4, 4])
        self.assertEqual(result[-1]["role"], "code")
        self.assertEqual(result[2]["rank"], 12)
        self.assertIn("reorder", result[2]["issues"])

    def test_numbered_procedures_pseudocode_and_language_examples(self):
        def kind(text, section=""):
            page = dict(title=text.splitlines()[0], n=2, outline=False, terms=[])
            layout = dict(contact=False, picture=0, ink=5, paths=1)
            return atlas.printed_role(page, layout, text, "", page["title"], section, False, False)[0]

        self.assertEqual(kind("循环顺序\nwhile 存在未处理的行 {\n x = 1;\n}"), "method")
        self.assertEqual(kind("栈管理\n(1) 若栈非空转(2)。\n(2) 返回栈顶。"), "method")
        self.assertEqual(kind("值检查\nif n=0 then return 1\nelse if n=1 then return 2"), "method")
        self.assertNotEqual(kind("条件与歧义\nif B then S else S\nif B then S"), "method")
        self.assertEqual(kind("【例】条件表达式\nif a=b then return 1\nelse if a=c then return 2"), "example")

    def test_qualified_alternative_name_and_inheriting_a_named_operation(self):
        questions = [
            dict(n=5, end=5, label="作业5-1", title="处理自动机", lessons=[]),
            dict(n=5, end=5, label="作业5-2", title="处理函数", lessons=[]),
            dict(n=5, end=5, label="作业5-3", title="处理基本块", lessons=[]),
        ]
        pages = [
            dict(n=i, title=title, section="", text=title + "：学习步骤和工作原理。", outline=False)
            for i, title in enumerate(["定义", "DFA 化简", "基本块的 DAG", "基本块 DAG 优化示例", "作业"], 1)
        ]
        pages[-1]["text"] = (
            "【作业5-1】处理自动机。①最小化。\n【作业5-2】处理函数。①最小化。\n【作业5-3】处理基本块。①构造DAG图。②写出优化后的代码。"
        )
        d = dict(
            id="deck",
            kind="lecture",
            sourceCode=False,
            pages=pages,
            guides=[dict(anchor=p["n"], title=p["title"], terms=[]) for p in pages],
        )
        idx = TaskTopics([(d, questions)])
        refs, gaps = idx.for_question(d, questions[0])
        self.assertEqual([(r["n"], r["also"]) for r in refs], [(2, "最小化")])
        self.assertEqual(gaps, [])
        self.assertEqual(idx.for_question(d, questions[1]), ([], [1]))
        refs, gaps = idx.for_question(d, questions[2])
        self.assertEqual([(r["n"], r["part"]) for r in refs], [(3, 1), (4, 2)])
        self.assertEqual(gaps, [])
        self.assertTrue(refs[1]["inherited"])

    def test_small_course_definitions_and_stack_trace_vs_prose(self):
        c = course()
        lecture = upload(c)
        hw = importer.ingest(c, "作业.md", BytesIO("# 课堂练习\n解释高速缓存。".encode()))
        importer.process(job(hw))
        importer.publish_ready()
        item = atlas_store.load(c)["objectives"][0]
        self.assertEqual(item["targets"][0]["match"], ["高速缓存"])
        self.assertEqual(item["targets"][0]["deck"], lecture)
        self.assertIn(item["targets"][0]["n"], (3, 4))
        pages = [
            dict(n=i, section="解析", title="LR(1) 分析表", outline=False, text=text)
            for i, text in enumerate(
                (
                    "LR(1) 分析表的定义。先确定状态，填入动作。",
                    "LR(1) 分析表\n状态栈 输入串\n0 i#\n01 #\n02 #",
                    "【作业1-1】用 LR(1) 分析表分析句子 i。",
                ),
                1,
            )
        ]
        d = dict(
            id="d",
            kind="lecture",
            sourceCode=False,
            pages=pages,
            guides=[dict(anchor=p["n"], title=p["title"], terms=[]) for p in pages],
        )
        q = dict(n=3, end=3, label="作业1-1", title="语法", lessons=[])
        targets, _ = TaskTopics([(d, [q])]).for_question(d, q)
        self.assertEqual(targets[0]["n"], 2)
        self.assertTrue(targets[0]["trace"])

    def test_neighbouring_assignments_do_not_share_evidence(self):
        questions = [
            dict(n=3, end=3, label="作业1-1", title="构造语法树", lessons=[]),
            dict(n=3, end=3, label="作业1-2", title="划分基本块", lessons=[]),
        ]
        pages = [
            dict(n=1, title="语法树", text="如何构造语法树以及求值", section="", outline=False),
            dict(n=2, title="基本块", text="如何划分基本块和构造流图", section="", outline=False),
            dict(
                n=3,
                title="作业",
                text="【作业1-1】构造语法树。①写出语法树。②写出缺失专题。\n【作业1-2】划分基本块。",
                outline=False,
                section="",
            ),
        ]
        d = dict(
            id="lecture",
            kind="lecture",
            sourceCode=False,
            pages=pages,
            guides=[dict(anchor=p["n"], title=p["title"], terms=[]) for p in pages],
        )
        topics = TaskTopics([(d, questions)])
        self.assertNotIn("基本块", task_text(d, questions[0]))
        one, gaps = topics.for_question(d, questions[0])
        self.assertEqual([r["n"] for r in one], [1])
        self.assertEqual(gaps, [2])
        two, _ = topics.for_question(d, questions[1])
        self.assertEqual([r["n"] for r in two], [2])
        self.assertEqual(task_text(dict(d, sourceCode=True), questions[1]), "划分基本块")

    def test_no_title_images_copied_header_and_changing_visuals(self):
        def pg(n, title="", text="", section="2.1 状态机", **other):
            return dict(
                title=title or f"第 {n} 页",
                n=n,
                text=text,
                section=section,
                terms=other.pop("terms", []),
                outline=other.pop("outline", False),
                **other,
            )

        body = "状态机用有限个状态记录输入的历史，每读入一个字符就沿相应的边转移。"
        pages = [
            pg(1, "第一章 模型", "第一章 模型", section=""),
            pg(2, "状态机", body, terms=["状态机"]),
            pg(3),
            pg(4, ocr="算法 2.1\n输入 状态集\n输出 等价类"),
            pg(5, "状态机", body),
            pg(6, "2.3 错写的页眉", body, section="2.3 错写的页眉"),
            pg(7, "状态机", body),
            pg(8, "题外话", "趣闻：一次旅行。"),
            pg(9, "售货机", "自动售货机可以用状态描述", terms=["状态机"]),
            pg(10, "准备工作", "课后作业：画出状态图", section=""),
            pg(11, "练习", "【例】1.2，3.4 和 5.6 的分析过程", outline=True),
        ]
        deck = dict(
            id="synthetic",
            code="",
            title="讲义",
            kind="lecture",
            sourceCode=False,
            count=len(pages),
            tasks=[],
            guides=[],
            pages=pages,
        )
        geometry = [
            dict(picture=0, paths=0, heading=1, ink=8, change=0, contact=False, steps=0) for _ in pages
        ]
        geometry[2]["picture"] = 85
        geometry[3]["picture"] = 68
        geometry[5].update(change=30, steps=30, overprint=35)
        geometry[-1]["paths"] = 200
        data = atlas.build(dict(id="example", decks=[deck]), {"synthetic": geometry})
        d = data["decks"][0]
        result = d["pages"]
        self.assertEqual([x["role"] for x in result[:2]], ["cover", "concept"])
        self.assertIn("unclear", result[2]["issues"])
        self.assertEqual(result[2]["segment"], 2)
        self.assertEqual(result[3]["role"], "method")
        self.assertIn("notation", result[3]["issues"])
        self.assertEqual(result[3]["priority"], "key")
        self.assertEqual(result[5]["metrics"]["similar"], 100)
        self.assertIn("文字相近，画面有变化", result[5]["why"])
        self.assertIn("按前后页和正文还原主题", result[5]["why"])
        self.assertIn("layers", result[5]["issues"])
        self.assertEqual(result[5]["rank"], 12)
        self.assertEqual(result[7]["priority"], "extra")
        self.assertEqual(result[8]["role"], "analogy")
        self.assertTrue(result[9]["protected"])
        self.assertEqual(result[10]["role"], "example")
        self.assertIn("dense", result[10]["issues"])
        self.assertEqual(
            [n for s in d["segments"] for n in range(s["start"], s["end"] + 1)], list(range(1, 12))
        )

    def test_local_incremental_import_edit_conflict_reset_and_private_projection(self):
        c = course()
        path = f"/api/course/{c}/atlas"
        with (
            patch.object(atlas_vision, "measure", wraps=atlas_vision.measure) as measure,
            patch.object(tutor, "request_model") as model,
        ):
            did = upload(c)
            original = request(path).json()
            self.assertEqual(original["stats"]["pages"], 6)
            self.assertEqual(measure.call_count, 1)
            self.assertEqual(request(path + "/query?view=overview").json()["stats"]["manual"], 0)
            extra = importer.ingest(c, "02 新课件.pdf", BytesIO(teaching_pdf() + b"\n"))
            importer.process(job(extra))
            importer.publish_ready()
            base = request(path).json()
            self.assertEqual(measure.call_count, 2)
            self.assertEqual(12, base["stats"]["pages"])
            store.save(c, {"note:1": "学习笔记不应泄露", "rating": 2})
            self.assertEqual(request(path).json()["stamp"], base["stamp"])
            payload = dict(
                stamp=base["stamp"],
                deck=did,
                changes=[
                    dict(
                        n=3,
                        edit=dict(
                            title="我的私有标题",
                            role="example",
                            note="我自己的补充",
                            question="卡片提问",
                            answer="卡片答案",
                            state="pending",
                        ),
                    )
                ],
            )

            def write(**extra):
                return request(path + "/edit", json=dict(payload, **extra), headers=self.headers)

            self.assertEqual(request(path + "/edit", json=payload).status_code, 403)
            for bad in [
                [dict(n=True, edit=None)],
                [dict(n=1, edit={"join": "previous"})],
                [dict(n=4, edit={"question": "不完整"})],
                [dict(n=3, edit={"priority": "invalid"})],
                [*payload["changes"], dict(n=3, edit=None)],
            ]:
                self.assertEqual(write(changes=bad).status_code, 400)
            edited = write().json()
            self.assertNotEqual(base["stamp"], edited["stamp"])
            self.assertEqual(1, edited["stats"]["manual"])
            self.assertEqual(edited["decks"][0]["pages"][2]["rank"], 100)
            self.assertEqual(400, write().status_code)
            store.save(c, {"pageMarks": {did: {"5": {"title": "我标的练习", "kind": "homework"}}}})
            marked = request(path).json()
            self.assertNotEqual(edited["stamp"], marked["stamp"])
            self.assertEqual(marked["decks"][0]["pages"][4]["role"], "task")
            self.assertTrue(marked["decks"][0]["pages"][4]["protected"])
            self.assertEqual(request(path + "/query?view=page&deck=" + did + "&n=5").status_code, 200)
            old = next(t for t in json.loads(store.snapshot(c))["terms"] if t["name"] == "高速缓存")
            store.define(c, dict(old, source="user", meaning="我的私人释义"))
            for suffix in (
                "overview",
                "path",
                "path&deck=" + did + "&n=4",
                "search&q=缓存",
                "term",
                "term&mode=first",
                "page&deck=" + did + "&n=3",
                "review",
            ):
                response = request(path + "/query?view=" + suffix)
                self.assertEqual(response.status_code, 200)
                for name in (
                    "学习笔记不应泄露",
                    "我的私有标题",
                    "卡片答案",
                    "我自己的补充",
                    "我标的练习",
                    "我的私人释义",
                ):
                    self.assertNotIn(name, response.text)
            fresh = request(path).json()
            reset = write(stamp=fresh["stamp"], changes=[dict(n=3, edit=None)]).json()
            self.assertEqual(reset["stats"]["manual"], 0)
            self.assertEqual(store.study(c)["note:1"], "学习笔记不应泄露")
            self.assertEqual(measure.call_count, 2)
            model.assert_not_called()
        api.manage("archive", dict(id=did, type="deck", archived=True))
        self.assertEqual(request(path + "/query?view=page&deck=" + did + "&n=3").status_code, 400)
        self.assertEqual(request(path + "/frame/" + did + "/3/1.png").status_code, 404)
        self.assertEqual(request(path + "/query?view=steps&deck=" + extra + "&n=3").status_code, 400)

    def test_inspect_requires_local_explicit_selection_and_adoption(self):
        c = course()
        did = upload(c)
        path = f"/api/course/{c}/atlas"
        store.save(c, {"pageMarks": {did: {"5": {"kind": "lab"}}}})
        base = atlas_store.load(c)
        before = tutor.usage()["calls"]
        model = dict(url="http://127.0.0.1:11434/v1", name="local-vision-test", budget=before + 2)
        body = dict(deck=did, pages=[4, 3], mode="overview", stamp=base["stamp"], confirm=True, model=model)

        def post(**other):
            return request(path + "/inspect", json=dict(body, **other), headers=self.headers)

        candidate = dict(n=3, role="concept", title="高速缓存", note="保存近期访问的数据。")
        reply = store.dumps(
            {
                "items": [
                    candidate,
                    dict(candidate, n=7),
                    dict(candidate, n=4, role="admin"),
                    dict(candidate, n=4, note="课程群"),
                ]
            }
        )
        with patch.object(tutor, "request_model", return_value=reply) as send:
            for override in (
                dict(model=dict(model, url="https://example.org/v1")),
                dict(confirm=False),
                dict(stamp="stale"),
                dict(pages=[]),
                dict(mode="detail"),
                dict(pages=[3, 3]),
                dict(pages=[1, 2, 3, 4, 5, 6, 7]),
                dict(pages=[5]),
                dict(pages=[False]),
            ):
                self.assertEqual(post(**override).status_code, 400, override)
            send.assert_not_called()
            first = post().json()
            self.assertEqual(first["mode"], "model")
            self.assertEqual([x["n"] for x in first["items"]], [3])
            parts = send.call_args.args[-1][-1]["content"]
            self.assertEqual(len(parts), 3)
            for part in parts[1:]:
                with Image.open(BytesIO(base64.b64decode(part["image_url"]["url"].split(",")[1]))) as img:
                    self.assertEqual(max(img.size), 320)
            self.assertEqual(post(pages=[3, 4]).json()["mode"], "cache")
            self.assertEqual(send.call_count, 1)
            self.assertEqual(base["stamp"], request(path).json()["stamp"])
            self.assertEqual(request(path).json()["stats"]["manual"], 0)
            send.return_value = "invalid json"
            self.assertEqual(post(mode="detail", pages=[3]).status_code, 400)
            self.assertEqual(post(mode="detail", pages=[4]).status_code, 400)
            self.assertEqual(send.call_count, 2)
            self.assertEqual(tutor.usage()["calls"], before + 2)
        source = dict(first["items"][0])
        n = source.pop("n")
        response = request(
            path + "/edit",
            headers=self.headers,
            json=dict(
                stamp=first["stamp"], deck=did, changes=[dict(n=n, edit={**source, "state": "checked"})]
            ),
        )
        self.assertEqual(response.json()["decks"][0]["pages"][2]["edit"]["note"], candidate["note"])

    def test_frame_build_is_scoped_confirmed_and_reuses_local_output(self):
        c = course()
        did = upload(c)
        path = f"/api/course/{c}/atlas"
        data = atlas_store.load(c)
        d = atlas_store.find_deck(data, did)
        d["pages"][2]["metrics"]["steps"] = 6
        payload = dict(stamp=data["stamp"], deck=did, n=3, confirm=True)

        def build(**changes):
            return request(path + "/build", json={**payload, **changes}, headers=self.headers)

        with (
            patch.object(atlas_store, "load", return_value=data),
            patch.object(storyboard, "prepare") as prepare,
        ):
            for override in (dict(confirm=False), dict(n=4), dict(deck="other"), dict(stamp="stale")):
                self.assertEqual(build(**override).status_code, 400)
            prepare.assert_not_called()
            self.assertEqual(build().json(), {"images": storyboard.VERSION})
            prepare.assert_called_once_with(ASSETS / did, d["count"], {3: 6})
        # A completed sequence needs no PowerPoint installation to reuse.
        target = storyboard.location(ASSETS / did, 3)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(teaching_pdf())
        storyboard.prepare(ASSETS / did, d["count"], {3: 6})
        with patch.object(atlas_store, "load", return_value=data):
            self.assertEqual(request(path).json()["decks"][0]["pages"][2]["frames"], storyboard.VERSION)
        image = request(path + f"/frame/{did}/3/2.png")
        self.assertEqual(image.status_code, 200)
        with Image.open(BytesIO(image.content)) as png:
            self.assertEqual(max(png.size), 1650)
        self.assertEqual(request(path + f"/frame/{did}/3/7.png").status_code, 404)
        self.assertEqual(request(path + f"/frame/{did}/3/2.lines.json").json()[0][0], "目录")
        self.assertEqual(request(path + f"/frame/{did}/3/7.lines.json").status_code, 404)
        hit_path = path + f"/frame/{did}/3/3.json"
        layer = request(hit_path).json()
        self.assertEqual(layer["revision"], data["revision"])
        self.assertIn("高速缓存", [hit[0] for hit in layer["hits"]])
        self.assertEqual(request(path + f"/frame/{did}/3/7.json").status_code, 404)
        self.assertEqual(request(f"/api/course/other/atlas/frame/{did}/3/3.json").status_code, 404)
        api.manage("archive", dict(id=did, type="deck", archived=True))
        self.assertEqual(request(hit_path).status_code, 404)

    def test_native_math_keeps_delimiters_group_arrow_and_page_boundary(self):
        def shape(xml, hidden=0, x=2):
            return f'<sp><cNvPr hidden="{hidden}"/><xfrm><off x="{x}" y="1"/><ext cx="60" cy="12"/></xfrm><p><oMath>{xml}</oMath></p></sp>'

        expr = shape("<d><e><t>a</t></e><e><t>b</t></e></d><sup><t>*</t></sup>")
        chain = shape(
            '<t>S</t><groupChr><groupChrPr><chr val="⇒"/></groupChrPr><e><t>+</t></e></groupChr><t>T</t>'
        )
        barred = shape('<acc><accPr><chr val="̅"/></accPr><e><t>B</t></e></acc><t>=A</t>')
        row = shape("<t>(*,2,3,$1)</t>")
        skipped = (
            shape("<t>secret=100</t>", hidden=1)
            + shape("<t>off=200</t>", x=150)
            + shape("<t>elsewhere=300</t>")
        )
        tree = ET.fromstring("<spTree>" + expr + expr + chain + barred + row + skipped + "</spTree>")
        text = "𝑎𝑏∗ S + T B=A 2,3,$1 secret100 off200"
        self.assertEqual(list(visible_math(tree, (100, 30), text)), ["(a|b)*", "S⇒⁺T", "B̅=A", "(*,2,3,$1)"])
        self.assertFalse(list(visible_math(tree, (100, 30), "")))

    def test_tables_preserve_blank_and_empty_set_ignore_fallback_hidden_and_overlays(self):
        def table(*lines, x=1, hidden=0):
            rows = "".join(
                "<tr>" + "".join(f"<tc><p><t>{v}</t></p></tc>" for v in line) + "</tr>" for line in lines
            )
            return f'<graphicFrame><cNvPr hidden="{hidden}"/><xfrm><off x="{x}" y="3"/><ext cx="50" cy="17"/></xfrm><tbl>{rows}</tbl></graphicFrame>'

        def arrow(xml):
            return f'<cxnSp><xfrm><off x="1" y="3"/><ext cx="50" cy="0"/></xfrm>{xml}</cxnSp>'

        header = ["", "入", "出"]
        body = [["A", "∅", ""], ["B", "0", "{1,2}"]]
        content = table(header, *body)
        secret = table(header, ["未显示", "1", "0"])
        skipped = table(header, ["A", "", ""]) + table(["甲", "乙"], ["列", "错", "位"])
        skipped += table(header, *body, hidden=1).replace("∅", "隐藏") + table(header, *body, x=150).replace(
            "∅", "画布外"
        )
        skipped += table(header, ["A", "a@sample.org", "123"])
        lines = arrow('<stCxn id="23"/><tailEnd type="triangle"/>') + arrow('<headEnd type="none"/>')
        xml = f"<spTree><AlternateContent><Choice>{content}</Choice><Fallback>{secret}</Fallback></AlternateContent>{content}{skipped}{lines}</spTree>"
        grids, connectors = structures(ET.fromstring(xml), (100, 100))
        self.assertEqual(grids, [("左上方", [header, *body])])
        self.assertEqual(connectors, 1)

    def test_graph_follows_bound_shape_ids_not_nearest_duplicate_labels(self):
        from server import diagrams

        def box(i, x):
            return f"""<sp><nvSpPr><cNvPr id="{i}"/></nvSpPr>
             <spPr><xfrm><off x="{x}" y="0"/><ext cx="20" cy="20"/></xfrm></spPr>
             <txBody><p><t>同名</t></p></txBody></sp>"""

        def arrow(i, direction, end="3"):
            return f"""<cxnSp><nvCxnSpPr><cNvPr id="{i}"/><cNvCxnSpPr>
             <stCxn id="2"/><endCxn id="{end}"/></cNvCxnSpPr></nvCxnSpPr>
             <spPr><ln>{direction}</ln></spPr></cxnSp>"""

        start = '<headEnd type="triangle"/>'
        finish = '<tailEnd type="arrow"/>'
        parts = (
            box(2, 0)
            + box(3, 80)
            + arrow(4, start)
            + arrow(5, finish)
            + arrow(6, start + finish)
            + arrow(7, start, "99")
            + arrow(8, "")
            + arrow(9, "<noFill/>" + finish)
        )

        def build(content):
            return ET.fromstring(
                """<sld><spTree><grpSp><nvGrpSpPr><cNvPr id="1"/></nvGrpSpPr>
                <grpSpPr><xfrm><off x="10" y="20"/><ext cx="50" cy="50"/><chOff x="0" y="0"/>
                <chExt cx="100" cy="100"/></xfrm></grpSpPr>"""
                + content
                + "</grpSp></spTree></sld>"
            )

        net = diagrams.extract(build(parts), (100, 100), "同名\n同名")
        self.assertEqual(net["edges"], [{"start": "3", "end": "2"}, {"start": "2", "end": "3"}])
        self.assertEqual(net["nodes"][0]["box"], [1000, 2000, 2000, 3000])
        self.assertEqual(net["nodes"][1]["box"], [5000, 2000, 6000, 3000])
        self.assertIsNone(diagrams.extract(build(parts), (100, 100), "别的内容"))
        self.assertIsNone(diagrams.extract(build(parts + box(3, 40)), (100, 100), "同名"))
        self.assertFalse(diagrams.ask({"diagram": net}, "同名有哪些出边？"))

    def test_graph_check_requires_all_bindings_and_counts_reachable_nodes_not_walks(self):
        from server import diagrams

        def test(total):
            nodes = [dict(id=t, label=t) for t in ("f_a", "f_b", "g_a", "g_b")]
            edges = [
                dict(start=a, end=b, step=i)
                for i, (a, b) in enumerate(
                    [("f_a", "g_a"), ("g_a", "f_a"), ("f_a", "g_b"), ("f_b", "g_b")], 1
                )
            ]
            links = dict(nodes=nodes, edges=edges)
            row = dict(
                n=1,
                tables=[[["", "a", "b"], ["a", "≐", "⋖"], ["b", "", "⋗"]]],
                diagram=links,
                connectors=total,
            )
            table_rules.analyze([row])
            return row

        self.assertFalse(table_rules.graph_check(test(5)))
        record = test(4)
        check = table_rules.graph_check(record)
        self.assertEqual(check["derived"]["satisfied"], 3)
        self.assertEqual(check["derived"]["counts"], {"f_a": 2, "g_a": 2, "f_b": 4, "g_b": 3})
        self.assertEqual(check["drawn"]["satisfied"], 2)
        self.assertEqual(check["extra"], [dict(start="f_a", end="g_b", step=3)])
        self.assertIn("不在本页", table_rules.graph_reason(record, 3))
        self.assertIn("出边 2 条", diagrams.ask(record, "f(a) 有几条出边？"))

    def test_relation_constraints_align_by_name_not_column_position(self):
        matrix = [["", "a", "b"], ["a", "≐", "⋗"], ["b", "⋖", ""]]
        feasible = [["", "b", "a"], ["g", "2", "3"], ["f", "0", "3"]]
        wrong = [["", "b", "a"], ["g", "3", "3"], ["f", "0", "3"]]
        pages = [dict(n=i, tables=[t]) for i, t in enumerate([matrix, feasible, wrong], 1)]
        table_rules.analyze(pages)
        relation = pages[0]["precedence"][0]
        self.assertEqual(relation["defined"], 3)
        self.assertEqual(relation["sample"], [["f", "1", "0"], ["g", "1", "0"]])
        self.assertEqual(table_rules.failures_on(pages[1]), [])
        self.assertEqual(
            table_rules.failures_on(pages[2]), [dict(left="a", right="b", expected="⋗", actual="≐", f=3, g=3)]
        )
        cycle = [["", "a", "b"], ["a", "≐", "⋗"], ["b", "≐", "≐"]]
        example = dict(n=1, tables=[cycle])
        table_rules.analyze([example])
        self.assertIsNone(example["precedence"][0]["sample"])
        self.assertFalse(table_rules.failures_on(example))
        # The same symbols can refer to two different grammars; don't guess.
        ref = dict(n=2, tables=[feasible])
        table_rules.analyze([dict(n=1, tables=[matrix, cycle]), ref])
        self.assertNotIn("precedence", ref)

    def test_transcript_and_frames_preserve_order_and_hide_inactive_content(self):
        def effect(kind, id, para=""):
            return f'<p:cTn presetClass="{kind}"><p:spTgt spid="{id}">{para}</p:spTgt></p:cTn>'

        def shape(key, text):
            return f'<p:sp><p:nvSpPr><p:cNvPr id="{key}"/></p:nvSpPr><a:xfrm><a:off x="10" y="10"/><a:ext cx="50" cy="20"/></a:xfrm><p:txBody>{text}</p:txBody></p:sp>'

        para = '<p:pRg st="1" end="1"/>'
        first = shape(
            2, "<a:p><a:r><a:t>开始</a:t></a:r></a:p><a:p><a:t>S</a:t><m:sub><m:t>0</m:t></m:sub></a:p>"
        )
        second = shape(3, "<a:p><a:t>下一步</a:t></a:p>")
        third = shape(4, '<a:p><a:fld type="slidenum"><a:t>0</a:t></a:fld></a:p>')
        seq = f"<p:par>{effect('entr', 2, para)}{effect('entr', 2, para)}</p:par><p:par>{effect('exit', 2, para)}{effect('entr', 3)}</p:par>"
        source = f'<p:sld xmlns:p="P" xmlns:a="A" xmlns:m="M"><p:cSld><p:spTree>{first}{second}{third}</p:spTree></p:cSld><p:timing><p:cTn nodeType="mainSeq"><p:childTnLst>{seq}</p:childTnLst></p:cTn></p:timing></p:sld>'.encode()
        size = (100, 50)
        result = atlas_steps.transcript(ET.fromstring(source), size)
        self.assertEqual(len(result["frames"]), 2)
        self.assertEqual([e["text"] for e in result["frames"][0]], ["S₀"])
        self.assertEqual(result["frames"][0][0]["box"], [1000, 2000, 6000, 6000])
        self.assertEqual([e["action"] for e in result["frames"][1]], ["out", "in"])
        screens = list(storyboard.frames(source, size, 12))
        self.assertEqual(
            ["".join(ET.fromstring(x).itertext()) for x in screens], ["开始S012", "开始下一步12"]
        )
        self.assertNotIn(b"timing", screens[0])
        with self.assertRaises(ValueError):
            list(storyboard.frames(source.replace(b'"entr"', b'"path"'), size, 12))
        with self.assertRaises(ValueError):
            list(storyboard.frames(source.replace(b"<a:xfrm>", b"<a:hlinkClick/><a:xfrm>"), size, 12))
        with BytesIO() as tmp:
            with ZipFile(tmp, "w") as z:
                z.writestr(
                    "ppt/presentation.xml",
                    '<p:presentation xmlns:p="p" xmlns:r="'
                    + storyboard.DOC.rstrip("/")
                    + '"><p:sldIdLst><p:sldId id="512" r:id="original"/></p:sldIdLst></p:presentation>',
                )
                xml = ET.fromstring(storyboard._slides(z, 2))
                self.assertEqual(
                    [x.get("{" + storyboard.DOC.rstrip("/") + "}id") for x in xml.findall(".//{*}sldId")],
                    ["step1", "step2"],
                )

    def test_author_notes_references_and_quiz_completeness(self):
        visuals, notes = atlas.course_notes({"id": "compiler"})
        self.assertIn("S₀", visuals["03"][106]["note"])
        self.assertEqual(visuals["03"][28]["role"], "analogy")
        self.assertEqual(visuals["08"][45]["role"], "method")
        self.assertFalse(atlas.course_notes({"id": "another"})[1])
        for c, entries in notes.items():
            self.assertEqual(len(entries), len(set(x["start"] for x in entries)))
            for card in entries:
                self.assertTrue(1 <= card["start"] <= card["end"] <= PAGES[c])
                self.assertTrue(0 <= card["guide"] <= len(guides_for(c)))
                self.assertTrue(card["question"].strip() and card["answer"].strip() and card["body"].strip())


class Tutor(TestCase):
    def test_whole_slide_keeps_the_last_example_and_only_the_requested_page(self):
        page = dict(
            n=1,
            title="运算顺序",
            text="例1.1\n" + "中间结果\n" * 200 + "例1.4\nstudent@example.org",
            diagram=dict(
                nodes=[dict(id="a", label="输入"), dict(id="b", label="输出")],
                edges=[dict(start="a", end="b")],
            ),
            ocr="读图时也要检查括号",
        )
        book = dict(decks=[dict(id="one", pages=[page, dict(n=2, text="不相关的其他题")])])
        args = dict(deck="one", page=1, question="讲解本页", wholePage=True, model=dict(name="writer"))
        with (
            patch.object(tutor, "snapshot", return_value=json.dumps(book)),
            patch.object(tutor, "complete", return_value=("讲解", "model")) as send,
        ):
            result = tutor.ask("test", args)
        content = send.call_args.args[2][-1]["content"]
        self.assertIn("例1.4", content)
        self.assertIn("输入 → 输出", content)
        self.assertIn("读图时也要检查括号", content)
        self.assertNotIn("不相关的其他题", content)
        self.assertNotIn("student@", content)
        self.assertEqual([r["page"] for r in result["refs"]], [1])

    def test_selected_area_stays_local_or_sends_only_visible_pixels(self):
        c = course()
        d = upload(c)
        selected = [0, 2500, 6500, 3750]
        args = dict(deck=d, page=3, region=selected, question="请解释框内定义")
        start = tutor.usage()["calls"]
        with patch.object(tutor, "request_model", return_value="选区回答 [1]") as send:
            answer = tutor.ask(c, args)
            self.assertEqual(answer["mode"], "local")
            self.assertEqual(answer["terms"], ["高速缓存"])
            self.assertIn("存储最近访问的数据副本", answer["text"])
            self.assertNotIn("什么是缓存命中", answer["text"])
            self.assertNotIn("存储层次", answer["text"])
            model = dict(url="http://localhost:8080/v1", name="region", image=True, budget=start + 2)
            payload = dict(args, model=model, history=[dict(role="assistant", content="上轮讨论")])
            for bad in (None, [], [0, 2, 3, 2], [0, 0, 10001, 1], [1, 1, 2, 2], [False, 0, 5, 5]):
                with self.assertRaises(ValueError):
                    tutor.ask(c, dict(payload, region=bad))
            with self.assertRaises(ValueError):
                tutor.ask(c, dict(payload, model=dict(model, image=False)))
            with self.assertRaises(ValueError):
                tutor.ask(course(), payload)
            self.assertEqual(start, tutor.usage()["calls"])
            send.assert_not_called()
            self.assertEqual("model", tutor.ask(c, payload)["mode"])
            messages = send.call_args.args[-1]
            self.assertEqual(len(messages), 2)
            content = messages[-1]["content"]
            self.assertEqual(content[0]["text"], args["question"])
            source = base64.b64decode(content[1]["image_url"]["url"].split(",", 1)[1])
            with Image.open(ASSETS / d / "3.png") as page, Image.open(BytesIO(source)) as region:
                w, h = page.size
                expected = page.crop((0, (h + 3) // 4, 65 * w // 100, 3 * h // 8))
                self.assertEqual(region.size, expected.size)
                self.assertEqual(region.tobytes(), expected.tobytes())
            self.assertEqual("cache", tutor.ask(c, payload)["mode"])
            self.assertEqual("model", tutor.ask(c, dict(payload, region=[0, 0, 7500, 2500]))["mode"])
            self.assertEqual(2, send.call_count)
            with store.database() as db:
                for row in db.execute("SELECT prompt FROM answers WHERE course=?", (c,)):
                    self.assertNotIn("data:image", row[0])
                    self.assertNotIn("上轮讨论", row[0])
                    # The shared writing example itself mentions a cache. Check
                    # every cached message, not a word also used by the tutor.
                    mode, deck, page, box, cached = json.loads(row[0])
                    self.assertEqual((mode, deck, page), ("region", d, 3))
                    self.assertIn(box, (selected, [0, 0, 7500, 2500]))
                    self.assertEqual(
                        cached,
                        [
                            dict(role="system", content=tutor.REGION_PROMPT),
                            dict(role="user", content=args["question"]),
                        ],
                    )

    def test_one_request_per_batch_preview_cache_and_apply(self):
        c = course()
        d = upload(c)
        rev = next(row for row in store.catalog()["courses"] if row["id"] == c)["revision"]
        old = json.loads(store.snapshot(c))
        items = [
            {k: t[k] for k in ("name", "en", "meaning")}
            for t in old["terms"]
            if t["name"] in ("高速缓存", "虚拟内存")
        ]
        count = tutor.usage()["calls"]
        payload = dict(
            revision=rev,
            items=items,
            model=dict(url="http://localhost:8080/v1", name="fixture", budget=count + 3, image=True),
        )
        url = f"/api/course/{c}/"
        headers = {"X-LectureLens": "1"}
        data = [
            dict(name="高速缓存", meaning="释义一", example="一个例子", tip="", page=900, deck="wrong"),
            dict(name="未选择的词", meaning="不接受额外词条", example="不接受"),
            dict(name="虚拟内存", meaning="释义二", example="另一个例子", tip="易混"),
        ]
        with patch.object(tutor, "request_model", return_value="not-json") as send:
            bad = request(url + "suggest", json=payload, headers=headers)
            self.assertEqual(400, bad.status_code)
            dumps_for_test = json.dumps({"items": data}, ensure_ascii=False)
            send.return_value = "\x60\x60\x60json\n" + dumps_for_test + "\n\x60\x60\x60"
            result = request(url + "suggest", json=payload, headers=headers).json()
            self.assertEqual("model", result["mode"])
            self.assertEqual(2, len(result["items"]))
            messages = send.call_args.args[-1]
            self.assertEqual(items, json.loads(messages[-1]["content"]))
            self.assertEqual(2, len(messages))
            self.assertNotIn("deck", result["items"][0])
            self.assertEqual(json.loads(store.snapshot(c)), old)
            cached = request(url + "suggest", json=payload, headers=headers).json()
            self.assertEqual(cached["mode"], "cache")
            self.assertEqual(send.call_count, 2)
            self.assertEqual(count + 2, tutor.usage()["calls"])
            apply = dict(revision=rev, items=result["items"][:1])
            conflict = dict(apply, items=[*apply["items"], data[1]])
            self.assertEqual(400, request(url + "approve", json=conflict, headers=headers).status_code)
            self.assertEqual(json.loads(store.snapshot(c)), old)
            with patch.object(store, "raw_pages", side_effect=AssertionError("unnecessary source pass")):
                self.assertEqual(200, request(url + "approve", json=apply, headers=headers).status_code)
            self.assertEqual(400, request(url + "approve", json=apply, headers=headers).status_code)
            self.assertEqual(400, request(url + "suggest", json=payload, headers=headers).status_code)
            self.assertEqual(send.call_count, 2)
        book = json.loads(store.snapshot(c))
        current = {t["name"]: t for t in book["terms"]}
        self.assertEqual(current["高速缓存"]["source"], "assist")
        self.assertEqual(current["高速缓存"]["deck"], d)
        self.assertEqual(current["高速缓存"]["en"], "Cache")
        self.assertEqual(current["虚拟内存"]["source"], "definition")
        self.assertEqual(book["decks"][0]["guides"][0]["quiz"], old["decks"][0]["guides"][0]["quiz"])
        store.define(c, dict(name="高速缓存"), True)
        self.assertEqual(json.loads(store.snapshot(c)), old)

    def test_native_cell_queries_and_shared_row_labels(self):
        source = dict(tables=[[["状态", "a", "b"], ["0", "∅", ""], ["1", "A", "B"]]], tablePlaces=["左方"])
        self.assertIn("`∅`", tutor._table_lookup(source, "δ(0, a)"))
        self.assertIn("原表空白", tutor._table_lookup(source, "查表：行 0，列 b"))
        self.assertIn("没有同时匹配", tutor._table_lookup(source, "查表：行 0，列 B"))
        self.assertFalse(tutor._table_lookup(source, "讲解这张状态转移表"))
        source["tables"].append([["", "out"], ["B₁", "{x}"], ["B₁", "∅"]])
        source["tablePlaces"].append("下方")
        result = tutor._table_lookup(source, "行 B1 列 out")
        self.assertEqual(result.count("表 2 · 下方"), 2)
        self.assertIn("`{x}`", result)
        self.assertIn("`∅`", result)

    def test_grounding_local_and_cost(self):
        c = course()
        d = upload(c)
        other = course()
        item = dict(deck=d, page=5, question="这页在讲什么？")
        with self.assertRaises(tutor.TutorError):
            tutor.ask(other, item)
        with patch.object(tutor, "request_model", return_value="讲解 [1]") as send:
            start = tutor.usage()
            local = tutor.ask(c, item)
            self.assertEqual("local", local["mode"])
            self.assertIn("虚拟内存", local["text"])
            self.assertEqual(local["refs"][0]["page"], 5)
            self.assertIn("高速缓存", tutor.ask(c, dict(item, question="What is a cache?"))["text"])
            self.assertEqual(start, tutor.usage())
            send.assert_not_called()
            config = dict(
                name="test",
                url="http://127.0.0.1:23456/v1",
                budget=start["calls"] + 1,
                key="dummy-unit-test-marker",
            )
            first = tutor.ask(c, dict(item, model=config))
            self.assertEqual(first["mode"], "model")
            self.assertLessEqual(len(first["refs"]), 3)
            self.assertNotIn("image_url", json.dumps(send.call_args.args[-1]))
            self.assertEqual(tutor.ask(c, dict(item, model=config))["mode"], "cache")
            with self.assertRaisesRegex(tutor.TutorError, "预算"):
                tutor.ask(c, dict(item, question="另一问", model=config))
            send.assert_called_once()
            self.assertEqual(tutor.usage()["hits"], start["hits"] + 1)
            self.assertEqual(tutor.usage()["calls"], start["calls"] + 1)
            tutor.ask(c, dict(item, model=dict(config, budget=None, image=True)))
            self.assertTrue(
                send.call_args.args[-1][-1]["content"][1]["image_url"]["url"].startswith("data:image/png")
            )
            with store.database() as db:
                for entry in db.execute("SELECT * FROM answers WHERE course=?", (c,)):
                    self.assertNotIn(config["key"], repr(dict(entry)))
                    self.assertNotIn("base64", entry["prompt"])
            api.manage("clear-answers", dict(course=c))
            with self.assertRaises(tutor.TutorError):
                tutor.ask(c, dict(item, model=config))

    def test_endpoints(self):
        for candidate in (
            "http://example.org/v1",
            "https://user:pass@example.org/v1",
            "https://example.org/v1?key=test",
            "http://127.0.0.1.bad",
        ):
            with self.assertRaises(tutor.TutorError):
                tutor.endpoint_for(candidate)
        endpoint = "http://127.0.0.1:11434/v1/chat/completions"
        for candidate in (endpoint, endpoint + "/", "http://127.0.0.1:11434/v1"):
            self.assertEqual(endpoint, tutor.endpoint_for(candidate))


class StudioFlow(TestCase):
    def setUp(self):
        from server import studio
        from fixtures import studio_story

        self.studio = studio
        self.course = course()
        self.did = upload(self.course)
        self.writer = studio.Studio()
        self.story = studio_story()
        self.model = dict(
            url="http://127.0.0.1:7401/v1", provider="api", name="fixture", key="fixture-test-only"
        )
        self.writer.start()
        self.addCleanup(self.writer.stop)
        api.app.state.studio = self.writer
        self.addCleanup(delattr, api.app.state, "studio")

    def plan(self, **kwargs):
        body = dict(what="lessons", decks=[self.did], model=self.model)
        body.update(kwargs)
        return self.writer.preview(self.course, body)

    def send(self, plan, **more):
        start = dict(token=plan["token"], keys=[t["key"] for t in plan.get("tasks", [])], model=self.model)
        start.update(more)
        ident = self.writer.submit(self.course, start)["id"]
        self.writer.queue.join()
        h = self.studio.history(self.course)
        self.assertEqual(h["jobs"][0]["id"], ident)
        return h["jobs"][0]

    def test_write_verify_route_and_hide_without_corrupting_the_guide(self):
        from fixtures import generated_story

        raw = store.snapshot(self.course)
        prefix = "/api/course/" + self.course
        initial = tutor.usage()["calls"]
        with patch.object(tutor, "request_model", return_value=json.dumps(generated_story())) as call:
            plan = self.plan()
            self.assertEqual(plan["calls"], 1)
            self.assertEqual(plan["excluded"][self.did]["other"], [2])
            peek = self.writer.get(self.course, plan["token"]).peek(plan["tasks"][0]["key"])
            self.assertNotIn(self.model["key"], str(peek))
            self.assertNotIn("目录", peek["messages"][1]["content"])
            call.assert_not_called()
            with self.assertRaisesRegex(ValueError, "连接已改变"):
                self.send(plan, model=dict(self.model, name="different"))
            with self.assertRaisesRegex(ValueError, "有效"):
                self.send(plan, keys=["outside"])
            job = self.send(plan)
            self.assertEqual(job["status"], "done", job)
            self.assertEqual(call.call_args.args[-1], peek["messages"])
            self.assertEqual((job["finished"], job["models"]), (1, 1))
            self.assertEqual(store.snapshot(self.course), raw)
            unit = request(prefix).json()["decks"][0]["lessons"][0]
            self.assertEqual(unit["cited"], [3, 4, 5])
            self.assertEqual(unit["checks"][0]["kind"], "method")
            more = self.plan()
            self.assertEqual([p["pages"] for p in more["tasks"] if p["taught"]], [[3, 4, 5]])
            self.assertEqual([p["pages"] for p in more["tasks"] if not p["taught"]], [[1], [6]])
            self.assertEqual(unit["tables"], self.story["tables"])
            # The first worked step is not necessarily the captioned illustration.
            for i, step in enumerate(unit["steps"], 1):
                focused = dict(deck=self.did, page=step["page"], lesson=unit["id"], lessonStep=i)
                ans = tutor.ask(self.course, dict(focused, question="这一步为什么成立？"))
                self.assertIn(step["why"], ans["text"])
                self.assertEqual(ans["mode"], "local")
            for invalid in [0, 4, 1, "3", True]:
                with self.assertRaisesRegex(tutor.TutorError, "步骤与原稿页不对应"):
                    tutor.ask(self.course, dict(focused, lessonStep=invalid, question="本讲重点"))
            self.assertEqual([t["basis"] for t in unit["terms"]], ["named", "inferred"])
            self.assertEqual(job["lessons"], [unit["id"]])
            body = dict(deck=self.did, page=unit["figure"]["page"], lesson=unit["id"])
            for q, expected in [
                ("自测答案", unit["quiz"]["why"]),
                ("考考我", unit["quiz"]["q"]),
                ("本讲第 2 步", unit["steps"][1]["why"]),
                ("替换策略是什么？", unit["terms"][1]["meaning"]),
                ("总结本讲", unit["takeaway"]),
                ("本讲有哪些考点？", unit["checks"][0]["mistake"]),
            ]:
                ans = tutor.ask(self.course, dict(body, question=q))
                self.assertEqual(ans["mode"], "local")
                self.assertIn(expected, ans["text"])
            with self.assertRaises(ValueError):
                self.studio.hide(course(), unit["id"], True)
            self.assertEqual(request(prefix + "/studio/hide", json={"id": unit["id"]}).status_code, 403)
            hidden = request(prefix + "/studio/hide", json={"id": unit["id"]}, headers={"x-lecturelens": "1"})
            self.assertEqual(hidden.status_code, 200)
            self.assertFalse(request(prefix).json()["decks"][0].get("lessons"))
            with self.assertRaises(tutor.TutorError):
                tutor.ask(self.course, dict(body, question="本讲讲了什么"))
            again = self.plan()
            self.assertEqual(again["calls"], 0)
            self.assertTrue(again["tasks"][0]["saved"]["hidden"])
            reused = self.send(again, model=dict(self.model, key="another-fixture", budget=0))
            self.assertEqual(reused["hits"], 1)
            self.assertEqual(reused["lessons"], [unit["id"]])
            self.assertEqual(tutor.usage()["calls"] - initial, 1)
            call.assert_called_once()
            self.assertNotIn(self.model["key"], str(self.studio.history(self.course)))
            with self.assertRaisesRegex(ValueError, "失效"):
                self.send(again)

    def test_resume_splits_around_taught_pages_before_deduplicating_images(self):
        from server import studio_images

        original = self.plan()
        self.assertEqual(original["tasks"][0]["pages"], [1, 3, 4, 5, 6])

        def save(pages):
            return self.studio.save_lesson(
                self.course, self.did, "api", store.dumps(["prior", pages]),
                dict(start=pages[0], pages=pages, steps=[dict(page=n) for n in pages])
            )

        with patch.object(tutor, "request_model") as model:
            save([1, 3])
            save([6])
            self.studio.hide(self.course, save([4]), True)
            with self.assertRaisesRegex(ValueError, "重新预览"):
                self.send(original)
            # The same image on either side of a gap still needs to accompany
            # the missing pages. Do not borrow an attachment from a skipped job.
            for depth in ("compact", "balanced", "deep"):
                with (
                    patch.object(studio_images, "reason", return_value="diagram"),
                    patch.object(studio_images.Figures, "inspect", return_value=(1200, 3)),
                ):
                    preview = self.plan(depth=depth, images=True)
                tasks = preview["tasks"]
                self.assertEqual([t["taught"] for t in tasks], [True, False, True])
                self.assertEqual([t["pages"] for t in tasks], [[1, 3], [4, 5], [6]])
                plan = self.writer.get(self.course, preview["token"])
                task = tasks[1]
                payload = json.loads(plan.peek(task["key"])["messages"][-1]["content"])
                self.assertEqual([s["page"] for s in payload["slides"]], [4, 5])
                self.assertEqual(payload["figures"], [4])
                self.assertEqual(task["figures"], [4])
                self.assertEqual(task["figureChoices"][1]["duplicateOf"], 4)
                self.assertEqual(plan.validate([task["key"]], self.model), 1)
                # An intentional re-teach selected from a current preview remains possible.
                self.assertEqual(plan.validate([tasks[0]["key"]], self.model), 1)
            model.assert_not_called()

    def test_wrong_page_or_copy_only_never_autoretries_or_publishes(self):
        from server import lessons

        plan = self.plan()
        task = self.writer.get(self.course, plan["token"]).packets[plan["tasks"][0]["key"]]
        from copy import deepcopy

        for changes in (
            {"page": 2},
            {"quote": "不存在的段落"},
            {"quote": ""},
            {"body": "简短", "why": "非常简短"},
            {"body": "<script>no</script>"},
        ):
            broken = deepcopy(self.story)
            broken["steps"][0].update(changes)
            with self.assertRaises(lessons.BadOutput):
                lessons.validate(json.dumps(broken), task)
        with patch.object(tutor, "request_model", return_value=json.dumps({"title": "No"})) as call:
            job = self.send(plan)
            self.assertEqual(job["status"], "partial")
            self.assertEqual(job["finished"], 0)
            call.assert_called_once()
            self.assertEqual(self.plan()["calls"], 1)
            with store.database() as db:
                self.assertFalse(
                    db.execute("SELECT 1 FROM answers WHERE course=?", (self.course,)).fetchone()
                )

    def test_lesson_title_is_not_the_opening_question(self):
        from server import lessons

        preview = self.plan()
        packet = self.writer.get(self.course, preview["token"]).packets[preview["tasks"][0]["key"]]
        for title in ("第二次读取更快吗？", "为什么第二次读取可能更快", "如何判断缓存命中"):
            with self.assertRaisesRegex(lessons.BadOutput, "目录式"):
                lessons.validate(json.dumps(dict(self.story, title=title)), packet)
        self.assertEqual(lessons.validate(json.dumps(self.story), packet)["question"], self.story["question"])

    def test_voice_allows_motivated_questions_but_not_headline_questions_or_barrages(self):
        from server import lessons

        preview = self.plan()
        packet = self.writer.get(self.course, preview["token"]).packets[preview["tasks"][0]["key"]]
        contrast = "地址没变，缓存就一定会命中吗？若副本已被替换，第二次仍需从下一层读取。"
        story = dict(
            self.story,
            steps=[
                self.story["steps"][0],
                dict(self.story["steps"][1], why=contrast),
                self.story["steps"][2],
            ],
        )
        self.assertEqual(lessons.validate(json.dumps(story), packet)["steps"][1]["why"], contrast)
        lessons.check_voice(
            dict(
                question="地址相同就能直接复用吗？",
                steps=[
                    dict(
                        quote="这是什么？",
                        body="执行 `a ? b : c`，公式为 $x = ?$。原文写作“命中吗？为什么？”",
                    )
                ],
                thread=dict(joins=[dict(text="只看地址就够了吗？")]),
                quiz=dict(q="命中几次？为什么？"),
                example=dict(given="需要多少时间？"),
                mark="c DWORD ?",
            )
        )
        for item, field in [
            (dict(boards=[dict(title="如何判断命中？")]), "boards[1].title"),
            (dict(steps=[dict(title="为什么取负号")]), "steps[1].title"),
            (dict(steps=[dict(body="有副本吗？还有效吗？地址相同吗？")]), "steps[1].body"),
            (dict(screens=[dict(cue="先猜猜？为什么？")]), "screens[1].cue"),
        ]:
            with self.subTest(field=field), self.assertRaises(lessons.BadOutput) as caught:
                lessons.check_voice(item)
            self.assertIn(field, str(caught.exception))
        legacy = dict(self.story, question="能命中吗？为什么？")
        old = lessons.validate(json.dumps(legacy), packet, editorial=True)
        updated = lessons.validate(
            json.dumps(dict(legacy, bridge="依据已有的地址来检查副本。")), packet, previous=old
        )
        self.assertEqual(updated["question"], old["question"])

    def test_tables_require_complete_rows_and_existing_steps_but_old_writers_still_work(self):
        from server import lessons

        preview = self.plan()
        task = preview["tasks"][0]
        packet = self.writer.get(self.course, preview["token"]).packets[task["key"]]
        sample = self.story.copy()
        table = sample.pop("tables")[0]
        self.assertEqual(lessons.validate(json.dumps(sample), packet)["tables"], [])
        for row in [dict(step=4, cells=["甲", "乙", "丙"]), dict(step=1, cells=["缺一列", "乙"])]:
            sample["tables"] = [dict(table, rows=[table["rows"][0], row])]
            with self.assertRaisesRegex(lessons.BadOutput, "推导表"):
                lessons.validate(json.dumps(sample), packet)

    def test_focus_must_be_taught_and_attachments_are_only_the_disclosed_sources(self):
        body = dict(deck=self.did, n=6)
        auto = self.plan(target=body, images=True)
        self.assertNotIn(6, auto["tasks"][0]["figures"])
        with self.assertRaisesRegex(ValueError, "超出"):
            self.plan(target=body, images=True, figureChoices={self.did: {"2": True}})
        plan = self.plan(target=body, images=True, figureChoices={self.did: {"6": True}})
        task = plan["tasks"][0]
        self.assertIn(6, task["figures"])
        self.assertNotIn(2, task["figures"])
        self.assertEqual(next(p for p in task["figureChoices"] if p["page"] == 6)["reason"], "手动补选")
        with patch.object(tutor, "request_model", return_value=json.dumps(self.story)) as call:
            job = self.send(plan)
            self.assertEqual(job["status"], "partial")
            self.assertIn("第 6 页", job["errors"][0]["message"])
            payload = call.call_args.args[-1][-1]["content"]
            self.assertEqual(len(payload), len(task["figures"]) + 1)
            self.assertEqual(json.loads(payload[0]["text"])["focusPage"], 6)
        waiting = self.plan()
        with self.assertRaises(ValueError):
            self.writer.get(course(), waiting["token"])
        store.rebuild(self.course, change="terms")
        with self.assertRaisesRegex(ValueError, "课程已改变"):
            self.send(waiting)

    def test_translation_resumes_on_batch_boundary_and_exports_only_complete_documents(self):
        from server import translation

        def answer(url, key, name, messages):
            parts = json.loads(messages[-1]["content"])["items"]
            return json.dumps(dict(items=["示例译文" + s for s in parts]))

        def paragraphs(_):
            return [
                dict(
                    n=i + 1,
                    parts=[
                        dict(
                            type="text",
                            en="Each person has chosen to run home early " + str(i) + " item " + str(n) + ".",
                        )
                        for n in range(12)
                    ],
                )
                for i in range(6)
            ]

        def preview():
            return self.plan(what="translate")

        with (
            patch.object(translation, "read_deck", side_effect=paragraphs),
            patch.object(tutor, "request_model", side_effect=answer) as send,
        ):
            plan = preview()
            self.assertGreater(plan["batches"], 1)
            with self.assertRaisesRegex(ValueError, "批次"):
                self.send(plan, limit=0)
            job = self.send(plan, limit=1)
            self.assertEqual(job["status"], "stopped")
            self.assertLess(job["finished"], 6)
            self.assertEqual(send.call_count, 1)
            path = f"/api/course/{self.course}/translations/{self.did}"
            self.assertNotEqual(request(path + "/parallel.pdf").status_code, 200)
            again = preview()
            self.assertGreater(again["documents"][0]["memory"], 0)
            self.assertLess(again["unique"], plan["unique"])
            result = self.send(again)
            self.assertEqual(result["status"], "done", result)
            self.assertEqual(preview()["calls"], 0)
            received = request(path).json()
            self.assertEqual([p["n"] for p in received["pages"]], list(range(1, 7)))
            self.assertTrue(all(len(p["parts"]) == 12 for p in received["pages"]))
            self.assertTrue(request(path + "/parallel.pdf").content.startswith(b"%PDF"))
            self.assertNotEqual(request(path.replace(self.course, course())).status_code, 200)

    def test_cpu_models_do_not_reuse_incompatible_editions(self):
        from server import translation

        sentences = ["Stay here.", "Move back.", "Look ahead.", "Stand still."]

        def paragraphs(_):
            return [dict(n=1, parts=[dict(type="text", en=t) for t in sentences])]

        old = [("(b) 留在这儿。", ""), ("", "original"), ("前面", "split"), ("[站着", "")]
        legacy = store.dumps([2, ["offline", 2]])
        rules = translation.Rules()
        with store.database() as db:
            for source, (text, flag) in zip(sentences, old, strict=True):
                template, values, _ = rules.prepare(source)
                prompt = store.dumps([source, template, values])
                db.execute(
                    "INSERT INTO studio_memory VALUES(?,?,?,?,?)", (self.course, legacy, prompt, text, flag)
                )
        with (
            patch.object(translation, "read_deck", side_effect=paragraphs),
            patch.object(translation, "available", return_value=True),
            patch.object(translation, "local") as cpu,
        ):
            cpu.return_value.__enter__.return_value.translate.return_value = [
                ("请留在这里。", ""),
                ("", "original"),
                ("向前看。", "split"),
                ("站着不动。", ""),
            ]
            first = self.plan(what="translate", model=None)
            self.assertEqual(first["offlineEngine"], "quickmt")
            self.assertEqual((first["documents"][0]["memory"], first["unique"], first["calls"]), (0, 4, 0))
            with self.assertRaisesRegex(ValueError, "连接已改变"):
                self.send(first, model=None, offlineEngine="hy-mt3-7b")
            job = self.send(first, model=None)
            self.assertEqual(job["status"], "done", job)
            page = self.studio.translation_pages(self.course, self.did)["pages"][0]
            self.assertEqual(
                [p.get("zh") for p in page["parts"]], ["请留在这里。", None, "向前看。", "站着不动。"]
            )
            self.assertEqual(page["issues"], 2)
            self.assertEqual(self.plan(what="translate", model=None)["unique"], 0)
            other = self.plan(what="translate", model=None, offlineEngine="hy-mt3-1.8b")
            self.assertEqual(other["offlineEngine"], "hy-mt3-1.8b")
            self.assertEqual(other["unique"], 4)
            self.assertEqual(self.plan(what="translate")["unique"], 4)
            cpu.assert_called_once_with("quickmt")
            cpu.return_value.__exit__.assert_called_once()

    def test_model_downloads_are_explicit_and_local(self):
        from server import install_mt

        path = "/api/studio/offline-models"
        headers = {"X-LectureLens": "1"}
        with patch.object(install_mt, "download") as fetch:
            self.assertEqual(request(path).status_code, 200)
            fetch.assert_not_called()
            self.assertEqual(request(path, json={"engine": "quickmt", "action": "download"}).status_code, 403)
            self.assertEqual(
                request(
                    path, json={"engine": "../quickmt", "action": "download"}, headers=headers
                ).status_code,
                400,
            )
            fetch.assert_not_called()
            self.assertEqual(
                request(
                    path, json={"engine": "hy-mt3-1.8b", "action": "download"}, headers=headers
                ).status_code,
                202,
            )
            self.writer.downloads.thread.join(timeout=3)
            fetch.assert_called_once()
            self.assertEqual(fetch.call_args.args[0].id, "hy-mt3-1.8b")

    def test_substitution_warning_does_not_rewrite_old_text_and_repair_needs_no_model(self):
        from server import translation

        original = dict(type="text", en="Substituting (3) into (8) gives", zh="把(3)替换为(8)得到")
        keep = dict(type="text", en="Inspect the source.", zh="核对原稿。")
        with store.database() as db:
            for n in range(1, 7):
                page = dict(n=n, parts=[keep, original] if n == 1 else [keep], issues=0, noText=False)
                db.execute(
                    "INSERT INTO studio_translations VALUES(?,?,?,?)",
                    (self.did, n, "offline", store.dumps(page)),
                )

        def first():
            return self.studio.translation_pages(self.course, self.did)["pages"][0]

        self.assertEqual(first()["issues"], 1)
        self.assertEqual(
            first()["parts"][1],
            dict(original, flag="review", substitutionRisk=True, substitutionHint="把(3)代入(8)，可得"),
        )
        before = self.studio.decorate(self.course)["decks"][0]["translation"]
        self.assertEqual(before["issues"], 1)
        with (
            patch.object(translation, "available", return_value=False),
            patch.object(translation, "local") as cpu,
        ):
            plan = self.plan(what="translate", repair=True, model=None)
            self.assertEqual((plan["calls"], plan["unique"], plan["documents"][0]["updates"]), (0, 0, 1))
            self.assertEqual(first()["parts"][1]["zh"], original["zh"])
            result = self.send(plan, model=None)
            self.assertEqual((result["status"], result["finished"]), ("done", 1))
            cpu.assert_not_called()
        self.assertEqual(first()["parts"][0], keep)
        self.assertEqual(first()["parts"][1]["zh"], "把(3)代入(8)，可得")
        self.assertEqual(first()["issues"], 0)
        self.assertNotIn("substitutionRisk", first()["parts"][1])
        self.assertNotIn("substitutionHint", first()["parts"][1])

    def test_cpu_targeted_repair_keeps_good_sentences_and_retains_a_failed_attempt(self):
        from server import translation

        keep = dict(type="text", en="Leave this unchanged.", zh="已经校对。")
        bad = dict(type="text", en="Proceed with caution.", zh="待改。", flag="review")
        old = dict(type="text", en="Inspect this line.", zh="旧译。", flag="split")
        with store.database() as db:
            for n in range(1, 7):
                page = dict(
                    n=n, parts=[keep, bad, old] if n == 2 else [keep], issues=2 if n == 2 else 0, noText=False
                )
                db.execute(
                    "INSERT INTO studio_translations VALUES(?,?,?,?)", (self.did, n, "api", store.dumps(page))
                )
        with (
            patch.object(translation, "available", return_value=True),
            patch.object(translation, "local") as cpu,
        ):
            run = cpu.return_value.__enter__.return_value.translate
            run.return_value = [("小心操作。", ""), ("", "original")]
            plan = self.plan(what="translate", repair=True, model=None)
            self.assertEqual((plan["calls"], plan["unique"], plan["documents"][0]["retained"]), (0, 2, 6))
            result = self.send(plan, model=None)
            self.assertEqual((result["status"], result["finished"]), ("done", 1))
            run.assert_called_once()
            self.assertNotIn(keep["en"], str(run.call_args))
            pages = self.studio.translation_pages(self.course, self.did)["pages"]
            self.assertEqual(pages[1]["parts"], [keep, dict(type="text", en=bad["en"], zh="小心操作。"), old])
            self.assertEqual(pages[1]["issues"], 1)
            self.assertEqual(pages[0]["provider"], "api")

    def test_repair_uses_only_flagged_original_and_preserves_all_other_work(self):
        from server import translation

        pages = []
        for n in range(1, 7):
            original = [dict(type="text", en="Do not send this sentence.", zh="核对过的句子。")]
            if n == 3:
                original.append(
                    dict(
                        type="text",
                        en="This sentence needs attention.",
                        zh="一条有疑点的翻译。",
                        flag="review",
                    )
                )
            pages.append(dict(n=n, parts=original, issues=int(n == 3), noText=False))
        with store.database() as db:
            db.executemany(
                "INSERT INTO studio_translations VALUES(?,?,?,?)",
                [(self.did, p["n"], "offline", store.dumps(p)) for p in pages],
            )
        with patch.object(
            tutor, "request_model", return_value=json.dumps(dict(items=["需要注意这句话。"]))
        ) as send:
            before = self.plan(what="translate", repair=True)
            plan = self.plan(what="translate", repair=True)
            self.assertEqual(plan["unique"], 1)
            self.assertEqual(plan["documents"][0]["updates"], 1)
            result = self.send(plan)
            self.assertEqual(result["finished"], 1)
            sent = json.loads(send.call_args.args[-1][1]["content"])
            self.assertEqual(sent, {"items": ["This sentence needs attention."]})
            data = self.studio.translation_pages(self.course, self.did)["pages"]
            self.assertEqual(data[0]["parts"], pages[0]["parts"])
            self.assertEqual(data[2]["parts"][0], pages[2]["parts"][0])
            self.assertEqual(data[2]["parts"][1]["zh"], "需要注意这句话。")
            self.assertTrue(data[2]["mixed"])
            self.assertEqual(data[2]["issues"], 0)
            with self.assertRaisesRegex(ValueError, "译文已经更新"):
                self.send(before)
            again = self.plan(what="translate", repair=True)
            self.assertEqual(again["calls"], 0)
            with self.assertRaisesRegex(ValueError, "没有可重译"):
                self.send(again)
            send.assert_called_once()
        self.assertFalse(translation.english({"pages": [{"text": "课程设计"}]}))
