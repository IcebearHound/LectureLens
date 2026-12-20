import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOME = Path(os.environ.get("LECTURELENS_HOME", ROOT / ".local")).resolve()
ASSETS = HOME / "library"
INBOX = HOME / "inbox"
DB = HOME / "study.sqlite"
STATIC = ROOT / "dist"
for directory in [ASSETS, INBOX]:
    directory.mkdir(exist_ok=True, parents=True)
