"""Exercise published packages from Pages, with no local service or uploaded files."""
import argparse
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CATALOG = json.loads((ROOT / "site/published-courses.json").read_bytes())


def check_compiler_papers(page, url):
    chapter = url + "#/compiler/study/compiler-04/"
    guide = chapter + "guide/14"
    papers = chapter + "papers-guide/14"
    page.goto(guide)
    heading = page.locator(".web-app .lesson h1")
    expect(heading).to_have_text("LR 分析的移进与归约")
    # An already open tab must not need a second JS or CSS download to read the papers.
    page.context.set_offline(True)
    try:
        page.get_by_role("button", name="往年原题", exact=True).click()
        expect(page).to_have_url(papers)
        expect(page.locator(".past-problem")).to_have_count(12)
        page.get_by_role("button", name="展开全部答案").click()
        expect(page.locator(".past-answer").first).to_contain_text("词法分析器")
        page.keyboard.press("ArrowRight")
        expect(page.locator(".past-meta")).to_contain_text("2025 年 6 月")
        page.go_back()
        expect(page).to_have_url(papers)
        page.get_by_role("button", name="回到正文", exact=True).click()
        expect(page).to_have_url(guide)
        expect(heading).to_be_visible()
        page.locator(".web-deep").click()
        expect(page.locator(".web-deep-dialog")).to_contain_text("112 篇")
        page.keyboard.press("Escape")
    finally:
        page.context.set_offline(False)
    page.goto(papers)
    page.reload(wait_until="domcontentloaded")
    expect(page.locator(".past-problem")).to_have_count(12, timeout=90000)
    expect(page).to_have_url(papers)


def check_compiler_priorities(page, url):
    study = url + "#/compiler/study/"
    hint = page.locator(".review-hint")
    for chapter, guide, slide, other, target in [
        ("07", 14, 146, 208, "7459e52e3d73412db9f4/page/1"),
        ("08", 6, 85, 92, "compiler-11/page/52"),
    ]:
        deck = study + f"compiler-{chapter}/"
        page.goto(deck + f"guide/{guide}")
        expect(page.locator(".side-nav .sections .active + .review-tag")).to_have_text("核心")
        expect(hint.locator("summary .review-tag")).to_have_text("核心")
        page.locator(".web-deep").click()
        dialog = page.locator(".web-deep-dialog")
        expect(dialog.locator('[data-priority="核心"]').first).to_be_visible()
        page.keyboard.press("Escape")
        page.goto(deck + f"ppt/{slide}")
        page.get_by_label("按复习建议筛选原页").select_option("核心")
        expect(page.locator(f'.thumb[title^="第 {slide} 页"]')).to_be_visible()
        expect(page.locator(f'.thumb[title^="第 {other} 页"]')).to_have_count(0)
        hint.locator(".review-exercise").click()
        expect(page).to_have_url(study + target)
        expect(hint.locator(".review-tag")).to_have_text("核心")
        expect(page.locator(".original img").first).to_have_attribute("src", re.compile("^blob:"), timeout=90000)
    page.goto(url + "#/compiler/materials/homework")
    expect(page.locator(".assignment .review-tag")).to_have_text(["作业11-1 · 核心", "作业6 · 核心"])


def check_ml_priorities(page, url, course):
    overview = url + f"#/{course['id']}/study/da4b601de99c4224bb90/"
    page.goto(overview + "lesson/be6cb770299c45e897de", wait_until="domcontentloaded")
    expect(page.locator(".studio-lesson .review-hint")).to_contain_text("混淆矩阵 10 分", timeout=90000)
    page.locator(".lens-index-btn").click()
    expect(page.locator(".lens-catalog-body h3 .review-tag")).to_have_count(14)
    expect(page.locator(".lens-unit .review-tag")).to_have_count(69)
    page.keyboard.press("Escape")
    entry = page.get_by_role("button", name="复习清单", exact=True)
    entry.click()
    review = page.locator(".ml-review")
    expect(review.locator(".ml-ranks [aria-pressed=true]")).to_contain_text("核心")
    review.locator(".ml-ranks button").filter(has_text="重点").click()
    expect(review.locator(".ml-list-body")).to_contain_text("反向传播")
    review.locator(".ml-ranks button").filter(has_text="核心").click()
    review.get_by_role("button", name="P36", exact=True).click()
    expect(page).to_have_url(overview + "ppt/36")
    expect(page.locator(".ppt-card .review-tag")).to_have_text("核心")
    selector = page.get_by_label("按复习建议筛选原页")
    selector.select_option("核心")
    expect(page.locator(".thumb .review-tag")).to_have_count(1)
    selector.select_option("")
    entry.click()
    review.get_by_role("button", name=re.compile("打开精讲：二次核五点题")).click()
    expect(page.locator(".studio-lesson .review-hint")).to_contain_text("两卷五点题")


