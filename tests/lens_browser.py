"""Round-trip a generated course through a static reader. No model key or real data needed."""

from argparse import ArgumentParser
from io import BytesIO
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from e2e import CHECKS, ROOT, isolated_app
from fixtures import studio_story, textbook_pdf
from studio_browser import Writer, run as generate


def add_textbook(page):
    """Include a non-lecture with selectable text, then resume the generated article."""
    article = page.url
    page.get_by_role("button", name="资料库", exact=True).click()
    page.locator("button[data-kind=textbook]").click()
    page.get_by_role("button", name="导入教材", exact=True).click()
    page.locator(".dropzone input").first.set_input_files(
        dict(name="阅读样本.pdf", mimeType="application/pdf", buffer=textbook_pdf())
    )
    page.get_by_role("button", name="导入 1 份资料").click()
    page.get_by_role("button", name="打开教材").click(timeout=60000)
    expect(page.locator(".doc-sections")).to_contain_text("1.1 词法分析")
    page.goto(article)
    expect(page.locator(".lesson-table tr.selected")).to_contain_text("第二次")


def export(page, path, personal):
    if personal:
        page.get_by_role("button", name="重新导出").click()
        page.locator(".lens-personal input").check()
    else:
        page.get_by_role("button", name="课程包", exact=True).click()
    page.get_by_role("button", name="导出 .lens 课程包").click()
    with page.expect_download() as file:
        page.get_by_role("link", name="下载课程包", exact=True).click()
    assert file.value.suggested_filename.endswith(".lens")
    file.value.save_as(path)
    with ZipFile(path) as z:
        assert not z.testzip()
        assert json.loads(z.read("manifest.json"))["personal"] == personal
        assert ("独立用例的笔记" in z.read("study.json").decode()) == personal
        assert all(b"temporary-key" not in z.read(n) for n in z.namelist())


