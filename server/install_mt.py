"""Opt-in weight downloads. Managed installs also prepare their pinned CPU runtime on demand."""

import argparse
from dataclasses import dataclass
from http.client import HTTPException
from importlib.util import find_spec
import os
import shutil
from tempfile import TemporaryDirectory
from threading import Event, Lock, Thread
from urllib.error import URLError
from urllib.request import Request, urlopen

from .config import HOME
from . import win_runtime

DEFAULT = "quickmt"


@dataclass(frozen=True)
class Model:
    id: str
    label: str
    detail: str
    repo: str
    rev: str
    files: dict[str, int]
    gguf: str | None = None

    @property
    def folder(self):
        return HOME / "models" / self.repo.split("/")[-1]

    def installed(self):
        return all(_complete(self.folder / name, size) for name, size in self.files.items())

    def requirement(self):
        if self.gguf:
            return (
                ""
                if shutil.which("llama-server")
                else "请安装新版 llama.cpp，将 llama-server 加入 PATH 后重启本机版。"
            )
        if all(find_spec(module) is not None for module in ("ctranslate2", "sentencepiece")):
            return ""
        if os.name == "nt":
            return "在本机服务目录双击「安装离线英译中.cmd」安装 CPU 翻译依赖，然后点刷新。"
        return "在本机版的 Python 环境运行 python -m pip install -r requirements-mt.txt，安装 CPU 翻译依赖。"


MODELS = {
    DEFAULT: Model(
        DEFAULT,
        "QuickMT-en-zh · 200M",
        "默认 · 适合整门课批量英译中 · CPU INT8",
        "quickmt/quickmt-en-zh",
        "f48b69e53866b717607b59f94350e9aae3ed021c",
        {
            "config.json": 223,
            "model.bin": 409972810,
            "source_vocabulary.json": 542122,
            "target_vocabulary.json": 590619,
            "src.spm.model": 800955,
            "tgt.spm.model": 733978,
        },
    ),
    "hy-mt3-1.8b": Model(
        "hy-mt3-1.8b",
        "Hy-MT3-1.8B",
        "进阶 · 适合术语密集和长句 · CPU Q4",
        "tencent/Hy-MT3-1.8B-GGUF",
        "02969629feae5b30a9c084179517a5de188f8862",
        {"Hy-MT3-1.8B-Q4_K_M.gguf": 1348432160, "LICENSE.txt": 9673},
        "Hy-MT3-1.8B-Q4_K_M.gguf",
    ),
    "hy-mt3-7b": Model(
        "hy-mt3-7b",
        "Hy-MT3-7B",
        "精译 · 建议用于难点文档 · CPU Q4",
        "tencent/Hy-MT3-7B-GGUF",
        "4447cb3fa166b0a9b7219fe942a7fa979ac46423",
        {"Hy-MT3-7B-Q4_K_M.gguf": 5145531232, "LICENSE.txt": 9673},
        "Hy-MT3-7B-Q4_K_M.gguf",
    ),
}


def model_for(engine=DEFAULT):
    if not isinstance(engine, str) or engine not in MODELS:
        raise ValueError("请选择支持的离线翻译引擎。")
    return MODELS[engine]


def _complete(path, size):
    try:
        return path.is_file() and path.stat().st_size == size
    except OSError:
        return False


def download(model, report, cancel):
    source = f"https://huggingface.co/{model.repo}/resolve/{model.rev}/"
    folder = model.folder
    folder.mkdir(parents=True, exist_ok=True)
    have = {name for name, size in model.files.items() if _complete(folder / name, size)}
    remaining = sum(size for name, size in model.files.items() if name not in have)
    done = sum(model.files.values()) - remaining
    if shutil.disk_usage(folder).free < remaining:
        raise ValueError("本机磁盘空间不足，请清理空间后重试。")
    report(done)
    with TemporaryDirectory(prefix=".fetch-", dir=folder) as tmp:
        for name, size in model.files.items():
            if name in have:
                continue
            try:
                request = Request(source + name, headers={"Accept-Encoding": "identity"})
                with urlopen(request, timeout=60) as res, open(os.path.join(tmp, name), "xb") as f:
                    n = 0
                    while chunk := res.read(1024 * 1024):
                        if cancel.is_set():
                            raise InterruptedError()
                        n += len(chunk)
                        if n > size:
                            raise ValueError("模型文件大小与发布版本不符。")
                        f.write(chunk)
                        report(done + n)
                if n != size:
                    raise ValueError("模型下载不完整，请重试。")
            except (URLError, HTTPException, TimeoutError, ConnectionError) as error:
                raise ValueError("无法从 Hugging Face 下载，请检查网络后重试。") from error
            if cancel.is_set():
                raise InterruptedError()
            os.replace(os.path.join(tmp, name), folder / name)
            done += size


