"""Optional, user-run installer. Download model data only, no remote Python code."""

from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from .config import HOME

REV = "ab1bacf09e2b2666025328d0dbf109503df2cf95"
MIRROR = "https://huggingface.co/Zoowr/opus-mt-en-zh-ct2-int8/resolve/" + REV + "/"
FOLDER = HOME / "models" / "opus-mt-en-zh-ct2-int8"
FILES = {
    "config.json": 233,
    "LICENSE": 11358,
    "shared_vocabulary.json": 1368888,
    "source.spm": 806435,
    "target.spm": 804600,
    "model.bin": 79567635,
}


def installed():
    return all(
        (FOLDER / name).is_file() and (FOLDER / name).stat().st_size == size for name, size in FILES.items()
    )


def main():
    curl = shutil.which("curl")
    if not curl:
        raise SystemExit("需要使用 curl 下载模型文件。")
    FOLDER.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=FOLDER) as tmp:
        for name, size in FILES.items():
            path = FOLDER / name
            if path.is_file() and path.stat().st_size == size:
                continue
            target = Path(tmp) / name
            print("正在下载", name, flush=True)
            run = subprocess.run(
                [
                    curl,
                    "-fSL",
                    "--proto",
                    "=https",
                    "--retry",
                    "2",
                    "--connect-timeout",
                    "20",
                    "--max-time",
                    "900",
                    "--output",
                    str(target),
                    MIRROR + name,
                ]
            )
            if run.returncode or not target.is_file() or target.stat().st_size != size:
                raise SystemExit("模型下载不完整。请检查网络连接并重新运行安装程序。")
            target.replace(path)
    import ctranslate2
    import sentencepiece

    if not ctranslate2.contains_model(str(FOLDER)):
        raise SystemExit("模型目录不可识别。")
    sentencepiece.SentencePieceProcessor(model_file=str(FOLDER / "source.spm"))
    print("已准备好离线英译中模型。请重新打开学习平台中的精讲工坊。")


if __name__ == "__main__":
    main()
