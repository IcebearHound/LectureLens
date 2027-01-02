"""End-to-end import to article, recovery and PDF; synthetic files and loopback only."""

from argparse import ArgumentParser
from http.server import BaseHTTPRequestHandler
from pathlib import Path
import base64
import json

from playwright.sync_api import expect, sync_playwright

from e2e import CHECKS, isolated_app
from fixtures import generated_story, studio_story, teaching_pdf


class Writer(BaseHTTPRequestHandler):
    requests = []

    def do_POST(self):
        assert self.path == "/v1/chat/completions"
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert req["model"] == "test-only"
        assert self.headers.get("Authorization") == "Bearer temporary-key"
        self.requests.append(req)
        content = req["messages"][-1]["content"]
        if isinstance(content, list) and content[0]["text"].startswith("请用中文解释框内内容"):
            answer = "模型返回的选区答复"
        elif isinstance(content, str) and content.startswith(("引用材料（仅供参考）", "课程包引用材料 [1]")):
            answer = "模型返回的选文答复"
        else:
            source = json.loads(content[0]["text"] if isinstance(content, list) else content)
            if "slides" in source:
                answer = json.dumps(generated_story())
            else:
                answer = json.dumps({"items": ["测试译文：" + s for s in source["items"]]})
        body = json.dumps({"choices": [{"message": {"content": answer}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def check_translation_filters(page):
    # Add controlled OCR and translation issues to a *browser-only* copy.
    def overlay(route):
        response = route.fetch()
        book = response.json()
        for p in book["pages"]:
            p.update(noText=False, issues=0, parts=[dict(type="text", en="Caption", zh="标题")])
        a, b, c = book["pages"][:3]
        a["parts"].extend(dict(type="keep", en=f"x[{i}]") for i in range(6))
        a["parts"].append(dict(type="text", en="Less than", zh="小于", flag="split"))
        b["parts"].append(dict(type="text", en="Header", zh="页眉", ocr=True))
        b["parts"].extend(dict(type="text", en=f"label[{i}", ocr=True, unclearScan=True) for i in range(4))
        c["parts"].append(dict(type="text", en="Label", flag="original", broken=True))
        a["issues"] = b["issues"] = c["issues"] = 1
        b["issues"] += 4
        route.fulfill(json=book)

    page.route("**/api/course/*/translations/*", overlay, times=1)
    page.reload()
    loc = page.locator
    loc(".parallel-tools").get_by_text("待核").click()
    expect(loc(".parallel-scopes span")).to_have_text(["3", "2", "2"])
    loc(".parallel-scopes button").last.click()
    expect(loc(".parallel-hits button")).to_have_text(["P2", "P3"])
    loc(".parallel-hits button").first.click()
    expect(loc(".parallel-part.match")).to_have_count(5)
    expect(loc(".parallel-originals")).to_have_count(0)
    loc(".parallel-hits button").last.click()
    expect(loc(".parallel-part.match small")).to_have_text("保留原文 · 原文缺字")
    loc(".parallel-scopes button").nth(1).click()
    expect(loc(".parallel-hits button")).to_have_text(["P1", "P3"])
    loc(".parallel-hits button").first.click()
    expect(loc(".parallel-part.match small")).to_have_text("分段机译，核对语序")
    expect(loc(".parallel-originals summary")).to_contain_text("6 段")
    page.get_by_placeholder("搜全文中英文").fill("Caption")
    expect(loc(".parallel-hits button")).to_have_count(0)
    loc(".parallel-tools").get_by_text("待核").click()
    page.get_by_placeholder("搜全文中英文").fill("x[4]")
    expect(loc(".parallel-part.match")).to_have_text("x[4]")
    expect(loc(".parallel-originals")).to_have_count(0)
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")


def run(page, base, endpoint):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("response", lambda res: errors.append((res.url, res.status)) if res.status >= 400 else None)
    page.set_default_timeout(10000)
    loc = page.locator

    def button(s):
        return page.get_by_role("button", name=s, exact=True)

    def close():
        page.keyboard.press("Escape")

    def field(label, value):
        page.get_by_label(label, exact=True).fill(value)

    page.goto(base)
    button("跳过导览").click()
    loc(".tour-choices button").click()
    field("课程名称", "操作系统")
    loc(".dropzone input").first.set_input_files(
        {"name": "01 存储系统.pdf", "mimeType": "application/pdf", "buffer": teaching_pdf()}
    )
    loc(".import-enhance input").check()
    button("导入 1 份资料").click()
    expect(loc(".studio-modal")).to_be_visible(timeout=70000)
    expect(loc(".recent-import")).to_contain_text("操作系统")
    expect(loc(".studio-pick input:checked")).to_have_count(1)
    button("模型 API").click()
    field("接口地址", endpoint)
    field("模型名称", "test-only")
    field("API 密钥", "temporary-key")
    expect(page.get_by_label("推理等级", exact=True)).to_be_hidden()
    expect(loc(".generation-extra summary")).to_contain_text("高推理")
    loc(".generation-extra summary").click()
    expect(page.get_by_label("推理等级", exact=True)).to_have_value("high")
    page.get_by_label("输出上限（token）").fill("6000")
    page.get_by_label("温度（0–2）").fill("0")
    loc(".generation-extra summary").click()
    expect(loc(".generation-extra summary")).to_contain_text("6000 token · 温度 0")
    field("每日调用上限", "0")
    button("预览处理范围").click()
    expect(button("制作 1 节")).to_be_disabled()
    button("预览").first.click()
    expect(loc(".studio-peek")).to_contain_text("存储最近访问的数据副本")
    expect(loc(".studio-peek")).to_contain_text("reviewTargets")
    close()
    button("修改").click()
    field("每日调用上限", "3")
    button("预览处理范围").click()

    def select_image():
        button("核对附图").first.click()
        button("查看第 3 页原图").click()
        expect(loc(".figure-detail img")).to_have_js_property("naturalWidth", 1920)
        button("下一张原图").click()
        expect(loc(".figure-detail")).to_contain_text("第 4 页原图")
        close()
        expect(loc(".figure-option input:checked")).to_have_count(0)
        expect(page.get_by_label("附上第 2 页原图", exact=True)).to_have_count(0)
        page.get_by_label("附上第 3 页原图", exact=True).check()
        button("更新附图预览").click()
        expect(loc(".planned-line")).to_contain_text("附图 P3")

    select_image()
    button("预览").first.click()
    image = loc(".studio-peek img")
    expect(image).to_have_count(1)
    expected = page.request.get(image.evaluate("e=>e.src")).body()
    close()
    button("先试一节").click()
    assert len(Writer.requests) == 0
    button("制作 1 节").click()
    unit = studio_story()
    first = loc(".finished-line").filter(has_text=unit["title"])
    expect(first).to_be_visible(timeout=25000)
    assert len(Writer.requests) == 1
    sent = Writer.requests[0]["messages"][-1]["content"]
    assert len(sent) == 2 and json.loads(sent[0]["text"])["figures"] == [3]
    assert base64.b64decode(sent[1]["image_url"]["url"].split(",", 1)[1]) == expected
    assert Writer.requests[0]["reasoning_effort"] == "high"
    assert Writer.requests[0]["max_completion_tokens"] == 6000 and Writer.requests[0]["temperature"] == 0
    assert "temporary-key" not in page.evaluate("JSON.stringify(localStorage)")
    first.locator("button").first.click()
    expect(loc(".studio-lesson h1")).to_have_text(unit["title"])
    address = page.url
    assert "/lesson/" in address
    loc(".exam-checks > summary").click()
    loc(".exam-question > summary").click()
    expect(loc(".exam-question")).to_contain_text(generated_story()["checks"][0]["mistake"])
    button("回看第 3 步推导").click()
    expect(page).to_have_url(address + "~3")
    button("考点精讲").click()
    expect(loc(".exam-sheet")).to_contain_text("精讲自查 · 1 题")
    button("回到正文").click()
    expect(page).to_have_url(address + "~3")
    button("上一步").first.click()
    expect(page).to_have_url(address + "~2")
    expect(loc(".logic-prose")).to_contain_text(unit["steps"][1]["why"])
    expect(loc(".lesson-table tr.selected")).to_contain_text("未命中")
    caption_term = loc(".logic-detail figcaption .inline-term").filter(has_text="高速缓存")
    expect(caption_term).to_have_css("cursor", "pointer")
    assert caption_term.evaluate("(el) => el.offsetWidth < el.parentElement.clientWidth")
    button("放大第 3 页").first.click()
    expect(loc(".article-zoom img")).to_be_visible()
    close()
    button("连起来读").click()
    expect(loc(".read-all li")).to_have_count(3)
    expect(loc(".read-all .explain-why").first).to_have_css("display", "block")
    button("回看第 3 步 · 第二次").click()
    expect(page).to_have_url(address + "~3")
    expect(loc(".logic-prose")).to_contain_text(unit["steps"][2]["why"])
    expect(loc(".lesson-table tr.selected")).to_contain_text("第二次")
    expect(button("放大第 4 页")).to_be_visible()
    button("再走一遍").click()
    expect(page).to_have_url(address)
    expect(loc(".logic-prose")).to_contain_text(unit["steps"][0]["why"])
    button("下一步").click()
    loc(".lesson-chips button").last.click()
    expect(loc(".term-body")).to_contain_text("容量不够")
    loc(".quiz-choices button").nth(1).click()
    expect(loc(".quiz-result.pass")).to_contain_text("第二次才命中")
    button("收藏本页").click()
    button("笔记").click()
    field("本页笔记", "独立用例的笔记")
    button("精讲工坊").click()
    button("核查遗漏").click()
    expect(loc(".audit-counts")).to_contain_text("逐步引证")
    loc(".audit-counts button").nth(2).click()
    expect(loc(".audit-result")).to_have_count(3)
    button("制作精讲").click()
    button("预览处理范围").click()
    expect(loc(".planned")).to_contain_text("已讲过 3 页")
    expect(loc(".planned")).to_contain_text("可补讲 P6")
    expect(loc(".planned-line input:checked")).to_have_count(1)
    loc(".planned-past > summary").click()
    button("全选本份（含重做）").click()
    expect(loc(".planned-line input:checked")).to_have_count(2)
    button("清空本份").click()
    expect(loc(".planned-line input:checked")).to_have_count(0)
    expect(loc(".planned-past")).to_contain_text("已讲过")
    button("学习成果").click()
    button("隐藏这节精讲").click()
    hidden = loc(".finished-deck summary").filter(has_text="已隐藏")
    expect(hidden).to_have_text("已隐藏 · 1 节")
    expect(button("隐藏这节精讲")).to_have_count(0)
    hidden.click()
    button("恢复").click()
    expect(hidden).to_have_count(0)
    expect(first).to_be_visible()
    first.locator("button").first.click()
    expect(page).to_have_url(address)
    button("笔记").click()
    expect(page.get_by_label("本页笔记")).to_have_value("独立用例的笔记")
    button("术语库").click()
    loc(".term-sources button").filter(has_text="精讲词表").click()
    expect(loc(".term-list")).to_contain_text("替换策略")
    loc(".term-list button").filter(has_text="替换策略").click()
    button("回到这节精讲").click()
    expect(loc(".term-title")).to_contain_text("替换策略")
    button("搜索课程内容").click()
    loc(".search-input input").fill("替换策略")
    expect(loc(".search-modal")).to_contain_text("精讲词表")
    close()
    assert len(Writer.requests) == 1
    button("精讲工坊").click()
    button("全文翻译").click()
    expect(loc(".setup-window .studio-offline option")).to_have_count(3)
    loc(".setup-window .depth-options button").last.click()
    expect(loc(".setup-charge")).to_contain_text("消耗")
    expect(loc(".session-profiles select option:checked")).to_contain_text("test-only")
    button("使用此设置").click()
    loc(".generation-extra summary").click()
    expect(page.get_by_label("推理等级", exact=True)).to_have_value("high")
    page.get_by_label("推理等级", exact=True).select_option("low")
    button("预览处理范围").click()
    expect(button("开始翻译")).to_be_visible()
    assert len(Writer.requests) == 1
    button("开始翻译").click()
    expect(loc(".work-progress").first).to_contain_text("翻译 · 已完成", timeout=25000)
    expect(loc(".finished-line a")).to_have_text("双语 PDF")
    expect(button("阅读中英对照")).to_be_visible(timeout=25000)
    assert len(Writer.requests) == 2
    assert Writer.requests[-1]["reasoning_effort"] == "low"
    button("阅读中英对照").click()
    expect(loc(".parallel-reader")).to_be_visible()
    page.get_by_placeholder("搜全文中英文").fill("测试译文")
    loc(".parallel-hits button").last.click()
    expect(loc(".parallel-part.match").first).to_be_visible()
    page.set_viewport_size(dict(width=375, height=820))
    expect(button("精讲工坊")).to_be_visible()
    expect(loc(".parallel-part.match").first).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    with page.expect_download() as pending:
        page.get_by_label("下载双语 PDF").click()
    assert pending.value.path().read_bytes().startswith(b"%PDF")
    check_translation_filters(page)
    page.goto(address + "~3")
    expect(loc(".studio-lesson")).to_be_visible()
    page.reload()
    expect(loc(".lesson-table tr.selected")).to_contain_text("第二次")
    expect(loc(".logic-prose")).to_contain_text(unit["steps"][2]["why"])
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert loc(".worked-story li > i").last.evaluate(
        "(el) => el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))"
    )
    expect(loc(".quiz-result.pass")).to_be_visible()
    button("回顾这一讲的推理与例子").click()
    expect(loc(".formatted").last).to_contain_text("第二次访问")
    assert len(Writer.requests) == 2
    assert not errors, errors


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--dist", type=Path)
    with (
        isolated_app(parser.parse_args().dist, seed=False, handler=Writer) as (base, endpoint, home),
        sync_playwright() as pw,
    ):
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1366, "height": 865})
        try:
            run(page, base, endpoint)
            print(
                "Studio: upload, opt-in, article, reuse, hide/restore, glossary, notes, quiz, local tutor, translation and PDF passed."
            )
        except BaseException:
            print("Page:", page.url)
            page.screenshot(path=str(CHECKS / "studio-error.png"))
            raise
        finally:
            browser.close()
