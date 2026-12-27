"""Build the small local panel and publish the matching installation manifest."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
NAME = "LectureLens-Launcher.exe"


def compile_launcher(path, *, test=False):
    csc = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    path = path.resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    flags = ["/define:SANDBOX_TEST", "/target:exe"] if test else ["/target:winexe"]
    subprocess.run(
        [
            str(csc),
            "/nologo",
            "/codepage:65001",
            "/platform:x64",
            "/optimize+",
            *flags,
            "/win32icon:launcher/mark.ico",
            "/out:" + str(path),
            "/reference:System.Web.Extensions.dll,System.Windows.Forms.dll,System.Drawing.dll",
            "/reference:System.IO.Compression.dll,System.IO.Compression.FileSystem.dll",
            *[
                "/resource:" + str(Path("launcher", item)) + "," + item
                for item in ("panel.html", "panel.js", "panel.css")
            ],
            r"/resource:public\mark.svg,mark.svg",
            *[str(Path("launcher", name + ".cs")) for name in ("Host", "Desktop", "Installation", "Packages", "Worker")],
        ],
        cwd=ROOT,
        check=True,
    )
    print(path.name, path.stat().st_size, "bytes")


def package(path):
    # These are the expected transport digests enforced by the installer
    # before it extracts a new backend or replaces its own launcher.
    with path.open("rb") as f:
        return {"size": path.stat().st_size, "sha256": hashlib.file_digest(f, "sha256").hexdigest()}


def publish(folder, executable, version, build=0, summary=""):
    if not re.fullmatch("[0-9a-f]{7,40}", version):
        raise ValueError("Expected a release commit id")
    if executable.read_bytes()[:2] != b"MZ":
        raise ValueError("Missing Windows launcher")
    folder.mkdir(exist_ok=True, parents=True)
    if executable.resolve() != (folder / NAME).resolve():
        shutil.copyfile(executable, folder / NAME)
    manifest = dict(
        format=1,
        version=version,
        build=build,
        summary=summary[:180],
        launcher=package(folder / NAME),
        backend=package(folder / "LectureLens-Backend.zip"),
    )
    (folder / "windows.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("action", choices=["compile", "publish"])
    args = cli.parse_args()
    executable = ROOT / ".generated/windows" / NAME
    if args.action == "compile":
        compile_launcher(executable)
    else:
        summary = subprocess.check_output(["git", "log", "-1", "--format=%s"], cwd=ROOT, encoding="utf-8")
        publish(ROOT / "dist-pages", executable, os.environ["GITHUB_SHA"][:12],
                int(os.environ["GITHUB_RUN_NUMBER"]), summary.strip())