def check_reader(browser, base, work, library):
    """The browser can only GET the deployed app and its own static assets."""
    origin = urlsplit(base)
    problems = []
    page = browser.new_page(viewport={"width": 1400, "height": 950}, service_workers="block")
    page.set_default_timeout(35000)
    page.on("pageerror", lambda error: problems.append(str(error)))
    page.on("response", lambda res: problems.append((res.url, res.status)) if res.status >= 400 else None)

    def guard(route):
        r = route.request
        u = urlsplit(r.url)
        relative = u.path.removeprefix(origin.path)
        if (
            r.method == "GET"
            and u.netloc == origin.netloc
            and u.scheme == origin.scheme
            and u.path.startswith(origin.path)
            and (not relative or relative == "mark.svg" or relative.startswith(("assets/", "pdfjs/")))
            and (not u.query or re.fullmatch("lens(=[a-f0-9-]+)?", u.query))
        ):
            route.continue_()
        else:
            problems.append(("unexpected network request", r.method, u.netloc, u.path))
            route.abort()

    page.route("**/*", guard)
    loc = page.locator

    def button(s):
        return page.get_by_role("button", name=s, exact=True)

    def select(path, save=False):
        page.goto(base + "?lens", wait_until="domcontentloaded", timeout=60000)
        loc("input[type=file]").set_input_files(path)
        button("加入书架并阅读" if save else "临时阅读").click()
        loc(".reading").wait_for()

    def loaded(selector):
        image = loc(selector).first
        expect(image).to_have_attribute("src", re.compile("^blob:"), timeout=40000)
        expect(image).to_have_js_property("complete", True)
        assert image.evaluate("img => img.naturalWidth") > 0

    page.goto(base + "?lens", wait_until="domcontentloaded", timeout=60000)
    loc("input[type=file]").set_input_files(
        dict(name="broken.lens", mimeType="application/octet-stream", buffer=b"not zip")
    )
    expect(loc(".lens-error")).to_contain_text("损坏")
    data = BytesIO()
    with ZipFile(data, "w") as z:
        z.writestr("manifest.json", json.dumps(dict(format="LectureLens", version=100)))
    loc("input[type=file]").set_input_files(
        dict(name="new.lens", mimeType="application/octet-stream", buffer=data.getvalue())
    )
    expect(loc(".lens-error")).to_contain_text("版本")
    for personal in (False, True):
        source = work / ("personal.lens" if personal else "course.lens")
        select(source, save=personal)
        unit = studio_story()
        expect(loc(".studio-lesson h1")).to_have_text(unit["title"])
        loaded(".article-source img")
        expect(button("精讲工坊")).to_have_count(0)
        expect(button("AI 助教")).to_have_count(0)
        button("笔记").click()
        note = page.get_by_label("本页笔记")
        expect(note).to_have_value("独立用例的笔记" if personal else "")
        if not personal:
            continue
        expect(loc(".lesson-table tr.selected")).to_contain_text("第二次")
        expect(loc(".quiz-result.pass")).to_be_visible()
        note.fill("这条笔记写在浏览器")
        loc(".lens-index-btn").click()
        with page.expect_download() as dl:
            loc(".lens-catalog-body .link-quiet").first.click()
        with ZipFile(source) as z:
            first = json.loads(z.read("manifest.json"))["documents"][0]
            pdf = "docs/" + first["id"] + "/document.pdf"
            assert dl.value.path().read_bytes() == z.read(pdf)
        for include in (False, True):
            button("另存课程包").click()
            if include:
                loc(".lens-personal input").check()
            with page.expect_download() as dl:
                button("下载 .lens 副本").click()
            path = work / f"copy-{include}.lens"
            dl.value.save_as(path)
            with ZipFile(source) as old, ZipFile(path) as new:
                assert not new.testzip()
                assert set(new.namelist()) == set(old.namelist())
                for name in old.namelist():
                    if name not in ("manifest.json", "study.json"):
                        assert new.read(name) == old.read(name)
                assert ("这条笔记写在浏览器" in new.read("study.json").decode()) == include
                assert json.loads(new.read("manifest.json"))["personal"] == include
                if not include:
                    assert list(json.loads(new.read("study.json"))) == ["pageMarks"]
                    info = old.getinfo("study.json")
                    first = info.header_offset + len(info.FileHeader())
                    assert source.read_bytes()[first : first + info.compress_size] not in path.read_bytes()
        loc(".lens-catalog-body").get_by_text("双语对照", exact=False).first.click()
        page.get_by_placeholder("搜全文中英文").fill("测试译文")
        loc(".parallel-hits button").last.click()
        expect(loc(".parallel-part.match").first).to_be_visible()
        page.reload(wait_until="domcontentloaded")
        loc(".parallel-reader").wait_for()
        page.get_by_role("link", name="课程书架").click()
        expect(loc(".lens-item")).to_have_count(1)
        loc(".lens-reopen").click()
        loc(".parallel-reader").wait_for()
        button("收藏与笔记").click()
        expect(loc(".explore")).to_contain_text("这条笔记写在浏览器")
        page.goto(base + "?lens")
        loc(".lens-item .icon-btn").click()
        button("确认移除").click()
        expect(loc(".lens-item")).to_have_count(0)
        select(work / "copy-True.lens")
        button("笔记").click()
        expect(note).to_have_value("这条笔记写在浏览器")
        page.set_viewport_size(dict(width=375, height=820))
        expect(loc(".studio-lesson h1")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.set_viewport_size(dict(width=1400, height=950))
    print(
        "Reader: generated article, table, PDF, quiz, privacy, translations, progress and portable copies OK"
    )
    if library:
        for path in sorted(library.glob("*.lens")):
            with ZipFile(path) as z:
                meta = json.loads(z.read("manifest.json"))
                book = json.loads(z.read("book.json"))
                course = meta["course"]
                select(path)
                loc(".lens-index-btn").click()
                expect(loc(".lens-catalog-body section")).to_have_count(course["decks"])
                expected = [a["title"] for d in book["decks"] for a in d.get("lessons", [])]
                expect(loc(".lens-unit b")).to_have_count(len(expected))
                # The public reader fetches KaTeX on demand. A Suspense
                # fallback contains the bare expression, not the final title.
                for i, title in enumerate(expected):
                    if re.search(r"\$[^$]+\$", title):
                        loc(".lens-unit b").nth(i).locator(".math").first.wait_for(state="attached")
                # MathML and the visual KaTeX layer both contain text. Reconstruct
                # the original TeX from the notation actually shown in the title.
                titles = loc(".lens-unit b").evaluate_all("""
                    nodes => nodes.map(n => {
                      const copy = n.cloneNode(true)
                      for (const m of copy.querySelectorAll('.math')) {
                        const tex = m.querySelector('annotation[encoding="application/x-tex"]').textContent
                        const sep = m.classList.contains('display-equation') ? '$$' : '$'
                        m.replaceWith(sep + tex + sep)
                      }
                      return copy.textContent
                    })
                """)
                assert titles == expected
                page.keyboard.press("Escape")
                for d in book["decks"]:
                    if d["kind"] == "textbook":
                        page.goto(
                            base + "?lens#/" + course["id"] + "/study/" + d["id"] + "/page/" + str(d["count"])
                        )
                        loaded(".reading img")
                        assert page.url.endswith("/page/" + str(d["count"]))
                    if d.get("translation"):
                        page.goto(base + "?lens#/" + course["id"] + "/study/" + d["id"] + "/parallel/1")
                        loaded(".parallel-content img")
                        expect(loc(".parallel-content strong").first).to_contain_text("第 1 页")
                        break
                if meta["counts"]["frames"]:
                    details = next(d for d in meta["documents"] if d["frames"])
                    did = details["id"]
                    frames = json.loads(z.read("docs/" + did + "/steps.json"))
                    n, step = next(
                        (n, t) for n, t in frames.items() if t.get("images") and len(t["frames"]) >= 2
                    )
                    page.goto(base + "?lens#/" + course["id"] + "/map/" + did + "/" + n + "/1")
                    loaded(".staged-image img")
                    page.keyboard.press("ArrowRight")
                    expect(loc(".staged-image img")).to_have_attribute("alt", re.compile("第 2 步"))
                    loaded(".staged-image img")
                    expect(loc(".staged-image .hit")).to_have_count(len(step["hits"][1]))
                print("Course verified:", course["pages"], "pages,", meta["counts"]["lessons"], "lessons")
    page.add_init_script("""
        for (const name of ['localStorage', 'sessionStorage', 'indexedDB'])
          Object.defineProperty(window, name, {
            get() { throw new DOMException('Site data disabled', 'SecurityError') }
          })
    """)
    page.goto(base + "?lens", wait_until="domcontentloaded")
    expect(loc(".lens-drop [role=status]")).to_contain_text("临时阅读")
    loc("input[type=file]").set_input_files(work / "course.lens")
    expect(button("临时阅读")).to_be_visible()
    expect(button("加入书架并阅读")).to_have_count(0)
    button("临时阅读").click()
    loc(".lens-index-btn").click()
    loc(".lens-catalog-body section").filter(has_text="阅读样本.pdf").get_by_text("查看原稿").click()
    button("文字").click()
    expect(loc(".text-body")).to_contain_text("程序翻译方法")
    button("放大字号").click()
    expect(loc(".text-body")).to_have_css("font-size", "18px")
    loc(".doc-sections button").filter(has_text="1.1 词法分析").click()
    expect(loc(".text-body")).to_contain_text("词法分析器")
    expect(loc(".text-body")).to_have_css("font-size", "18px")
    print("Storage disabled: temporary textbook reading, font size and navigation OK")
    page.close()
    assert not problems, problems


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:7415/LectureLens/")
    parser.add_argument("--dist", type=Path, default=ROOT / "dist-pages")
    parser.add_argument("--library", type=Path)
    args = parser.parse_args()
    with TemporaryDirectory(dir=CHECKS) as temporary, sync_playwright() as pw:
        browser = pw.chromium.launch()
        work = Path(temporary)
        with isolated_app(args.dist, seed=False, handler=Writer) as (backend, endpoint, _):
            page = browser.new_page(viewport={"width": 1366, "height": 865})
            generate(page, backend, endpoint)
            page.set_viewport_size(dict(width=1400, height=950))
            add_textbook(page)
            export(page, work / "course.lens", False)
            export(page, work / "personal.lens", True)
            assert len(Writer.requests) == 2
            page.close()
        check_reader(browser, args.base, work, args.library)
        browser.close()
