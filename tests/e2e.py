"""Run after npm run build and seeding. Uses throwaway study data and a loopback tutor."""

from contextlib import contextmanager
from argparse import ArgumentParser
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
from threading import Thread
from time import monotonic, sleep

import uvicorn
from PIL import Image
from playwright.sync_api import expect, sync_playwright

from fixtures import teaching_pdf, textbook_pdf, textbook_epub

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
CHECKS = ROOT / ".local" / "checks"
CHECKS.mkdir(exist_ok=True, parents=True)
expect.set_options(timeout=6500)


class Stub(BaseHTTPRequestHandler):
    requests = []

    def do_POST(self):
        assert self.path == "/v1/chat/completions"
        doc = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Stub.requests.append(doc)
        if doc["model"] == "no-quota":
            self.send_error(429)
            return
        assert self.headers.get("Authorization") == "Bearer ephemeral-fixture"
        content = "**本机模拟回答** $x^2$ [1]\n\n<script>throw Error('not markup')</script>"
        if doc["model"] == "atlas-test" and "原稿核读助手" in doc["messages"][0]["content"]:
            content = json.dumps(
                {
                    "items": [
                        dict(
                            n=136,
                            role="example",
                            title="只在四个格子归约",
                            note="对照左栏的 FOLLOW。",
                            question="检查哪一个集合？",
                            answer="FOLLOW(P)。",
                        )
                    ]
                }
            )
        if doc["model"] == "batch":
            rows = json.loads(doc["messages"][-1]["content"])
            content = json.dumps(
                dict(
                    items=[
                        dict(
                            name=t["name"],
                            meaning="草案：" + t["meaning"],
                            example="从课程中的小例子出发。",
                            tip="逐步核对输入输出。",
                        )
                        for t in rows
                    ]
                )
            )
        body = json.dumps({"choices": [{"message": {"content": content}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def verify_items(atlas):
    pages = [
        dict(page=f"{d['code']}:P{p['n']}", trace=p["itemTrace"])
        for d in atlas["decks"]
        for p in d["pages"]
        if p.get("itemTrace")
    ]
    subprocess.run(
        ["node", ROOT / "tests" / "verify_items.mjs"],
        input=json.dumps(pages).encode("utf8"),
        check=True,
    )


@contextmanager
def isolated_app(dist=None, *, seed=True, handler=Stub):
    # Never start these scenarios against a user's running instance or copy their study DB.
    with tempfile.TemporaryDirectory(dir=CHECKS, prefix="e2e-") as directory:
        home = Path(directory).resolve()
        assert home.parent == CHECKS.resolve() and home.name.startswith("e2e-")
        os.environ["LECTURELENS_HOME"] = str(home)
        if dist:
            from server import config

            config.STATIC = dist.resolve(strict=True)
        from server import api, bootstrap, store, atlas_store

        assert store.DB.parent == home
        store.init()
        if seed:
            for code in bootstrap.PAGES:
                name = "compiler-" + code
                origin = ROOT / ".local" / "library" / name
                if not (origin / "raw.json.gz").is_file():
                    raise SystemExit("Please seed CompilerPrinciple before running browser checks.")
                shutil.copytree(origin, home / "library" / name)
            bootstrap.bootstrap(None)
            verify_items(atlas_store.load("compiler"))
        with socket.socket() as sock, ThreadingHTTPServer(("127.0.0.1", 0), handler) as tutor:
            sock.bind(("127.0.0.1", 0))
            origin = "http://127.0.0.1:" + str(sock.getsockname()[1])
            server = uvicorn.Server(uvicorn.Config(api.app, log_level="warning", access_log=False))
            worker = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
            worker.start()
            Thread(target=tutor.serve_forever, daemon=True).start()
            try:
                deadline = monotonic() + 15
                while not server.started:
                    if not worker.is_alive() or monotonic() > deadline:
                        raise RuntimeError("Could not start test app")
                    sleep(0.05)
                yield origin, "http://127.0.0.1:" + str(tutor.server_port) + "/v1", home
            finally:
                server.should_exit = True
                worker.join(15)
                tutor.shutdown()
                assert not worker.is_alive()


def check_slide_fit(page):
    """A screenshot cannot catch feedback between auto-fit and native scrollbars."""
    sizes = page.locator(".image-stage").evaluate("""async stage => {
      const root = document.documentElement, box = stage.parentNode, img = stage.querySelector('img')
      const zoom = root.style.zoom, width = box.style.width
      const sized = getComputedStyle(box).containerType === 'size' ? box : stage
      const height = sized.style.height, samples = []
      try {
        root.style.zoom = '125%'
        box.style.width = '575.55px'
        sized.style.height = '323.548px'
        for (let i=0;i<22;i++) {
          await new Promise(resolve => requestAnimationFrame(resolve))
          const frame = stage.getBoundingClientRect(), page = img.getBoundingClientRect()
          if (i >= 6) samples.push([page.width, page.height, frame.width, frame.height])
        }
      } finally {
        root.style.zoom = zoom
        box.style.width = width
        sized.style.height = height
      }
      return samples
    }""")
    assert len({tuple(v) for v in sizes}) == 1, sizes
    w, h, width, height = sizes[0]
    assert 0 < w <= width + 1 and 0 < h <= height + 1 and min(width - w, height - h) < 1, sizes


def check_definition_selection(page):
    card = page.get_by_role("dialog", name="术语释义")
    formula = page.get_by_role("dialog", name="公式释义")
    menu = page.get_by_role("menu", name="选中文字")
    sidebar = page.locator(".term-info")

    def choose(name):
        menu.get_by_role("menuitem", name=name, exact=True).click()

    def drag(target, start, end):
        r = target.bounding_box()
        x, y, w, h = r["x"], r["y"], r["width"], r["height"]
        page.mouse.move(x + start[0] * w, y + start[1] * h)
        page.mouse.down()
        page.mouse.move(x + end[0] * w, y + end[1] * h, steps=8)
        page.mouse.up()
        expect(menu).to_be_visible()

    page.get_by_role("button", name="解释：文法", exact=True).click()
    expect(card).to_be_visible()
    page.evaluate("document.fonts.ready")
    drag(card.locator("p").first, (0.02, 0.15), (0.87, 0.85))
    expect(menu.get_by_role("menuitem")).to_have_text(
        [re.compile("^复制文字"), "高亮", "AI 讲解", "写评论", "生成释义"]
    )
    quote = page.evaluate("String(window.getSelection())")
    assert "开始符号" in quote and quote.count("G=") == 1, quote
    choose("高亮")
    expect(card.get_by_role("button", name="查看释义批注")).to_be_visible()
    expect(sidebar.get_by_role("button", name="查看释义批注")).to_be_visible()
    card.locator(".formula-link").first.click()
    expect(formula).to_be_visible()
    desc = formula.locator("dd").first
    drag(desc, (0.5, 0.5), (0.01, 0.5))
    desc.click(button="right", position={"x": 10, "y": 8})
    choose("写评论")
    expect(page.locator(".selection-dialog blockquote")).to_contain_text("规定")
    field = page.get_by_role("textbox", name="个人评论")
    field.fill("复习符号含义")
    page.get_by_role("button", name="保存评论").click()
    desc.click(button="right", position={"x": 10, "y": 8})
    choose("编辑评论")
    expect(field).to_have_value("复习符号含义")
    page.keyboard.press("Escape")
    expect(formula).to_be_visible()
    page.keyboard.press("Escape")
    expect(card).to_be_visible()
    page.keyboard.press("Escape")
    expect(card).to_have_count(0)
    sidebar.locator(".example-box .formula-link").first.click(button="right")
    choose("生成释义")
    expect(page.locator(".selection-dialog blockquote")).to_have_text("S→aS")
    page.keyboard.press("Escape")


def check_slide_cover(page, base):
    loc = page.locator
    cover = loc(".slide-cover")

    def visit(n, mode="ppt", chapter="04"):
        page.goto(base + f"/#/compiler/study/compiler-{chapter}/{mode}/{n}")
        expect(loc(".page-target b")).to_have_text(str(n), timeout=25000)

    def click(name):
        page.get_by_role("button", name=name, exact=True).click()

    visit(65, chapter="02")
    expect(cover).to_contain_text("2.4 文法的等价变换 · 第 65–82 页")
    expect(loc(".thumb[data-covered]")).to_have_count(18)
    click("确认查看")
    expect(loc(".ppt-ink")).to_be_visible()
    expect(loc(".thumb[data-covered]")).to_have_count(17)
    for n in (66, 68, 73, 77, 82):
        visit(n, chapter="02")
        expect(cover).to_be_visible()
    for n in (64, 83):
        visit(n, chapter="02")
        expect(cover).to_have_count(0)

    for n in (89, 105, 107, 128):
        visit(n, chapter="03")
        expect(cover).to_contain_text("3.3 正规文法 · 第 89–128 页")
    for n in (130, 143):
        visit(n, chapter="03")
        expect(cover).to_contain_text("3.4 单词的识别 · 第 130–143 页")
    expect(loc(".thumb[data-covered]")).to_have_count(54)
    for n in (88, 129, 144):
        visit(n, chapter="03")
        expect(cover).to_have_count(0)

    visit(59)
    expect(cover).to_contain_text("不讲内容")
    expect(cover).to_contain_text("4.2 算符优先分析法 · 第 59–96 页")
    expect(loc(".thumb[data-covered]")).to_have_count(38)
    loc('.thumb[data-active="true"]').click(button="right")
    expect(loc(".outline-page-actions")).to_contain_text("确认查看后可复制此页")
    expect(loc(".outline-page-actions button")).to_have_count(0)
    page.keyboard.press("Escape")
    expect(loc(".image-inner, .ppt-tools")).to_have_count(0)
    assert cover.locator("img").evaluate("e=>getComputedStyle(e).filter").startswith("blur(")
    click("确认查看")
    expect(loc(".ppt-ink")).to_be_visible()
    expect(loc(".thumb[data-covered]")).to_have_count(37)
    visit(74, "page")  # Divider between two guides in the same omitted section.
    expect(cover).to_be_visible()
    visit(59)
    expect(loc(".ppt-ink")).to_be_visible()
    visit(96)
    click("全部确认查看")
    expect(loc(".thumb[data-covered]")).to_have_count(0)
    visit(78, chapter="02")
    expect(loc(".ppt-ink")).to_be_visible()
    expect(loc(".thumb[data-covered]")).to_have_count(0)
    visit(122, chapter="03")
    expect(loc(".ppt-ink")).to_be_visible()
    expect(loc(".thumb[data-covered], .review-hint")).to_have_count(0)
    visit(75)
    expect(loc(".ppt-ink")).to_be_visible()
    click("恢复全部遮罩")
    expect(cover).to_be_visible()
    visit(65, "page", chapter="02")
    expect(cover).to_be_visible()
    visit(130, "page", chapter="03")
    expect(cover).to_be_visible()
    for n in (58, 97):
        visit(n)
        expect(loc(".ppt-ink")).to_be_visible()
    thumb = loc('.thumb[data-active="true"]')
    for name, count in [("不讲", 1), ("无标记", 0)]:
        thumb.click(button="right")
        page.get_by_role("menuitemradio", name=name, exact=True).click()
        expect(cover).to_have_count(count)

    visit(51, chapter="11")
    expect(loc(".review-hint .review-tag")).to_have_text("可跳过")
    expect(cover).to_have_count(0)
    choices = page.get_by_label("按复习建议筛选原页")
    choices.select_option("核心")
    expect(loc('.thumb[title^="第 51 页"]')).to_have_count(0)
    loc('.thumb[title^="第 52 页"]').click()
    expect(loc(".review-hint")).to_contain_text("作业 11-1")
    expect(loc(".thumb .ppt-dot")).to_have_count(0)
    thumb.click(button="right")
    page.get_by_role("menuitemradio", name="待复习", exact=True).click()
    click("已标记 1")
    expect(loc(".thumb")).to_have_count(1)
    expect(thumb.locator(".review-tag")).to_have_text("核心")
    thumb.click(button="right")
    page.get_by_role("menuitemradio", name="无标记", exact=True).click()
    expect(loc(".thumb")).to_have_count(53)


def run(page, base, model, home, *, atlas_only=False):
    page.set_default_timeout(6500)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on(
        "console",
        lambda m: (
            errors.append(m.text[:240])
            if m.type in ("warning", "error") and not m.text.startswith("Failed to load resource")
            else None
        ),
    )
    page.on(
        "request",
        lambda r: (
            errors.append("unexpected URL " + r.url[:65])
            if not r.url.startswith((base + "/", "blob:" + base + "/", "data:"))
            else None
        ),
    )
    loc = page.locator

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def click(name):
        button(name).first.click()

    press = page.keyboard.press

    def goto(route):
        page.goto(base + "/#/compiler/" + route)
        page.wait_for_selector(".app:not(:has(.initial))")

    def capture(tag):
        page.evaluate("document.fonts.ready")
        page.screenshot(path=str(CHECKS / ("tested-" + tag + ".png")), animations="disabled")

    def task(label):
        print(" — " + label, flush=True)

    if atlas_only:
        check_map(page, base, model, goto, click, button, capture, task)
        assert not errors, errors[:10]
        return
    task("reading, nested links, quiz, spaced review, durable notes")
    goto("study/compiler-01/guide/1")
    expect(loc(".lesson h1")).to_have_text("编译器的定义与输入输出")
    expect(loc(".chapter-row")).to_have_count(8)
    capture("start")
    loc(".slide-summary .inline-term").filter(has_text="源程序").click()
    expect(loc(".term-title h2")).to_have_text("源程序")
    click("收藏术语")
    click("收藏本页")
    click("笔记")
    field = page.get_by_label("本页笔记")
    field.fill("测试记录：先理解输入和输出，再谈平台。")
    click("术语解析")
    loc(".choice").nth(1).click()
    expect(loc(".quiz-result")).to_contain_text("已加入错题")
    click("复习室")
    loc(".review-grid button").first.click()
    loc(".practice-quiz .choice").first.click()
    expect(loc(".practice-quiz")).to_contain_text("答对了")
    loc(".rating button").last.click()
    expect(loc(".review-run")).to_contain_text("本轮复习完成")
    click("返回复习室")
    expect(loc(".review-grid button").first).to_be_disabled()
    click("课件学习")
    expect(loc(".side-footer")).to_contain_text("1 / 92")
    expect(loc(".quiz-result")).to_contain_text("答对了")
    page.reload()
    click("笔记")
    expect(field).to_have_value("测试记录：先理解输入和输出，再谈平台。")
    click("收藏与笔记")
    expect(loc(".clip p")).to_contain_text("先理解输入")
    with page.expect_download() as download:
        click("导出 Markdown")
    assert "### 源程序" in Path(download.value.path()).read_text(encoding="utf-8-sig")
    click("术语库")
    expect(loc(".view-top")).to_contain_text("315 个术语")
    search = page.get_by_placeholder("搜索术语、缩写或英文名")
    search.fill("DFA")
    loc(".term-list button").filter(has_text="DFA").first.click()
    expect(loc(".term-title h2")).to_have_text("DFA")
    with page.expect_download() as csv:
        click("导出词表")
    assert "DFA" in Path(csv.value.path()).read_text(encoding="utf-8-sig")
    click("查看原页")
    expect(page).to_have_url(re.compile(r"compiler-03/page/21"))
    expect(loc(".term-title h2")).to_have_text("DFA")
    task("1007-page reader, image hitboxes, zoom, jump, search and shortcuts")
    goto("study/compiler-01/guide/4")
    loc(".slide-source").click()
    expect(loc(".source-shelf .main-ref")).to_contain_text("第 71 页")
    assert 2 < loc(".source-shelf button").count() < 43
    capture("shelf")
    click("全部 43")
    expect(loc(".source-shelf button")).to_have_count(43)
    loc(".source-shelf button").filter(has_text="第 84 页").click()
    expect(page).to_have_url(re.compile("/page/84$"))
    expect(loc(".term-chips")).to_contain_text("压栈")
    check_slide_cover(page, base)
    goto("study/compiler-02/ppt/21")
    card = page.get_by_role("dialog", name="公式释义")
    expect(loc(".formula-hit").first).to_be_visible(timeout=20000)
    paper = loc(".image-inner").bounding_box()
    page.mouse.click(paper["x"] + paper["width"] * 0.35, paper["y"] + paper["height"] * 0.224)
    expect(card).to_contain_text("非终结符集合")
    expect(card).to_contain_text("数字串")
    press("Escape")
    click("解释：文法")
    term = page.get_by_role("dialog", name="术语释义")
    term.locator(".formula-link").first.click()
    expect(card).to_contain_text("产生式集合")
    press("Escape")
    expect(term).to_be_visible()
    press("Escape")
    loc(".term-body .formula-link").first.click()
    expect(card).to_contain_text("开始符号")
    press("Escape")
    loc(".example-box .formula-link").first.click()
    expect(card).to_contain_text("右递归")
    press("Escape")
    check_definition_selection(page)
    goto("study/compiler-03/page/6")
    expect(loc(".image-inner img")).to_have_js_property("naturalWidth", 1920)
    check_slide_fit(page)
    click("解释：标识符")
    expect(page.get_by_role("dialog", name="术语释义")).to_contain_text("标识符")
    expect(loc(".term-title h2")).to_have_text("标识符")
    press("h")
    expect(page.get_by_role("dialog", name="术语释义")).to_have_count(0)
    expect(loc(".hit")).to_have_count(0)
    press("h")
    before = loc(".image-inner").bounding_box()["width"]
    click("放大")
    expect(loc(".zoom-tools .scale")).to_have_text("125%")
    assert loc(".image-stage").evaluate("e => e.scrollWidth > e.clientWidth")
    assert loc(".image-inner").bounding_box()["width"] > before * 1.15
    click("解释：关键字")
    expect(loc(".term-title h2")).to_have_text("关键字")
    click("缩小")
    capture("page")
    press("f")
    expect(loc(".topbar")).to_have_count(0)
    press("Escape")
    press("ArrowRight")
    expect(page).to_have_url(re.compile("/page/7$"))
    press("PageUp")
    expect(page).to_have_url(re.compile("/page/6$"))
    click("跳转页码")
    page.get_by_label("页码", exact=True).fill("48")
    click("前往")
    expect(page).to_have_url(re.compile("/page/48$"))
    click("查看原课件缩略图")
    expect(loc(".thumb")).to_have_count(144)
    loc(".thumb").nth(5).click()
    click("切换为课程目录")
    click("精讲")
    press("g")
    expect(loc(".jump-list button")).to_have_count(11)
    press("Escape")
    press("Control+k")
    page.get_by_label("全课搜索").fill("子集构造")
    loc(".result-list button").filter(has_text="子集构造：").first.click()
    expect(page).to_have_url(re.compile("/guide/6$"))
    loc(".step-next").click()
    expect(loc(".fa-edge.used")).to_have_count(1)
    expect(loc(".fa-node.current")).to_contain_text("B")
    for _ in range(2):
        loc(".step-next").click()
    expect(loc(".lab-caption")).to_contain_text("接受")
    loc("#fa-input").fill("bb")
    for _ in range(2):
        loc(".step-next").click()
    expect(loc(".lab-caption")).to_contain_text("拒绝")
    goto("study/compiler-08/page/197")
    loc(".more-terms").click()
    assert loc(".term-chips button").count() > 20
    tail = loc(".term-chips button").nth(-2)
    chosen = tail.inner_text()
    tail.click()
    expect(loc(".term-title h2")).to_have_text(chosen)
    expect(loc(".term-title")).to_be_in_viewport()
    task("local Q&A and a real HTTP exchange with a mock, cache, image consent and budget")
    goto("study/compiler-01/guide/1")
    click("AI 助教")
    field = page.get_by_label("输入问题")
    field.fill("如何把 NFA 转换为 DFA？")
    click("发送问题")
    expect(loc(".formatted")).to_contain_text("子集构造")
    expect(loc(".reply-lesson")).to_contain_text("子集构造：NFA 确定化")
    capture("offline")
    loc(".reply-lesson").click()
    expect(page).to_have_url(re.compile("compiler-03/guide/6"))
    goto("study/compiler-03/guide/3")
    click("AI 助教")
    field = page.get_by_label("输入问题")
    field.fill("DFA 和 NFA 有什么区别？")
    click("发送问题")
    expect(loc(".formatted")).to_contain_text("NFA")
    expect(loc(".reply-refs button").first).to_be_visible()
    click("存到笔记")
    click("笔记")
    expect(page.get_by_label("本页笔记")).to_have_value(re.compile("NFA"))
    assert not Stub.requests
    click("学习设置")
    expect(button("模型 API")).to_be_hidden()
    expect(button("清除本课缓存")).to_be_hidden()
    usage = page.get_by_text("用量与缓存", exact=True)
    usage.click()
    click("清除本课缓存")
    expect(button("确认清除本课缓存")).to_be_visible()
    usage.click()
    usage.click()
    expect(button("清除本课缓存")).to_be_visible()
    click("AI 与模型连接")
    click("模型 API")
    for label, value in [
        ("接口地址", model),
        ("模型名称", "fixture"),
        ("API 密钥", "ephemeral-fixture"),
        ("每日调用上限", "2"),
    ]:
        page.get_by_label(label, exact=True).fill(value)
    click("保存设置")
    click("AI 助教")
    click("清空本页对话")

    def send(text):
        field.fill(text)
        click("发送问题")

    send("请演示 DFA")
    expect(loc(".katex").first).to_be_visible()
    assert len(Stub.requests) == 1 and isinstance(Stub.requests[0]["messages"][-1]["content"], str)
    assert "ephemeral-fixture" not in page.evaluate("JSON.stringify(localStorage)")
    send("请演示 DFA")
    expect(loc(".reply-label").last).to_contain_text("已缓存")
    assert len(Stub.requests) == 1
    click("附原页")
    send("图上有什么？")
    expect(loc(".reply")).to_have_count(3)
    assert len(Stub.requests) == 2
    last = Stub.requests[-1]["messages"]
    assert len(last) == 6 and last[-1]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,")
    send("再问一次")
    expect(loc(".chat-error")).to_contain_text("预算")
    assert len(Stub.requests) == 2
    click("本地查阅")
    send("总结本页要点")
    expect(loc(".reply-label").last).to_contain_text("本地查阅")
    assert len(Stub.requests) == 2
    click("学习设置")
    expect(button("AI 与模型连接")).to_contain_text("fixture")
    click("AI 与模型连接")
    page.get_by_label("模型名称", exact=True).fill("no-quota")
    page.get_by_label("每日调用上限").fill("4")
    click("保存设置")
    click("AI 问答")
    send("测试接口错误")
    expect(loc(".chat-error").last).to_contain_text("限流")
    assert len(Stub.requests) == 3 and len(Stub.requests[-1]["messages"]) == 2
    page.reload()
    click("AI 助教")
    expect(loc(".chat-top")).to_contain_text("本地查阅")
    expect(loc(".chat-top")).to_contain_text("3")
    click("术语解析")
    task("exam routes and four offline workshops")
    click("考前串讲")
    loc(".path-options button").nth(1).click()
    click("开始串讲")
    expect(page).to_have_url(re.compile("compiler-exam/guide/2"))
    expect(loc(".exam-notice li")).to_have_count(5)
    expect(loc(".exam-notice")).to_contain_text("第 7、8 章先练两道作业")
    expect(loc(".exam-notice")).to_contain_text("不用背诵，不考性质")
    loc(".exam-notice summary").click()
    expect(loc(".exam-notice ol")).to_be_hidden()
    click("下一站")
    expect(page).to_have_url(re.compile("compiler-04/guide/2"))
    click("退出串讲")
    loc(".practice-link").click()
    expect(loc(".work-body").first).to_contain_text("FOLLOW")
    click("验句")
    trace = loc(".work-body:not([hidden])")
    for _ in range(7):
        trace.locator(".step-next").click()
    expect(trace).to_contain_text("接受")
    trace.locator(".work-word input").fill("a")
    for _ in range(3):
        trace.locator(".step-next").click()
    expect(trace).to_contain_text("拒绝")
    click("记住这道题")
    expect(button("本题已保存")).to_be_visible()
    press("Escape")
    click("复习室")
    capture("review")
    loc(".review-labs div+div button").first.click()
    click("最小化")
    expect(trace).to_contain_text("→ 4 个状态")
    click("验串")
    for _ in range(4):
        trace.locator(".step-next").click()
    expect(trace).to_contain_text("接受")
    loc(".work-input textarea").fill("(a|")
    click("更新推演")
    expect(loc(".work-empty")).to_contain_text("检查括号")
    press("Escape")
    loc(".review-labs div+div button").nth(2).click()
    loc(".work-input select").first.select_option(label="SLR 与 LR(1)")
    expect(trace).to_contain_text("LR(1) 项目集")
    capture("lr")
    click("ACTION / GOTO")
    expect(trace).to_contain_text("无冲突")
    loc(".work-input select").nth(1).select_option("SLR(1)")
    click("更新推演")
    click("ACTION / GOTO")
    expect(trace).to_contain_text("冲突格")
    press("Escape")
    loc(".review-labs div+div button").last.click()
    click("活跃与优化")
    expect(trace).to_contain_text("4 → 2 次")
    click("目标指令")
    expect(trace).to_contain_text("MUL")
    trace.locator(".step-next").click()
    expect(trace).to_contain_text("执行第 2 步")
    press("Escape")
    assert len(Stub.requests) == 3
    task("grouped batch import, PPTX/PDF, invalid file, duplicate and term editor")
    click("导入资料")
    page.get_by_label("导入课程").select_option("")
    page.get_by_label("课程分组").select_option("")
    page.get_by_label("分组名称").fill("测试学期")
    page.get_by_label("课程名称").fill("并行课程")
    pdf = teaching_pdf()
    pptx = home / "library" / "compiler-exam" / "source.pptx"
    entries = [
        {
            "name": "01 题型.pptx",
            "mimeType": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "buffer": pptx.read_bytes(),
        },
        {"name": "02 示例.pdf", "mimeType": "application/pdf", "buffer": pdf},
        {"name": "03 重复.pdf", "mimeType": "application/pdf", "buffer": pdf},
        {"name": "04 失败.pptx", "mimeType": "application/octet-stream", "buffer": b"broken"},
    ]
    loc(".dropzone input").first.set_input_files(entries)
    click("导入 4 份资料")
    expect(loc(".job[data-state=done]")).to_have_count(2, timeout=120000)
    expect(loc(".job[data-state=duplicate]")).to_have_count(1)
    expect(loc(".job[data-state=error]")).to_have_count(1)
    expect(loc(".import-progress")).to_contain_text("4 份资料")
    expect(loc(".import-progress progress")).to_have_attribute("value", "100")
    expect(loc(".import-progress")).to_contain_text("已导入 2 份 · 跳过重复 1 份 · 失败 1 份")
    capture("import")
    click("只看失败")
    expect(loc(".job")).to_have_count(1)
    expect(loc(".job")).to_contain_text("04 失败.pptx")
    click("显示全部")
    click("进入课程")
    expect(loc(".course-choice")).to_contain_text("测试学期 · 2 份课件")
    expect(loc(".side-footer")).to_contain_text("0 /")
    loc(".chapter-row").last.click()
    expect(loc(".term-title h2")).to_have_text("高速缓存")
    expect(loc(".question")).to_contain_text("按原文填空")
    click("编辑术语")
    click("忽略此词")
    click("确认忽略")
    expect(loc(".term-chips")).not_to_contain_text("高速缓存")
    click("管理资料")
    click("恢复术语")
    expect(button("恢复术语")).to_have_count(0)
    press("Escape")
    expect(loc(".term-title h2")).to_have_text("高速缓存")
    click("编辑术语")
    page.get_by_role("textbox", name="释义", exact=True).fill("本地修订的释义")
    click("保存术语")
    expect(loc(".term-body")).to_have_text("本地修订的释义")
    click("添加术语")
    d = loc("dialog")
    d.get_by_role("textbox", name="术语", exact=True).fill("未出现的旁注")
    d.get_by_role("textbox", name="释义", exact=True).fill("即使页面没有这个字也应显示。")
    click("保存术语")
    expect(loc(".term-title h2")).to_have_text("未出现的旁注")
    page.reload()
    expect(loc(".term-chips")).to_contain_text("未出现的旁注")
    click("管理资料")
    click("上移示例")
    expect(loc(".manage-row strong").first).to_have_text("示例")
    click("归档示例")
    expect(button("恢复")).to_be_visible()
    click("恢复")
    expect(button("归档示例")).to_be_visible()
    press("Escape")
    click("切换课程")
    loc(".course-pick").filter(has_text="编译原理").click()
    expect(loc(".course-choice")).to_contain_text("编译原理")
    expect(loc(".side-footer")).to_contain_text("1 / 92")
    task("batch enrichment: scoped terms, consent, one call, cache, edit, partial approval and restore")
    click("术语库")
    loc(".term-list button").filter(has_text="编译器").first.click()
    click("批量补全")
    click("清空")
    page.get_by_label("选择 编译器", exact=True).check()
    page.get_by_label("选择 源程序", exact=True).check()
    click("接入 AI 模型")
    click("模型 API")
    for label, value in [
        ("接口地址", model),
        ("模型名称", "batch"),
        ("API 密钥", "ephemeral-fixture"),
        ("每日调用上限", "4"),
    ]:
        page.get_by_label(label, exact=True).fill(value)
    click("保存设置")
    expect(loc(".batch-toolbar")).to_contain_text("已选 2")
    assert len(Stub.requests) == 3
    capture("batch")
    click("生成草稿 · 1 次请求")
    expect(loc(".batch-item.draft")).to_have_count(2)
    assert len(Stub.requests) == 4
    sent = Stub.requests[-1]["messages"]
    assert len(sent) == 2
    preview = json.loads(sent[-1]["content"])
    assert {t["name"] for t in preview} == {"编译器", "源程序"}
    assert all(set(t.keys()) == {"name", "en", "meaning"} for t in preview)
    expect(button("确认应用 0 个")).to_be_disabled()
    click("返回重选")
    click("生成草稿 · 1 次请求")
    expect(loc(".batch-modal")).to_contain_text("复用了上次")
    page.get_by_label("保留 编译器", exact=True).check()
    page.get_by_label("编译器 · 释义", exact=True).fill("用自己的话改写的解释。")
    capture("batch-preview")
    click("确认应用 1 个")
    expect(loc(".term-body")).to_have_text("用自己的话改写的解释。")
    expect(loc(".term-info")).to_contain_text("AI 辅助 · 已确认")
    click("编辑术语")
    click("撤回辅助释义")
    click("确认撤回")
    expect(loc(".term-body")).to_contain_text("翻译成等价的目标程序")
    task("short adaptive reviews use keyboard answers and skip recently scheduled cards")
    click("复习室")
    page.get_by_label("每轮数量").select_option("5")
    capture("quick")
    click("开始复习 · 5 项")
    expect(loc(".review-run")).to_contain_text("1 / 5")
    expect(loc(".practice-quiz")).to_be_visible()
    press("a")
    expect(loc(".rating")).to_be_visible()
    press("1")
    expect(loc(".review-run")).to_contain_text("2 / 5")
    expect(loc(".flash")).to_be_visible()
    press("Space")
    expect(loc(".flash-answer")).to_be_visible()
    press("3")
    expect(loc(".review-run")).to_contain_text("3 / 5")
    click("结束本轮")
    task("small screens and touch navigation")
    page.set_viewport_size({"width": 390, "height": 844})
    goto("study/compiler-01/guide/1")
    capture("mobile")
    loc(".slide-summary .inline-term").first.click()
    expect(page.get_by_role("dialog", name="术语释义")).to_contain_text("编译器")
    click("查看完整词条")
    expect(loc(".term-title h2")).to_have_text("编译器")
    loc(".term-ref .source-link").first.click()
    expect(page).to_have_url(re.compile("compiler-01/page/11"))
    expect(loc(".inspector")).not_to_be_visible()
    click("展开目录")
    click("考前串讲")
    # A missed LL question now makes the second path the default. Switch
    # deliberately before testing the automata workshop on a phone.
    expect(loc(".path-options button").nth(1)).to_have_attribute("aria-pressed", "true")
    loc(".path-options button").first.click()
    loc(".path-lab").click()
    click("确定化")
    expect(trace).to_contain_text("子集构造")
    capture("mobile-lab")
    press("Escape")
    click("关闭目录")
    click("术语库")
    loc(".term-list button").first.click()
    expect(loc(".term-title")).to_be_visible()
    click("全部术语")
    expect(loc(".term-list")).to_be_visible()
    click("批量补全")
    expect(loc(".batch-toolbar")).to_be_visible()
    assert loc(".batch-modal").evaluate("e=>e.scrollWidth<=e.clientWidth")
    capture("batch-mobile")
    press("Escape")
    assert page.evaluate("document.documentElement.scrollWidth===innerWidth")
    task("one directory spanning semesters: preview, unmatched files and independent jobs")
    page.set_viewport_size({"width": 1440, "height": 900})
    root = home / "大学"
    prior = root / "3大三上" / "CompilerPrinciple" / "题型.pptx"
    prior.parent.mkdir(parents=True)
    shutil.copyfile(pptx, prior)
    for relative in [
        "大三下/数据结构/10.pdf",
        "大三下/数据结构/课件/2.pdf",
        "大三下/算法/1.pdf",
        "大四上/算法/1.pdf",
        "须知.pdf",
    ]:
        f = root / relative
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(pdf + (b"\n" if relative.endswith("10.pdf") else b""))
    click("导入资料")
    box = loc(".dropzone").bounding_box()
    drag = page.context.new_cdp_session(page)
    for event in ("dragEnter", "dragOver", "drop"):
        drag.send(
            "Input.dispatchDragEvent",
            {
                "type": event,
                "x": int(box["x"] + 40),
                "y": int(box["y"] + 20),
                "data": {"items": [], "files": [str(root.resolve())], "dragOperationsMask": 1},
            },
        )
    drag.detach()
    page.get_by_label("目录结构").select_option("library")
    expect(loc(".directory-plan")).to_contain_text("3 个分组 · 4 门课程 · 5 份资料")
    expect(loc(".plan-targets>div")).to_have_count(4)
    expect(loc(".file-list")).to_contain_text("须知.pdf")
    alias = loc(".plan-targets summary").filter(has_text="CompilerPrinciple")
    alias.click()
    page.get_by_label("3大三上 / CompilerPrinciple 导入到").select_option("compiler")
    expect(alias).to_contain_text("→ 大三上 / 编译原理")
    alias.click()
    loc(".plan-targets summary").filter(has_text="数据结构").click()
    expect(loc(".plan-targets details[open] div span")).to_have_text(["2.pdf", "10.pdf"])
    expect(button("导入 5 份资料")).to_be_in_viewport(ratio=1)
    capture("directory")
    page.set_viewport_size({"width": 390, "height": 844})
    assert loc(".import-modal").evaluate("e=>e.scrollWidth<=e.clientWidth")
    expect(button("导入 5 份资料")).to_be_in_viewport(ratio=1)
    capture("directory-mobile")
    page.set_viewport_size({"width": 1440, "height": 900})
    click("导入 5 份资料")
    expect(loc(".plan-done button")).to_have_count(4)
    expect(loc(".job[data-state=done]")).to_have_count(6, timeout=30000)
    expect(loc(".job[data-state=duplicate]")).to_have_count(2)
    expect(loc(".job[data-state=duplicate]").filter(has_text="题型")).to_contain_text("大三上 / 编译原理")
    expect(loc(".file-list")).to_contain_text("须知.pdf")
    loc(".plan-done button").filter(has_text="大四上 / 算法").click()
    expect(loc(".course-choice")).to_contain_text("大四上 · 1 份课件")
    expect(loc(".chapter-row")).to_have_count(1)
    expect(loc(".term-title h2")).to_have_text("高速缓存")
    assert len(Stub.requests) == 4
    task("select one line on the slide, verify local lookup and opt-in cropped model input")
    goto("study/compiler-03/page/6")
    click("学习设置")
    click("AI 与模型连接")
    click("模型 API")
    for label, value in [
        ("接口地址", model),
        ("模型名称", "vision"),
        ("API 密钥", "ephemeral-fixture"),
        ("每日调用上限", "6"),
    ]:
        page.get_by_label(label, exact=True).fill(value)
    click("保存设置")
    click("框选原稿")
    paper = loc(".region-paper")
    expect(paper.locator("img")).to_have_js_property("naturalWidth", 1920)
    expect(button("发选区给 AI")).to_be_disabled()
    # Wait for the modal's opening animation to finish before using slide coordinates.
    paper.hover()
    frame = paper.bounding_box()

    def move(x, y):
        page.mouse.move(frame["x"] + frame["width"] * x, frame["y"] + frame["height"] * y, steps=4)

    move(0.79, 0.45)
    page.mouse.down()
    move(0.096, 0.376)
    page.mouse.up()
    expect(loc(".region-info")).to_contain_text("标识符、数组")
    paper.press("Shift+ArrowRight")
    expect(page).to_have_url(re.compile("/page/6$"))
    capture("region")
    click("查阅选区")
    expect(loc(".formatted").last).to_contain_text("用来表示各种名字")
    expect(loc(".formatted").last).not_to_contain_text("关键字")
    expect(loc(".open-crop").last).to_be_in_viewport()
    expect(button("本地查阅")).to_have_attribute("aria-pressed", "true")
    assert len(Stub.requests) == 4
    click("用 AI 继续追问")
    expect(loc(".region-info")).to_contain_text("标识符")
    question = "图中哪些名字是数组名？"
    page.get_by_label("选区问题").fill(question)
    click("发选区给 AI")
    expect(loc(".reply-label").last).to_contain_text("AI 助教")
    assert len(Stub.requests) == 5
    messages = Stub.requests[-1]["messages"]
    payload = messages[-1]["content"]
    assert len(messages) == 2 and payload[0]["text"] == question
    pixels = base64.b64decode(payload[1]["image_url"]["url"].split(",")[1])
    with Image.open(BytesIO(pixels)) as cropped:
        assert 1270 < cropped.width < 1430 and 94 < cropped.height < 122
    page.set_viewport_size({"width": 390, "height": 844})
    click("AI 助教")
    loc(".open-crop").last.click()
    assert loc(".region-modal").evaluate("e=>e.scrollWidth<=e.clientWidth")
    capture("region-mobile")
    click("发选区给 AI")
    expect(loc(".reply-label").last).to_contain_text("已缓存")
    assert len(Stub.requests) == 5
    send("还有别的例子吗？")
    expect(loc(".reply-label").last).to_contain_text("AI 助教")
    remainder = Stub.requests[-1]["messages"]
    assert len(Stub.requests) == 6 and len(remainder) == 2 and question not in str(remainder)
    task("lecture assignments share completion state with the source page; each links back to a real lesson")
    page.set_viewport_size({"width": 1440, "height": 900})
    goto("materials/homework")
    expect(loc(".assignment")).to_have_count(17)
    loc(".assignment").filter(has_text="作业1-2").locator(".answer-toggle").click()
    expect(loc(".homework-answer .exam-result").first).to_contain_text("后缀式")
    press("Escape")
    loc(".assignment").filter(has_text="作业7-2").locator(".answer-toggle").click()
    expect(loc(".homework-answer")).to_contain_text("5.25")
    press("Escape")
    click("标记完成 作业1-2")
    click("已完成")
    expect(loc(".assignment")).to_have_count(1)
    click("看原题")
    expect(page).to_have_url(re.compile("/compiler-01/page/127$"))
    expect(loc(".page-task")).to_have_count(3)
    expect(button("撤销完成 作业1-2")).to_be_visible()
    page.reload()
    expect(button("撤销完成 作业1-2")).to_be_visible()
    loc(".page-task .lesson-link").first.click()
    expect(page).to_have_url(re.compile("/compiler-01/guide/8$"))
    expect(loc(".linked-work")).to_contain_text("作业1-1")
    loc(".linked-task").filter(has_text="作业1-1").click()
    expect(page).to_have_url(re.compile("/compiler-01/page/127$"))
    click("资料库")
    loc(".task-shortcut").nth(2).click()
    expect(loc(".assignment")).to_have_count(3)
    expect(loc(".assignment").first).to_contain_text("作业3-1")
    linked = loc(".assignment").first
    linked.locator(".task-links > summary").click()
    linked.locator(".question-hints summary").click()
    linked.locator(".question-hints button").nth(1).click()
    expect(page).to_have_url(re.compile("/map/compiler-03/44/3$"))
    expect(loc(".staged-tools b")).to_contain_text("3 /")
    press("Escape")
    click("搜索课程内容")
    page.get_by_label("全课搜索").fill("作业4-2")
    loc(".search-cats button").filter(has_text="作业").click()
    loc(".result-list>button").first.click()
    expect(page).to_have_url(re.compile("/compiler-04/page/173$"))
    loc(".page-mark summary").click()
    page.get_by_label("本页任务类型").select_option("skip")
    click("保存标记")
    expect(loc(".page-task")).to_have_count(0)
    page.reload()
    loc(".page-mark summary").click()
    expect(page.get_by_label("本页任务类型")).to_have_value("skip")
    page.get_by_label("本页任务类型").select_option("")
    click("保存标记")
    expect(loc(".page-task")).to_have_count(1)
    goto("materials/textbook")
    expect(loc(".materials-blank")).to_contain_text("还没有教材原本")
    task("dedicated book picker scopes history and opens the newly imported book even with other slides")
    click("导入教材")
    expect(loc(".job")).to_have_count(0)
    only_book = {"name": "无书名.pdf", "mimeType": "application/pdf", "buffer": textbook_pdf()}
    loc(".dropzone input").first.set_input_files(only_book)
    expect(page.get_by_label("无书名.pdf 的资料类型")).to_have_value("textbook")
    click("导入 1 份资料")
    expect(button("打开教材")).to_be_enabled(timeout=60000)
    expect(loc(".job")).to_have_count(1)
    expect(button("清除已结束记录")).to_have_count(0)
    click("打开教材")
    expect(page).to_have_url(re.compile(r"/compiler/study/[a-f0-9]+/page/1$"))
    expect(loc(".doc-sections")).to_contain_text("1.1 词法分析")
    loc(".doc-sections button").filter(has_text="1.1 词法分析").click()
    expect(page).to_have_url(re.compile(r"/page/3$"))
    click("资料库")
    expect(loc(".volume")).to_have_count(1)
    click("导入教材")
    loc(".dropzone input").first.set_input_files(only_book)
    click("导入 1 份资料")
    expect(loc(".job[data-state=duplicate]")).to_have_count(1, timeout=15000)
    click("查看教材")
    expect(loc(".volume")).to_have_count(1)
    expect(loc(".volume")).to_contain_text("上次读到第 3 页")

    task(
        "mixed folder: independent Word-style handout, sources and books; text, TOC, resume, type correction"
    )
    root = home / "练习课"
    lab = root / "lab1"
    (lab / "src").mkdir(parents=True)
    (lab / "README.md").write_text("# 上机任务\n阅读文件里的示例。", encoding="utf-8")
    (lab / "src" / "main.cpp").write_text("int main() {\n    return 123;\n}", encoding="utf-8")
    (lab / "demo.exe").write_bytes(b"not a program")
    (lab / "answer.zip").write_bytes(b"unused")
    (root / "作业2.md").write_text("# 课堂练习\n解释高速缓存。", encoding="utf-8")
    (root / "程序翻译方法.pdf").write_bytes(textbook_pdf())
    (root / "翻译程序设计.epub").write_bytes(textbook_epub())
    (root / "讲义.pdf").write_bytes(teaching_pdf())
    click("导入资料")
    click("清除已结束记录")
    expect(loc(".job")).to_have_count(0)
    page.get_by_label("导入课程").select_option("")
    loc(".dropzone input").last.set_input_files(root)
    expect(loc(".upload-row")).to_have_count(5)
    expect(page.get_by_label("课程名称")).to_have_value("练习课")
    expect(loc(".upload-project summary")).to_contain_text("2 个文件")
    loc(".upload-project summary").click()
    expect(loc(".file-list")).to_contain_text("src/main.cpp")
    expect(loc(".file-list")).not_to_contain_text("demo.exe")
    expect(loc(".file-list")).not_to_contain_text("answer.zip")
    expect(page.get_by_label("lab1.zip 的资料类型").locator("option:checked")).to_have_text("自动 · 实验")
    page.get_by_label("讲义.pdf 的资料类型").select_option("homework")
    capture("mixed-import")
    click("导入 5 份资料")
    expect(loc(".job[data-state=done]")).to_have_count(5, timeout=90000)
    click("进入课程")
    expect(loc(".course-choice")).to_contain_text("练习课")
    click("资料库")
    click("管理资料")
    select = page.get_by_label("讲义.pdf 的资料类型")
    expect(select).to_have_value("homework")
    select.select_option("")
    expect(select).to_have_value("")
    expect(select).to_be_enabled()
    press("Escape")
    loc("button[data-kind=lecture]").click()
    expect(loc(".slide-row")).to_have_count(1)
    loc("button[data-kind=homework]").click()
    expect(loc(".assignment")).to_have_count(1)
    loc(".assignment .task-links summary").click()
    expect(loc(".assignment .lesson-link").first).to_contain_text("同词：高速缓存")
    loc("button[data-kind=lab]").click()
    expect(loc(".project-row")).to_have_count(1)
    click("src/main.cpp")
    expect(loc(".source-preview")).to_contain_text("return 123;")
    expect(loc(".page-target")).to_contain_text("02")
    click("整页")
    expect(loc(".image-inner img")).to_be_visible()
    click("源码")
    click("资料库")
    loc("button[data-kind=textbook]").click()
    expect(loc(".volume")).to_have_count(2)
    expect(loc(".volume-outline button")).to_have_count(5)
    loc(".volume-outline button").filter(has_text="1.1 词法分析").click()
    expect(page).to_have_url(re.compile("/page/3$"))
    expect(loc(".doc-sections button.active")).to_contain_text("1.1 词法分析")
    expect(loc(".image-inner img")).to_be_visible()
    click("文字")
    expect(loc(".text-body")).to_contain_text("字符流")
    click("跳转页码")
    loc(".print-page summary").click()
    page.get_by_label("当前书内页码").fill("1")
    click("校准页码")
    expect(button("书内页")).to_have_attribute("aria-pressed", "true")
    page.get_by_label("页码", exact=True).fill("2")
    click("前往")
    expect(loc(".side-footer")).to_contain_text("书内第 2 页")
    expect(loc(".text-body")).to_contain_text("预测分析器")
    # The catalogue and saved page can arrive before a large course snapshot.
    # Clicking the shelf must never open the importer in the meantime.
    held = []
    page.route("**/api/course/*", lambda route: held.append(route), times=1)
    with page.expect_response(lambda r: r.request.method == "GET" and r.url.endswith("/study")):
        page.reload()
    expect(button("资料库")).to_be_disabled()
    expect(button("搜索课程内容")).to_be_disabled()
    held[0].continue_()
    click("资料库")
    expect(loc(".import-modal")).to_have_count(0)
    expect(loc(".volume").first).to_contain_text("上次读到第 4 页")
    capture("books")
    click("继续阅读")
    expect(page).to_have_url(re.compile("/page/4$"))
    click("课件学习")
    expect(loc(".course-choice")).to_contain_text("1 份课件")
    expect(loc(".term-ref")).to_contain_text("教材")
    loc(".term-ref .source-link").filter(has_text="教材").first.click()
    expect(page).to_have_url(re.compile("/page/2/"))
    page.set_viewport_size({"width": 390, "height": 844})
    click("资料库")
    capture("books-mobile")
    loc(".volume").last.locator(".volume-outline button").last.click()
    click("文字")
    expect(loc(".text-body")).to_contain_text("单词序列")
    assert loc(".reader-header").evaluate("e=>e.scrollWidth<=e.clientWidth")
    assert page.evaluate("document.documentElement.scrollWidth===innerWidth")
    assert len(Stub.requests) == 6
    check_map(page, base, model, goto, click, button, capture, task)
    assert not errors, errors[:10]


def check_map(page, base, model, goto, click, button, capture, task):
    loc = page.locator
    press = page.keyboard.press
    before = len(Stub.requests)
    task("map: source, frame hotspots, step cues, zoom, keyboard, local explanation and persistence")
    page.set_viewport_size({"width": 1440, "height": 900})
    goto("map/compiler-04/136/15")
    expect(loc(".staged-tools b")).to_have_text("15 / 81", timeout=30000)
    if button("还原分步画面").count():
        click("还原分步画面")
        expect(button("对照原图")).to_be_visible(timeout=550000)
    expect(loc(".step-cue")).to_contain_text("r6")
    loc(".staged-image").get_by_role("button", name="解释：ACTION", exact=True).first.click()
    expect(loc(".step-meaning")).to_contain_text("移进")
    click("返回步骤变化")
    press("ArrowRight")
    expect(loc(".staged-tools b")).to_have_text("16 / 81")
    expect(loc(".event-in").first).to_contain_text("共 4 处")
    expect(loc(".staged-image img")).to_be_visible()
    assert loc(".staged-image img").evaluate("e=>e.naturalWidth>0")
    click("关键 20 处")
    expect(loc(".staged-list [aria-current=true]")).to_contain_text("r6")
    capture("step-focus")
    click("放大分步画面")
    expect(loc(".staged-canvas.zoomed")).to_be_visible()
    assert loc(".staged-canvas").evaluate("e=>e.scrollWidth>e.clientWidth && e.scrollHeight>e.clientHeight")
    click("适合窗口")
    click("问这一步")
    click("查本步讲解")
    expect(loc(".step-response")).to_contain_text("第 15 步")
    click("存到本页笔记")
    press("Escape")
    expect(loc(".step-question")).to_have_count(0)
    expect(loc(".staged-tools b")).to_have_text("16 / 81")
    press("End")
    expect(loc(".staged-tools b")).to_have_text("81 / 81")
    page.get_by_label("查找步骤").fill("为什么 ^")
    loc(".staged-list button").first.click()
    expect(loc(".staged-tools b")).to_have_text("15 / 81")
    press("Escape")
    expect(loc(".staged-modal")).to_have_count(0)
    click("本地接入")
    expect(loc(".atlas-connect pre").last).to_contain_text(base + "/api/course/compiler/atlas/query")
    mcp = json.loads(loc(".atlas-connect pre").first.inner_text())["mcpServers"]["lecture-compiler"]
    assert mcp["command"] == "node" and mcp["args"][-1] == base.rsplit(":", 1)[1]
    press("Escape")
    click("打开原课件")
    expect(loc(".image-inner img")).to_have_attribute("src", re.compile("/80.png"))
    click("查看原图")
    expect(loc(".image-inner img")).to_have_attribute("src", re.compile("/136.png"))
    click("分步预览")
    click("笔记")
    expect(page.get_by_label("本页笔记")).to_have_value(re.compile("第 16 步"))
    page.reload()
    click("分步读图 · 81")
    expect(loc(".staged-tools b")).to_have_text("15 / 81")
    press("Escape")
    goto("map/compiler-04/136")
    task(
        "map: personal corrections and reset; proposal approval and scoped step question via a loopback stub"
    )
    click("校正此页")
    page.get_by_label("小标题", exact=True).fill("临时校正用于测试")
    page.get_by_label("我的讲解", exact=True).fill("个人校正不能从只读接口读取")
    click("保存校正")
    expect(loc(".atlas-paper h1")).to_have_text("临时校正用于测试")
    page.reload()
    expect(loc(".atlas-paper h1")).to_have_text("临时校正用于测试")
    assert (
        "临时校正"
        not in page.request.get(
            base + "/api/course/compiler/atlas/query?view=page&deck=compiler-04&n=136"
        ).text()
    )
    click("编辑校正")
    click("撤销本页校正")
    expect(loc(".atlas-paper h1")).to_have_text("同一规范族改填 SLR 表")
    click("学习设置")
    click("AI 与模型连接")
    click("模型 API")
    for label, value in [
        ("接口地址", model),
        ("模型名称", "atlas-test"),
        ("API 密钥", "ephemeral-fixture"),
        ("每日调用上限", "12"),
    ]:
        page.get_by_label(label, exact=True).fill(value)
    click("保存设置")
    click("本机核图")
    loc(".atlas-choices button").filter(has_text="P135").click()
    assert len(Stub.requests) == before
    click("确认发送 2 张小图")
    expect(loc(".atlas-proposal")).to_have_count(1)
    assert len(Stub.requests) == before + 1
    parts = Stub.requests[-1]["messages"][-1]["content"]
    assert len(parts) == 3 and "135" in parts[0]["text"] and "136" in parts[0]["text"]
    assert "个人校正" not in parts[0]["text"]
    for part in parts[1:]:
        with Image.open(BytesIO(base64.b64decode(part["image_url"]["url"].split(",")[1]))) as thumb:
            assert max(thumb.size) == 320
    expect(loc(".atlas-paper h1")).to_have_text("同一规范族改填 SLR 表")
    click("返回选页")
    click("确认发送 2 张小图")
    expect(loc(".atlas-inspect")).to_contain_text("已复用")
    loc(".atlas-proposal input").check()
    click("采用并标为已确认 · 1 页")
    expect(loc(".atlas-paper h1")).to_have_text("只在四个格子归约")
    assert len(Stub.requests) == before + 1
    click("分步读图 · 81")
    expect(loc(".staged-tools b")).to_have_text("15 / 81")
    click("问这一步")
    page.get_by_label("分步问题").fill("为什么不填满？")
    page.get_by_label("附上第 15 步画面").check()
    click("问 AI · 含图")
    expect(loc(".step-response")).to_contain_text("本机模拟回答")
    assert len(Stub.requests) == before + 2
    assert len(Stub.requests[-1]["messages"]) == 2
    sent = Stub.requests[-1]["messages"][-1]["content"]
    assert len(sent) == 2 and "FOLLOW" in sent[0]["text"] and "只在四个格子归约" not in sent[0]["text"]
    picture = base64.b64decode(sent[1]["image_url"]["url"].split(",")[1])
    assert (
        picture == page.request.get(base + "/api/course/compiler/atlas/frame/compiler-04/136/15.png").body()
    )
    click("问 AI · 含图")
    expect(loc(".step-response")).to_contain_text("已缓存")
    assert len(Stub.requests) == before + 2
    press("Escape")
    page.set_viewport_size({"width": 375, "height": 760})
    click("放大分步画面")
    assert loc(".staged-modal").evaluate("e=>e.scrollWidth<=e.clientWidth")
    expect(loc(".staged-canvas.zoomed i").first).to_be_in_viewport(ratio=0.99)
    assert loc(".staged-canvas.zoomed").evaluate("""e => {
        const b=e.querySelector('i')?.getBoundingClientRect(), v=e.getBoundingClientRect()
        return b && b.left>=v.left && b.right<=v.right && b.top>=v.top && b.bottom<=v.bottom
    }""")
    capture("mobile-zoom")
    press("Escape")
    click("编辑校正")
    click("撤销本页校正")
    expect(loc(".atlas-paper h1")).to_have_text("同一规范族改填 SLR 表")
    assert page.evaluate("document.documentElement.scrollWidth===innerWidth")

    task("map: reproduce a disputed arc, switch parser and resume the same click on mobile")
    goto("map/compiler-04/157/12")
    stage = loc("dialog.staged-modal")
    stage.get_by_role("button", name="用本页例题推演").click()
    workshop = loc("dialog.workshop-modal")
    expect(workshop.locator(".item-box")).to_contain_text("I6、I9")
    expect(workshop.locator(".work-input")).not_to_be_visible()
    assert workshop.evaluate("e=>e.scrollWidth<=e.clientWidth")
    click("ACTION / GOTO")
    expect(workshop).to_contain_text("2 个冲突格")
    workshop.locator(".work-setup").click()
    workshop.locator(".work-input select").nth(1).select_option("LR(1)")
    click("更新推演")
    click("I5")
    expect(workshop.locator(".outgoing")).to_contain_text("I11")
    expect(workshop.locator(".outgoing")).to_contain_text("e")
    press("ArrowRight")
    press("Escape")
    expect(stage.locator(".staged-tools b")).to_contain_text("12 /")
    stage.get_by_role("button", name="项目核对", exact=True).click()
    expect(loc(".lr-transition")).to_contain_text("原稿标作 d")
    expect(loc(".lr-merge")).to_contain_text("I9 按 B→c 归约")
    assert loc(".lr-inspector").evaluate("e=>e.scrollWidth<=e.clientWidth")
    loc(".lr-merge").get_by_role("button", name="I6", exact=True).click()
    expect(loc(".lr-focus")).to_contain_text("[A→c·,d]")
    press("Escape")
    task("map: compare the same item core using FOLLOW or one lookahead")
    goto("map/compiler-04/139/lr/5")
    expect(loc(".lr-alert")).to_contain_text("b 列冲突")
    click("P147 · LR(1)")
    expect(loc(".lr-clear")).to_contain_text("没有冲突")
    expect(loc(".lr-focus")).to_contain_text("[B→a·,b]")
    loc(".lr-transition .link-btn").click()
    expect(loc(".staged-tools b")).to_contain_text("10 /")
    press("Escape")
    task("map: preserve the incoming edge on a state with more than one predecessor")
    goto("map/compiler-04/117/9")
    stage.get_by_role("button", name="项目核对", exact=True).click()
    expect(page).to_have_url(re.compile("/117/lr/4/4$"))
    expect(loc(".lr-jump button")).to_have_text("I4")
    expect(loc(".lr-transition .link-btn")).to_contain_text("第 9 步")
    page.reload()
    expect(loc(".lr-jump button")).to_have_text("I4")
    loc(".lr-transition .link-btn").click()
    expect(loc(".staged-tools b")).to_contain_text("9 /")
    press("Escape")
    goto("map/compiler-04/136/lr/1")
    expect(loc(".lr-focus")).to_contain_text("不能提前接受")
    expect(loc(".lr-focus .lr-line")).to_contain_text("+")
    expect(loc(".lr-alert")).to_have_count(0)
    press("Escape")
    task("map: recover the missing regex delimiters, cross-link a production, search exactly by notation")
    page.set_viewport_size({"width": 1366, "height": 840})
    goto("map/compiler-03/35")
    loc(".formula-shelf > summary").click()
    expression = "(a|b)*(aa|bb)(a|b)*"
    expect(loc(".expression-line code")).to_have_text(expression)
    loc(".expression-line code").click()
    card = page.get_by_role("dialog", name="公式释义")
    expect(card.locator("dt")).to_have_text(["a", "b"])
    expect(card).to_contain_text("零次或多次")
    press("Escape")
    loc(".expression-links summary").click()
    expect(loc(".expression-links button")).to_have_count(10)
    click("3 章 · P118")
    expect(page).to_have_url(re.compile("/map/compiler-03/118$"))
    shelf = loc(".formula-shelf")
    if not shelf.evaluate("el=>el.open"):
        shelf.locator("summary").first.click()
    backlink = loc(".expression-links summary").filter(has_text="10 页含相同右式")
    expect(backlink).to_have_count(1)
    press("Control+k")
    click("公式")
    page.get_by_label("全课搜索").fill(expression)
    expect(loc(".result-list>button")).to_have_count(11)
    page.get_by_label("全课搜索").fill(expression.upper())
    expect(loc(".result-list>button")).to_have_count(0)
    page.get_by_label("全课搜索").fill(expression)
    loc(".result-list>button").first.click()
    expect(page).to_have_url(re.compile("/study/compiler-02/page/47$"))
    click("术语库")
    click("隐含概念 24")
    expect(loc(".term-list > button")).to_have_count(24)
    loc(".term-list > button").filter(has_text="move 运算").click()
    expect(loc(".term-clue")).to_contain_text("J={3,4}")
    loc(".term-clue summary").click()
    expect(loc(".term-clue details p")).to_contain_text("{3,4,5}")
    loc(".term-list > button").filter(has_text="交叉编译").click()
    expect(loc(".term-clue")).to_contain_text("T 形图")
    loc(".term-clue summary").click()
    expect(loc(".term-clue details p")).to_contain_text("运行平台")
    loc(".term-clue button.link-btn").click()
    expect(page).to_have_url(re.compile("/map/compiler-01/17/3$"))
    expect(loc(".staged-tools b")).to_have_text("3 / 5")
    press("Escape")
    task("map: opposite quantifiers compared against independent definitions")
    goto("map/compiler-07/16")
    expect(loc(".claim-compare")).to_contain_text("不可能只有综合属性")
    loc(".claim-compare button").filter(has_text="第 30 页").click()
    expect(page).to_have_url(re.compile("/map/compiler-07/30$"))
    task("map: compare semantic actions and land on the first original reveal")
    goto("map/compiler-07/71")
    expect(loc(".claim-compare mark")).to_have_text(["top()", "pop()", "pop()"])
    loc(".claim-compare button").filter(has_text="第 66 步").click()
    expect(loc(".staged-tools b")).to_have_text("66 / 70")
    expect(loc(".staged-modal")).to_contain_text("退栈后才能向父表登记")
    press("Escape")
    goto("map/compiler-07/98")
    expect(loc(".claim-compare mark")).to_have_text("category=variable;")
    loc(".claim-compare button").click()
    expect(loc(".staged-tools b")).to_have_text("48 / 119")
    expect(loc(".staged-modal")).to_contain_text("别漏掉类别恢复")
    press("Escape")
    task("map: read a worked example against the same section's algorithm from the map and reader")
    goto("map/compiler-04/146")
    linked = loc(".figure-actions .atlas-step-btn")
    expect(linked).to_contain_text("对照例题")
    linked.click()
    expect(loc(".method-figure img")).to_have_attribute("alt", "同节算法原图 P146")
    # The I5 link above saved step 10 of the same example (P147).
    expect(loc(".staged-tools b")).to_have_text("10 / 15")
    press("Home")
    expect(loc(".staged-tools b")).to_have_text("1 / 15")
    press("ArrowRight")
    expect(loc(".staged-tools b")).to_have_text("2 / 15")
    click("步骤目录")
    expect(loc(".staged-list")).to_be_visible()
    click("算法 P146")
    click("放大算法原图")
    assert loc(".method-figure").evaluate("e=>e.scrollWidth>e.clientWidth")
    click("缩小算法原图")
    press("Escape")
    expect(loc(".staged-modal")).to_have_count(0)
    goto("study/compiler-08/page/9")
    loc(".stage-ribbon .atlas-step-btn").click()
    expect(loc(".method-figure img")).to_have_attribute("alt", "同节算法原图 P9")
    click("算法 P10")
    expect(loc(".method-figure img")).to_have_attribute("alt", "同节算法原图 P10")
    press("Escape")
    goto("map/compiler-04/150/29/149")
    expect(loc(".rule-nav")).to_contain_text("第 8 行")
    expect(loc(".method-pair p")).to_contain_text("r3")
    click("下一处算法对照")
    expect(loc(".staged-tools b")).to_have_text("30 / 39")
    expect(loc(".method-pair p")).to_contain_text("r4")
    click("放大算法原图")
    expect(loc(".method-band")).to_be_in_viewport(ratio=0.4)
    click("问这一步")
    click("查本步讲解")
    expect(loc(".step-response")).to_contain_text("算法 P149")
    press("Escape")
    press("Escape")
    goto("map/compiler-02/82/25/80")
    page.set_viewport_size({"width": 360, "height": 780})
    expect(loc(".method-tabs button")).to_have_count(4)
    loc(".method-pair").scroll_into_view_if_needed()
    expect(loc(".rule-nav")).to_contain_text("第 14–16 行")
    assert loc(".staged-grid").evaluate("e=>e.clientWidth>=e.scrollWidth")
    press("Escape")
    page.set_viewport_size({"width": 1440, "height": 900})
    task("map: filter original diagrams and practise native cells without treating a blank as zero")
    goto("map/compiler-03/22")
    click("原页")
    facet = page.get_by_label("原页筛选")
    expect(facet).to_contain_text("原表与练习 · 43 页")
    facet.select_option("tables")
    page.get_by_label("搜索知识地图").fill("3:22")
    expect(loc(".index-item")).to_have_count(1)
    expect(loc(".index-item")).to_contain_text("可练 8 格")
    loc(".table-shelf > summary").click()
    click("遮住自测")
    expect(loc(".grid-recall")).to_contain_text("行 0 · 列 a")
    click("查看原值")
    expect(loc(".grid-recall code")).to_have_text("1")
    click("再练一次")
    expect(loc(".grid-recall")).to_contain_text("行 0 · 列 b")
    for _ in range(8):
        click("查看原值")
        click("记住了")
    expect(loc(".grid-recall")).to_contain_text("已完成这张表的 8 格练习")
    click("重练")
    expect(loc(".grid-progress")).to_contain_text("0 / 8")
    press("Escape")
    goto("map/compiler-04/75")
    page.set_viewport_size({"width": 390, "height": 844})
    loc(".table-shelf > summary").click()
    click("遮住自测")
    expect(loc(".grid-dialog .unfilled")).to_have_count(6)
    expect(loc(".grid-dialog .test-cell")).to_have_count(43)
    loc(".grid-dialog .test-cell button").nth(1).click()
    click("查看原值")
    expect(loc(".grid-recall code")).to_have_text("⋖")
    assert loc(".grid-dialog").evaluate("e=>e.scrollWidth<=e.clientWidth")
    press("Escape")
    task("map: compare printed priority tables, repair both inequalities and check the impossible example")
    page.set_viewport_size({"width": 1366, "height": 840})
    goto("map/compiler-04/88")
    expect(loc(".table-launch")).not_to_contain_text("原表自测")
    loc(".table-launch > button").first.click()
    status = loc(".fg-status strong")
    expect(status).to_have_text("41 / 43 格符合")
    expect(loc(".fg-check button[data-bad]")).to_have_count(2)
    page.get_by_label("f(i)", exact=True).fill("7")
    expect(status).to_have_text("42 / 43 格符合")
    page.get_by_label("f())", exact=True).fill("7")
    expect(status).to_have_text("43 / 43 格符合")
    click("还原")
    expect(status).to_have_text("41 / 43 格符合")
    click("P96 原值")
    expect(status).to_have_text("43 / 43 格符合")
    click("构造一组")
    expect(status).to_have_text("43 / 43 格符合")
    press("Escape")
    goto("map/compiler-04/89")
    loc(".table-launch > button").first.click()
    expect(loc(".fg-guide")).to_contain_text("这组约束无解")
    press("Escape")
    task("map: trace bound arrows, compare with the matrix, then inspect the discrepant animation")
    goto("map/compiler-04/91")
    loc(".net-launch > button").click()
    expect(loc(".net-score")).to_contain_text("28 / 43")
    expect(loc(".net-tally")).to_contain_text("6 条出边")
    expect(loc(".net-projection button[data-wrong]")).to_have_count(5)
    click("第 82 步")
    expect(loc(".net-delta")).to_contain_text("g(^) → f(#)")
    click("按表重建")
    expect(loc(".net-score")).to_contain_text("43 / 43")
    click("选择 f(+)")
    expect(loc(".net-tally")).to_contain_text("可达 6 个结点")
    click("选择 g(#)")
    expect(loc(".net-tally")).to_contain_text("可达 2 个结点")
    page.set_viewport_size({"width": 360, "height": 780})
    assert loc(".net-scroll").evaluate("e=>e.clientWidth>=e.scrollWidth")
    click("回看第 82 步")
    expect(loc(".step-arrow")).to_contain_text("g(#) → f(^)")
    press("Escape")
    goto("map/compiler-03/34/graph")
    expect(loc(".net-next").first).to_contain_text("自环")
    loc('.node-hit[title="2"]').click()
    expect(loc(".net-current")).to_have_text("2")
    press("Escape")
    task("map: derive data flow, test a suspicious KILL cell and reverse a loop-carried dependence")
    goto("map/compiler-08/111/flow")
    expect(loc(".fl-count")).to_contain_text("20 / 21")
    expect(loc(".fl-proof")).to_contain_text("{$1,$2}")
    click("代入原表这一格")
    expect(loc(".fl-proof")).to_contain_text("{a,b,$1,$2}")
    click("恢复复算值")
    assert loc(".fl-dialog").evaluate("e=>e.scrollWidth<=e.clientWidth")
    click("原稿 P110")
    expect(loc(".fl-figure img")).to_be_visible()
    press("Escape")
    expect(loc(".table-launch button").filter(has_text="原表自测")).to_have_count(1)
    page.set_viewport_size({"width": 1366, "height": 840})
    goto("map/compiler-08/143/flow")
    expect(loc(".fl-chains")).to_contain_text("ud(106, i) = {103, 106}")
    loc(".fl-peer").filter(has_text="106.").click()
    expect(loc(".fl-proof")).to_contain_text("du(106, i) = {106, 109, 110, 113}")
    press("Escape")
    goto("map/compiler-08/103")
    loc(".table-launch button").filter(has_text="复算数据流").first.click()
    click("表 2 · 出口 {c}")
    expect(loc(".fl-count")).to_contain_text("9 / 9")
    expect(loc(".fl-matrix")).to_contain_text("{c}")
    press("Escape")
    goto("map/compiler-03/22")
    click("问这页")
    # Reloading the I4 link cleared the session-only model. This is the
    # settings shortcut, not the mode switch used when a model is active.
    expect(button("本地查阅 · 打开问答设置")).to_be_visible()
    expect(button("AI 问答")).to_have_count(0)
    page.get_by_label("输入问题").fill("δ(0, a)")
    click("发送问题")
    expect(loc(".reply").last).to_contain_text("查原表")
    expect(loc(".reply").last).to_contain_text("列「a」：1")
    page.get_by_label("输入问题").fill("交叉编译是什么意思？")
    click("发送问题")
    expect(loc(".reply").last).to_contain_text("T 形图")
    loc(".reply-refs .source-link").filter(has_text="第 3 步").last.click()
    expect(loc(".staged-tools b")).to_have_text("3 / 5")
    press("Escape")
    assert len(Stub.requests) == before + 2


if __name__ == "__main__":
    cli = ArgumentParser()
    cli.add_argument("--dist", type=Path, help="Test a staged Vite build before replacing the running UI.")
    cli.add_argument(
        "--atlas", action="store_true", help="Only exercise the map, frame reader and local integration."
    )
    args = cli.parse_args()
    with isolated_app(args.dist) as target, sync_playwright() as pw:
        browser = pw.chromium.launch(ignore_default_args=["--hide-scrollbars"])
        p = browser.new_page(viewport={"width": 1440, "height": 900})
        try:
            run(p, *target, atlas_only=args.atlas)
            print("Browser checks passed. No external model requests.")
        except BaseException:
            p.screenshot(path=str(CHECKS / "e2e-error.png"))
            print("Page:", p.url)
            raise
        finally:
            browser.close()
