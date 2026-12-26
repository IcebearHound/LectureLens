"""Exercise published packages from Pages, with no local service or uploaded files."""
import argparse
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CATALOG = json.loads((ROOT / "site/published-courses.json").read_bytes())


def check(base):
    origin = urlsplit(base)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1400, "height": 950}, service_workers="block")
        page.set_default_timeout(90000)
        problems = []
        page.on("pageerror", lambda error: problems.append(str(error)))

        def guard(route):
            request = route.request
            url = urlsplit(request.url)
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
            expect(page.locator(".reading img").first).to_have_attribute("src", re.compile("^blob:"), timeout=90000)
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
            print("Public course verified:", slug, course["decks"], "documents", flush=True)
            page.get_by_role("link", name="课程书架").click()
            expect(public).to_be_visible()
        assert not problems, problems
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:7415/LectureLens/")
    check(parser.parse_args().base)
