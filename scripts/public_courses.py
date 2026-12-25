"""Create and validate the explicit public course release manifest.

Only selected, personal-record-free .lens exports may enter this release.
The Pages build never opens the private local course database.
"""

import argparse
import json
from pathlib import Path
import re
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "site/published-courses.json"


def inspect(folder):
    subjects = []
    for path in sorted(folder.glob("*.lens")):
        if not re.fullmatch(r"[a-z0-9-]+", path.stem):
            raise ValueError(f"Invalid public filename: {path.name}")
        with ZipFile(path) as archive:
            manifest = json.loads(archive.read("manifest.json"))
            study = json.loads(archive.read("study.json"))
            if manifest["format"] != "LectureLens" or manifest["version"] != 1:
                raise ValueError(f"Unsupported package: {path.name}")
            if manifest["personal"] is not False or set(study) - {"pageMarks"}:
                raise ValueError(f"Personal records in public package: {path.name}")
            if archive.testzip() is not None:
                raise ValueError(f"Corrupt package: {path.name}")
            book = json.loads(archive.read("book.json"))
            if any("z-library" in deck["filename"].lower() for deck in book["decks"]):
                raise ValueError(f"Uncleared textbook in public package: {path.name}")
        subjects.append({
            "slug": path.stem,
            "size": path.stat().st_size,
            **{key: manifest[key] for key in ("course", "createdAt", "personal", "counts")},
        })
    if not subjects or len({s["course"]["id"] for s in subjects}) != len(subjects):
        raise ValueError("Missing or duplicate public courses")
    return subjects


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--create", metavar="RELEASE", help="Write the explicit catalog for a new release")
    args = parser.parse_args()
    courses = inspect(args.folder)
    if args.create:
        if not re.fullmatch(r"public-courses-[a-z0-9-]+", args.create):
            raise ValueError("Invalid release tag")
        CATALOG.write_text(json.dumps({"release": args.create, "courses": courses}, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    else:
        expected = json.loads(CATALOG.read_bytes())
        if courses != expected["courses"]:
            raise ValueError("Public course files do not match the checked-in catalog")
    print(f"Verified {len(courses)} public course packages")


if __name__ == "__main__":
    main()
