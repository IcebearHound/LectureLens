"""Explicit, local-only native slide copy. Never read the OS clipboard."""

from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Lock
from zipfile import BadZipFile, ZipFile

from .config import ROOT

MAX_BYTES = 256 * 1024 * 1024
_COPY = Lock()


def copy(filename, file, n):
    ext = Path(filename).suffix.lower()
    if ext not in {".ppt", ".pptx"}:
        raise ValueError("只有 PPT 或 PPTX 原稿可以复制为可编辑页，请改用整页图片。")
    if sys.platform != "win32":
        raise ValueError("复制可编辑页需要 Windows 桌面版 PowerPoint，请改用整页图片。")
    if not _COPY.acquire(blocking=False):
        raise ValueError("正在复制另一页，请稍后再试。")
    try:
        with TemporaryDirectory(prefix="lecturelens-copy-") as folder:
            # Never open an editable user document or use a supplied path.
            path = Path(folder) / ("slide" + ext)
            with path.open("wb") as target:
                shutil.copyfileobj(file, target)
            if ext == ".pptx":
                try:
                    with ZipFile(path) as archive:
                        if "ppt/presentation.xml" not in archive.namelist() or any(
                            "vbaproject" in name.lower() for name in archive.namelist()
                        ):
                            raise ValueError("需要无宏的标准 PPTX 文件。")
                except BadZipFile as error:
                    raise ValueError("无法读取 PPTX 文件。") from error
            else:
                with path.open("rb") as old:
                    if old.read(8) != bytes.fromhex("d0cf11e0a1b11ae1"):
                        raise ValueError("无法读取 PPT 文件。")
            try:
                result = subprocess.run(
                    [sys.executable, "-X", "utf8", "-m", "server.office", "--copy-slide", str(path), str(n)],
                    cwd=ROOT,
                    capture_output=True,
                    timeout=45,
                )
            except subprocess.TimeoutExpired as error:
                raise ValueError("PowerPoint 响应超时，请关闭提示框再试。") from error
            if result.returncode:
                raise ValueError("无法复制幻灯片，请检查桌面版 PowerPoint 是否可用，或改用整页图片。")
    finally:
        _COPY.release()
