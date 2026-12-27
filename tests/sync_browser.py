"""Two clean readers, a disposable cloud record and no personal library.

Use --live to check the deployed Worker; by default route to wrangler dev.
"""
import argparse
from pathlib import Path
import json
import secrets
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from pages_browser import text_menu
from e2e import ROOT, isolated_app


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def verify(base, live, output, dist):
    with sync_playwright() as pw, isolated_app(dist, seed=False) as (backend, _, _):
        browser = pw.chromium.launch()
        a = browser.new_page(viewport={"width": 1366, "height": 900})
        b = browser.new_page(viewport={"width": 390, "height": 844})
        errors, requests = [], []
        for page in (a, b):
            page.set_default_timeout(20000)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("request", lambda req: requests.append(req) if "/v2/" in req.url else None)
            if not live:
                def local(route):
                    if not route.request.frame.page.evaluate("navigator.onLine"):
                        return route.abort()
                    res = route.fetch(url="http://127.0.0.1:8787" + urlsplit(route.request.url).path)
                    route.fulfill(response=res)

                page.route("**/v2/*", local)
        if not live:
            def assets(route):
                res = route.fetch(url=base + urlsplit(route.request.url).path.split("/LectureLens/")[1])
                route.fulfill(response=res, headers={**res.headers, "access-control-allow-origin": "*"})
            b.route("https://icebearhound.github.io/LectureLens/courses/**", assets)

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
        b.goto(backend + "/?lens=public-compiler", wait_until="domcontentloaded")
        expect(button(b, "云同步")).to_be_visible(timeout=60000)
        heading = a.locator(".lesson h1")
        title = heading.inner_text()
        text_menu(a, heading).get_by_role("menuitem", name="写评论").click()
        a.get_by_label("个人评论").fill("第二讲 · 同步测试评论")
        button(a, "保存评论").click()
        text_menu(a, heading).get_by_role("menuitem", name="生成释义").click()
        a.get_by_label("个人释义草稿").fill("手动标注的解释")
        button(a, "保存释义").click()
        a.wait_for_function("CSS.highlights.get('lecture-definition')?.size === 1")
        text_menu(a, a.locator(".lesson .slide-summary")).get_by_role("menuitem", name="高亮", exact=True).click()
        button(a, "标记学完").click()
        button(a, "写笔记").click()
        a.get_by_label("本讲笔记").fill("这是设备 A 的笔记")
        button(a, "云同步").click()
        shot(a, "sync-start")
        assert not requests, "The default reader must not contact Cloudflare"
        name = secrets.token_hex(8)
        password = secrets.token_hex(16)
        button(a, "注册账号").click()
        a.get_by_label("用户名", exact=True).fill(name)
        a.get_by_label("密码", exact=True).fill(password)
        a.get_by_label("确认密码").fill(password)
        button(a, "注册并登录").click()
        expect(button(a, "退出登录")).to_be_visible()
        try:
            synced(a)
            a.keyboard.press("Escape")
            button(b, "云同步").click()
            b.get_by_label("用户名").fill(name)
            b.get_by_label("密码", exact=True).fill(password + "wrong")
            button(b, "登录").click()
            expect(b.locator(".cloud-error")).to_contain_text("不正确")
            b.get_by_label("密码", exact=True).fill(password)
            button(b, "登录").click()
            synced(b)
            expect(b.locator(".cloud-resume")).to_contain_text(title)
            shot(b, "sync-mobile")
            b.locator(".cloud-resume").click()
            expect(b.locator(".lesson h1")).to_have_text(title)
            expect(button(b, "已学完")).to_be_visible()
            b.wait_for_function("['comment','selection','definition'].every(k => CSS.highlights.get('lecture-'+k)?.size)")
            shot(b, "sync-annotations")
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
            synced(b)
            b.wait_for_function("CSS.highlights.get('lecture-definition')?.size === 1")
            button(b, "查看选文批注").click()
            expect(b.locator(".selection-list button")).to_have_count(2)
            expect(b.locator(".selection-list")).to_contain_text("取消高亮")
            b.keyboard.press("Escape")
            button(b, "写笔记").click()
            expect(b.get_by_label("本讲笔记")).to_have_value("这是设备 A 的笔记")
            b.keyboard.press("Escape")
            pull(a)
            expect(button(a, "标记学完")).to_be_visible()
            button(b, "云同步").click()
            button(b, "退出登录").click()
            expect(button(b, "云同步")).to_have_attribute("data-status", "未登录")
            for req in requests:
                assert password not in req.url and password.encode() not in (req.post_data_buffer or b"")
                assert "同步测试评论".encode() not in (req.post_data_buffer or b"")
            assert not errors, errors
            a.keyboard.press("Escape")
            button(a, "云同步").click()
            button(a, "立即同步").click()
            synced(a)
            shot(a, "sync-connected")
            button(a, "删除云端记录").click()
            button(a, "确认删除云端记录").click()
            expect(button(a, "云同步")).to_have_attribute("data-status", "已暂停", timeout=20000)
        finally:
            subprocess.run(["node", "--input-type=module", "-e", """
                import { authenticate, revoke, endpoint } from './src/sync/account.ts'
                import {readFileSync} from 'node:fs'
                const [name, pass, live] = JSON.parse(readFileSync(0,'utf8'))
                const url = live ? endpoint : 'http://127.0.0.1:8787'
                await revoke(await authenticate('login',name,pass,url),pass,url)
            """], input=json.dumps([name, password, live]).encode(), cwd=ROOT, check=True)
        a.keyboard.press("Escape")
        expect(a.get_by_label("本讲笔记")).to_have_value("这是设备 A 的笔记")
        browser.close()
        print("Web to local: login, resume, progress, annotations, offline retry, logout and removal passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:7415/LectureLens/")
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--dist", type=Path, default=ROOT / "dist-pages")
    args = parser.parse_args()
    verify(args.base, args.live, args.output, args.dist)
