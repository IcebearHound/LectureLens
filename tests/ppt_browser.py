"""Check the original-first reader in an isolated library. Use --office for a real PPTX."""

from argparse import ArgumentParser
import base64
from io import BytesIO
from PIL import Image
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

from e2e import CHECKS, ROOT, Stub, isolated_app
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
    # The note may scroll into view on right-click; its menu must stay open.
    loc(".ppt-note .definition-text .markdown").click(button="right")
    page.get_by_role("menuitem", name="高亮", exact=True).click()
    click("查看释义 2")
    card = page.get_by_role("dialog", name="个人释义")
    expect(card).to_contain_text("一次连续使用处理器的时间额度")
    expect(card.get_by_role("button", name="查看释义批注")).to_be_visible()
    card.locator(".markdown").click(button="right")
    page.get_by_role("menuitem", name="取消高亮", exact=True).click()
    expect(loc(".definition-annotations")).to_have_count(0)
    click("编辑释义")
    click("删除批注")
    expect(loc(".ppt-pin")).to_have_count(1)
    page.set_viewport_size({"width": 375, "height": 812})
    page.screenshot(path=CHECKS / "ppt-phone.png")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert loc(".reading").evaluate("el => el.scrollWidth <= el.clientWidth")
    page.set_viewport_size({"width": 1440, "height": 920})


def copy_original(page, office):
    paper = page.locator(".image-inner")
    start = page.url
    for mode in ("ppt", "page"):
        page.goto(start.replace("/ppt/3", f"/{mode}/3"))
        expect(paper.locator("img")).to_be_visible(timeout=30000)
        page.wait_for_function("document.querySelector('.image-inner img')?.naturalWidth > 0")
        bounds = paper.bounding_box()

        def sweep(a, b, x, y):
            def at(u, v):
                return bounds["x"] + u * bounds["width"], bounds["y"] + v * bounds["height"]

            page.mouse.move(*at(a, b))
            page.mouse.down()
            page.mouse.move(*at(x, y), steps=8)
            expect(page.locator(".ppt-selection")).to_be_visible()
            page.mouse.up()
            expect(page.get_by_role("menuitem", name="复制文字", exact=True)).to_be_enabled()
            expect(page.locator(".definition-card")).to_have_count(0)
            return page.evaluate("String(window.getSelection())")

        if office:
            chosen = sweep(0.02, 0.02, 0.98, 0.95)
            assert len(chosen) > 4 and "\ufffd" not in chosen
        else:
            # Start over a clickable term, cross a line with no vertical movement.
            chosen = sweep(127 / 840, 159 / 480, 53 / 840, 159 / 480)
            assert chosen == "高速缓存", chosen
        page.keyboard.press("Control+c")
        assert page.evaluate("navigator.clipboard.readText()").replace("\r\n","\n") == chosen
        page.keyboard.press("Escape")
        if not office:
            paper.click(button="right", position={"x": bounds["width"]*215/840, "y": bounds["height"]*159/480})
            expect(page.get_by_role("menuitem", name="生成 AI 释义")).to_be_visible()
            page.get_by_role("menuitem", name="AI 讲解").click()
            expect(page.locator(".selection-dialog blockquote")).to_contain_text("缓存")
            page.keyboard.press("Escape")
            # First-line suffix + next-line prefix, not the narrow column between the two points.
            chosen = sweep(91 / 840, 159 / 480, 127 / 840, 213 / 480)
            assert chosen == "缓存（Cache）：存储最近访问的数据副本。\n什么是缓", chosen
            expect(paper.locator(".source-highlight")).to_have_count(2)
            page.keyboard.press("Control+c")
            assert page.evaluate("navigator.clipboard.readText()").replace("\r\n", "\n") == chosen
            page.screenshot(path=CHECKS / f"flow-{mode}.png")
            if mode == "ppt":
                page.get_by_role("menuitem", name="高亮", exact=True).click()
                expect(paper.locator('[data-ink="highlight"]')).to_have_count(2)
                page.get_by_role("button", name="撤销", exact=True).click()
                expect(paper.locator('[data-ink="highlight"]')).to_have_count(0)
            else:
                page.keyboard.press("Escape")
            # Explicit box selection retains the existing geometric crop.
            page.get_by_role("button", name="框选", exact=True).click()
            bounds = paper.bounding_box()
            block = sweep(91 / 840, 153 / 480, 127 / 840, 222 / 480)
            assert block == "缓存\n是缓", block
            page.keyboard.press("Escape")
            page.get_by_role("button", name="框选", exact=True).click()
            bounds = paper.bounding_box()
            chosen = sweep(0.04, 0.28, 0.7, 0.49)
            assert chosen == "高速缓存（Cache）：存储最近访问的数据副本。\n什么是缓存命中？", chosen
            page.screenshot(path=CHECKS / f"copy-{mode}.png")
            page.get_by_role("menuitem", name="复制文字", exact=True).click()
            expect(page.locator(".ppt-selection")).to_have_count(0)
            assert page.evaluate("navigator.clipboard.readText()").replace("\r\n","\n") == chosen
        assert not Stub.requests
    page.goto(start)
    expect(page.locator(".ppt-ink")).to_be_visible()