def check_machine_reading(page, url, course):
    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    overview = url + f"#/{course['id']}/study/da4b601de99c4224bb90/ppt/"
    page.goto(overview + "2")
    translated = page.locator(".ppt-translation")
    expect(translated).to_contain_text("机器学习的分类", timeout=90000)
    expect(button("往年原题")).to_be_visible()
    page.goto(overview + "6")
    stage = page.locator(".image-stage")
    scale = page.locator(".zoom-tools .scale")
    expect(translated).to_contain_text("微积分", timeout=90000)
    expect(button("适应宽度")).to_have_attribute("aria-pressed", "true")
    assert stage.evaluate("el => el.clientWidth === el.querySelector('.image-inner').offsetWidth")
    button("原文").click()
    expect(translated).to_have_count(0)
    button("中文").click()
    expect(translated).to_contain_text("微积分")
    button("放大").click()
    expect(scale).to_have_text("125%")
    assert stage.evaluate("el => el.scrollWidth > el.clientWidth")
    button("下一页").click()
    expect(translated).to_contain_text("什么是机器学习", timeout=90000)
    expect(scale).to_have_text("125%")
    button("适应整页").click()
    expect(button("适应整页")).to_have_attribute("aria-pressed", "true")
    expect(scale).to_have_text("100%")
    button("适应宽度").click()
    expect(button("适应宽度")).to_have_attribute("aria-pressed", "true")
    page.locator('button.hit[data-source-text="Machine Learning"]').click()
    card = page.locator(".definition-card")
    expect(card.locator("h3")).to_contain_text("机器学习")
    expect(card).to_contain_text("从经验")
    button("查看完整词条").click()
    expect(page.locator(".term-body")).to_contain_text("从经验")
    page.goto(url + f"#/{course['id']}/terms/SVM")
    expect(page.locator(".term-title h2")).to_have_text("支持向量机")
    expect(page.locator(".term-body")).to_contain_text("超平面")
    page.locator(".term-original summary").click()
    expect(page.locator(".term-original p")).to_contain_text("Support Vector Machine")
    page.locator(".term-index input").fill("主成分分析")
    page.locator(".term-list b").get_by_text("主成分分析", exact=True).click()
    expect(page.locator(".term-title [lang=en]")).to_have_text("PCA")
    expect(page.locator(".term-body")).to_contain_text("方差")


