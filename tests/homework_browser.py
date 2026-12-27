"""Exercise the current approved public courses, including pre-index .lens files."""
import argparse
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def verify(base, output):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1366, "height": 900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        def shot(name):
            page.evaluate("document.fonts.ready")
            assert page.evaluate("document.body.scrollWidth <= innerWidth")
            if output:
                output.mkdir(exist_ok=True, parents=True)
                page.screenshot(path=output / (name + ".png"), animations="disabled")

        def button(name):
            return page.get_by_role("button", name=name, exact=True)

        page.goto(base + "#/01/2", wait_until="domcontentloaded")
        button("作业清单").click()
        slides = page.get_by_role("region", name="课件中的作业")
        uploads = page.get_by_role("region", name="单独上传的作业")
        expect(slides).to_contain_text("作业1-2", timeout=60000)
        expect(uploads).to_be_attached()
        shot("work-compiler")
        page.get_by_label("作业来源").select_option("homework")
        expect(slides).to_have_count(0)
        page.set_viewport_size({"width": 375, "height": 850})
        shot("work-upload")
        page.set_viewport_size({"width": 1366, "height": 900})
        uploads.get_by_role("button", name="看原题").first.click()
        expect(page.locator(".page-tasks")).to_be_visible()
        page.go_back()
        expect(uploads).to_be_visible()
        page.goto(base + "?lens=public-computer-graphics", wait_until="domcontentloaded")
        entry = page.locator(".homework-entry")
        expect(entry).to_be_visible(timeout=60000)
        shot("work-course")
        entry.click()
        expect(slides).to_contain_text("DDA")
        expect(slides).to_contain_text("Think about how to represent a cube")
        expect(uploads).to_have_count(0)
        shot("work-graphics")
        page.set_viewport_size({"width": 375, "height": 850})
        shot("work-phone")
        for text, number in (("是否适合任意斜率", 14), ("是否最优", 16), ("represent a cube", 66), ("Review the Graphical Pipeline", 66)):
            item = slides.locator(".assignment").filter(has_text=text)
            expect(item).to_contain_text(f"第 {number} 页")
            item.locator(".task-check").click()
            button("已完成").click()
            item.get_by_role("button", name="看原题").click()
            page.wait_for_url("**/page/" + str(number))
            expect(page.locator(".page-task").filter(has_text=text).locator(".task-check")).to_have_attribute("aria-pressed", "true")
            page.go_back()
            expect(item.locator(".task-check")).to_have_attribute("aria-pressed", "true")
        assert not errors, errors
        browser.close()
        print("Uploads, in-slide and final homework, mobile completion and source links passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:7415/LectureLens/")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    verify(args.base, args.output)
