"""Upgrade a throwaway PREBUILT install through the real UI and console, without network."""

import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.request import urlopen
import venv
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.windows_release import package  # noqa: E402


def check(test, output):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    source = ROOT / "dist-pages/LectureLens-Backend.zip"
    with ZipFile(source) as zip:
        zip.extractall(test)
    root = test / "LectureLens"
    marker = root / "release.json"
    release = json.loads(marker.read_bytes())
    marker.write_text(json.dumps(dict(release, version="000000000000", build=0)))
    notes = root / "dist/my-notes.txt"
    notes.write_text("mine")
    # Both releases share the real start.py and the installed interpreter.
    # Only the old version's HTTP transport is replaced by local fixture files.
    with (root / "server/updates.py").open("a", encoding="utf-8") as stream:
        stream.write("""
def _open(path):
    return open(Path.cwd().parent / path.split('?')[0], 'rb')
""")
    venv.create(root / ".venv", with_pip=False)
    python = root / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    # Request a clean exit of this test worker only, without a shutdown API.
    (test / "sitecustomize.py").write_text("""
import os
from pathlib import Path
if os.environ.get("LECTURELENS_PORTABLE_WORKER"):
    import uvicorn
    tick = uvicorn.Server.on_tick
    async def on_tick(self, counter):
        return (Path(__file__).parent / "stop").exists() or await tick(self, counter)
    uvicorn.Server.on_tick = on_tick
""")
    import uvicorn

    env = dict(
        os.environ,
        LECTURELENS_HOME=str(root / ".local"),
        PYTHONPATH=os.pathsep.join([str(test), str(Path(uvicorn.__file__).parents[1])]),
    )
    bundle = test / source.name

    def publish(broken):
        info = dict(
            release, build=1 if broken else 2, version="bad000000000" if broken else release["version"]
        )
        with ZipFile(bundle, "w") as zip, ZipFile(source) as src:
            for item in src.infolist():
                content = src.read(item)
                if item.filename == "LectureLens/release.json":
                    content = json.dumps(info).encode()
                if broken and item.filename == "LectureLens/start.py":
                    content = b"raise SystemExit(1)"
                zip.writestr(item, content)
        (test / "windows.json").write_text(
            json.dumps(
                dict(
                    format=1,
                    version=info["version"],
                    build=info["build"],
                    backend=package(bundle),
                    summary="更新本机服务和阅读界面，保留已有的课程与学习记录。",
                )
            )
        )

    publish(True)
    proc = subprocess.Popen(
        [python, "-X", "utf8", "start.py", "--no-open", "--port", str(port)], cwd=root, env=env
    )
    try:
        for attempt in range(80):
            assert proc.poll() is None, "console exited"
            try:
                with urlopen(origin + "/api/health", timeout=1):
                    break
            except OSError:
                time.sleep(0.1)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(timeout=120000)
            page = browser.new_context(viewport={"width": 1320, "height": 940}).new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.context.route(
                "**/*",
                lambda route: (
                    route.continue_() if route.request.url.startswith(origin + "/") else route.abort()
                ),
            )
            page.goto(origin + "/?backend=updates")
            area = page.locator(".backend-update")

            def button(name):
                return area.get_by_role("button", name=name, exact=True)

            expect(area).to_contain_text("bad000000000", timeout=15000)
            course = page.request.post(
                origin + "/api/manage/course",
                headers={"X-LectureLens": "1"},
                data={"gid": "default", "name": "升级前的课程"},
            )
            assert course.ok
            button("跳过此版本").click()
            expect(area).to_contain_text("已跳过")
            area.get_by_role("checkbox", name="每天打开面板时自动检查").uncheck()
            page.keyboard.press("Escape")
            page.get_by_role("button", name="学习设置").click()
            checks = []
            page.context.on("request", lambda r: checks.append(r.post_data_json)
                            if r.url == origin + "/api/control/update" else None)
            page.locator(".settings-modal summary").filter(has_text="版本与更新").click()
            assert not checks
            with page.context.expect_page() as opened:
                page.locator(".settings-modal").get_by_role("button", name="检查更新").click()
            settings = page
            page = opened.value
            page.on("pageerror", lambda error: errors.append(str(error)))
            area = page.locator(".backend-update")
            expect(area).to_contain_text("bad000000000", timeout=15000)
            assert checks == [{"action": "check"}], checks
            expect(settings.locator(".settings-modal")).to_be_visible()
            settings.close()
            button("下载并原地升级").click()
            expect(area).to_contain_text("已恢复原版本", timeout=45000)
            assert notes.read_text() == "mine"
            assert json.loads(marker.read_bytes())["build"] == 0
            publish(False)
            button("检查更新").click()
            expect(area).to_contain_text(release["version"])
            if output:
                output.mkdir(parents=True, exist_ok=True)
                for width in (1320, 390):
                    page.set_viewport_size({"width": width, "height": 900})
                    page.screenshot(path=output / f"upgrade-{width}.png")
                    assert area.evaluate("el => el.scrollWidth <= el.clientWidth")
            button("下载并原地升级").click()
            expect(area).to_contain_text("已原地升级", timeout=45000)
            assert json.loads(marker.read_bytes())["build"] == 2
            assert notes.read_text() == "mine"
            assert (root / ".local/before-update.sqlite").is_file()
            assert (root / ".updates/previous/old/start.py").exists()
            library = page.request.get(origin + "/api/library").json()
            assert library["courses"][0]["name"] == "升级前的课程"
            button("刷新使用新版").click()
            expect(area).to_contain_text(release["version"])
            assert not errors, errors
            browser.close()
    finally:
        (test / "stop").touch()
        proc.wait(timeout=25)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path)
    with TemporaryDirectory() as directory:
        check(Path(directory).resolve(), parser.parse_args().output)
    print("Verified check, skip, startup rollback and in-place restart on the original port.")
