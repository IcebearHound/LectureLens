"""Build readable static snapshots of entrance/exit click groups on an isolated copy.

Only simple, self-contained PPTX pages are eligible. Rebuild the visible shape set,
rather than painting white patches over the flattened PDF. Never start a slideshow,
send data to a model or open the user's original file. Only completed PDF sequences
are published, by rename; the text transcript remains usable independently.
"""

from collections import defaultdict
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
from xml.dom import minidom
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED
import posixpath
import re

import pymupdf as pdf

from . import atlas_steps, render

VERSION = 1
_LOCK = Lock()
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
DOC = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
TYPES = "http://schemas.openxmlformats.org/package/2006/content-types"
SLIDE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"
CORE = ("ppt/slideMasters/", "ppt/slideLayouts/", "ppt/theme/")
UNSUPPORTED = "当前页含复杂动效、外部引用或不支持的对象。请使用文字步骤或在原 PPT 中放映。"


def location(folder, n):
    return folder / f"storyboard-v{VERSION}" / f"{n}.pdf"


def image(folder, n, i):
    path = location(folder, n)
    if not path.is_file() or i < 1:
        return None
    with render.PDF_LOCK, pdf.open(path) as doc:
        if i > len(doc):
            return None
        page = doc[i - 1]
        scale = 1650 / max(page.rect.width, page.rect.height)
        return page.get_pixmap(matrix=pdf.Matrix(scale, scale), alpha=False).tobytes("png")


def hits(folder, n, i, matcher=None):
    """Use only the visible glyphs in this frame, not the flattened slide."""
    path = location(folder, n)
    if i < 1 or not path.is_file():
        return None
    with render.PDF_LOCK, pdf.open(path) as doc:
        if i > len(doc):
            return None
        if matcher is None:
            return render.text_layer(render.extract(doc[i - 1], n))
        return page_hits(doc[i - 1], n, matcher)


def page_hits(page, n, matcher):
    """Caller holds PDF_LOCK. Used by live playback and by the portable reader."""
    indexed = matcher.on_page(render.extract(page, n))
    if not indexed["hits"]:
        return []
    scale = 480 / max(page.rect.width, page.rect.height)
    thumb = page.get_pixmap(matrix=pdf.Matrix(scale, scale), alpha=False).tobytes("png")
    # A highlight often paints a second copy directly over the same label.
    # Keep the topmost glyph layer instead of adding two keyboard targets.
    visible = []
    for hit in reversed(render.visible_hits(indexed, BytesIO(thumb))["hits"]):
        if not any(
            old[0] == hit[0] and all(abs(a - b) <= 3 for a, b in zip(old[1:5], hit[1:5])) for old in visible
        ):
            visible.append(hit)
    return list(reversed(visible))


def _dom(data):
    if b"<!DOCTYPE" in data or b"<!ENTITY" in data:
        raise ValueError(UNSUPPORTED)
    return minidom.parseString(data)


def _children(node):
    return [x for x in node.childNodes if x.nodeType == x.ELEMENT_NODE]


def _delete(node, names):
    for el in _children(node):
        if el.localName in names:
            node.removeChild(el)


def _shape_id(shape):
    nv = shape.getElementsByTagName("p:cNvPr")
    return nv[0].getAttribute("id") if nv else None


def _shape_variants(shape):
    """Only Office's actual drawing text, never the raster fallback for a formula."""
    pars = []
    for el in shape.getElementsByTagName("a:p"):
        parent = el.parentNode
        while parent is not shape and parent.localName != "Fallback":
            parent = parent.parentNode
        if parent is shape:
            pars.append(el)
    if not pars:
        raise ValueError(UNSUPPORTED)

    def at(hidden):
        placeholders = []
        for i, el in enumerate(pars):
            if i in hidden:
                empty = el.cloneNode(False)
                props = el.getElementsByTagName("a:pPr")
                if props:
                    pristine = props[0].cloneNode(True)
                    _delete(pristine, {"buAutoNum", "buBlip", "buChar", "buNone"})
                    pristine.insertBefore(el.ownerDocument.createElement("a:buNone"), pristine.firstChild)
                    empty.appendChild(pristine)
                placeholders.append((empty, el))
                el.parentNode.replaceChild(empty, el)
        xml = shape.toxml()
        for empty, el in placeholders:
            empty.parentNode.replaceChild(el, empty)
        return xml

    return len(pars), at