def check(base):
    origin = urlsplit(base)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1400, "height": 950}, service_workers="block")
        page.set_default_timeout(90000)
        problems = []
        resources = []
        page.on("pageerror", lambda error: problems.append(str(error)))

        def guard(route):
            request = route.request
            url = urlsplit(request.url)
            if "/courses/" in url.path:
                resources.append(url.path.split("/courses/", 1)[1])
            if request.method == "GET" and url.netloc == origin.netloc and url.scheme == origin.scheme:
                route.continue_()
            else:
                problems.append((request.method, url.path))
                route.abort()

        page.route("**/*", guard)
        page.goto(base + "?lens", wait_until="domcontentloaded")
        public = page.get_by_role("region", name="公开课程")
        expect(public.locator(".lens-item")).to_have_count(len(CATALOG["courses"]))
        for item in CATALOG["courses"]:
            slug, course = item["slug"], item["course"]
            url = base + "?lens=public-" + slug
            card = public.locator(".lens-item").filter(has_text=course["name"])
            resources.clear()
            expect(card.get_by_role("link", name="下载 " + course["name"])).to_have_attribute(
                "href", f"./courses/{CATALOG['release']}/{slug}.lens")
            card.get_by_role("button").click()
            page.wait_for_url(url + "#**")
            page.locator(".reading").wait_for()
            page.locator(".lens-index-btn").click()
            expect(page.locator(".lens-catalog-body section")).to_have_count(course["decks"])
            expect(page.locator(".lens-unit b")).to_have_count(item["counts"]["lessons"])
            for title in page.locator(".lens-unit b").all_text_contents():
                assert not re.search(r"[？?]|为什么|怎样|如何|怎么|什么是", title), title
            page.keyboard.press("Escape")
            if slug == "compiler":
                expect(page.locator(".web-app .lesson h1")).to_have_text("编译器的定义与输入输出")
                expect(page.locator(".side-nav .course-choice")).to_contain_text("92 讲")
                assert all(path.endswith("/core.zip") for path in resources), resources
                page.locator(".web-deep").click()
                dialog = page.locator(".web-deep-dialog")
                expect(dialog).to_contain_text("112 篇")
                expect(dialog.locator("section button")).to_have_count(17)
                dialog.locator("section button").first.click()
            expect(page.locator(".reading img").first).to_have_attribute("src", re.compile("^blob:"), timeout=90000)
            prefix = f"{CATALOG['release']}/{slug}/"
            assert resources.count(prefix + "core.zip") == 1, resources
            assert all(path.startswith(prefix) and path.endswith(("core.zip", ".jpg")) for path in resources), resources
            print("Initial course requests:", resources, flush=True)
            page.locator(".article-source button").first.click()
            expect(page.locator(".article-zoom img")).to_have_attribute("src", re.compile("^blob:"), timeout=90000)
            assert any(path.endswith("/document.pdf") for path in resources), resources
            assert not any(path.endswith((".lens", "frames.pdf", "steps.json", ".bin")) for path in resources)
            page.keyboard.press("Escape")
            if slug == "compiler":
                lesson = page.locator(".studio-lesson")
                page.locator(".side-nav .lesson-list").get_by_text("作用域与变量的存储位置", exact=True).click()
                expect(lesson.locator(".slide-kicker > span")).to_have_text("状态推演")
                expect(lesson.locator(".opening-question")).to_contain_text("外层的 x 保持不变")
                expect(lesson.locator(".diagram-title strong")).to_have_text("状态变化")
                expect(lesson.locator("footer")).to_have_text("讲解来源：核读补讲")
                lesson.get_by_role("button", name="下一步", exact=True).click()
                expect(lesson.locator(".key-state")).to_contain_text("内层 x ↦ 乙")
                lesson.get_by_role("button", name="连起来读").click()
                expect(lesson.locator(".read-all")).not_to_contain_text("？")
                page.locator(".side-nav .chapter-row").filter(has_text="文法与语言设计").click()
                rows = page.locator(".side-nav .lesson-list .outline-row > button:first-child")
                expect(rows.first).to_have_text("空串、空集与闭包运算")
                example = rows.nth(2)
                expect(example).to_have_attribute("title", "表达式 $i*i+i$ 的归约顺序")
                example.click()
                expect(page.locator(".studio-lesson h1")).to_contain_text("的归约顺序")
                symbols = example.locator(".katex-html .mord, .katex-html .mbin")
                expect(symbols).to_have_count(5)
                page.evaluate("document.fonts.ready")
                ys = symbols.evaluate_all("nodes => nodes.map(n => n.getBoundingClientRect().top)")
                assert max(ys) - min(ys) < 5, ys
                assert example.bounding_box()["height"] < 65
                for index, label in [(0, "对比辨析"), (1, "流程解析"), (5, "循环推演")]:
                    rows.nth(index).click()
                    expect(lesson.locator(".slide-kicker > span")).to_have_text(label)
                page.locator(".side-nav .chapter-row").filter(has_text="词法分析").click()
                rows.filter(has_text="DFA 状态设计与余数计算").click()
                lesson.get_by_role("button", name="第 3 步：逐格填写").click()
                expect(lesson.locator(".logic-prose")).to_contain_text("如果一个是终态")
                expect(lesson.get_by_text("两个状态就一定能合并吗？")).to_have_count(1)
                lesson.locator(".diagram-card").first.click()
                expect(lesson.locator(".diagram-go")).to_contain_text("看第 2 步")
            if slug == "computer-graphics":
                lesson = page.locator(".studio-lesson")
                expect(lesson.locator(".opening-question")).not_to_contain_text("？")
                expect(lesson.locator(".diagram-title strong")).to_have_text("红线的连续高度与绿点的离散行号")
                lesson.get_by_role("button", name="下一步", exact=True).click()
                expect(lesson.locator(".screen-cue")).to_contain_text("每个绿点的列号和行号")
            if slug == "machine-learning":
                page.get_by_role("button", name="笔记", exact=True).click()
                note = page.get_by_label("本页笔记")
                note.fill("公开课的本地学习笔记")
                note.blur()
                page.wait_for_timeout(700)
                saved_url = page.url
                page.goto(saved_url, wait_until="domcontentloaded")
                page.get_by_role("button", name="笔记", exact=True).click()
                expect(page.get_by_label("本页笔记")).to_have_value("公开课的本地学习笔记", timeout=90000)
                page.locator(".study-modes").get_by_role("button", name="双语", exact=True).click()
                expect(page.locator(".parallel-content")).to_be_visible(timeout=90000)
                assert any(path.endswith("/translation.json") for path in resources)
                check_ml_priorities(page, url, course)
                check_machine_reading(page, url, course)
            if slug == "compiler":
                page.goto(url + "#/compiler/study/compiler-03/guide/7/note/71")
                expect(page.locator("#note-71[open]")).to_contain_text("一轮分组为什么不够")
                expect(page.locator("#note-p71")).to_contain_text("给八个状态分组")
                page.locator(".web-deep").click()
                dialog.get_by_text("最小 DFA 的状态数验证").click()
                expect(page.locator(".studio-lesson h1")).to_contain_text("最小 DFA")
                page.locator(".study-modes").get_by_role("button", name="精讲", exact=True).click()
                expect(page.locator(".web-app .lesson h1")).to_contain_text("DFA 最小化")
                page.locator("#note-p71 summary").first.click()
                page.locator("#note-p71 .web-example-link").click()
                expect(page).to_have_url(url + "#/compiler/study/compiler-03/page/71")
                page.goto(url + "#/compiler/study/compiler-03/page/77")
                expect(page.locator(".original img").first).to_have_attribute("src", re.compile("^blob:"), timeout=90000)
                assert not any(path.endswith(("frames.pdf", "steps.json")) for path in resources)
                page.locator(".stage-ribbon .atlas-step-btn").click()
                expect(page.locator(".staged-tools b")).to_have_text("1 / 16", timeout=90000)
                page.locator(".staged-tools").get_by_role("button", name="下一步").click()
                expect(page.locator(".staged-tools b")).to_have_text("2 / 16")
                expect(page.locator(".staged-image img")).to_be_visible(timeout=90000)
                assert prefix + "docs/compiler-03/frames.pdf" in resources, resources
                page.keyboard.press("Escape")
                page.goto(url + "#/compiler/map/compiler-03/71")
                expect(page.get_by_role("button", name="查看补讲")).to_contain_text("251")
                expect(page.locator(".atlas-copy")).to_contain_text("一轮分组为什么不够")
                expect(page.locator(".atlas-copy")).to_contain_text("给八个状态分组")
                page.goto(url + "#/compiler/study/compiler-03/guide/7")
                page.locator(".web-deep").click()
                expect(page.locator(".web-resume")).to_contain_text("最小 DFA 的状态数验证")
                page.keyboard.press("Escape")
                check_compiler_papers(page, url)
                check_compiler_priorities(page, url)
            assert not any(path.endswith(".lens") for path in resources)
            print("Public course verified:", slug, course["decks"], "documents", flush=True)
            page.get_by_role("link", name="课程书架").click()
            expect(public).to_be_visible()
            with page.expect_download(timeout=120000) as download:
                card.get_by_role("link", name="下载 " + course["name"]).click()
            assert download.value.path().stat().st_size == item["size"]
            assert resources[-1] == prefix[:-1] + ".lens", resources[-1]
        assert not problems, problems
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:7415/LectureLens/")
    check(parser.parse_args().base)