class Downloads:
    def __init__(self):
        self.lock = Lock()
        self.job = None
        self.thread = None
        self.cancel = Event()

    def _catalog(self):
        result = []
        for model in MODELS.values():
            have = model.installed()
            requirement = model.requirement()
            status = self.job.copy() if self.job and self.job["id"] == model.id else {}
            setup = win_runtime.MANAGED and bool(requirement)
            extra = status.get("extra") if status.get("state") in ("downloading", "cancelling") else None
            if extra is None:
                extra = _addon_size(model) if setup else 0
            state = status.get("state", "downloaded" if have else "missing")
            if state in ("downloaded", "failed") and have and not setup:
                state = "downloaded"
            elif setup and state == "downloaded":
                state = "missing"
            result.append(
                dict(
                    id=model.id,
                    label=model.label,
                    detail=model.detail,
                    bytes=sum(model.files.values()) + extra,
                    runtimeBytes=extra,
                    state=state,
                    ready=have and state == "downloaded" and not requirement,
                    done=status.get("done", 0),
                    message=status.get("message", ""),
                    requirement="" if setup else requirement,
                )
            )
        return result

    def catalog(self):
        with self.lock:
            return self._catalog()

    def begin(self, engine):
        model = model_for(engine)
        with self.lock:
            if self.job and self.job["state"] in ("downloading", "cancelling"):
                raise ValueError("本机正在下载另一个模型，请等待或取消后再试。")
            extra = _addon_size(model) if win_runtime.MANAGED and model.requirement() else 0
            if not model.installed() or extra:
                self.cancel = Event()
                self.job = dict(id=model.id, state="downloading", done=0, message="", extra=extra)
                self.thread = Thread(
                    target=self._run, args=(model,), daemon=True, name="translation-download"
                )
                self.thread.start()
            return self._catalog()

    def stop(self, engine):
        model_for(engine)
        with self.lock:
            if self.job and self.job["id"] == engine and self.job["state"] == "downloading":
                self.job["state"] = "cancelling"
                self.cancel.set()
            return self._catalog()

    def close(self):
        self.cancel.set()
        if self.thread:
            self.thread.join(timeout=1)

    def _run(self, model):
        def report(amount):
            with self.lock:
                self.job["done"] = amount

        try:
            extra = self.job["extra"]
            if extra:
                win_runtime.ensure_addon(bool(model.gguf), report, self.cancel)
                if model.requirement():
                    raise ValueError("无法加载翻译运行依赖，请先在启动器检查更新。")
            download(model, lambda n: report(extra + n), self.cancel)
            state, message = "downloaded", ""
        except InterruptedError:
            state, message = "missing", "已取消下载。"
        except ValueError as error:
            state, message = "failed", str(error)
        except OSError:
            state, message = "failed", "无法保存模型文件，请检查文件夹权限和磁盘空间。"
        with self.lock:
            self.job.update(state=state, message=message)


def _addon_size(model):
    return sum(item["size"] for item in win_runtime.addon_items(bool(model.gguf)))


def main():
    parser = argparse.ArgumentParser(description="按需下载本机英译中模型。")
    parser.add_argument("engine", choices=tuple(MODELS), default=DEFAULT, nargs="?")
    args = parser.parse_args()
    model = model_for(args.engine)
    total = sum(model.files.values())
    print(f"准备 {model.label}，首次需要下载 {total / 1024**2:.0f} MiB。", flush=True)

    def progress(done):
        bar = "#" * (done * 24 // total)
        print(
            f"\r[{bar:<24}] {done * 100 // total:3}%  {done / 1024**2:.1f} / {total / 1024**2:.1f} MiB",
            end="",
            flush=True,
        )

    try:
        download(model, progress, Event())
    except (ValueError, OSError) as error:
        raise SystemExit(f"\n下载失败：{error}") from error
    print("\n模型文件已就绪。" + model.requirement())


if __name__ == "__main__":
    main()
