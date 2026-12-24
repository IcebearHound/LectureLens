"""Install pinned Win64 dependencies into the Launcher's private interpreter.

Only stdlib imports here: the base step runs in the embeddable distribution,
before application packages are present. A model is never part of this recipe.
"""

from concurrent.futures import ThreadPoolExecutor
import hashlib
from http.client import HTTPException
import importlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import sys
from tempfile import TemporaryDirectory
from threading import Event, Lock
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zipfile import BadZipFile, ZipFile

RECIPE = json.loads(Path(__file__).with_name("runtime.lock.json").read_bytes())
SOURCES = {"www.python.org", "files.pythonhosted.org", "nodejs.org", "github.com"}
TOOLS = Path(os.environ["LECTURELENS_TOOLS"]) if os.environ.get("LECTURELENS_TOOLS") else None
MANAGED = os.name == "nt" and TOOLS is not None and (Path(sys.executable).parent / "python314._pth").is_file()
ADDONS = {"quickmt": "quickmt-4.9.4-0.2.3-cp314", "hy": "llama-b12774"}


def _verified(path, item):
    # These archives contain executable code. Never install from an unverified
    # download or trust a user's old download cache just because the size fits.
    if not path.is_file() or path.stat().st_size != item["size"]:
        return False
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest() == item["sha256"]


def fetch(item, cache, tick, cancel):
    url = urlsplit(item["url"])
    if url.scheme != "https" or url.netloc not in SOURCES or not url.path.endswith((".whl", ".zip")):
        raise ValueError("安装包来源不受支持。")
    dest = cache / PurePosixPath(url.path).name
    if _verified(dest, item):
        tick(dest.name, item["size"])
        return dest
    req = Request(item["url"], headers={"User-Agent": "LectureLens/1 Windows", "Accept-Encoding": "identity"})
    for attempt in range(3):
        if cancel.is_set():
            raise InterruptedError()
        part = dest.with_suffix(dest.suffix + ".part")
        try:
            received = 0
            digest = hashlib.sha256()
            with urlopen(req, timeout=45) as res, part.open("wb") as out:
                if urlsplit(res.geturl()).scheme != "https":
                    raise ValueError("下载地址未使用 HTTPS。")
                while chunk := res.read(512 * 1024):
                    if cancel.is_set():
                        raise InterruptedError()
                    received += len(chunk)
                    if received > item["size"]:
                        raise ValueError("下载文件长度与清单不符。")
                    out.write(chunk)
                    digest.update(chunk)
                    tick(dest.name, received)
            if received != item["size"] or digest.hexdigest() != item["sha256"]:
                raise ValueError("下载未完成或文件校验失败：" + dest.name)
            os.replace(part, dest)
            return dest
        except InterruptedError:
            raise
        except (OSError, HTTPException) as exc:
            if attempt == 2:
                raise ValueError(
                    "无法从 " + url.netloc + " 安装 " + dest.name + "，请检查网络和磁盘空间后重试。"
                ) from exc
        finally:
            part.unlink(missing_ok=True)


def unpack(archive, target, kind="wheel"):
    """Install selected wheel payloads without setup scripts or a system pip."""
    with ZipFile(archive) as bundle:
        for source in bundle.infolist():
            if source.is_dir():
                continue
            parts = PurePosixPath(source.filename).parts
            if (
                not parts
                or parts[0] == "/"
                or ".." in parts
                or "\\" in source.filename
                or ":" in source.filename
            ):
                raise ValueError("安装包包含无效路径。")
            if kind == "node":
                if len(parts) != 2 or parts[-1] not in {"node.exe", "LICENSE", "README.md"}:
                    continue
                parts = parts[1:]
            elif kind == "hy":
                # CPU server and adjacent DLLs only, no sample or benchmark tools.
                if not (
                    parts[-1].endswith(".dll")
                    or parts[-1] == "llama-server.exe"
                    or parts[-1].lower().startswith("license")
                ):
                    continue
                parts = parts[-1:]
            elif parts[0].endswith(".data"):
                if parts[1] not in {"purelib", "platlib"}:
                    continue
                parts = parts[2:]
            path = target.joinpath(*parts)
            if not path.resolve().is_relative_to(target.resolve()):
                raise ValueError("运行依赖路径超出安装目录。")
            path.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(source) as stream, path.open("xb") as output:
                shutil.copyfileobj(stream, output)


