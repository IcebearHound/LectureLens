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
from pages_browser import text_menu
from studio_browser import Writer, run as generate


def mark_lesson(page):
    row = page.locator(".lesson-list .outline-row").first
    row.locator("button").first.click(button="right")
    page.get_by_role("menuitemradio", name="重点").click()
    expect(row.locator(".outline-mark-trigger")).to_have_attribute("data-mark", "focus")


def use_selected_text(page, endpoint):
    heading = page.locator(".studio-lesson h1")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def choose(name):
        text_menu(page, heading).get_by_role("menuitem", name=name, exact=True).click()

    choose("写评论")
    page.get_by_label("个人评论").fill("这条选文批注不发送给模型")
    button("保存评论").click()
    choose("高亮")
    page.wait_for_function("CSS.highlights.get('lecture-comment')?.size === 1 && CSS.highlights.get('lecture-selection')?.size === 1")
    choose("询问 AI")
    button("打开服务设置").click()
    expect(page.get_by_role("dialog", name="AI 与模型连接")).to_be_visible()
    button("模型 API").click()
    for label, value in [
        ("接口地址", endpoint), ("模型名称", "test-only"), ("API 密钥", "temporary-key"), ("每日调用上限", "10"),
    ]:
        page.get_by_label(label, exact=True).fill(value)
    button("保存设置").click()
    choose("询问 AI")
    page.get_by_label("你想问什么？").fill("请解释这个标题")
    assert len(Writer.requests) == 2
    button("发送给 AI").click()
    expect(page.locator(".selection-answer")).to_have_text("模型返回的选文答复")
    page.keyboard.press("Escape")
    choose("生成释义")
    assert len(Writer.requests) == 3
    button("用 AI 生成释义").click()
    expect(page.get_by_label("个人释义草稿")).to_have_value("模型返回的选文答复")
    page.get_by_label("个人释义草稿").fill("核对后保存的释义")
    button("保存释义").click()
    for request in Writer.requests[-2:]:
        prompt = request["messages"][-1]["content"]
        assert heading.inner_text() in prompt and "这条选文批注不发送给模型" not in prompt
    button("AI 助教").click()
    turns = page.locator(".chat-feed .turn")
    expect(turns).to_have_count(2)
    expect(turns.first.locator(".query")).to_contain_text("回顾这一讲的推理与例子")
    expect(turns.last.locator(".query")).to_contain_text("请解释这个标题")
    expect(turns.last.locator(".reply")).to_contain_text("模型返回的选文答复")
    button("术语解析").click()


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
        records = json.loads(z.read("study.json"))
        assert ("独立用例的笔记" in json.dumps(records, ensure_ascii=False)) == personal
        assert any(k.startswith("outline-mark:") and v == "focus" for k, v in records.items()) == personal
        assert any(k.startswith("selection:") for k in records) == personal
        assert all(b"temporary-key" not in z.read(n) for n in z.namelist())


