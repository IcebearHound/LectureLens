"""Open a real static build at its project subpath, without a local API."""

from argparse import ArgumentParser
import re
from pathlib import Path
from urllib.parse import quote, urlparse
from zipfile import ZipFile
from playwright.sync_api import sync_playwright, expect


def text_menu(page, target):
    target.scroll_into_view_if_needed()
    point = target.evaluate("""el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const rect = [...range.getClientRects()].find(r => r.width > 2 && r.height > 2);
        return [rect.left + rect.width / 2, rect.top + rect.height / 2];
    }""")
    page.mouse.click(*point, button="right")
    menu = page.get_by_role("menu", name="选中文字")
    expect(menu).to_be_visible()
    return menu


def check_theme(page, base, shot):
    root = page.locator("html")
    settings = page.get_by_role("button", name="设置", exact=True)
    modes = page.get_by_role("radiogroup", name="外观")
    card = page.locator(".slide-card")
    page.emulate_media(color_scheme="light")
    expect(root).to_have_css("color-scheme", "light")
    light = card.evaluate("el => getComputedStyle(el).backgroundColor")
    page.emulate_media(color_scheme="dark")
    expect(root).to_have_css("color-scheme", "dark")
    expect(card).not_to_have_css("background-color", light)
    shot("reader-dark")
    settings.click()
    expect(modes.get_by_label("跟随系统")).to_be_checked()
    modes.get_by_label("浅色").check()
    expect(card).to_have_css("background-color", light)
    page.reload(wait_until="domcontentloaded")
    expect(root).to_have_css("color-scheme", "light")
    settings.click()
    expect(modes.get_by_label("浅色")).to_be_checked()
    modes.get_by_label("浅色").press("ArrowRight")
    expect(modes.get_by_label("深色")).to_be_checked()
    page.emulate_media(color_scheme="light")
    expect(root).to_have_css("color-scheme", "dark")
    shot("settings-dark")

    shelf = page.context.new_page()
    try:
        shelf.emulate_media(color_scheme="light")
        shelf.set_viewport_size({"width": 360, "height": 800})
        shelf.goto(base + "?lens")
        shelf_settings = shelf.get_by_role("button", name="设置", exact=True)
        shelf_settings.press("Enter")
        expect(shelf.get_by_label("深色", exact=True)).to_be_checked()
        expect(shelf.locator("html")).to_have_css("color-scheme", "dark")
        assert shelf.get_by_role("dialog").evaluate("el => el.scrollWidth <= el.clientWidth")
        shelf.get_by_label("跟随系统", exact=True).check()
        expect(shelf.locator("html")).to_have_css("color-scheme", "light")
        expect(modes.get_by_label("跟随系统")).to_be_checked()
        expect(root).to_have_css("color-scheme", "light")
        shelf.keyboard.press("Escape")
        expect(shelf_settings).to_be_focused()
    finally:
        shelf.close()
    page.keyboard.press("Escape")
    expect(settings).to_be_focused()
    expect(page).to_have_url(base + "#/01/1")


