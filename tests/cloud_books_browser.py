"""Pages -> isolated import -> encrypted private shelf -> second browser, without any real courses."""
from argparse import ArgumentParser
from pathlib import Path
import json
import secrets
import subprocess
from threading import Event
from unittest.mock import patch
from urllib.parse import urlsplit, unquote

from playwright.sync_api import sync_playwright, expect

from author_browser import add_course
from e2e import ROOT, isolated_app
from fixtures import teaching_pdf

SITE = "https://icebearhound.github.io/LectureLens/"
WORKER = "https://lecturelens-sync.campuslink-pairing.workers.dev"


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def check(dist, worker, output, live):
    with isolated_app(dist, seed=False) as (local, _, _), sync_playwright() as pw:
        from server import api, control

        add_course(teaching_pdf(), "存储系统.pdf")
        browser = pw.chromium.launch()
        desktop = browser.new_page(viewport={"width": 1366, "height": 900})
        other = browser.new_page(viewport={"width": 390, "height": 844})
        name, password = secrets.token_hex(8), secrets.token_hex(16)
        errors, uploads, numbers = [], [], []
        response = Event()

        def confirm(number):
            numbers.append(number)
            return response.wait(12)

        def intercept(route):
            req = route.request
            if req.url.startswith(local + "/"):
                assert req.frame.page == desktop and req.resource_type == "fetch"
                return route.continue_()
            if req.url == "http://127.0.0.1:7314/probe" and req.frame.page == desktop:
                return route.abort()
            assert "x-lecturelens-link" not in req.headers
            if req.url.startswith(WORKER + "/v2/"):
                if req.url.endswith("/books") and req.method in ("PUT", "POST"):
                    uploads.append(req.post_data_buffer)
                if worker != WORKER:
                    return route.fulfill(response=route.fetch(url=worker + urlsplit(req.url).path))
                return route.continue_()
            assert req.url.startswith(SITE), req.url
            if live:
                return route.continue_()
            path = unquote(urlsplit(req.url).path.removeprefix("/LectureLens/")) or "index.html"
            assert ".." not in path and "\\" not in path
            return route.fulfill(path=dist / path)

        def shot(page, label):
            if output:
                output.mkdir(parents=True, exist_ok=True)
                page.evaluate("document.fonts.ready")
                page.screenshot(path=output / (label + ".png"), animations="disabled")

        def login(page, register=False):
            if register:
                button(page, "注册账号").click()
                page.get_by_label("确认密码").fill(password)
            page.get_by_label("用户名", exact=True).fill(name)
            page.get_by_label("密码", exact=True).fill(password)
            button(page, "注册并登录" if register else "登录").click()
            expect(button(page, "退出登录")).to_be_visible(timeout=25000)
            page.keyboard.press("Escape")

        for page in (desktop, other):
            page.set_default_timeout(18000)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.route("**/*", intercept)
        desktop.context.grant_permissions(["local-network-access"], origin=control.PAGES)
        with patch.object(control, "PAIRING", "desktop"), patch.object(control, "confirm_desktop", confirm):
            desktop.goto(SITE + "?backend#local=" + str(urlsplit(local).port), timeout=60000)
            expect(button(desktop, "连接本机服务")).to_be_enabled()
            shot(desktop, "connect")
            assert not numbers
            button(desktop, "连接本机服务").click()
            expect(desktop.locator(".pair-challenge output")).to_be_visible()
            shot(desktop, "challenge")
            response.set()
            expect(desktop.locator(".control-hero")).to_contain_text("网页已授权")
            assert desktop.url.startswith(SITE) and api.app.state.links.count() == 1
            assert len(numbers) == 1 and len(numbers[0]) == 6
            expect(desktop.locator(".active-class").first).to_contain_text("并行体系结构")
            desktop.keyboard.press("Escape")
            expect(desktop.locator('img[src^="blob:"]').first).to_have_js_property("complete", True)
            button(desktop, "笔记").first.click()
            note = desktop.get_by_label("本页笔记")
            note.fill("从后端打开，带到手机")
            note.blur()
            button(desktop, "云同步").click()
            login(desktop, True)
        try:
            expect(button(desktop, "云同步")).to_have_attribute("data-status", "已同步", timeout=25000)
            button(desktop, "课程包").first.click()
            button(desktop, "同步到云书架").click()
            expect(button(desktop, "确认加密同步")).to_be_visible(timeout=30000)
            assert not uploads
            shot(desktop, "confirm")
            button(desktop, "确认加密同步").click()
            expect(desktop.locator(".lens-finished")).to_contain_text("已同步到", timeout=50000)
            assert len(uploads) >= 2 and all("并行体系结构".encode() not in u and b"%PDF" not in u for u in uploads)
            desktop.keyboard.press("Escape")

            other.goto(SITE + "?lens", timeout=60000)
            button(other, "账号与云同步").click()
            login(other)
            card = other.locator(".cloud-books .lens-reopen")
            expect(card).to_contain_text("并行体系结构")
            assert other.evaluate("document.body.scrollWidth <= innerWidth")
            shot(other, "cloud-mobile")
            card.click()
            expect(button(other, "云同步")).to_have_attribute("data-status", "已同步", timeout=30000)
            expect(other.locator('img[src^="blob:"]').first).to_have_js_property("complete", True)
            shot(other, "read-mobile")
            other.set_viewport_size({"width": 1280, "height": 920})
            button(other, "笔记").first.click()
            note2 = other.get_by_label("本页笔记")
            expect(note2).to_have_value("从后端打开，带到手机")
            with other.expect_response(lambda r: r.url.endswith("/v2/course") and r.request.method == "PUT"):
                note2.fill("另一台设备修改的笔记")
                note2.blur()
            button(desktop, "云同步").click()
            button(desktop, "立即同步").click()
            expect(note).to_have_value("另一台设备修改的笔记")
            desktop.keyboard.press("Escape")
            button(other, "云同步").click()
            button(other, "退出登录").click()
            expect(button(other, "账号与云同步")).to_be_visible()
            expect(card).to_have_count(0)
            button(other, "账号与云同步").click()
            login(other)
            button(other, "删除云端课程 并行体系结构").click()
            button(other, "确认删除课程文件").click()
            expect(card).to_have_count(0)
            expect(note).to_have_value("另一台设备修改的笔记")
            assert not errors, errors
            print("Direct connection, imported PDF, private shelf, second device and bidirectional notes OK")
        finally:
            browser.close()
            subprocess.run(["node", "--input-type=module", "-e", """
                import {authenticate, revoke} from './src/sync/account.ts'
                import {readFileSync} from 'node:fs'
                const [user, password, url] = JSON.parse(readFileSync(0,'utf8'))
                await revoke(await authenticate('login',user,password,url),password,url)
            """], input=json.dumps([name, password, worker]).encode(), cwd=ROOT, check=True)


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--dist", type=Path, default=ROOT / "dist-pages")
    parser.add_argument("--worker", default="http://127.0.0.1:8787")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--live", action="store_true", help="Load the deployed reader instead of local build assets")
    args = parser.parse_args()
    check(args.dist, args.worker, args.output, args.live)
