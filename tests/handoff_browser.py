"""Browser hand-off and downloads, with an isolated manual installation."""
import argparse
import json
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

from e2e import ROOT, isolated_app
from pages_browser import text_menu
from studio_browser import Writer


def check(base, dist, output, live):
    catalog = json.loads((ROOT / "site/published-courses.json").read_bytes())
    with isolated_app(dist, seed=False, handler=Writer) as (local, endpoint, _), sync_playwright() as pw:
        from server import api, control

        source = urlsplit(base)
        api.app.state.links.origin = source.scheme + "://" + source.netloc
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1366, "height": 900})
        page.set_default_timeout(30000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("requestfailed", lambda req: print("network:", urlsplit(req.url).path, req.failure))
        page.context.route("http://127.0.0.1:7314/probe", lambda route: route.fulfill(json={"app": "unrelated"}))
        if not live:
            def assets(route):
                res = route.fetch(url=base + urlsplit(route.request.url).path.split("/LectureLens/")[1])
                route.fulfill(response=res, headers={**res.headers, "access-control-allow-origin": "*"})
            page.context.route("https://icebearhound.github.io/LectureLens/**", assets)
        else:
            page.context.grant_permissions(["local-network-access"], origin=api.app.state.links.origin)

        def button(name):
            return page.get_by_role("button", name=name, exact=True)

        def connect():
            api.app.state.links.next_prompt = 0
            with patch.object(control, "PAIRING", "desktop"), patch.object(control, "confirm_desktop", return_value=True):
                button("连接本机服务").click()
                expect(page.locator(".pair-form")).to_have_count(0)
                assert page.url.startswith(base)

        def shot(name):
            if output:
                output.mkdir(exist_ok=True, parents=True)
                page.evaluate("document.fonts.ready")
                page.screenshot(path=output / (name + ".png"), animations="disabled")

        page.goto(base + "#/01/2")
        page.evaluate("port=>localStorage.setItem('ll:manual-port',port)", str(urlsplit(local).port))
        button("设置").click()
        page.locator("summary").filter(has_text="版本与更新").click()
        with page.context.expect_page() as opened:
            button("检查后端更新").click()
        update = opened.value
        expect(update.locator(".backend-update")).to_contain_text("源码版")
        assert update.url.startswith(local + "/") and api.app.state.links.count() == 0
        update.close()
        expect(page.locator(".workspace-dialog")).to_be_visible()
        page.keyboard.press("Escape")
        button("新建课程").click()
        connect()
        expect(page.locator(".import-modal")).to_be_visible(timeout=25000)
        assert page.url.startswith(base)
        page.goto(base + "#/01/2")
        expect(page.locator(".lesson h1")).to_have_text("T 形图与三种语言")
        button("本机服务").click()
        connect()
        expect(page.locator(".control-panel")).to_be_visible(timeout=25000)
        assert page.url.startswith(base)
        assert api.app.state.links.count() == 2
        page.keyboard.press("Escape")
        page.get_by_role("link", name="课程书架", exact=True).click()
        cards = page.locator(".lens-published .lens-item")
        expect(cards).to_have_count(4)
        shot("shelf")
        page.set_viewport_size({"width": 360, "height": 840})
        shot("shelf-phone")
        assert page.evaluate("document.body.scrollWidth <= innerWidth")
        for item in catalog["courses"]:
            name = item["course"]["name"]
            link = page.get_by_role("link", name="下载 " + name, exact=True)
            path = catalog["release"] + "/" + item["slug"] + ".lens"
            expect(link).to_have_attribute("href", "./courses/" + path)
            if item["slug"] == "machine-learning":
                with page.expect_download(timeout=100000) as saved:
                    link.click()
                assert saved.value.suggested_filename == name + ".lens"
                assert saved.value.path().stat().st_size == item["size"]
        page.set_viewport_size({"width": 1366, "height": 900})
        page.goto(base + "#/01/2")
        button("AI 助教").click()
        connect()
        page.wait_for_url(base + "?lens=public-compiler&ai#/compiler/study/compiler-01/guide/2")
        expect(page.locator(".settings-modal")).to_be_visible(timeout=60000)
        button("模型 API").click()
        for label, value in [("接口地址", endpoint), ("模型名称", "test-only"), ("API 密钥", "temporary-key")]:
            page.get_by_label(label, exact=True).fill(value)
        button("保存设置").click()
        heading = page.locator(".lesson h1")
        expect(heading).to_have_text("T 形图与三种语言")
        page.get_by_label("输入问题").fill("解释这一讲")
        button("发送问题").click()
        expect(page.locator(".reply")).to_contain_text("模型返回的选文答复")
        shot("local-ai")
        text_menu(page, heading).get_by_role("menuitem", name="询问 AI").click()
        page.get_by_label("你想问什么？").fill("解释 T 形图")
        button("发送给 AI").click()
        expect(page.locator(".selection-answer")).to_have_text("模型返回的选文答复")
        assert heading.inner_text() in Writer.requests[-1]["messages"][-1]["content"]
        assert not errors, errors
        browser.close()
        print("Web hand-off, local public shelf, offline download, compiler assistant and selection OK")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:7415/LectureLens/")
    parser.add_argument("--dist", type=Path, default=ROOT / "dist-pages")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    check(args.base, args.dist, args.output, args.live)