def check_local_reader(page, work, endpoint):
    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    page.keyboard.press("Escape")
    button("学习设置").click()
    button("AI 与模型连接").click()
    button("模型 API").click()
    for label, value in [("接口地址", endpoint), ("模型名称", "test-only"), ("API 密钥", "temporary-key")]:
        page.get_by_label(label, exact=True).fill(value)
    button("保存设置").click()
    page.get_by_role("link", name="课程书架", exact=True).click()
    expect(page.locator(".lens-published .lens-item")).to_have_count(4)
    page.locator("input[type=file]").set_input_files(work / "personal.lens")
    button("加入书架并阅读").click()
    heading = page.locator(".studio-lesson h1")
    expect(heading).to_have_text(studio_story()["title"])
    page.wait_for_function("CSS.highlights.get('lecture-definition')?.size === 1")
    button("AI 助教").click()
    page.get_by_label("输入问题").fill("解释当前讲义")
    button("发送问题").click()
    expect(page.locator(".reply")).to_contain_text("模型返回的选文答复")
    text_menu(page, heading).get_by_role("menuitem", name="询问 AI").click()
    page.get_by_label("你想问什么？").fill("选中内容是什么意思？")
    button("发送给 AI").click()
    expect(page.locator(".selection-answer")).to_have_text("模型返回的选文答复")
    assert len(Writer.requests) == 6
    for request in Writer.requests[-2:]:
        prompt = request["messages"][-1]["content"]
        assert prompt.startswith("课程包引用材料 [1]") and heading.inner_text() in prompt
        assert "这条选文批注" not in prompt and "独立用例的笔记" not in prompt
    page.keyboard.press("Escape")
    expect(page.locator(".chat-feed .turn")).to_have_count(2)
    expect(page.locator(".chat-feed .query").last).to_contain_text("选中内容是什么意思？")
    expect(page.locator(".chat-feed .reply").last).to_contain_text("模型返回的选文答复")
    page.reload()
    expect(heading).to_have_text(studio_story()["title"])
    assert page.evaluate("CSS.highlights.get('lecture-definition')?.size === 1")
    text_menu(page, heading).get_by_role("menuitem", name="编辑释义").click()
    expect(page.get_by_label("个人释义草稿")).to_have_value("核对后保存的释义")
    button("删除批注").click()
    expect(page.locator(".selection-dialog")).to_have_count(0)
    assert page.evaluate("!CSS.highlights.get('lecture-definition')?.size && CSS.highlights.get('lecture-comment')?.size === 1")
    text_menu(page, heading).get_by_role("menuitem", name="询问 AI").click()
    button("打开服务设置").click()
    button("模型 API").click()
    page.get_by_label("API 密钥", exact=True).fill("temporary-key")
    button("保存设置").click()
    text_menu(page, heading).get_by_role("menuitem", name="生成释义").click()
    button("用 AI 生成释义").click()
    expect(page.get_by_label("个人释义草稿")).to_have_value("模型返回的选文答复")
    page.keyboard.press("Escape")
    button("PPT 模式").click()
    expect(page.locator(".ppt-ink")).to_be_visible(timeout=30000)
    n = int(page.url.rsplit("/", 1)[-1])
    button("讲解本页").click()
    button("用 AI 生成释义").click()
    expect(page.get_by_label("个人释义草稿")).to_have_value("模型返回的选文答复")
    prompt = Writer.requests[-1]["messages"][-1]["content"]
    assert f'"页码":{n}' in prompt and "边界条件" in prompt
    assert "逐道讲全所有例题和分问" in prompt and "自查题" in prompt
    assert "这条选文批注" not in prompt and "独立用例的笔记" not in prompt
    button("保存释义").click()
    expect(page.locator(".ppt-note")).to_contain_text("模型返回的选文答复")
    button("编辑本页释义").click()
    page.get_by_label("个人释义草稿").fill(
        "独立用例的私人批注：$v=d/t$，其中 v 表示平均速度，d 表示路程，t 表示用时。"
    )
    button("保存释义").click()
    page.locator(".ppt-note .math").click()
    card = page.get_by_role("dialog", name="公式释义")
    expect(card.locator("dt")).to_have_text(["v", "d", "t"])
    expect(card).to_contain_text("平均速度")
    count = len(Writer.requests)
    card.get_by_role("button", name="AI 逐项讲解").click()
    expect(card).to_contain_text("模型返回的选文答复")
    assert len(Writer.requests) == count + 1
    prompt = Writer.requests[-1]["messages"][-1]["content"]
    assert "v=d/t" in prompt and "每个字母" in prompt and "独立用例的私人批注" not in prompt
    page.keyboard.press("Escape")
    paper = page.locator(".image-inner")
    rect = paper.bounding_box()
    page.mouse.move(rect["x"] + 10, rect["y"] + 20)
    page.mouse.down()
    page.mouse.move(rect["x"] + 200, rect["y"] + 130, steps=6)
    page.mouse.up()
    page.locator(".selection-menu .selection-ai").click()
    with page.expect_request("**/api/lens/region") as sent:
        button("发送选区给 AI 讲解").click()
    assert set(sent.value.post_data_json) == {"png", "model", "question"}
    expect(page.locator(".selection-answer")).to_contain_text("模型返回的选区答复")
    msg = Writer.requests[-1]["messages"]
    assert len(msg) == 2 and msg[1]["content"][1]["type"] == "image_url"
    assert "私人批注" not in str(msg)
    page.keyboard.press("Escape")
    button("AI 助教").click()
    turns = page.locator(".chat-feed .turn")
    expect(turns).to_have_count(2)
    expect(turns.first.locator(".query")).to_contain_text("v=d/t")
    expect(turns.last.locator(".region-preview")).to_be_visible()
    expect(turns.last.locator(".reply")).to_contain_text("模型返回的选区答复")
    print("Local .lens: connection, page, formula and cropped-image explanations, privacy and annotations OK")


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
        expect(button("AI 助教")).to_be_visible()
        expect(button("发送问题")).to_have_count(0)
        flag = loc(".lesson-list .outline-mark-trigger").first
        if personal:
            expect(flag).to_have_attribute("data-mark", "focus")
            page.wait_for_function("CSS.highlights.get('lecture-comment')?.size === 1 && CSS.highlights.get('lecture-selection')?.size === 1")
            button("查看选文批注").click()
            expect(loc(".selection-list")).to_contain_text("核对后保存的释义")
            page.keyboard.press("Escape")
        else:
            expect(flag).not_to_have_attribute("data-mark", "focus")
            expect(button("查看选文批注")).to_have_count(0)
            assert not page.evaluate("CSS.highlights.get('lecture-comment')?.size || CSS.highlights.get('lecture-selection')?.size")
        button("笔记").click()
        note = page.get_by_label("本页笔记")
        expect(note).to_have_value("独立用例的笔记" if personal else "")
        if not personal:
            continue
        expect(loc(".lesson-table tr.selected")).to_contain_text("第二次")
        expect(loc(".quiz-result.pass")).to_be_visible()
        flag.click()
        page.get_by_role("menuitemradio", name="待复习").click()
        note.fill("这条笔记写在浏览器")
        note.blur()
        article = page.url
        step = int(article.rsplit("~", 1)[1]) if "~" in article else 1
        button("PPT 模式").click()
        n = unit["steps"][step - 1]["page"]
        expect(page).to_have_url(re.compile(f"/ppt/{n}$"))
        loaded(".image-inner img")
        loc(".ppt-reading").first.locator("summary").click()
        expect(loc(".ppt-reading").first).to_contain_text(unit["steps"][step - 1]["why"])
        button("评论").click()
        loc(".ppt-ink").click()
        page.get_by_label("个人评论").fill("原页上的批注")
        button("保存评论").click()
        expect(loc(".ppt-pin")).to_have_count(1)
        button("精讲").click()
        expect(page).to_have_url(article)
        expect(note).to_have_value("这条笔记写在浏览器")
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
                assert ("原页上的批注" in new.read("study.json").decode()) == include
                records = json.loads(new.read("study.json"))
                assert any(k.startswith("outline-mark:") and v == "review" for k, v in records.items()) == include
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
        saved = page.get_by_role("region", name="已保存的课程")
        expect(saved.locator(".lens-item")).to_have_count(1)
        saved.locator(".lens-reopen").click()
        loc(".parallel-reader").wait_for()
        button("收藏与笔记").click()
        expect(loc(".explore")).to_contain_text("这条笔记写在浏览器")
        button("PPT 批注 1").click()
        loc(".clip").filter(has_text="原页上的批注").locator("button").click()
        expect(loc(".ppt-note")).to_contain_text("原页上的批注")
        page.goto(base + "?lens")
        saved.locator(".lens-item .icon-btn").click()
        button("确认移除").click()
        expect(saved.locator(".lens-item")).to_have_count(0)
        select(work / "copy-True.lens")
        expect(flag).to_have_attribute("data-mark", "review")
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
        titles_by_source = json.loads((ROOT / "src/lessonTitles.json").read_bytes())
        for path in sorted(library.glob("*.lens")):
            with ZipFile(path) as z:
                meta = json.loads(z.read("manifest.json"))
                book = json.loads(z.read("book.json"))
                course = meta["course"]
                select(path)
                loc(".lens-index-btn").click()
                expect(loc(".lens-catalog-body section")).to_have_count(course["decks"])
                expected = [
                    titles_by_source.get(a["title"], a["title"])
                    for d in book["decks"]
                    for a in d.get("lessons", [])
                ]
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
            mark_lesson(page)
            use_selected_text(page, endpoint)
            page.reload(wait_until="domcontentloaded")
            expect(page.locator(".lesson-list .outline-mark-trigger").first).to_have_attribute("data-mark", "focus")
            export(page, work / "course.lens", False)
            export(page, work / "personal.lens", True)
            assert len(Writer.requests) == 4
            check_local_reader(page, work, endpoint)
            page.close()
        check_reader(browser, args.base, work, args.library)
        browser.close()
