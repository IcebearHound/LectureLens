"""One local process for the UI, course library and model bridge."""

from argparse import ArgumentParser
from http.client import HTTPConnection, HTTPException
from importlib.metadata import PackageNotFoundError, version
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from threading import Thread
from time import sleep
import webbrowser

ROOT = Path(__file__).resolve().parent
ENV = ROOT / ".venv"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
HOST = "127.0.0.1"


def running(port):
    # On Windows a refused connection can take ~2 seconds. An immediately
    # bindable port is empty, so only probe HTTP when the port is in use.
    with socket.socket() as probe:
        try:
            probe.bind((HOST, port))
            return False
        except OSError:
            pass
    connection = HTTPConnection(HOST, port, timeout=3)
    try:
        connection.request("GET", "/api/health")
        result = connection.getresponse()
        if result.status == 200 and json.loads(result.read(512)).get("app") == "LectureLens":
            return True
    except ConnectionRefusedError:
        return False
    except (HTTPException, OSError, ValueError, AttributeError):
        pass
    finally:
        connection.close()
    raise RuntimeError(f"本机端口 {port} 被其他服务占用。请使用 --port 选择其他空闲端口。")


def command(*args):
    subprocess.run([str(a) for a in args], check=True, cwd=ROOT)


def prepare():
    pins = (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines()
    for pin in pins:
        if not pin or (os.name != "nt" and "platform_system" in pin):
            continue
        name, expected = pin.split(";")[0].split("==")
        try:
            if version(name) == expected.strip():
                continue
        except PackageNotFoundError:
            pass
        print("正在准备本项目的 Python 环境…", flush=True)
        command(PYTHON, "-m", "pip", "install", "-r", "requirements.txt")
        break

    page = ROOT / "dist/index.html"
    if (ROOT / "PREBUILT").is_file():
        if not page.is_file():
            raise RuntimeError("后端压缩包缺少网页文件，请重新完整解压。")
        return
    sources = [
        ROOT / name
        for name in (
            "package.json",
            "package-lock.json",
            "index.html",
            "vite.config.ts",
            "server/web_course.py",
            "tsconfig.json",
            "scripts/pdf-assets.ts",
        )
    ]
    sources += [
        p for d in ("src", "site", "public", "materials") for p in (ROOT / d).rglob("*") if p.is_file()
    ]
    if not page.exists() or any(p.stat().st_mtime > page.stat().st_mtime for p in sources):
        npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
        if not npm:
            raise RuntimeError("需要 Node.js 和 npm 来构建界面。安装后请重新启动。")
        lock = ROOT / "node_modules/.package-lock.json"
        if not lock.is_file() or lock.stat().st_mtime < (ROOT / "package-lock.json").stat().st_mtime:
            command(npm, "ci")
        command(npm, "run", "build")


def main():
    parser = ArgumentParser(description="LectureLens · 本机学习平台")
    parser.add_argument("--no-open", action="store_true", help="启动后不自动打开浏览器")
    parser.add_argument("--port", type=int, default=7315)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("端口需在 1 到 65535 之间。")
    url = f"http://{HOST}:{args.port}/?backend"
    launch_url = url + "&launch"
    if running(args.port):
        print("LectureLens 正在运行：", url)
        if not args.no_open:
            webbrowser.open(launch_url)
        return
    if sys.version_info < (3, 11):
        raise RuntimeError("请使用 Python 3.11 或更高版本启动。")
    if Path(sys.prefix).resolve() != ENV.resolve():
        if not PYTHON.exists():
            command(sys.executable, "-m", "venv", ENV)
        command(PYTHON, "-X", "utf8", ROOT / "start.py", *sys.argv[1:])
        return
    from server import portable

    worker = os.environ.pop(portable.WORKER, "")
    if portable.supported(ROOT) and not worker:
        if portable.supervise(ROOT, args.port, args.no_open):
            return
    prepare()
    import uvicorn
    from server.api import app
    from server.config import ASSETS, DB

    if not DB.exists() and (ASSETS / "compiler-01/raw.json.gz").is_file():
        from server.bootstrap import bootstrap

        bootstrap(None, scan=True)

    def launch():
        for _ in range(80):
            try:
                if running(args.port):
                    webbrowser.open(launch_url)
                    return
            except RuntimeError:
                pass
            sleep(0.15)

    print("\nLectureLens  ·  " + url, flush=True)
    print("保持此窗口运行；按 Ctrl+C 退出。学习记录会保留在本机。\n", flush=True)
    if not args.no_open:
        Thread(target=launch, daemon=True).start()
    options = dict(host=HOST, port=args.port, access_log=False, log_level="warning")
    if worker and portable.supported(ROOT):
        from server.managed import run_service

        run_service(portable.serve(ROOT, app, uvicorn.Server(uvicorn.Config(app, **options)), worker))
    else:
        uvicorn.run(app, **options)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, subprocess.CalledProcessError, OSError) as exc:
        print(f"启动失败：{exc}", file=sys.stderr)
        raise SystemExit(1)
    except KeyboardInterrupt:
        pass