def frames(data, size, n, absent=()):
    """Return state AFTER each click group. Initial visibility follows first effect."""
    root = ET.fromstring(data)
    if root.find('.//{*}cTn[@nodeType="interactiveSeq"]') is not None:
        raise ValueError(UNSUPPORTED)
    if any(
        atlas_steps._name(node) in {"oleObj", "control", "videoFile", "audioFile", "hlinkClick", "hlinkHover"}
        for node in root.iter()
    ):
        raise ValueError(UNSUPPORTED)
    seq = atlas_steps.transcript(root, size, ranges=True)
    if not seq or seq["skipped"]:
        raise ValueError(UNSUPPORTED)
    with _dom(data) as doc:
        slide = doc.documentElement
        # Some older slides carry a NULL image link *only* in an obsolete
        # raster fallback. Keep the editable equation in mc:Choice. Reject
        # any missing resource actually used by the native drawing.
        for key in absent:
            for fallback in list(doc.getElementsByTagName("mc:Fallback")):
                if any(el.getAttribute("r:embed") == key for el in fallback.getElementsByTagName("a:blip")):
                    if not fallback.parentNode.getElementsByTagName("mc:Choice"):
                        raise ValueError(UNSUPPORTED)
                    fallback.parentNode.removeChild(fallback)
            if any(
                key in [att.value for att in el.attributes.values()] for el in doc.getElementsByTagName("*")
            ):
                raise ValueError(UNSUPPORTED)
        _delete(slide, {"timing", "transition", "extLst"})
        # Document-level author tags are not page content and must not
        # travel into the temporary presentation.
        for container in list(slide.getElementsByTagName("p:custDataLst")):
            container.parentNode.removeChild(container)
        slide.setAttribute("show", "1")
        tree = doc.getElementsByTagName("p:spTree")[0]
        marker = doc.createComment("lecture-shapes")
        tree.appendChild(marker)
        nodes = {}
        for node in _children(tree):
            if node.localName in {"nvGrpSpPr", "grpSpPr"}:
                continue
            tree.removeChild(node)
            key = _shape_id(node)
            if not key or key in nodes:
                raise ValueError(UNSUPPORTED)
            # The source page number must not turn into the click index.
            for fld in list(node.getElementsByTagName("a:fld")):
                if fld.getAttribute("type").lower() == "slidenum":
                    run = doc.createElement("a:r")
                    for child in _children(fld):
                        if child.localName == "rPr":
                            run.appendChild(child.cloneNode(True))
                    text = doc.createElement("a:t")
                    text.appendChild(doc.createTextNode(str(n)))
                    run.appendChild(text)
                    fld.parentNode.replaceChild(run, fld)
            nodes[key] = node
        before, after = doc.toxml().split(marker.toxml())
        initial = {}
        variants = {}
        for row in seq["frames"]:
            for event in row:
                key = event["shape"]
                if key not in nodes or event["action"] not in {"in", "out"}:
                    raise ValueError(UNSUPPORTED)
                if "paragraphs" in event and key not in variants:
                    variants[key] = _shape_variants(nodes[key])

        def targets(event):
            key = event["shape"]
            if key not in variants:
                return [(key, 0)]
            count = variants[key][0]
            lo, hi = event.get("paragraphs", (0, count))
            if not 0 <= lo < hi <= count:
                raise ValueError(UNSUPPORTED)
            return [(key, j) for j in range(lo, hi)]

        for row in seq["frames"]:
            for event in row:
                for key in targets(event):
                    initial.setdefault(key, event["action"] == "out")
        hidden = defaultdict(set)
        for (key, j), visible in initial.items():
            if not visible:
                hidden[key].add(j)
        full = {k: node.toxml() for k, node in nodes.items()}
        for row in seq["frames"]:
            for event in row:
                for key, j in targets(event):
                    if event["action"] == "in":
                        hidden[key].discard(j)
                    else:
                        hidden[key].add(j)
            parts = []
            for key, value in full.items():
                if not hidden[key]:
                    parts.append(value)
                elif key in variants and len(hidden[key]) < variants[key][0]:
                    parts.append(variants[key][1](hidden[key]))
            yield (before + "".join(parts) + after).encode("utf-8")


def _slides(z, count):
    """Replace slide ids but keep the original masters, theme, sizing and text defaults."""
    with _dom(z.read("ppt/presentation.xml")) as doc:
        root = doc.documentElement
        _delete(
            root,
            {"notesMasterIdLst", "handoutMasterIdLst", "custShowLst", "extLst", "photoAlbum", "custDataLst"},
        )
        lst = doc.getElementsByTagName("p:sldIdLst")[0]
        for item in list(lst.childNodes):
            lst.removeChild(item)
        for i in range(1, count + 1):
            ref = doc.createElement("p:sldId")
            ref.setAttribute("id", str(255 + i))
            ref.setAttributeNS(DOC.rstrip("/"), "r:id", f"step{i}")
            lst.appendChild(ref)
        return doc.toxml(encoding="utf-8")