def verify(base, output=None, sweep=False):
    problems = []
    requests = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        browser_context = browser.new_context(viewport={"width": 1440, "height": 1000})
        page = browser_context.new_page()
        page.set_default_timeout(20000)
        page.on("pageerror", lambda e: problems.append(str(e)))
        page.on("response", lambda r: problems.append(f"{r.status} {r.url}") if r.status >= 400 else None)
        page.on("request", lambda r: requests.append(r.url))
        element = page.locator

        def button(name):
            return page.get_by_role("button", name=name, exact=True)

        def shot(name):
            if output:
                output.mkdir(parents=True, exist_ok=True)
                page.evaluate("document.fonts.ready")
                page.wait_for_timeout(240)
                page.screenshot(path=output / f"{name}.png", animations="disabled")

        page.goto(base, wait_until="domcontentloaded", timeout=60000)
        expect(button("跳过导览")).to_be_visible()
        button("正则表达式").click()
        expect(element(".tour-definition")).to_contain_text("零次")
        button("动手试试").click()
        sample = page.get_by_label("试试不同的字符串")
        sample.fill("ba")
        expect(element(".tour-trace p")).to_contain_text("不匹配")
        sample.fill("abb")
        expect(element(".tour-trace .ok")).to_be_visible()
        button("做一道题").click()
        button("a").click()
        expect(element(".tour-feedback")).to_contain_text("答对")
        button("开始使用").click()
        expect(element(".tour-choices button")).to_be_visible()
        expect(element(".tour-choices a")).to_have_attribute("href", "?lens")
        button("先随便看看").click()
        expect(element(".lesson h1")).to_have_text("编译器的定义与输入输出")
        expect(element(".brand img")).to_have_js_property("complete", True)
        assert element(".brand img").evaluate("img => img.naturalWidth>0")
        source = page.get_by_role("navigation", name="本讲原课件")
        reference = source.get_by_role("link", name="原稿对照", exact=False)
        expect(reference).to_contain_text("第 9–11 页")
        expect(reference).to_have_attribute("target", "_blank")
        pdf_url = reference.evaluate("a => a.href")
        assert pdf_url.startswith(base + "compiler-originals/") and pdf_url.endswith(".pdf#page=11"), pdf_url
        preview = page.request.get(pdf_url)
        assert preview.ok and preview.body().startswith(b"%PDF-")
        with page.expect_download() as downloaded:
            source.get_by_role("link", name="原始 PPTX", exact=True).click()
        assert downloaded.value.suggested_filename == "编译原理Ch01-编译器概述.pptx"
        with ZipFile(downloaded.value.path()) as pptx:
            assert "ppt/slides/slide140.xml" in pptx.namelist()
        shot("reader")
        check_theme(page, base, shot)
        materials_trigger = button("课程资料")
        materials_trigger.click()
        materials = page.get_by_role("dialog", name="课程资料")
        expect(materials).to_contain_text("山东大学计算机科学与技术学院")
        upstream = "https://github.com/visee-sdu/CompilerCourse"
        expect(materials.get_by_role("link")).to_have_count(5)
        for label, name in [
            ("中文习题库", "习题库501题-cn.pdf"),
            ("英文习题库", "QuestionBank501-en.pdf"),
            ("优选习题答案", "优选习题答案.pdf"),
            ("教材目录", "教材目录.pdf"),
        ]:
            link = materials.get_by_role("link", name=re.compile("^" + label))
            expect(link).to_have_attribute("href", upstream + "/blob/main/" + quote(name))
            expect(link).to_have_attribute("target", "_blank")
        expect(materials.get_by_role("link", name="在 GitHub 查看原仓库")).to_have_attribute("href", upstream)
        shot("course-materials")
        page.keyboard.press("Escape")
        expect(materials).to_have_count(0)
        expect(materials_trigger).to_be_focused()
        expect(page).to_have_url(base + "#/01/1")
        first = element(".side-nav .sections .outline-row").first
        lesson = first.locator("button").first
        expect(lesson).to_have_text("编译器的定义与输入输出")
        expect(first.locator(".review-tag")).to_have_text("了解")
        expect(element(".lesson .review-hint")).to_contain_text("P9–11")
        flag = first.locator(".outline-mark-trigger")
        chapter = element(".side-nav .chapter-row").first
        menu = page.get_by_role("menu")
        item = menu.get_by_role("menuitemradio")
        chapter.click(button="right")
        item.filter(has_text="重点").click()
        expect(element(".side-nav .chapter-group").first.locator("[data-mark=focus]")).to_be_visible()
        lesson.click(button="right")
        expect(item.filter(has_text="无标记")).to_have_attribute("aria-checked", "true")
        page.keyboard.press("ArrowDown")
        expect(item.filter(has_text="待复习")).to_be_focused()
        shot("outline-marks")
        page.keyboard.press("Enter")
        expect(flag).to_have_attribute("data-mark", "review")
        expect(page).to_have_url(base + "#/01/1")
        page.reload(wait_until="domcontentloaded")
        expect(flag).to_have_attribute("data-mark", "review")
        lesson.press("Shift+F10")
        expect(item.filter(has_text="待复习")).to_have_attribute("aria-checked", "true")
        page.keyboard.press("Escape")
        expect(menu).to_have_count(0)
        expect(flag).to_be_focused()
        flag.click()
        item.filter(has_text="跳过").click()
        expect(flag).to_have_attribute("data-mark", "skip")
        expect(first.locator(".review-tag")).to_have_text("了解")
        lesson.click()
        expect(page).to_have_url(base + "#/01/1")
        heading = element(".lesson h1")
        context = text_menu(page, heading)
        shot("selection-menu")
        context.get_by_role("menuitem", name="写评论").click()
        expect(element(".selection-dialog blockquote")).to_have_text("编译器的定义与输入输出")
        page.get_by_label("个人评论").fill("这里是选文评论")
        shot("selection-comment")
        button("保存评论").click()
        title = heading.inner_text()
        page.wait_for_function(
            "title => [...CSS.highlights.get('lecture-comment') || []].some(r => r.toString() === title)",
            arg=title,
        )
        terms = element(".lesson .inline-term").filter(has_text=re.compile("^编译器$"))
        assert terms.count() > 1
        context = text_menu(page, terms.first)
        context.get_by_role("menuitem", name="高亮", exact=True).click()
        page.wait_for_function("CSS.highlights.get('lecture-selection')?.size === 1")
        assert terms.first.evaluate("el => [...CSS.highlights.get('lecture-selection')][0].intersectsNode(el)")
        assert not terms.last.evaluate("el => [...CSS.highlights.get('lecture-selection')][0].intersectsNode(el)")
        shot("selection-highlights")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("CSS.highlights.get('lecture-comment')?.size === 1 && CSS.highlights.get('lecture-selection')?.size === 1")
        assert terms.first.evaluate("el => [...CSS.highlights.get('lecture-selection')][0].intersectsNode(el)")
        button("查看选文批注").click()
        expect(element(".selection-list")).to_contain_text("这里是选文评论")
        page.keyboard.press("Escape")
        hit = page.evaluate("""() => {
            const box = [...CSS.highlights.get('lecture-comment')][0].getBoundingClientRect();
            return [box.left + box.width / 2, box.top + box.height / 2];
        }""")
        page.mouse.click(*hit, button="right")
        context = page.get_by_role("menu", name="选中文字")
        context.get_by_role("menuitem", name="编辑评论").click()
        expect(page.get_by_label("个人评论")).to_have_value("这里是选文评论")
        page.keyboard.press("Escape")
        context = text_menu(page, terms.first)
        context.get_by_role("menuitem", name="取消高亮").click()
        page.wait_for_function("!CSS.highlights.get('lecture-selection')?.size && CSS.highlights.get('lecture-comment')?.size === 1")
        paragraph = terms.first.locator("xpath=ancestor::p[1]")
        context = text_menu(page, paragraph)
        context.get_by_role("menuitem", name="高亮", exact=True).click()
        page.wait_for_function(
            """text => [...CSS.highlights.get('lecture-selection') || []]
            .some(r => r.toString() === text && r.startContainer !== r.endContainer)""",
            arg=paragraph.inner_text().strip(),
        )
        context = text_menu(page, heading)
        context.get_by_role("menuitem", name="询问 AI").click()
        expect(element(".selection-source")).to_contain_text("连接本机服务后")
        expect(button("发送给 AI")).to_have_count(0)
        page.keyboard.press("Escape")
        term = element(".lesson .inline-term").filter(has_text=re.compile("^编译器$")).first
        context = text_menu(page, term)
        context.get_by_role("menuitem", name="生成释义").click()
        button("引用课内释义").click()
        assert page.get_by_label("个人释义草稿").input_value().strip()
        button("保存释义").click()
        page.wait_for_function("CSS.highlights.get('lecture-definition')?.size === 1")
        assert term.evaluate("el => [...CSS.highlights.get('lecture-definition')][0].intersectsNode(el)")
        term.click()
        personal = page.get_by_role("dialog", name="个人释义")
        expect(personal).to_be_visible()
        expect(personal.locator(".markdown")).not_to_be_empty()
        shot("selection-definition")
        personal.get_by_role("button", name="编辑释义").click()
        assert page.get_by_label("个人释义草稿").input_value().strip()
        page.keyboard.press("Escape")
        button("本章总结").click()
        expect(page).to_have_url(base + "#/01/1/chapter")
        expect(element(".recap h1")).to_contain_text("编译器概述")
        expect(materials_trigger).to_be_in_viewport()
        element(".recap-focus .recap-source").first.click()
        expect(page).to_have_url(base + "#/01/1/section")
        page.keyboard.press("ArrowRight")
        expect(page).to_have_url(re.compile(r"/01/(?!1/)\d+/section$"))
        page.keyboard.press("ArrowLeft")
        expect(page).to_have_url(base + "#/01/1/section")
        element(".recap-head .inline-term").filter(has_text="源程序").first.click()
        expect(element(".term-title h2")).to_have_text("源程序")
        element(".recap-goals .recap-source").first.click()
        expect(page).to_have_url(base + "#/01/1")
        expect(element(".recap")).to_have_count(0)
        element(".scene-captions button").first.click()
        expect(page.get_by_role("dialog", name="术语释义")).to_contain_text("源程序")
        shot("term-card")
        page.keyboard.press("Escape")
        expect(element(".term-title h2")).to_have_text("源程序")
        button("收藏术语").click()
        button("收藏本讲").click()
        button("写笔记").click()
        note = page.get_by_label("本讲笔记")
        note.fill("比较同一输入在两个阶段的含义")
        button("术语解析").click()
        element(".choice").filter(has_text="运行结果").click()
        expect(element(".quiz-result")).to_contain_text("已加入错题")
        button("学习记录").click()
        expect(element("dialog .web-list")).to_contain_text("重新答题")
        with page.expect_download() as download:
            button("导出 Markdown").click()
        records = Path(download.value.path()).read_text("utf-8")
        assert all(text in records for text in ("比较同一输入", "这里是选文评论", "选文释义", "选文高亮"))
        element("dialog .web-list>button").first.click()
        element(".choice").filter(has_text="目标程序").click()
        expect(element(".quiz-result")).to_contain_text("答对了")
        expect(element(".side-footer b")).to_contain_text("1 / 92")
        element(".web-extras>details>summary").first.click()
        element(".think summary").first.click()
        expect(element(".think details p").first).to_be_visible()
        button("下一讲").click()
        expect(element(".lesson h1")).to_have_text("T 形图与三种语言")
        button("下一步").click()
        expect(element(".trace-output")).to_contain_text("ARM")
        page.reload(wait_until="domcontentloaded")
        expect(element(".lesson h1")).to_have_text("T 形图与三种语言")
        page.keyboard.press("ArrowLeft")
        expect(element(".quiz-result")).to_contain_text("答对了")
        button("写笔记").click()
        expect(note).to_have_value("比较同一输入在两个阶段的含义")
        button("查看选文批注").click()
        element(".selection-list button").filter(has_text="这里是选文评论").click()
        button("删除批注").click()
        page.wait_for_function("!CSS.highlights.get('lecture-comment')?.size && CSS.highlights.get('lecture-selection')?.size === 1")
        page.keyboard.press("Control+k")
        field = page.get_by_role("searchbox")
        field.fill("DFA")
        field.press("Enter")
        expect(element(".term-title h2")).to_have_text("DFA")
        button("术语库").click()
        expect(element(".web-list>button")).to_have_count(315)
        button("已收藏").click()
        expect(element(".web-list>button")).to_have_count(1)
        page.keyboard.press("Escape")
        page.keyboard.press("Control+k")
        field.fill("一轮分组为什么不够")
        expect(element(".web-list>button").first).to_contain_text("补讲")
        field.press("Enter")
        linked = base + "#/03/7/note/71"
        expect(page).to_have_url(linked)
        note_section = element(".web-extras > details#note-71")
        expect(note_section.locator(":scope > summary")).to_be_in_viewport()
        expect(note_section.locator(":scope > p")).to_be_in_viewport(ratio=0.95)
        expect(note_section.locator(".think p")).not_to_be_visible()
        expect(note_section.locator("a")).to_have_attribute("href", "#/03/7/note/71")
        shot("supplement")
        page.context.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
        note_section.locator("a").click()
        expect(element(".toast")).to_contain_text("已复制")
        assert page.evaluate("navigator.clipboard.readText()") == linked
        page.go_back()
        expect(element(".quiz-result")).to_contain_text("答对了")
        page.go_forward()
        expect(note_section.locator(":scope > p")).to_be_visible()
        page.reload(wait_until="domcontentloaded")
        expect(note_section.locator(":scope > summary")).to_be_in_viewport()
        expect(note_section.locator(":scope > p")).to_be_in_viewport(ratio=0.95)
        page.goto(base + "#/03/7/note/99999")
        expect(page).to_have_url(base + "#/03/7")
        expect(element(".lesson h1")).to_be_in_viewport()
        page.goto(base + "#/03/6")
        expect(element(".lesson h1")).to_contain_text("子集")
        shot("subset")
        button("推演练习").click()
        element(".lab-picker .spread").nth(2).click()
        expect(element(".work-tabs")).to_be_visible()
        expect(element(".work-results")).to_contain_text("5 个状态")
        page.keyboard.press("Escape")
        page.set_viewport_size({"width": 390, "height": 844})
        page.goto(base + "#/01/1")
        expect(element(".scene-captions")).to_be_visible()
        expect(reference).to_be_in_viewport()
        shot("phone")
        expect(materials_trigger).to_be_in_viewport()
        materials_trigger.click()
        expect(materials.get_by_role("link", name=re.compile("^教材目录"))).to_be_in_viewport()
        shot("phone-course-materials")
        materials.get_by_role("button", name="关闭").click()
        expect(materials).to_have_count(0)
        element(".scene-captions button").last.click()
        expect(page.get_by_role("dialog", name="术语释义")).to_contain_text("目标程序")
        shot("term-card-phone")
        button("查看完整词条").click()
        expect(element("dialog .term-title h2")).to_have_text("目标程序")
        page.keyboard.press("Escape")
        button("搜索课程").click()
        field.fill("底数变成")
        element(".web-list>button").first.click()
        expect(page).to_have_url(base + "#/02/8/note/62")
        power = element("#note-62")
        expect(power.locator(":scope > p")).to_be_in_viewport()
        power.locator(".think summary").click()
        expect(power.locator(".think p")).to_contain_text("512")
        shot("phone-note")
        button("课程目录").click()
        outline = element("dialog .side-scroll")
        outline.locator(".chapter-row").first.click()
        outlet = outline.locator(".sections .outline-mark-trigger").first
        expect(outlet).to_have_attribute("data-mark", "skip")
        outlet.click()
        expect(menu).to_be_in_viewport()
        shot("phone-outline-marks")
        item.filter(has_text="无标记").click()
        expect(outlet).not_to_have_attribute("data-mark", "skip")
        element("dialog .chapter-row").nth(3).click()
        element("dialog .sections button").first.click()
        expect(element(".lesson h1")).to_be_visible()
        assert page.url.endswith("#/04/1"), page.url
        page.goto(base + "#/11/1")
        expect(source.get_by_role("link", name="原始 PPTX")).to_have_count(0)
        original_pdf = source.get_by_role("link", name="原始 PDF")
        expect(original_pdf).to_have_attribute("download", "编译原理Ch11-目标代码生成.pdf")
        assert reference.evaluate("a => a.href.split('#')[0]") == original_pdf.evaluate("a => a.href")
        probes = {"http://127.0.0.1:7314/probe", "http://127.0.0.1:7315/probe"}
        assert not probes.intersection(requests), "reading must not trigger a local-network request"
        # A real local installation must not affect this disconnected-reader test.
        for probe in probes:
            page.route(probe, lambda route: route.abort("connectionrefused"))
        button("本机服务").click()
        expect(button("连接本机服务")).to_be_visible()
        expect(element(".gateway .primary-btn[download]")).to_have_attribute(
            "href", "./LectureLens-Launcher.exe"
        )
        element(".gateway-manual summary").click()
        expect(element(".gateway-manual a[download]")).to_have_attribute("href", "./LectureLens-Backend.zip")
        expect(element(".about-site")).to_contain_text("API 或 MCP")
        page.keyboard.press("Escape")
        check_exam(page, base, shot)
        if sweep:
            check_layout(page, problems)
        origin = urlparse(base)
        for address in requests:
            if address in probes:
                continue
            url = urlparse(address)
            if url.scheme in ("http", "https") and (
                url.netloc != origin.netloc or not url.path.startswith(origin.path) or "/api/" in url.path
            ):
                problems.append(f"unexpected request: {address}")
        browser.close()
    if problems:
        raise AssertionError(problems[:35])
    print(
        "PASS:",
        base,
        "study, terms, linked supplements, history, export, review, steps, worker, mobile navigation, project paths",
    )