def png_size(page):
    return page.evaluate("""async () => {
        const [item] = await navigator.clipboard.read()
        const bitmap = await createImageBitmap(await item.getType("image/png"))
        return [bitmap.width, bitmap.height]
    }""")


def copy_thumbnail(page, office):
    # Read page 3, but copy page 2 without navigating. Check the pixels, not just the toast.
    start = page.url
    thumb = page.locator(".thumb").nth(1)
    menu = page.get_by_role("menu", name=re.compile("学习标记：第 2 页"))
    thumb.locator("img").click(button="right")
    expect(menu.get_by_role("menuitemradio", name="重点")).to_be_visible()
    slide = menu.get_by_role("menuitem", name="复制为 PPT 页")
    expect(slide).to_have_count(1 if office else 0)
    page.screenshot(path=CHECKS / "thumb-copy.png")
    menu.get_by_role("menuitem", name="复制整页图片").click()
    expect(page.get_by_text("已复制整页图片", exact=True)).to_be_visible()
    assert thumb.locator("img").evaluate("""async img => {
        const [item] = await navigator.clipboard.read()
        const clip = await createImageBitmap(await item.getType('image/png'))
        const file = await fetch(img.src.replace('.webp', '.png'))
        const original = await createImageBitmap(await file.blob())
        if (clip.width !== original.width || clip.height !== original.height || clip.width <= img.naturalWidth) return false
        const ctx = new OffscreenCanvas(clip.width, clip.height).getContext('2d')
        const pixels = source => {
            ctx.drawImage(source, 0, 0)
            return ctx.getImageData(0, 0, clip.width, clip.height).data
        }
        const a = pixels(clip), b = pixels(original)
        return a.every((n, i) => n === b[i])
    }""")
    if not office:
        # Clicking a different thumbnail changes the open page. The shortcut
        # must also work if focus is on a non-current thumbnail (keyboard).
        thumb.click()
        expect(page).to_have_url(re.compile("/ppt/2$"))
        expect(thumb).to_be_focused()
        page.evaluate("navigator.clipboard.writeText('before')")
        page.keyboard.press("Control+c")
        page.wait_for_function("async () => (await navigator.clipboard.read())[0].types.includes('image/png')")
        expect(thumb).to_be_focused()
        page.locator(".thumb").nth(2).click()
        expect(page).to_have_url(start)
        page.evaluate("navigator.clipboard.writeText('before')")
        thumb.press("Control+c")
        page.wait_for_function("async () => (await navigator.clipboard.read())[0].types.includes('image/png')")
        assert png_size(page) == thumb.locator("img").evaluate("""async img => {
            const full = await createImageBitmap(await (await fetch(img.src.replace('.webp','.png'))).blob())
            return [full.width,full.height]
        }""")
    if office:
        # Don't alter the OS clipboard in the automated suite.
        page.route("**/api/clipboard/slides/*", lambda route: route.fulfill(json={"copied": 2}))
        thumb.press("Shift+F10")
        with page.expect_request("**/api/clipboard/slides/*") as request:
            slide.click()
        assert request.value.url.endswith("/slides/2")
        assert start.split("/study/")[1].split("/")[0].encode() in request.value.post_data_buffer
        if page.evaluate("navigator.platform.startsWith('Win')"):
            thumb.click()
            expect(page).to_have_url(re.compile("/ppt/2$"))
            with page.expect_request("**/api/clipboard/slides/*") as shortcut:
                page.keyboard.press("Control+c")
            assert shortcut.value.url.endswith("/slides/2")
            page.locator(".thumb").nth(2).click()
            expect(page).to_have_url(start)
        page.unroute("**/api/clipboard/slides/*")
    assert page.url == start


