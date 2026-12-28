"""Full MCP authoring -> review -> immutable export -> disconnected reader.
Only a synthetic PDF and an isolated local server are used.
"""

from argparse import ArgumentParser
from io import BytesIO
import json
from pathlib import Path
import subprocess
from urllib.parse import urlsplit
from urllib.request import urlopen
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from e2e import ROOT, isolated_app
from fixtures import studio_story, teaching_pdf


def add_course(data, filename):
    from server import api, store, importer

    cid = api.manage("course", dict(name="并行体系结构", gid="default"))["id"]
    did = importer.ingest(cid, filename, BytesIO(data))
    with store.database() as db:
        job = dict(db.execute("SELECT * FROM jobs WHERE id=?", (did,)).fetchone())
    importer.process(job)
    importer.publish_ready()
    return cid, did


def author(server, script, cid, did):
    payload = dict(
        port=urlsplit(server).port, course=cid, deck=did, lesson=studio_story(), script=str(script)
    )
    res = subprocess.run(
        ["node", str(ROOT / "tests/author.mjs")],
        input=json.dumps(payload),
        text=True,
        capture_output=True,
        encoding="utf-8",
        timeout=150,
        cwd=ROOT,
    )
    assert res.returncode == 0, res.stderr
    data = json.loads(res.stdout)
    assert data["download"].startswith(server + "/api/")
    assert data["preview"].startswith(server + "/?draft=")
    with urlopen(data["download"], timeout=30) as f:
        file = f.read()
    with ZipFile(BytesIO(file)) as z:
        info = json.loads(z.read("manifest.json"))
        assert info["personal"] is False and info["counts"]["lessons"] == 1
        lesson = json.loads(z.read("book.json"))["decks"][0]["lessons"][0]
        assert lesson["id"] == data["draft"]
        assert lesson["experiments"][0]["equation"] == "t=h a+(1-h)b"
    return data, file


def button(p, name):
    return p.get_by_role("button", name=name, exact=True)


def capture(p, screens, name):
    if screens:
        screens.mkdir(exist_ok=True, parents=True)
        p.evaluate("document.fonts.ready")
        p.screenshot(path=screens / (name + ".png"), animations="disabled")


def pair(p, server, web, screens):
    # Use only an isolated, synthetic course. The published UI must work
    # with the actual default allowlist, not a test-specific override.
    from server import api

    links = api.app.state.links
    src = urlsplit(web)
    if src.hostname == "127.0.0.1":
        links.origin = src.scheme + "://" + src.netloc
    else:
        assert web == links.origin + "/LectureLens/"
        p.context.grant_permissions(["local-network-access"], origin=links.origin)
    p.goto(server + "/?backend")
    p.locator(".control-body").wait_for()
    capture(p, screens, "service")
    button(p, "网页连接").click()
    button(p, "生成连接码").click()
    code = p.locator('output[aria-label="本机连接码"]').inner_text()
    p.goto(web + "?backend=pair", timeout=60000)
    p.get_by_label("本机端口").fill(str(urlsplit(server).port))
    p.get_by_label("一次性连接码").fill(code)
    button(p, "连接本机服务").click()
    p.locator(".control-hero").wait_for()
    assert links.count() == 1
    button(p, "关闭").first.click()
    pic = p.locator("img[src^='blob:']").first
    expect(pic).to_have_js_property("complete", True)
    assert pic.evaluate("img=>img.naturalWidth") > 0
    button(p, "课程包").first.click()
    button(p, "导出 .lens 课程包").click()
    with p.expect_download(timeout=30000) as dl:
        button(p, "下载课程包").click()
    assert dl.value.suggested_filename.endswith(".lens")
    assert dl.value.failure() is None
    p.keyboard.press("Escape")
    p.set_viewport_size({"width": 365, "height": 820})
    button(p, "本机服务面板").click()
    capture(p, screens, "controller-mobile")
    button(p, "网页连接").click()
    button(p, "断开并返回公开课").click()
    p.locator(".web-app").wait_for()
    assert links.count() == 0
    p.set_viewport_size({"width": 1400, "height": 940})


