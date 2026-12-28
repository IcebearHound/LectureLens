"""Create and validate the explicit public course release manifest.

Only selected, personal-record-free .lens exports may enter this release.
The Pages build never opens the private local course database.
"""

import argparse
import json
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile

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


CORE = ("manifest.json", "book.json", "atlas.json", "study.json")


def stage(path):
    """Only build from the verified public export, never from a local library."""
    import pymupdf

    root = path.with_suffix("")
    root.mkdir(exist_ok=True)
    resources = {}
    layers = {}
    previews = {}
    with ZipFile(path) as archive:
        book = json.loads(archive.read("book.json"))
        documents = json.loads(archive.read("manifest.json"))["documents"]
        for deck, doc in zip(book["decks"], documents, strict=True):
            did = doc["id"]
            if not re.fullmatch("[a-z0-9-]+", did) or deck["id"] != did:
                raise ValueError("Invalid public document")
            folder = root / "docs" / did
            folder.mkdir(parents=True, exist_ok=True)
            files = {"document.pdf", doc["source"]}
            if doc["translation"]:
                files.add("translation.json")
            if doc["timelines"]:
                files.add("steps.json")
            if doc["frames"]:
                files.add("frames.pdf")
            for name in files:
                if not re.fullmatch(r"(?:document\.pdf|frames\.pdf|steps\.json|translation\.json|source\.[a-z]+)", name):
                    raise ValueError("Invalid resource name")
                # Never serve uploaded source code as executable content on Pages.
                target = folder / ("source.bin" if name.startswith("source.") else name)
                key = f"docs/{did}/{name}"
                resources[key] = target.write_bytes(archive.read(key))

            # Only the active original needs glyph positions. Keep these out of
            # core.zip and out of the (backwards-compatible) document inventory.
            for name in ("raw.json.gz", "scan.json.gz"):
                key = f"docs/{did}/{name}"
                if name == "raw.json.gz" or doc["scan"]:
                    layers[key] = (folder / name).write_bytes(archive.read(key))

            # Lesson illustrations must not trigger a full chapter PDF download.
            pages = {1}
            for lesson in deck.get("lessons", []):
                pages.add(lesson["figure"]["page"])
                pages.update(step["page"] for step in lesson["steps"])
            with pymupdf.open(folder / "document.pdf") as pdf:
                for n in sorted(pages):
                    if not isinstance(n, int) or not 1 <= n <= len(pdf):
                        raise ValueError("Invalid preview page")
                    page = pdf[n - 1]
                    scale = 900 / max(page.rect.width, page.rect.height)
                    pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale))
                    key = f"docs/{did}/{n}.jpg"
                    previews[key] = (root / key).write_bytes(pix.tobytes("jpeg", jpg_quality=82))

        with ZipFile(root / "core.zip", "w", ZIP_DEFLATED) as core:
            for name in CORE:
                core.writestr(name, archive.read(name))
            core.writestr("resources.json", json.dumps({"files": resources, "previews": previews, "layers": layers}))
    print(f"{path.stem}: {(root / 'core.zip').stat().st_size:,} bytes core, {len(previews)} previews")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--create", metavar="RELEASE", help="Write the explicit catalog for a new release")
    mode.add_argument("--stage", action="store_true", help="Build online resources beside approved downloads")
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
        if args.stage:
            for course in courses:
                stage(args.folder / (course["slug"] + ".lens"))
    print(f"Verified {len(courses)} public course packages")


if __name__ == "__main__":
    main()