def select_region(page, endpoint, office):
    paper = page.locator(".image-inner")
    menu = page.get_by_role("menu", name="PPT 选区")
    item = menu.get_by_role("menuitem")

    def click(name):
        page.get_by_role("button", name=name, exact=True).click()

    def drag():
        rect = paper.bounding_box()
        x, y = rect["x"], rect["y"]
        w, h = rect["width"], rect["height"]
        page.mouse.move(x + 0.48 * w, y + 0.43 * h)
        page.mouse.down()
        page.mouse.move(x + 0.05 * w, y + 0.27 * h, steps=10)
        page.mouse.up()
        expect(menu).to_be_visible()
        assert abs(page.locator(".ppt-selection").bounding_box()["width"] / w - 0.43) < 0.01

    drag()
    labels = [re.compile("^复制文字"), "生成 AI 释义", "AI 讲解", "高亮", "方框标记", "写评论", "讲解选区图片", "复制选区图片", "复制整页图片"]
    expect(item).to_have_text(labels + (["复制为 PPT 页"] if office else []))
    page.screenshot(path=CHECKS / "ppt-region.png")
    paper.click(button="right", position={"x": 100, "y": paper.bounding_box()["height"] * 0.35})
    assert (
        abs(page.locator(".ppt-selection").bounding_box()["width"] / paper.bounding_box()["width"] - 0.43)
        < 0.01
    )
    item.filter(has_text="复制选区图片").click()
    expect(page.get_by_text("已复制选区图片", exact=True)).to_be_visible()
    w, h = paper.locator("img").first.evaluate("el=>[el.naturalWidth,el.naturalHeight]")
    width, height = png_size(page)
    assert abs(width / w - 0.43) < 0.01 and abs(height / h - 0.16) < 0.01
    page.keyboard.press("Control+c")
    expect(page.get_by_text("已复制整页图片", exact=True)).to_be_visible()
    assert png_size(page) == [w, h]
    drag()
    item.filter(has_text="高亮").click()
    expect(page.locator('[data-ink="highlight"]')).to_have_count(1)
    click("撤销")
    expect(page.locator('[data-ink="highlight"]')).to_have_count(0)
    click("框选")
    drag()
    item.filter(has_text="高亮").focus()
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    expect(page.locator('[data-ink="box"]')).to_have_count(2)
    drag()
    item.filter(has_text="写评论").click()
    expect(page.locator(".selection-dialog .region-preview")).to_be_visible()
    page.get_by_label("个人评论").fill("这段文字需要复习")
    click("保存评论")
    page.reload()
    expect(page.locator(".pin-area")).to_have_count(1, timeout=30000)
    click("查看评论 2")
    expect(page.get_by_label("个人评论")).to_have_value("这段文字需要复习")
    page.keyboard.press("Escape")
    paper.click(button="right", position={"x": 44, "y": 26})
    expect(menu).to_be_visible()
    page.keyboard.press("Escape")
    expect(menu).to_have_count(0)
    drag()
    item.filter(has_text="AI 讲解").click()
    click("打开服务设置")
    click("模型 API")
    for label, value in [
        ("接口地址", endpoint),
        ("模型名称", "crop-test"),
        ("API 密钥", "ephemeral-fixture"),
    ]:
        page.get_by_label(label, exact=True).fill(value)
    click("保存设置")
    drag()
    item.filter(has_text="讲解选区图片").click()
    page.get_by_label("选区问题").fill("逐字解释选区")
    assert not Stub.requests
    click("发送选区给 AI 讲解")
    expect(page.locator(".selection-answer")).to_contain_text("本机模拟回答")
    messages = Stub.requests[-1]["messages"]
    assert len(messages) == 2
    text, png = messages[-1]["content"]
    assert "逐字解释选区" in text["text"] and "需要复习" not in text["text"]
    with Image.open(BytesIO(base64.b64decode(png["image_url"]["url"].split(",")[1]))) as image:
        w, h = paper.locator("img").first.evaluate("el=>[el.naturalWidth,el.naturalHeight]")
        assert abs(image.width / w - 0.43) < 0.01 and abs(image.height / h - 0.16) < 0.01
    click("保存释义")
    click("查看选区释义 3")
    expect(page.locator(".definition-card .region-preview")).to_be_visible()
    page.keyboard.press("Escape")
    click("查看释义 3")
    expect(page.locator(".definition-card")).to_contain_text("本机模拟回答")
    page.keyboard.press("Escape")
    drag()
    quote = page.evaluate("String(window.getSelection())").strip()
    item.filter(has_text="AI 讲解").click()
    expect(page.locator(".selection-dialog blockquote")).to_have_text(quote)
    expect(page.locator(".region-preview")).to_have_count(0)
    assert len(Stub.requests) == 1
    click("发送给 AI")
    expect(page.locator(".selection-answer")).to_contain_text("本机模拟回答")
    prompt = Stub.requests[-1]["messages"][-1]["content"]
    assert isinstance(prompt, str) and quote in prompt and "需要复习" not in prompt
    expect(page.locator(".selection-dialog")).to_contain_text("已加入本页 AI 助教对话")
    page.keyboard.press("Escape")
    drag()
    item.filter(has_text="生成 AI 释义").click()
    click("用 AI 生成释义")
    expect(page.get_by_label("个人释义草稿")).to_have_value(re.compile("本机模拟回答"))
    click("保存释义")
    click("查看释义 4")
    expect(page.locator(".definition-card")).to_contain_text("本机模拟回答")
    expect(page.locator(".region-preview")).to_have_count(0)
    page.keyboard.press("Escape")
    click("AI 助教")
    turns = page.locator(".chat-feed .turn")
    expect(turns).to_have_count(2)
    expect(turns.first.locator(".query")).to_contain_text("逐字解释选区")
    expect(turns.first.locator(".region-preview")).to_be_visible()
    expect(turns.last.locator(".query")).to_contain_text(quote)
    expect(turns.last.locator(".reply")).to_contain_text("本机模拟回答")
    assert len(Stub.requests) == 3  # One image, one text explanation and one separate draft.
    click("下一页")
    expect(turns).to_have_count(0)
    click("上一页")
    expect(turns).to_have_count(2)
    page.get_by_label("输入问题").fill("请接着举例")
    click("发送问题")
    expect(turns.nth(2).locator(".reply")).to_contain_text("本机模拟回答")
    history = Stub.requests[-1]["messages"][1:-1]
    assert [m["role"] for m in history] == ["user", "assistant"]
    assert quote in history[0]["content"] and "本机模拟回答" in history[1]["content"]
    assert "逐字解释选区" not in str(history) and "image_url" not in str(history)
    click("清空本页对话")
    expect(turns).to_have_count(0)
    click("术语解析")