def _relationships(nodes):
    root = ET.Element("Relationships", xmlns=REL)
    for attrs in nodes:
        ET.SubElement(root, "Relationship", attrs)
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def _write_book(z, out, plans):
    count = sum(s["count"] for s in plans)
    needed = {name for name in z.namelist() if name.startswith(CORE) or name == "ppt/tableStyles.xml"}

    def links(name, allowed):
        rels = []
        for item in atlas_steps._xml(z, name):
            kind = item.get("Type", "").rsplit("/", 1)[-1]
            if item.get("TargetMode") == "External" or item.get("Type") != DOC + kind:
                raise ValueError(UNSUPPORTED)
            if kind not in allowed:
                if kind not in {
                    "notesMaster",
                    "notesSlide",
                    "handoutMaster",
                    "slide",
                    "viewProps",
                    "presProps",
                    "commentAuthors",
                    "tags",
                }:
                    raise ValueError(UNSUPPORTED)
                continue
            if kind == "image":
                if item.get("Target") == "NULL" and name.startswith("ppt/slides/_rels/"):
                    continue
                ref = posixpath.normpath(
                    posixpath.join(posixpath.dirname(posixpath.dirname(name)), item.get("Target", ""))
                ).lstrip("/")
                if not re.fullmatch(r"ppt/media/[\w.-]+\.(?:jpg|jpeg|png|gif|emf|wmf|bmp|tiff?)", ref, re.I):
                    raise ValueError(UNSUPPORTED)
                needed.add(ref)
            rels.append(item.attrib)
        return rels

    with ZipFile(out, "w", compression=ZIP_DEFLATED, compresslevel=2) as dest:
        dest.writestr(
            "_rels/.rels",
            _relationships(
                [{"Type": DOC + "officeDocument", "Target": "ppt/presentation.xml", "Id": "rId1"}]
            ),
        )
        dest.writestr("ppt/presentation.xml", _slides(z, count))
        main = links("ppt/_rels/presentation.xml.rels", {"slideMaster", "tableStyles", "theme"})
        for name in sorted(needed):
            if name.endswith(".rels"):
                dest.writestr(
                    name, _relationships(links(name, {"theme", "slideLayout", "slideMaster", "image"}))
                )
            else:
                dest.writestr(name, z.read(name))
        i = 0
        for plan in plans:
            f = plan["name"]
            relname = "ppt/slides/_rels/" + posixpath.basename(f) + ".rels"
            rels = _relationships(links(relname, {"image", "slideLayout"}))
            offset = i
            for slide in plan["xml"]:
                i += 1
                main.append({"Type": DOC + "slide", "Target": f"slides/slide{i}.xml", "Id": f"step{i}"})
                dest.writestr(f"ppt/slides/slide{i}.xml", slide)
                dest.writestr(f"ppt/slides/_rels/slide{i}.xml.rels", rels)
            if i - offset != plan["count"]:
                raise ValueError("演示步骤与原稿不一致。")
        dest.writestr("ppt/_rels/presentation.xml.rels", _relationships(main))
        for name in sorted(needed):
            if name.startswith("ppt/media/"):
                dest.writestr(name, z.read(name))
        types = ET.Element("Types", xmlns=TYPES)
        for item in atlas_steps._xml(z, "[Content_Types].xml"):
            name = item.get("PartName", "").lstrip("/")
            if not name or name == "ppt/presentation.xml" or name in needed:
                ET.SubElement(types, atlas_steps._name(item), item.attrib)
        for i in range(1, count + 1):
            ET.SubElement(types, "Override", ContentType=SLIDE, PartName=f"/ppt/slides/slide{i}.xml")
        dest.writestr("[Content_Types].xml", ET.tostring(types, encoding="utf-8", xml_declaration=True))