def install(items, cache, report, cancel):
    cache.mkdir(parents=True, exist_ok=True)
    lock = Lock()
    transferred = {}

    def tick(name, count):
        with lock:
            transferred[name] = max(count, transferred.get(name, 0))
            report(sum(transferred.values()))

    with ThreadPoolExecutor(max_workers=5) as pool:
        # Put the largest transfers in flight immediately without changing
        # the caller's unpack order (the Node archive still goes last).
        downloads = [None] * len(items)
        for index in sorted(range(len(items)), key=lambda i: items[i]["size"], reverse=True):
            downloads[index] = pool.submit(fetch, items[index], cache, tick, cancel)
        try:
            return [job.result() for job in downloads]
        except Exception:
            cancel.set()
            raise


def activate():
    if not MANAGED:
        return
    for kind, name in ADDONS.items():
        path = TOOLS / name
        if not (path / ".ready").is_file():
            continue
        if kind == "hy":
            if str(path) not in os.environ.get("PATH", "").split(os.pathsep):
                os.environ["PATH"] = str(path) + os.pathsep + os.environ.get("PATH", "")
        elif str(path) not in sys.path:
            sys.path.append(str(path))
            importlib.invalidate_caches()


def addon_items(hy):
    return [RECIPE["hy"]] if hy else [*RECIPE["quickmt"], *RECIPE["quickmt_deps"]]


def ensure_addon(hy, report, cancel):
    if not MANAGED:
        raise ValueError("此安装方式仅适用于 Windows 启动器。")
    kind = "hy" if hy else "quickmt"
    TOOLS.mkdir(exist_ok=True)
    target = TOOLS / ADDONS[kind]
    if not (target / ".ready").is_file():
        with TemporaryDirectory(prefix=".prepare-", dir=TOOLS) as area:
            install_to = Path(area) / "runtime"
            files = install(addon_items(hy), Path(area) / "packages", report, cancel)
            try:
                for file in files:
                    unpack(file, install_to, kind)
            except BadZipFile as exc:
                raise ValueError("无法解压翻译运行依赖，请重试。") from exc
            if cancel.is_set():
                raise InterruptedError()
            if hy and not (install_to / "llama-server.exe").is_file():
                raise ValueError("没有找到本机翻译程序。")
            (install_to / ".ready").touch()
            install_to.rename(target)
    activate()


def base():
    """Install into a new, unexposed release. The Launcher switches only after a smoke test."""
    runtime = Path(sys.executable).parent
    if not MANAGED or runtime.name.lower() != "python" or not (runtime.parent / ".installing").is_file():
        raise ValueError("请从本机启动器安装。")
    cache = TOOLS.parent / "packages"
    items = base_items(TOOLS)
    total = sum(i["size"] for i in items)

    def report(amount):
        print("LL:bytes " + str(amount) + " " + str(total), flush=True)

    files = install(items, cache, report, Event())
    print("LL:unpack", flush=True)
    for archive in files[:-1]:
        unpack(archive, runtime / "Lib" / "site-packages")
    unpack(files[-1], runtime / "node", "node")


def base_items(tools):
    quickmt = tools / ADDONS["quickmt"]
    # Older add-ons contained only the engine/tokenizer and used NumPy and
    # PyYAML from the base wheels. Keep them working across a backend update.
    legacy = (quickmt / ".ready").is_file() and not (quickmt / "numpy").is_dir()
    deps = RECIPE["quickmt_deps"] if legacy else []
    return [*RECIPE["base"], *deps, RECIPE["node"]]


if __name__ == "__main__":
    try:
        base()
    except (ValueError, OSError, BadZipFile) as exc:
        print(
            "LL:error "
            + (str(exc) if isinstance(exc, ValueError) else "无法安装运行依赖，请检查权限和磁盘空间。"),
            flush=True,
        )
        raise SystemExit(1)
