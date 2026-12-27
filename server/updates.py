"""Trusted Pages feed and file ownership for the prebuilt, manual distribution."""

from dataclasses import dataclass
import hashlib
import json
import ntpath
from pathlib import Path, PureWindowsPath
import re
import shutil
import stat
from time import time_ns
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile

ORIGIN = "https://icebearhound.github.io/LectureLens/"
RELEASE = "release.json"
VERSION = re.compile("[0-9a-f]{7,40}")
REQUIRED = {
    "PREBUILT",
    "start.py",
    "requirements.txt",
    "server/api.py",
    "server/portable.py",
    "server/updates.py",
    "dist/index.html",
}
# Only program payloads, even if a local inventory has been edited. In
# particular, no dot directories, imported documents or user overlays.
OWNED = re.compile(
    r"PREBUILT|start\.py|requirements(?:-mt)?\.txt|启动学习平台\.cmd|安装离线英译中\.cmd|先读我\.txt"
    r"|server/(?:[a-z0-9_]+\.py|runtime\.lock\.json|ocr\.ps1)"
    r"|materials/(?:(?:\d\d|exam)\.(?:guide|terms)|(?:compiler-(?:context|cues|goals|implicit|notes|rules|sources|visual)|translation)\.tsv)"
    r"|docs/(?:Windows部署|本机使用|Agent编排|课程包)\.md|src/(?:term-case|term-context|homework-rules)\.json"
    r"|scripts/(?:THIRD-PARTY\.txt|[\w-]+\.mjs)"
    r"|dist/(?:index\.html|mark\.svg|wake\.js|third-party\.md|assets/[\w.-]+\.(?:css|m?js|woff2?|ttf|svg|png)"
    r"|pdfjs/(?:LICENSE|(?:iccs|cmaps|wasm|standard_fonts)/[\w.-]+))"
)


class Direct(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("官方更新地址发生跳转，已停止下载。")


def _open(path):
    req = Request(ORIGIN + path, headers={"User-Agent": "LectureLens", "Accept-Encoding": "identity"})
    return build_opener(Direct).open(req, timeout=30)


@dataclass(frozen=True)
class Release:
    version: str
    build: int
    size: int
    digest: str
    summary: str


def identity(data):
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("version"), str)
        or not VERSION.fullmatch(data["version"])
        or type(data.get("build")) is not int
        or data["build"] < 0
    ):
        raise ValueError("版本信息无效。")
    return data["version"], data["build"]


def latest():
    with _open(f"windows.json?t={time_ns()}") as response:
        raw = response.read(8193)
    if len(raw) > 8192:
        raise ValueError("版本清单过大。")
    data = json.loads(raw)
    version, build = identity(data)
    package = data.get("backend")
    if (
        data.get("format") != 1
        or not isinstance(package, dict)
        or type(package.get("size")) is not int
        or not 0 < package["size"] <= 128 * 1024**2
        or not isinstance(package.get("sha256"), str)
        or not re.fullmatch("[0-9a-f]{64}", package["sha256"])
    ):
        raise ValueError("后端发布清单无效。")
    return Release(version, build, package["size"], package["sha256"], str(data.get("summary", ""))[:180])


def download(info, path, progress):
    digest = hashlib.sha256()
    received = 0
    with _open("LectureLens-Backend.zip?v=" + info.version) as stream, path.open("xb") as out:
        while chunk := stream.read(128 * 1024):
            received += len(chunk)
            if received > info.size:
                raise ValueError("下载超过清单大小。")
            progress(received)
            digest.update(chunk)
            out.write(chunk)
    if received != info.size or digest.hexdigest() != info.digest:
        raise ValueError("下载不完整或校验失败，请重新检查更新。")


def inventory(root):
    data = json.loads((root / RELEASE).read_bytes())
    identity(data)
    files = data.get("files")
    if (
        not isinstance(files, list)
        or not all(isinstance(n, str) and OWNED.fullmatch(n) for n in files)
        or len({n.casefold() for n in files}) != len(files)
        or not REQUIRED.issubset(files)
    ):
        raise ValueError("程序文件清单无效，请重新完整解压后端。")
    return set(files) | {RELEASE}


def unpack(path, target, info):
    total = 0
    names = set()
    with ZipFile(path) as bundle:
        for entry in bundle.infolist():
            name = entry.filename.removeprefix("LectureLens/")
            total += entry.file_size
            if (
                name == entry.filename
                or entry.orig_filename != entry.filename
                or (name != RELEASE and not OWNED.fullmatch(name))
                or (
                    ntpath.isreserved(name)
                    if hasattr(ntpath, "isreserved")
                    else PureWindowsPath(name).is_reserved()
                )
                or name.endswith(".")
                or "/." in name
                or stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG)
                or name in names
                or len(names) >= 5000
                or total > 512 * 1024**2
            ):
                raise ValueError("更新包包含无效的文件或路径。")
            names.add(name)
            dest = target / name
            dest.parent.mkdir(exist_ok=True, parents=True)
            with bundle.open(entry) as src, dest.open("xb") as out:
                shutil.copyfileobj(src, out)
    if RELEASE not in names or names != inventory(target):
        raise ValueError("更新包文件与清单不符。")
    if identity(json.loads((target / RELEASE).read_bytes())) != (info.version, info.build):
        raise ValueError("更新包版本不匹配，请重新检查更新。")


def program(root: Path, name: str):
    path = root / name
    for part in (path, *path.parents):
        if part == root:
            break
        attrs = getattr(part.lstat(), "st_file_attributes", 0) if part.exists() else 0
        if part.is_symlink() or attrs & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("程序路径含链接，已停止更新。")
    return path


def plan(root, stage):
    old, new = inventory(root), inventory(stage)
    for name in old | new:
        dest = program(root, name)
        if dest.exists() and (not dest.is_file() or name not in old):
            raise ValueError(f"已有同名文件，未覆盖：{name}")
        if name in old and not dest.is_file():
            raise ValueError(f"缺少原版文件，请先修复安装：{name}")
    return old, new


def switch(root, job):
    stage, backup = job / "new", job / "old"
    old, new = plan(root, stage)
    # Finish the entire backup before publishing the recovery marker. Files
    # not listed by either build are never copied, deleted or moved.
    for name in old:
        dest = backup / name
        dest.parent.mkdir(exist_ok=True, parents=True)
        shutil.copy2(root / name, dest)
    (job / "added.json").write_text(json.dumps(sorted(new - old)), encoding="utf-8")
    (job / "pending").touch()
    for name in sorted(new):
        dest = root / name
        dest.parent.mkdir(exist_ok=True, parents=True)
        (stage / name).replace(dest)
    for name in old - new:
        (root / name).unlink()


def restore(root, job):
    backup = job / "old"
    old = inventory(backup)
    for name in json.loads((job / "added.json").read_bytes()):
        if not OWNED.fullmatch(name) or name in old:
            raise ValueError("恢复清单无效。")
        if not (job / "new" / name).is_file():
            program(root, name).unlink(missing_ok=True)
    for name in old:
        dest = program(root, name)
        if (job / "new" / name).is_file() or (
            dest.is_file() and dest.read_bytes() == (backup / name).read_bytes()
        ):
            # Still in staging: replacement did not run (e.g. a locked file).
            continue
        # Keep the recovery copy intact even if a locked file interrupts us.
        temp = job / "restore.tmp"
        shutil.copy2(program(backup, name), temp)
        temp.replace(dest)
    (job / "pending").unlink()
