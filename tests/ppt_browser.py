"""Check the original-first reader in an isolated library. Use --office for a real PPTX."""

from argparse import ArgumentParser
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

from e2e import CHECKS, ROOT, isolated_app
from fixtures import teaching_pdf


def annotate(page):
    loc = page.locator
    layer = loc(".ppt-ink")

    def click(name):
        page.get_by_role("button", name=name, exact=True).click()

    def draw(name, x, y, dx=0, dy=0):
        click(name)
        box = layer.bounding_box()
        left, top = box["x"] + x * box["width"], box["y"] + y * box["height"]
        page.mouse.move(left, top)
        page.mouse.down()
        page.mouse.move(left + dx * box["width"], top + dy * box["height"], steps=10)
        page.mouse.up()

    expect(layer).to_be_visible(timeout=30000)
    expect(loc(".stage-ribbon, .source-trail, .checkpoint, .studio-lesson")).to_have_count(0)
    draw("画笔", 0.1, 0.25, 0.25, 0.03)
    draw("荧光笔", 0.1, 0.34, 0.33, 0)
    assert layer.locator('[data-ink="highlight"] rect').bounding_box()["height"] > 0
    draw("方框", 0.45, 0.55, -0.4, -0.14)
    expect(layer.locator("g")).to_have_count(3)
    click("撤销")
    expect(layer.locator("g")).to_have_count(2)
    click("重做")
    expect(layer.locator("g")).to_have_count(3)
    draw("评论", 0.64, 0.32)
    page.get_by_label("个人评论").fill("下课再问这个条件")
    click("保存评论")
    draw("释义", 0.35, 0.55)
    page.get_by_label("术语或原文").fill("时间片")
    page.get_by_label("个人释义草稿").fill("一次连续使用处理器的时间额度")
    click("保存释义")
    expect(loc(".ppt-pin")).to_have_count(2)
    click("查看评论 1")
    page.get_by_label("个人评论").fill("改后：要区分两个条件")
    click("保存评论")
    click("隐藏批注")
    expect(layer).to_have_count(0)
    click("显示批注")
    click("放大")
    expect(loc(".scale")).to_have_text("125%")
    pin = loc(".ppt-pin").first
    fraction = pin.evaluate("""el => {
        const r = el.getBoundingClientRect(), slide = el.parentNode.getBoundingClientRect()
        return (r.x + r.width/2 - slide.x) / slide.width
    }""")
    assert abs(fraction - 0.64) < 0.01
    click("缩小")
    page.screenshot(path=CHECKS / "ppt-desktop.png")
    page.keyboard.press("ArrowRight")
    expect(layer).to_be_visible(timeout=30000)
    expect(loc(".ppt-pin, [data-ink]")).to_have_count(0)
    click("已标记 1")
    expect(loc(".thumb")).to_have_count(1)
    loc(".thumb").first.click()
    expect(loc(".ppt-pin")).to_have_count(2)
    page.reload()
    expect(loc(".ppt-note").first).to_contain_text("改后：要区分两个条件", timeout=30000)
    expect(layer.locator("g")).to_have_count(3)
    click("橡皮擦")
    layer.locator('[data-ink="highlight"] rect').click()
    expect(layer.locator("g")).to_have_count(2)
    page.keyboard.press("Escape")
    expect(layer).to_have_attribute("data-tool", "pointer")
    click("查看释义 2")
    click("删除批注")
    expect(loc(".ppt-pin")).to_have_count(1)
    page.set_viewport_size({"width": 375, "height": 812})
    page.screenshot(path=CHECKS / "ppt-phone.png")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert loc(".reading").evaluate("el => el.scrollWidth <= el.clientWidth")
    page.set_viewport_size({"width": 1440, "height": 920})


def run(page, base, office):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(base + "/?new=ppt")
    expect(page.get_by_role("button", name="PPT 原稿模式")).to_have_attribute("aria-pressed", "true")
    data = (ROOT / "public/compiler-originals/题型.pptx").read_bytes() if office else teaching_pdf()
    page.locator(".dropzone input").first.set_input_files(
        dict(name="课堂讨论.pptx" if office else "课堂讨论.pdf", mimeType="application/octet-stream", buffer=data)
    )
    expect(page.locator(".import-enhance")).to_have_count(0)
    page.screenshot(path=CHECKS / "ppt-import.png")
    page.get_by_role("button", name="导入 1 份资料").click()
    page.get_by_role("button", name="打开 PPT").click(timeout=90000)
    expect(page).to_have_url(re.compile("/ppt/1$"))
    expect(page.locator(".thumb")).to_have_count(4 if office else 6)
    with page.expect_download() as download:
        page.locator(".source-download").click()
    assert download.value.path().read_bytes() == data
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowRight")
    expect(page).to_have_url(re.compile("/ppt/3$"))
    annotate(page)
    page.get_by_role("button", name="收藏与笔记", exact=True).click()
    with page.expect_download() as exported:
        page.get_by_role("button", name="导出 Markdown").click()
    assert "改后：要区分两个条件" in exported.value.path().read_text(encoding="utf-8")
    assert not errors, errors


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--dist", type=Path, default=ROOT / "dist")
    parser.add_argument("--office", action="store_true")
    args = parser.parse_args()
    with isolated_app(args.dist, seed=False) as (origin, _, _), sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1440, "height": 920})
        try:
            run(page, origin, args.office)
        except Exception:
            page.screenshot(path=CHECKS / "ppt-error.png")
            raise
        finally:
            browser.close()
        print("Original import, exact source, drawing, pins, page isolation and resume OK")