def play(p, screens, prefix):
    stage = p.locator(".lesson-stage").last
    expect(stage.locator(".lab-state")).to_have_text("缓冲区为空")
    button(stage, "读取 A").click()
    expect(stage.locator(".lab-state")).to_have_text("未命中")
    button(stage, "再次读 A").click()
    expect(stage.locator(".lab-state")).to_have_text("命中")
    button(stage, "撤回一步").click()
    expect(stage.locator(".lab-state")).to_have_text("未命中")
    capture(p, screens, prefix + "-states")
    button(stage, "下一步").click()
    expect(stage.locator(".screen-cue")).to_have_text("两次读取的地址相同，还需要检查副本是否有效。")
    stage.locator(".hotspot-figure button").nth(1).click()
    expect(stage.locator(".diagram-info")).to_contain_text("副本仍有效")
    # A source-less <img> is already 'complete' while the reader is
    # decoding the PDF in the worker. Wait for the actual resource first.
    img = stage.locator(".hotspot-figure img[src]")
    img.wait_for(state="attached", timeout=40000)
    expect(img).to_have_js_property("complete", True)
    assert img.evaluate("img=>img.naturalWidth") > 0
    capture(p, screens, prefix + "-hotspots")
    button(stage, "下一步").click()
    expect(stage.locator(".curve-rule .katex")).to_have_count(1)
    stage.locator(".curve-rule .math").click()
    card = p.get_by_role("dialog", name="公式释义")
    expect(card.locator("dt")).to_have_text(["t", "h", "a", "b"])
    for label in ("平均耗时", "命中率", "命中耗时", "未命中耗时"):
        expect(card).to_contain_text(label)
    capture(p, screens, prefix + "-formula")
    p.keyboard.press("Escape")
    expect(card).to_have_count(0)
    output = stage.locator(".graph-control output").last
    expect(output).to_contain_text("= 8")
    stage.get_by_label("h 的值", exact=True).fill("0.5")
    expect(output).to_contain_text("= 6")
    capture(p, screens, prefix + "-curve")
    button(stage, "复原").click()
    expect(output).to_contain_text("= 8")


def test(args):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        p = browser.new_page(viewport={"width": 1400, "height": 940})
        p.set_default_timeout(12000)
        problems = []
        p.on("pageerror", lambda e: problems.append(str(e)))
        with isolated_app(args.dist, seed=False) as (server, _, _):
            cid, did = add_course(teaching_pdf(), "存储系统.pdf")
            data, file = author(server, args.script, cid, did)
            print("MCP: exercise, validate, revise, preview export OK", flush=True)
            if args.pair:
                pair(p, server, args.url, args.screens)
                print("Pair, read, revoke OK", flush=True)
            p.goto(data["preview"])
            p.locator(".agent-preview").wait_for()
            play(p, args.screens, "preview")
            button(p, "加入课程").click()
            expect(p.locator(".agent-preview")).to_have_count(0)
            expect(p.locator(".studio-lesson h1")).to_have_text(studio_story()["title"])
            from server import author as writer

            assert writer.preview(cid, data["draft"])["published"]
            assert not writer.drafts(cid)
        print("Local draft review and explicit publish OK", flush=True)
        p.on("request", lambda r: problems.append(r.url) if "/api/" in r.url else None)
        p.goto(args.url + "?lens", timeout=60000)
        p.locator("input[type=file]").set_input_files(
            dict(name="实测.lens", mimeType="application/octet-stream", buffer=file)
        )
        button(p, "临时阅读").click()
        play(p, args.screens, "reader")
        p.keyboard.press("Control+k")
        p.get_by_label("全课搜索").fill("副本仍有效才能复用")
        p.locator(".result-list button").filter(has_text="第 2 步").click()
        expect(p.locator(".hotspot-figure")).to_be_visible()
        assert p.url.endswith("~2")
        p.keyboard.press("Control+k")
        p.get_by_label("全课搜索").fill("还得确认地址和有效性")
        p.locator(".result-list button").filter(has_text="本节总结").click()
        expect(p.locator(".recap-head .md-strong")).to_contain_text("高速缓存")
        p.locator(".recap-head .inline-term").first.click()
        expect(p.locator(".term-title h2").first).to_contain_text("高速缓存")
        p.locator(".recap-goals .recap-source").last.click()
        expect(p.locator(".curve")).to_be_visible()
        button(p, "本节总结").click()
        p.locator(".recap-focus .recap-slide").first.click()
        assert p.url.endswith("/page/5"), p.url
        expect(p.locator(".recap")).to_have_count(0)
        assert not problems, problems
        browser.close()
        print("Disconnected playback, terms and summary -> source OK")


if __name__ == "__main__":
    ap = ArgumentParser(description=__doc__)
    ap.add_argument("url")
    ap.add_argument("--pair", action="store_true", help="Check the local cross-origin frontend as well.")
    ap.add_argument("--dist", type=Path, default=ROOT / "dist-pages")
    ap.add_argument("--script", type=Path, default=ROOT / "scripts/lecture-mcp.mjs")
    ap.add_argument("--screens", type=Path)
    test(ap.parse_args())
