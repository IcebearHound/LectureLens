"""Run after npm run build. Intercept both loopback origins; never install or fetch a model."""

from argparse import ArgumentParser
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PANEL = "http://127.0.0.1:47314"
SITE = "http://127.0.0.1:47316"
WEB = "https://icebearhound.github.io/LectureLens/"


def verify(build, output=None):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1100, "height": 850}, service_workers="block")
        page.context.grant_permissions(["local-network-access"], origin="https://icebearhound.github.io")
        page.set_default_timeout(6000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        state = dict(site=SITE, installed=False, running=False, drives=[], operation="", home="")
        actions = []
        control = []
        model = dict(id="hy-mt3-1.8b", label="Hy-MT3-1.8B", bytes=100000000, done=0, state="missing")

        def respond(route):
            request = route.request
            url = urlsplit(request.url)
            path = url.path
            if url.port == 47314:
                if path == "/control":
                    action = request.post_data_json["action"]
                    control.append(action)
                    if action == "install":
                        state.update(operation="install", home="D:/LectureLens", percent=24, label="下载基础组件", error="")
                    elif action == "check":
                        state.update(available="bbcafe000002", size=12345678, summary="测试更新")
                    elif action == "start":
                        state.update(running=True)
                    else:
                        raise AssertionError(action)
                if path in ("/control", "/state"):
                    return route.fulfill(json=state)
                if path in ("/new", "/open"):
                    return route.fulfill(path=ROOT / "launcher/panel.html")
                if path == "/mark.svg":
                    return route.fulfill(path=ROOT / "public/mark.svg")
                return route.fulfill(path=ROOT / "launcher" / (path[1:] or "panel.html"))
            if url.port == 7314:
                return route.abort()
            if request.url.startswith(WEB):
                return route.fulfill(path=build / (path.removeprefix("/LectureLens/") or "index.html"))
            assert url.port == 47316 and request.resource_type == "fetch"
            if path == "/probe":
                return route.fulfill(json=dict(app="LectureLens", reader=True, pairing="desktop"))
            if path == "/api/control/join":
                assert len(request.post_data_json["confirm"]) == 6
                return route.fulfill(json={"token": "test-only"})
            if path == "/api/library":
                return route.fulfill(json=dict(groups=[dict(id="default", name="默认")], courses=[], jobs=[]))
            if path == "/api/studio/offline-models":
                if request.method == "POST":
                    action = request.post_data_json
                    actions.append(action)
                    model.update(state="downloading" if action["action"] == "download" else "missing", done=32000000)
                return route.fulfill(json=[model, dict(model, id="quickmt", label="QuickMT", state="missing")])
            errors.append(path)
            route.abort()

        def join():
            page.get_by_role("button", name="连接本机服务").click(timeout=12000)
            assert page.url.startswith(WEB)

        def shot(name):
            if output:
                output.mkdir(exist_ok=True, parents=True)
                page.screenshot(path=output / (name + ".png"), full_page=True)

        page.route("**/*", respond)
        page.goto(PANEL)
        page.click("#local")
        page.check("input[value=api]")
        page.select_option("#effort", "medium")
        page.click("#continue")
        expect(page.locator("#third")).to_have_attribute("aria-current", "step")
        expect(page.locator("progress")).to_have_js_property("value", 24)
        page.select_option("#engine", model["id"])
        page.check("#models")
        state.update(percent=57)
        expect(page.locator("progress")).to_have_js_property("value", 57)
        expect(page.locator("#translation")).to_be_visible()
        shot("translation")
        page.click("#finish")
        expect(page.locator("#pending")).to_be_visible()
        state.update(percent=78)
        expect(page.locator("#percent")).to_have_text("78%")
        shot("pending")
        page.click("#cancel")
        page.click("#previous")
        expect(page.locator("input[value=api]")).to_be_checked()
        page.click("#continue")
        expect(page.locator("#engine")).to_have_value(model["id"])
        page.click("#finish")
        state.update(installed=True, running=True, operation="")
        join()
        expect(page.get_by_role("dialog", name="确认 AI 连接")).to_be_visible()
        expect(page.locator(".generation-extra summary")).to_contain_text("中推理")
        page.locator(".generation-extra summary").click()
        expect(page.get_by_label("推理等级", exact=True)).to_have_value("medium")
        expect(page.locator(".setup-steps")).to_have_count(0)
        page.get_by_label("接口地址", exact=True).fill("http://127.0.0.1:11434/v1")
        page.get_by_label("模型名称", exact=True).fill("local")
        page.get_by_text("设为默认并继续").click()
        expect(page.locator(".studio-offline select")).to_have_value(model["id"])
        assert not actions and "setup" not in page.url
        page.get_by_role("button", name="下载模型", exact=True).click()
        expect(page.get_by_label("模型下载进度")).to_have_js_property("value", 32000000)
        shot("models")
        page.select_option(".studio-offline select", "quickmt")
        page.get_by_text("取消下载").click()
        expect(page.get_by_label("模型下载进度")).to_have_count(0)
        assert actions == [dict(action=a, engine=model["id"]) for a in ("download", "cancel")]
        page.select_option(".studio-offline select", model["id"])
        page.get_by_role("button", name="下载模型", exact=True).click()
        expect(page.get_by_label("模型下载进度")).to_be_visible()
        page.locator(".setup-window footer button").click()
        expect(page.locator(".import-modal progress")).to_have_js_property("value", 32000000)
        model.update(state="downloaded", done=model["bytes"], ready=True)
        expect(page.locator(".import-modal progress")).to_have_count(0)
        expect(page.get_by_role("dialog", name="导入资料")).to_be_visible()

        # An install failure clears auto-continue. A retry can finish before the user does.
        state.update(installed=False, running=False, operation="install")
        page.set_viewport_size({"width": 375, "height": 750})
        page.goto(PANEL)
        page.click("#skip")
        shot("phone")
        page.click("#later")
        expect(page.locator("#pending")).to_be_visible()
        state.update(operation="", error="网络连接失败")
        expect(page.locator("#reuse")).to_be_visible()
        expect(page.locator("#pending")).to_be_hidden()
        page.click("#reuse")
        page.click("#skip")
        state.update(installed=True, running=True, operation="")
        expect(page.locator("#progress")).to_be_hidden()
        page.click("#later")
        join()
        expect(page.get_by_role("dialog", name="导入资料")).to_be_visible()

        # A preference by itself must not start a download or repeat the wizard.
        count = len(actions)
        state.update(installed=False, running=False, operation="install", percent=0)
        page.goto(PANEL)
        page.click("#skip")
        expect(page.locator("progress")).to_have_js_property("position", -1)
        page.select_option("#engine", "hy-mt3-7b")
        page.click("#finish")
        state.update(operation="", installed=True, running=True)
        join()
        expect(page.get_by_role("dialog", name="导入资料")).to_be_visible()
        assert page.evaluate("localStorage.getItem('ll:cpu-engine')") == "hy-mt3-7b"
        assert page.evaluate("localStorage.getItem('ll:translation')") is None
        assert len(actions) == count

        state.update(installed=False, running=False, operation="install")
        page.goto(PANEL)
        page.check("input[value=api]")
        page.click("#continue")
        page.check("input[value=ai]")
        page.click("#finish")
        state.update(operation="", installed=True, running=True)
        join()
        expect(page.get_by_role("dialog", name="确认 AI 连接")).to_be_visible()
        page.get_by_label("接口地址", exact=True).fill("http://127.0.0.1:11434/v1")
        page.get_by_label("模型名称", exact=True).fill("local")
        page.get_by_text("设为默认并继续").click()
        expect(page.get_by_role("dialog", name="导入资料")).to_be_visible()
        assert page.evaluate("localStorage.getItem('ll:translation')") is None
        page.goto(PANEL + "/new?new=ppt")
        join()
        expect(page.get_by_role("button", name="PPT 原稿模式")).to_have_attribute("aria-pressed", "true")

        state.update(automatic=False, version="aabbcc000001", idle=15, home="D:/LectureLens")
        control.clear()
        page.goto(PANEL + "/")
        expect(page.locator("#version")).to_contain_text(state["version"])
        page.get_by_role("button", name="检查更新").click()
        expect(page.locator("#offer")).to_contain_text("bbcafe000002")
        assert control == ["check"]
        shot("updates-phone")
        assert page.evaluate("document.body.scrollWidth <= innerWidth")
        state.update(available="")
        page.set_viewport_size({"width": 1200, "height": 970})
        page.goto(PANEL + "/?updates")
        expect(page.locator("#offer")).to_contain_text("bbcafe000002")
        assert control == ["check", "check"]
        shot("updates")
        page.click("#direct")
        page.wait_for_url(WEB + "?new")
        page.goto(PANEL + "/open")
        page.wait_for_url(WEB + "?backend")
        state.update(running=False)
        page.goto(PANEL + "/")
        page.click("#power")
        page.wait_for_url(WEB + "?backend")
        assert control == ["check", "check", "start"]
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--build", type=Path, default=ROOT / "dist")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    verify(args.build, args.output)