def check_late_explanation(page):
    # A right-click on a definition uses a different editor from a slide crop.
    # Hold the response until the originating popup and page have unmounted.
    def click(name):
        page.get_by_role("button", name=name, exact=True).click()

    held = []
    page.route("**/api/course/*/ask", lambda route: held.append(route), times=1)
    page.locator(".ppt-note .definition-text .markdown").first.click(button="right")
    page.get_by_role("menuitem", name="AI 讲解", exact=True).click()
    page.get_by_label("你想问什么？").fill("这两个条件的区别")
    with page.expect_request("**/api/course/*/ask"):
        click("发送给 AI")
    page.keyboard.press("Escape")
    click("AI 助教")
    turns = page.locator(".chat-feed .turn")
    expect(turns).to_contain_text("助教正在思考")
    click("下一页")
    expect(turns).to_have_count(0)
    assert len(held) == 1
    held[0].continue_()
    click("上一页")
    expect(turns).to_have_count(1)
    expect(turns.locator(".query")).to_contain_text("这两个条件的区别")
    expect(turns.locator(".reply")).to_contain_text("本机模拟回答")
    click("术语解析")


def check_chat_paging(page):
    page.get_by_role("button", name="AI 助教", exact=True).click()
    field = page.get_by_label("输入问题")
    expect(field).to_be_focused()
    field.fill("翻页前的草稿")
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("PageDown")
    expect(page).to_have_url(re.compile("/ppt/1$"))
    page.locator(".thumb").first.click()
    for key, n in [("ArrowRight", 2), ("ArrowRight", 3), ("PageUp", 2), ("PageUp", 1)]:
        page.keyboard.press(key)
        expect(page).to_have_url(re.compile(f"/ppt/{n}$"))
        expect(field).not_to_be_focused()
    # Repeated keydowns before keyup are how the browser reports a held key.
    page.keyboard.down("PageDown")
    expect(page).to_have_url(re.compile("/ppt/2$"))
    page.keyboard.down("PageDown")
    page.keyboard.up("PageDown")
    expect(page).to_have_url(re.compile("/ppt/3$"))
    page.get_by_role("button", name="术语解析", exact=True).click()


