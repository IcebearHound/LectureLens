"""Test the default desktop launch in a real browser, without using the user's library."""

from argparse import ArgumentParser
from pathlib import Path
import re
import sys
from unittest.mock import patch
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from e2e import ROOT, isolated_app

ORIGIN = "https://icebearhound.github.io"
SITE = ORIGIN + "/LectureLens/"


def check(dist, output=None, live=False):
    with isolated_app(dist, seed=False) as (local, _, _), sync_playwright() as pw:
        from server import api
        import start

        port = str(urlsplit(local).port)
        with patch.object(sys, "argv", ["start.py", "--port", port]), patch("webbrowser.open") as visit:
            start.main()
            visit.assert_called_once_with(SITE + "?backend#local=" + port)
            sys.argv.append("--no-open")
            start.main()
            visit.assert_called_once()
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1366, "height": 920})
        page.set_default_timeout(14000)
        errors, seen, stalled = [], [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        mode = "ok"

        def button(name):
            return page.get_by_role("button", name=name, exact=True)

        def shot(name):
            if output:
                output.mkdir(exist_ok=True, parents=True)
                page.screenshot(path=output / (name + ".png"), animations="disabled")

        def intercept(route):
            req = route.request
            if req.url == "http://127.0.0.1:7314/probe" and mode == "ok":
                return route.abort()
            if mode == "missing" and req.url.startswith("http://127.0.0.1:") and req.url.endswith("/probe"):
                return route.abort()
            if mode == "launcher":
                if req.url == "http://127.0.0.1:7314/probe":
                    return route.fulfill(
                        json={"app": "LectureLens", "installed": True, "ready": False},
                        headers={"access-control-allow-origin": "*"},
                    )
                if req.url in ("http://127.0.0.1:7315/probe", "http://127.0.0.1:7316/probe"):
                    return route.abort()
                if req.url == "http://127.0.0.1:7314/?updates":
                    return route.fulfill(body="controller", content_type="text/html")
            if req.url == local + "/api/studio/connect":
                assert req.post_data_json["provider"] == "api"
                return route.fulfill(json={"models": [{"name": "test-only"}, {"name": "second"}]})
            if req.url.startswith(local + "/"):
                return route.continue_()
            assert req.url.startswith(SITE), req.url
            assert req.method == "GET" and "x-lecturelens-link" not in req.headers
            if req.resource_type == "fetch" and req.headers.get("origin") == local:
                assert not req.headers.get("referer")
                assert not req.headers.get("cookie")
            path = urlsplit(req.url).path.removeprefix("/LectureLens/") or "index.html"
            assert ".." not in path and "\\" not in path
            seen.append(path)
            if live and mode == "ok":
                return route.continue_()
            if mode == "blocked":
                return route.abort()
            if mode == "wait":
                stalled.append(route)
                return
            cors = {"access-control-allow-origin": "*"}
            if mode == "portal":
                return route.fulfill(body="<title>登录 Wi-Fi</title>", content_type="text/html", headers=cors)
            if mode == "broken" and path.endswith(".js"):
                return route.fulfill(status=404, headers=cors)
            if mode == "new" and path == "index.html":
                html = (dist / path).read_text(encoding="utf8")
                html = re.sub(r'content="[a-f0-9]{12}" data-build="\d+"',
                              'content="feed01234567" data-build="1000000"', html)
                return route.fulfill(body=html, content_type="text/html", headers=cors)
            return route.fulfill(path=dist / path, headers=cors)

        page.route("**/*", intercept)
        # Local services, deep links and offline launches must never loop.
        page.goto(local + "/?backend")
        panel = page.locator(".control-panel")
        expect(panel.get_by_role("button", name="导入资料")).to_be_visible()
        expect(panel.get_by_role("button", name="制作精讲")).to_be_hidden()
        expect(panel.locator(".control-tools")).to_be_hidden()
        panel.get_by_text("运行环境", exact=True).click()
        expect(panel.locator(".control-tools")).to_be_visible()
        panel.get_by_role("button", name="学习设置").click()
        expect(button("保存设置")).to_be_hidden()
        expect(button("模型 API")).to_be_hidden()
        button("AI 与模型连接").click()
        expect(button("本地查阅")).to_have_attribute("aria-pressed", "true")
        expect(page.get_by_label("接口地址", exact=True)).to_be_hidden()
        button("模型 API").click()
        page.get_by_label("模型名称", exact=True).fill("discard-me")
        button("取消").click()
        expect(button("AI 与模型连接")).to_be_focused()
        expect(button("AI 与模型连接")).to_contain_text("本地查阅")
        button("AI 与模型连接").click()
        button("模型 API").click()
        expect(page.get_by_label("模型名称", exact=True)).to_have_value("")
        button("填入本机 Ollama 地址").click()
        button("读取模型列表").click()
        page.get_by_label("可用模型", exact=True).select_option("test-only")
        expect(page.get_by_label("模型名称", exact=True)).to_be_hidden()
        button("手动填写").click()
        expect(page.get_by_label("模型名称", exact=True)).to_have_value("test-only")
        parameters = page.get_by_text("推理与生成参数", exact=True)
        parameters.click()
        temperature = page.get_by_label("温度（0–2）")
        temperature.fill("3")
        parameters.click()
        expect(temperature).to_be_hidden()
        button("保存设置").click()
        expect(temperature).to_be_focused()
        page.keyboard.press("Escape")
        page.get_by_label("深色", exact=True).check()
        expect(page.locator("html")).to_have_css("color-scheme", "dark")
        shot("local-theme")
        page.goto(local + "/?new=ppt&launch")
        expect(button("PPT 原稿模式")).to_have_attribute("aria-pressed", "true")
        expect(page.locator("html")).to_have_css("color-scheme", "dark")
        assert not seen
        page.add_init_script("""Object.defineProperty(navigator, 'onLine', {
            get: () => !location.search.includes('offline')
        })""")
        page.goto(local + "/?backend&launch&offline")
        expect(page.locator(".control-panel")).to_be_visible()
        assert not seen and "launch" not in page.url
        for mode in ("blocked", "portal", "broken", "wait"):
            seen.clear()
            page.goto(local + "/?backend&launch")
            if mode == "wait":
                button("直接打开本机版").click()
            expect(page.locator(".control-panel")).to_be_visible()
            if stalled:
                stalled.pop().abort()
            assert page.url.startswith(local + "/") and "launch" not in page.url
            assert seen[0] == "index.html"
            if mode == "broken":
                assert seen[1].endswith(".js")
        if not live:
            page.goto(local + "/?backend&launch")
            expect(page.locator(".control-panel")).to_be_visible(timeout=9000)
            stalled.pop().abort()
            assert page.url.startswith(local + "/") and "launch" not in page.url

        mode = "ok"
        seen.clear()
        page.goto(local + "/?backend&launch")
        expect(button("连接本机课程")).to_be_visible(timeout=30000)
        assert seen[0] == "index.html" and seen[1].endswith(".js")
        assert page.url.startswith(SITE) and port not in page.url and "backend" not in page.url
        assert api.app.state.links.count() == 0
        shot("from-desktop")
        button("连接本机课程").click()
        expect(button("连接本机服务")).to_be_enabled()
        page.locator(".pair-options summary").click()
        expect(page.get_by_label("本机端口")).to_have_value(port)
        expect(page.get_by_label("一次性连接码")).to_have_count(0)
        assert page.url.startswith(SITE)
        shot("pair")
        page.keyboard.press("Escape")
        page.keyboard.press("ArrowRight")
        page.wait_for_url(SITE + "#/01/2")
        button("设置").click()
        versions = page.get_by_role("region", name="版本与更新")
        expect(button("检查后端更新")).to_be_hidden()
        page.locator("summary").filter(has_text="版本与更新").press("Enter")
        expect(button("检查后端更新")).to_have_attribute("href", "./?backend=updates#local=" + port)
        button("检查更新").click()
        expect(versions).to_contain_text("已是最新版本")
        shot("up-to-date")
        mode = "blocked"
        button("检查更新").click()
        expect(versions).to_contain_text("暂时无法连接")
        mode = "new"
        button("检查更新").click()
        expect(button("刷新到新版")).to_be_visible()
        expect(versions).to_contain_text("feed01234567")
        page.set_viewport_size({"width": 360, "height": 800})
        assert versions.evaluate("el => el.scrollWidth <= el.clientWidth")
        shot("new-version")
        button("刷新到新版").click()
        expect(page.locator('meta[name="lecturelens-release"]')).to_have_attribute("content", "feed01234567")
        expect(page.locator(".lesson h1")).to_have_text("T 形图与三种语言")
        button("云同步").click()
        expect(page.get_by_role("dialog", name="账号与云同步")).to_be_visible()
        assert api.app.state.links.count() == 0
        page.context.grant_permissions(["local-network-access"], origin=ORIGIN)
        mode = "missing"
        page.goto(SITE + "?backend=updates#local=48218")
        expect(page.get_by_label("本机端口")).to_have_value("48218")
        page.get_by_label("本机端口").fill(port)
        expect(page.get_by_role("link", name="在手动版检查更新")).to_have_attribute("href", local + "/?backend=updates")
        shot("manual-port")
        mode = "launcher"
        page.goto(SITE + "index.html#/01/2")
        button("设置").click()
        page.locator("summary").filter(has_text="版本与更新").click()
        expect(button("检查后端更新")).to_have_attribute("href", "./?backend=updates")
        page.goto(SITE + "?backend=updates#local=7316")
        page.wait_for_url("http://127.0.0.1:7314/?updates")
        assert api.app.state.links.count() == 0
        assert not errors, errors
        browser.close()
        print("Launch: Pages first, offline/blocked/portal/missing bundle/cancel fallback, explicit pairing, update checks OK")


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--dist", type=Path, default=ROOT / "dist-pages")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    check(args.dist, args.output, args.live)
