"""Read an isolated copy. Never open, save or close a user's original slides."""

from contextlib import contextmanager
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


@contextmanager
def _presentation(source: Path):
    import win32com.client
    import pythoncom

    pythoncom.CoInitialize()
    try:
        app = win32com.client.Dispatch("PowerPoint.Application")
        security = app.AutomationSecurity
        try:
            # Force-disable macros for this open; never alter interactive settings.
            app.AutomationSecurity = 3
            deck = app.Presentations.Open(str(source), True, False, False)
        finally:
            app.AutomationSecurity = security
        try:
            yield deck
        finally:
            deck.Close()
    except pythoncom.com_error as e:
        raise OSError("PowerPoint 无法处理这份文件。") from e
    finally:
        # PowerPoint may be shared with a running desktop instance: do not call Quit.
        pythoncom.CoUninitialize()


def powerpoint(source: Path, out: Path) -> int:
    with _presentation(source) as deck:
        count = deck.Slides.Count
        # Include hidden pages without ever saving these changes back to the deck.
        if count:
            deck.Slides.Range().SlideShowTransition.Hidden = False
        deck.SaveCopyAs(str(out), 32)  # ppSaveAsPDF
        return count


def copy_slide(source: Path, n: int):
    # Copy the slide itself, not its shapes or a screenshot. PowerPoint supplies
    # both its native slide object and the image representation on the clipboard.
    with _presentation(source) as deck:
        if not 1 <= n <= deck.Slides.Count:
            raise ValueError("页码超出范围。")
        deck.Slides(n).Copy()


def word(source: Path, out: Path) -> None:
    """Only this private Word instance is closed. Never touch a user's editing session."""
    import win32com.client
    import pythoncom

    pythoncom.CoInitialize()
    try:
        app = win32com.client.DispatchEx("Word.Application")
        try:
            app.Visible = False
            app.DisplayAlerts = 0
            app.AutomationSecurity = 3  # msoAutomationSecurityForceDisable
            saved = app.Options.UpdateLinksAtOpen
            try:
                app.Options.UpdateLinksAtOpen = False
                doc = app.Documents.Open(
                    FileName=str(source),
                    ConfirmConversions=False,
                    ReadOnly=True,
                    AddToRecentFiles=False,
                    Visible=False,
                    PasswordDocument="",
                    NoEncodingDialog=True,
                )
                try:
                    # Export via Word so equations, tables, page breaks and fonts survive.
                    doc.ExportAsFixedFormat(
                        OutputFileName=str(out),
                        ExportFormat=17,
                        OpenAfterExport=False,
                        IncludeDocProps=False,
                        CreateBookmarks=1,
                    )
                finally:
                    doc.Close(0)
            finally:
                app.Options.UpdateLinksAtOpen = saved
        finally:
            app.Quit(0)
    except pythoncom.com_error as exc:
        raise OSError("Word 无法转换这份文件。") from exc
    finally:
        pythoncom.CoUninitialize()


def libreoffice(source: Path, out: Path, exe: str) -> None:
    writer = source.suffix.lower() in (".docx", ".doc")
    with tempfile.TemporaryDirectory() as profile:
        result = subprocess.run(
            [
                exe,
                f"-env:UserInstallation={Path(profile).as_uri()}",
                "--headless",
                "--convert-to",
                "pdf:writer_pdf_Export"
                if writer
                else 'pdf:impress_pdf_Export:{"ExportHiddenSlides":{"type":"boolean","value":"true"}}',
                "--outdir",
                str(out.parent),
                str(source),
            ],
            capture_output=True,
            timeout=300,
            check=False,
        )
        pdf = out.parent / (source.stem + ".pdf")
        if result.returncode or not pdf.is_file():
            raise ValueError("LibreOffice 未能转换文件，请确认文件能正常打开，或导出成 PDF 后导入。")
        if pdf != out:
            pdf.replace(out)


def export(source: Path, out: Path) -> int | None:
    source, out = source.resolve(), out.resolve()
    exe = shutil.which("soffice") or shutil.which("libreoffice")
    if sys.platform == "win32":
        try:
            if source.suffix.lower() in (".docx", ".doc"):
                return word(source, out)
            return powerpoint(source, out)
        except (ImportError, OSError, AttributeError) as e:
            if not exe:
                default = (
                    Path(os.getenv("ProgramFiles", r"C:\Program Files")) / "LibreOffice/program/soffice.exe"
                )
                if not default.is_file():
                    raise RuntimeError(
                        "Office 转换失败。请检查文件是否加密、能否正常打开，或改用 PDF。"
                    ) from e
                exe = str(default)
    if not exe:
        raise RuntimeError("需要相应的桌面版 Office 或 LibreOffice。也可以直接导入 PDF。")
    return libreoffice(source, out, exe)


if __name__ == "__main__":
    if sys.argv[1] == "--copy-slide":
        copy_slide(Path(sys.argv[2]), int(sys.argv[3]))
    else:
        print(export(Path(sys.argv[1]), Path(sys.argv[2])) or 0)