def check_exam(page, base, shot):
    loc = page.locator

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    page.goto(base + "#/01/1")
    button("考点精讲").click()
    expect(page).to_have_url(base + "#/01/1/exam")
    loc(".exam-index button").filter(has_text="1-2").click()
    expect(loc(".exam-result").first).to_contain_text("a b c d + ≠ a b * f < ∧ ∨")
    button("编译流程图").click()
    expect(loc(".phase-chart .phase-node")).to_have_count(5)
    expect(loc(".phase-chart .phase-edge")).to_have_count(6)
    expect(loc(".phase-chart .phase-rail")).to_have_count(2)
    button("中间代码优化器").click()
    expect(loc(".phase-detail")).to_contain_text("x = a + 6")
    button("默画自检").click()
    expect(loc(".phase-chart .covered")).to_have_count(13)
    button("揭开左侧").click()
    expect(loc(".phase-rail").first).to_have_text("符号表管理")
    button("看全图").click()
    shot("flow-self-check")
    button("中缀转后缀").click()
    page.reload(wait_until="domcontentloaded")
    expect(page).to_have_url(base + "#/01/6/exam")
    expect(loc(".exam-result").first).to_contain_text("a b + c d * e ^ ^")
    loc(".stack-tape button").filter(has_text="^").last.click()
    expect(loc(".exam-stack")).to_contain_text("同级且右结合")
    button("遮住答案，自己做").click()
    expect(loc(".exam-result")).to_have_count(0)
    field = page.get_by_label("我的后缀式")
    field.fill("ab+cd*^e^")
    button("核对").click()
    expect(loc(".postfix-lab [role=status]")).to_contain_text("第 7 个")
    field.fill("ab+cd*e^^")
    button("核对").click()
    expect(loc(".exam-ok")).to_have_text("正确。")
    button("展开推导").click()
    page.get_by_label("自拟中缀表达式").fill("a/(b-c)")
    button("试算").click()
    expect(loc(".exam-result").first).to_contain_text("a b c - /")
    button("汇编程序").click()
    button("mov c, eax").click()
    expect(loc(".exam-code-table tr.selected td").last).to_have_text("30")
    page.get_by_label("切换第一章考点").select_option("7")
    button("核对第 5 行").click()
    expect(loc(".phase-detail")).to_contain_text("赋值")
    button("回到正文").click()
    expect(page).to_have_url(base + "#/01/7")
    page.keyboard.press("Control+k")
    search = page.get_by_role("searchbox")
    expect(loc(".web-list>button")).to_have_count(92)
    search.fill("幂的右结合")
    expect(loc(".web-list>button").first).to_contain_text("考点精讲")
    search.press("Enter")
    expect(page).to_have_url(base + "#/01/6/exam")
    page.keyboard.press("Control+k")
    search.fill("计算 FIRST 和 FOLLOW")
    loc(".web-list>button").filter(has_text="考点精讲").first.click()
    expect(loc(".exam-goal").first).to_contain_text("FIRST(S)={a,b,c,ε}")
    button("综合复习 · 全部 17 项训练").click()
    expect(page).to_have_url(base + "#/exam/1/exam")
    expect(loc(".exam-goal").first).to_contain_text("默画编译过程")
    page.goto(base + "#/exam/3/exam")
    expect(loc(".exam-goal")).to_have_count(17)
    expect(loc(".exam-goal").first).to_contain_text("拓广文法")
    expect(loc(".exam-goal").first.locator("a").first).to_have_attribute("href", re.compile("#page=3$"))


def check_layout(page, problems):
    for width, height in [(360, 800), (1280, 850)]:
        page.set_viewport_size({"width": width, "height": height})
        page.goto(page.url.split("#")[0] + "#/01/1")
        for n in range(1, 93):
            expect(page.locator(".page-target b")).to_have_text(f"{n:02}")
            dimensions = page.evaluate("""() => ['body','.topbar','.reading','.lesson','.checkpoint','.slide-controls','.web-extras'].flatMap(k=>{
              const el=document.querySelector(k);
              return el&&el.scrollWidth>el.clientWidth+2?[[k,el.scrollWidth-el.clientWidth]]:[];
            })""")
            if dimensions:
                problems.append((page.url, width, dimensions))
            if n != 92:
                page.keyboard.press("ArrowRight")
    print("Checked 92 lessons at 360px and 1280px")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://127.0.0.1:7415/LectureLens/")
    parser.add_argument("--screens", type=Path)
    parser.add_argument("--sweep", action="store_true")
    args = parser.parse_args()
    verify(args.url.rstrip("/") + "/", args.screens, args.sweep)