def prepare(folder, source_count, requests):
    """Prepare one or a bounded batch of separate page sequences. No input paths from HTTP."""
    with _LOCK:
        pages = {n: count for n, count in requests.items() if not location(folder, n).is_file()}
        if not pages:
            return
        if any(not (1 <= n <= source_count and count > 0) for n, count in pages.items()):
            raise ValueError("原稿中没有可用的演示步骤。")
        with TemporaryDirectory(prefix="build-", dir=folder) as tmp:
            copy = Path(tmp)
            with ZipFile(folder / "source.pptx") as z:
                size, order = atlas_steps._order(z)
                if len(order) != source_count or any("vbaproject" in name.lower() for name in z.namelist()):
                    raise ValueError(UNSUPPORTED)
                plans = []
                for n, count in pages.items():
                    name = order[n - 1]
                    data = z.read(name)
                    if b"<!DOCTYPE" in data or b"<!ENTITY" in data:
                        raise ValueError(UNSUPPORTED)
                    rels = "ppt/slides/_rels/" + posixpath.basename(name) + ".rels"
                    absent = [r.get("Id") for r in atlas_steps._xml(z, rels) if r.get("Target") == "NULL"]
                    plans.append(dict(name=name, count=count, xml=frames(data, size, n, absent)))
                _write_book(z, copy / "source.pptx", plans)
                del plans
            render.prepare(copy)
            with render.PDF_LOCK, pdf.open(copy / "document.pdf") as builds:
                if len(builds) != sum(pages.values()):
                    raise ValueError("还原画面与原稿步骤不一致，请使用文字步骤。")
                first = 0
                for n, count in pages.items():
                    target = location(folder, n)
                    target.parent.mkdir(exist_ok=True)
                    with pdf.open() as segment:
                        segment.insert_pdf(
                            builds, from_page=first, to_page=first + count - 1, links=False, annots=False
                        )
                        segment.save(copy / f"{n}.pdf", garbage=1, deflate=True)
                    (copy / f"{n}.pdf").replace(target)
                    first += count


def _batches(deck, folder, only_overprint):
    """Bound the size of each temporary presentation and the time to checkpoint."""
    batch = {}
    size = 0
    with ZipFile(folder / "source.pptx") as z:
        _, order = atlas_steps._order(z)
        if len(order) != deck["count"]:
            raise ValueError(UNSUPPORTED)
        for p in sorted(deck["pages"], key=lambda p: p["metrics"]["overprint"] < 10):
            n, count = p["n"], p["metrics"]["steps"]
            if (
                not count
                or location(folder, n).is_file()
                or (only_overprint and p["metrics"]["overprint"] < 10)
            ):
                continue
            estimate = z.getinfo(order[n - 1]).file_size * count
            if batch and (size + estimate > 54_000_000 or sum(batch.values()) + count > 125):
                yield batch
                batch = {}
                size = 0
            batch[n] = count
            size += estimate
        if batch:
            yield batch


def _restore_batch(folder, count, batch):
    """Isolate unsupported slides without converting every good slide separately."""
    try:
        prepare(folder, count, batch)
    except ValueError as exc:
        # PowerPoint may run out of resources on a combined presentation
        # even though each individual sequence exports correctly. Propagate
        # a single-page conversion failure (e.g. no converter installed).
        if str(exc) != UNSUPPORTED and not (isinstance(exc, render.ConversionError) and len(batch) > 1):
            raise
        print(folder.name, str(exc), flush=True)
        if len(batch) == 1:
            return list(batch)
        items = list(batch.items())
        middle = len(items) // 2
        return _restore_batch(folder, count, dict(items[:middle])) + _restore_batch(
            folder, count, dict(items[middle:])
        )
    return []


def main():
    import argparse
    import time
    from . import atlas_store, store
    from .config import ASSETS

    parser = argparse.ArgumentParser(description="用本机 Office 预生成指定课程的静态演示步骤，不调用 AI。")
    parser.add_argument("course")
    parser.add_argument("--deck")
    parser.add_argument("--overprint", action="store_true", help="只还原疑似叠印的页")
    args = parser.parse_args()
    store.init()
    atlas = atlas_store.load(args.course, personal=False)
    if args.deck:
        atlas["decks"] = [atlas_store.find_deck(atlas, args.deck)]
    failed = []
    for d in atlas["decks"]:
        folder = ASSETS / d["id"]
        if not (folder / "source.pptx").exists():
            continue
        for batch in _batches(d, folder, args.overprint):
            started = time.monotonic()
            print(d["id"], "还原", list(batch), flush=True)
            unsupported = _restore_batch(folder, d["count"], batch)
            failed.extend((d["id"], n) for n in unsupported)
            print(
                d["id"],
                list(batch),
                sum(count for n, count in batch.items() if n not in unsupported),
                "steps",
                round(time.monotonic() - started, 2),
                "s",
                flush=True,
            )
    if failed:
        raise SystemExit("以下页请使用文字步骤与原稿：" + str(failed))


if __name__ == "__main__":
    main()
