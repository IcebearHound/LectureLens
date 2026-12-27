"""Two clean readers, a disposable cloud record and no personal library.

Use --live to check the deployed Worker; by default route to wrangler dev.
"""
import argparse
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

from pages_browser import text_menu


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def verify(base, live, output):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        a = browser.new_page(viewport={"width": 1366, "height": 900})
        b = browser.new_page(viewport={"width": 390, "height": 844})
        errors, requests = [], []
        for page in (a, b):
            page.set_default_timeout(20000)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("request", lambda req: requests.append(req) if "/v1/course" in req.url else None)
            if not live:
                def local(route):
                    if not route.request.frame.page.evaluate("navigator.onLine"):
                        return route.abort()
                    res = route.fetch(url="http://127.0.0.1:8787/v1/course")
                    route.fulfill(response=res)

                page.route("**/v1/course", local)

        def shot(page, name):
            if output:
                output.mkdir(exist_ok=True, parents=True)
                page.evaluate("document.fonts.ready")
                page.wait_for_timeout(300)
                page.screenshot(path=output / (name + ".png"), animations="disabled")

        def synced(page):
            expect(button(page, "云同步")).to_have_attribute("data-status", "已同步", timeout=25000)

        def pull(page):
            button(page, "云同步").click()
            button(page, "立即同步").click()
            synced(page)
            page.keyboard.press("Escape")

        a.goto(base + "#/01/2", wait_until="domcontentloaded")
        b.goto(base + "?lens=public-compiler", wait_until="domcontentloaded")
        expect(button(b, "云同步")).to_be_visible(timeout=60000)
        heading = a.locator(".lesson h1")
        title = heading.inner_text()
        text_menu(a, heading).get_by_role("menuitem", name="写评论").click()
        a.get_by_label("个人评论").fill("第二讲 · 同步测试评论")
        button(a, "保存评论").click()
        text_menu(a, a.locator(".lesson .slide-summary")).get_by_role("menuitem", name="高亮", exact=True).click()
        button(a, "标记学完").click()
        button(a, "写笔记").click()
        a.get_by_label("本讲笔记").fill("这是设备 A 的笔记")
        button(a, "云同步").click()
        shot(a, "sync-start")
        assert not requests, "The default reader must not contact Cloudflare"
        button(a, "开启并创建同步码").click()
        synced(a)
        code = a.get_by_label("本课同步码").input_value()
        assert re.fullmatch("LL1-[A-Za-z0-9_-]{43}", code)
        assert a.get_by_label("本课同步码").get_attribute("type") == "password"
        a.keyboard.press("Escape")
        try:
            button(b, "云同步").click()
            button(b, "已有同步码").click()
            b.get_by_label("这门课的同步码").fill("wrong")
            button(b, "连接并合并").click()
            expect(b.locator(".cloud-error")).to_contain_text("完整同步码")
            b.get_by_label("这门课的同步码").fill(code)
            button(b, "连接并合并").click()
            synced(b)
            expect(b.locator(".cloud-resume")).to_contain_text(title)
            shot(b, "sync-mobile")
            b.locator(".cloud-resume").click()
            expect(b.locator(".lesson h1")).to_have_text(title)
            expect(button(b, "已学完")).to_be_visible()
            b.wait_for_function("CSS.highlights.get('lecture-comment')?.size && CSS.highlights.get('lecture-selection')?.size")
            button(b, "查看选文批注").click()
            b.locator(".selection-list button").filter(has_text="同步测试评论").click()
            b.get_by_label("个人评论").fill("来自设备 B 的修改")
            button(b, "保存评论").click()
            synced(b)
            pull(a)
            button(a, "查看选文批注").click()
            expect(a.locator(".selection-list")).to_contain_text("来自设备 B 的修改")
            a.locator(".selection-list button").filter(has_text="来自设备 B").click()
            button(a, "删除批注").click()
            synced(a)
            b.context.set_offline(True)
            button(b, "已学完").click()
            expect(button(b, "云同步")).to_have_attribute("data-status", "同步未完成", timeout=20000)
            b.context.set_offline(False)
            synced(b)
            b.reload(wait_until="domcontentloaded")
            expect(button(b, "标记学完")).to_be_visible(timeout=60000)
            button(b, "查看选文批注").click()
            expect(b.locator(".selection-list button")).to_have_count(1)
            expect(b.locator(".selection-list")).to_contain_text("取消高亮")
            b.keyboard.press("Escape")
            button(b, "写笔记").click()
            expect(b.get_by_label("本讲笔记")).to_have_value("这是设备 A 的笔记")
            b.keyboard.press("Escape")
            pull(a)
            expect(button(a, "标记学完")).to_be_visible()
            button(b, "云同步").click()
            button(b, "断开此设备").click()
            button(b, "确认断开").click()
            expect(button(b, "云同步")).to_have_attribute("data-status", "未开启")
            for req in requests:
                assert code not in req.url and code not in str(req.headers)
                assert "同步测试评论".encode() not in (req.post_data_buffer or b"")
            assert not errors, errors
        finally:
            a.keyboard.press("Escape")
            button(a, "云同步").click()
            button(a, "立即同步").click()
            synced(a)
            shot(a, "sync-connected")
            button(a, "删除云端记录").click()
            button(a, "确认删除云端记录").click()
            expect(button(a, "云同步")).to_have_attribute("data-status", "未开启", timeout=20000)
        a.keyboard.press("Escape")
        expect(a.get_by_label("本讲笔记")).to_have_value("这是设备 A 的笔记")
        browser.close()
        print("Public and package readers: pairing, resume, progress, annotations, offline retry and removal passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:7415/LectureLens/")
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    verify(args.base, args.live, args.output)