def run(page, base, office, endpoint):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(base + "/?new=ppt")
    expect(page.get_by_role("button", name="PPT 原稿模式")).to_have_attribute("aria-pressed", "true")
    data = (ROOT / "public/compiler-originals/题型.pptx").read_bytes() if office else teaching_pdf()
    page.locator(".dropzone input").first.set_input_files(
        dict(
            name="课堂讨论.pptx" if office else "课堂讨论.pdf",
            mimeType="application/octet-stream",
            buffer=data,
        )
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
    check_chat_paging(page)
    copy_thumbnail(page, office)
    copy_original(page, office)
    annotate(page)
    select_region(page, endpoint, office)
    check_late_explanation(page)
    page.get_by_role("button", name="复制", exact=True).click()
    page.get_by_role("menuitem", name="复制整页图片").click()
    expect(page.get_by_text("已复制整页图片", exact=True)).to_be_visible()
    page.get_by_role("button", name="收藏与笔记", exact=True).click()
    with page.expect_download() as exported:
        page.get_by_role("button", name="导出 Markdown").click()
    assert "改后：要区分两个条件" in exported.value.path().read_text(encoding="utf-8")
    page.goto(base + "/?new=ppt")
    expect(page.locator("dialog.import-modal")).to_be_visible()
    page.keyboard.press("Control+v")
    expect(page.locator(".import-modal")).to_contain_text("粘贴图片-")
    page.get_by_role("button", name="导入 1 份资料").click()
    page.get_by_role("button", name="打开 PPT").click(timeout=90000)
    expect(page.locator(".thumb")).to_have_count(1)
    expect(page.locator(".image-inner img")).to_be_visible()
    page.wait_for_load_state("networkidle", timeout=45000)
    assert not errors, errors


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--dist", type=Path, default=ROOT / "dist")
    parser.add_argument("--office", action="store_true")
    args = parser.parse_args()
    with isolated_app(args.dist, seed=False) as (origin, endpoint, _), sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1440, "height": 920}, permissions=["clipboard-read", "clipboard-write"])
        try:
            run(page, origin, args.office, endpoint)
        except Exception:
            page.screenshot(path=CHECKS / "ppt-error.png")
            raise
        finally:
            browser.close()
        print("Original import, exact source, drawing, pins, page isolation and resume OK")
