"""Course-scoped plans, resumable page translation and evidence-bound lessons.

A preview grants no network capability. A start must match the exact preview,
course revision and provider. Secrets only live in the worker's in-memory queue.
After shutdown only checked results are kept; continuing needs fresh consent.
"""

from contextlib import ExitStack
from dataclasses import dataclass, field
import json
from queue import Empty, Queue
import threading
import time

from . import atlas_store, install_mt, lessons, pdf_layout, providers, store, studio_plan, translation, tutor
from .config import ASSETS
from .studio_images import attachment
from .store import database, dumps, uid


def decorate(course):
    with database() as db:
        return decorated_snapshot(db, course)


def decorated_snapshot(db, course):
    row = db.execute("SELECT payload FROM snapshots WHERE course=?", (course,)).fetchone()
    if not row:
        return json.loads(store.snapshot(course))
    book = json.loads(row["payload"])
    by_deck = {d["id"]: d for d in book["decks"] if not d["sourceCode"]}
    for d in by_deck.values():
        d["english"] = translation.english(d)
        pdf_layout.apply_reading(d, ASSETS / d["id"])
    for r in db.execute(
        """SELECT s.id,s.deck,s.body,s.provider FROM studio_lessons s
                JOIN decks d ON d.id=s.deck WHERE d.course=? AND s.hidden=0 AND d.archived=0
                ORDER BY s.anchor,s.rowid""",
        (course,),
    ):
        d = by_deck.get(r["deck"])
        if d and d["kind"] == "lecture":
            d.setdefault("lessons", []).append(
                dict(json.loads(r["body"]), id=r["id"], provider=r["provider"])
            )
    for r in db.execute(
        """SELECT t.deck,count(*) AS total, sum(json_extract(t.body,'$.issues')) AS issues,
                  max(instr(lower(t.body),'substitut')) AS check_substitution
              FROM studio_translations t JOIN decks d ON d.id=t.deck
              WHERE d.course=? AND d.archived=0 GROUP BY t.deck""",
        (course,),
    ):
        did = r["deck"]
        if d := by_deck.get(did):
            issues = r["issues"]
            # Report exactly what the reader and targeted repair preview show,
            # including any warnings discovered after the original export.
            if r["check_substitution"] or any(
                p.get("mathRuns") or p.get("mathJoins") or p.get("ligatures") for p in d["pages"]
            ):
                issues = sum(p["issues"] for p in translations(db, course, did)["pages"])
            d["translation"] = dict(total=r["total"], issues=issues)
    return book


def _check_deck(db, course, did):
    row = db.execute(
        """SELECT d.* FROM decks d JOIN courses c ON c.id=d.course
                WHERE d.id=? AND d.course=? AND d.archived=0 AND c.archived=0""",
        (did, course),
    ).fetchone()
    if not row:
        raise ValueError("课件已归档或不在当前课程。")
    return row


def translation_pages(course, did):
    with database() as db:
        return translations(db, course, did)


def translations(db, course, did):
    row = _check_deck(db, course, did)
    pages = [
        dict(json.loads(r["body"]), provider=r["provider"])
        for r in db.execute("SELECT body,provider FROM studio_translations WHERE deck=? ORDER BY n", (did,))
    ]
    pdf_layout.apply_translations(pages, ASSETS / did)
    for page in pages:
        translation.review_reading(page)
    return dict(title=row["title"], count=row["count"], pages=pages)


def hide(course, ident, hidden):
    with database() as db:
        r = db.execute("SELECT deck FROM studio_lessons WHERE id=?", (ident,)).fetchone()
        if not r:
            raise ValueError("找不到这节精讲。")
        _check_deck(db, course, r[0])
        db.execute("UPDATE studio_lessons SET hidden=? WHERE id=?", (int(hidden), ident))


def save_lesson(course, did, provider, spec, lesson):
    with database() as db:
        _check_deck(db, course, did)
        row = db.execute(
            """INSERT INTO studio_lessons(id,deck,anchor,provider,spec,body)
                     VALUES (?,?,?,?,?,?) ON CONFLICT(deck,spec) DO UPDATE SET
                     body=excluded.body,hidden=0,anchor=excluded.anchor RETURNING id""",
            (uid(), did, lesson["start"], provider, spec, dumps(lesson)),
        ).fetchone()
    return row[0]


def stamp(course):
    with database() as db:
        return atlas_store._stamp(db, course, True)


def _identity(config, offline_engine=install_mt.DEFAULT):
    if config is not None:
        return providers.identity(config)
    model = install_mt.model_for(offline_engine)
    return ["offline", translation.CPU_VERSION, model.id, model.rev]


def _batches(items, offline, *, cpu_batch=64):
    batch = []
    size = 0
    for item in items:
        length = len(item[1])
        if batch and (len(batch) >= (cpu_batch if offline else 45) or (not offline and size + length > 3100)):
            yield batch
            batch = []
            size = 0
        batch.append(item)
        size += length
    if batch:
        yield batch


@dataclass
class TranslationPlan:
    course: str
    identity: list
    provider: str
    offline_engine: str = install_mt.DEFAULT
    documents: dict = field(default_factory=dict)
    known: dict = field(default_factory=dict)
    pending: list = field(default_factory=list)
    repair: bool = False
    editions: dict = field(default_factory=dict)

    @property
    def engine(self):
        return dumps([translation.VERSION, self.identity])

    def _memory(self):
        # Published editions remain readable; no old model's cached text can
        # stand in for the engine explicitly selected for a new job.
        with database() as db:
            return {
                prompt: (text, flag)
                for prompt, text, flag in db.execute(
                    "SELECT prompt,result,flag FROM studio_memory WHERE course=? AND engine=?",
                    (self.course, self.engine),
                )
            }

    def prepare(self, decks, glossary, *, repair=False):
        offline = self.provider == "offline"
        self.repair = repair
        rules = translation.Rules(
            glossary, not offline, natural_terms=offline and self.offline_engine != install_mt.DEFAULT
        )
        fresh = {}
        details = []
        memory = self._memory()
        for deck in decks:
            did = deck["id"]
            with database() as db:
                self.editions[did] = _edition(db, did)
            if repair:
                pages = translation_pages(self.course, did)["pages"]
                if len(pages) != deck["count"]:
                    raise ValueError("请先完成一次全文翻译，再选择只重译待核句段。")
            else:
                pages = translation.read_deck(deck)
            used = repeat = direct = retained = 0
            unread = []
            for page in pages:
                if repair:
                    page["mixed"] = True
                    page.pop("provider", None)
                page_changed = False
                if not any(x["type"] == "text" for x in page["parts"]):
                    unread.append(page["n"])
                protected = {idx for a, b, _ in page.pop("mathBlocks", []) for idx in range(a, b)}
                for idx, part in enumerate(page["parts"]):
                    runs = part.pop("mathRuns", [])
                    part.pop("zhRuns", None)
                    if idx in protected or part["type"] != "text":
                        continue
                    if repair and not part.get("flag"):
                        retained += 1
                        continue
                    if part.get("unclearScan"):
                        # A dictionary entry can still identify a label. Never
                        # spend a model call reconstructing unreadable pixels.
                        if title := rules.lookup.get(part["en"].casefold()):
                            part.update(zh=title, method="glossary")
                            part.pop("unclearScan")
                            part.pop("flag", None)
                            direct += 1
                            page_changed = True
                        else:
                            retained += 1
                        continue
                    previous = None
                    if repair:
                        if offline and part.get("zh"):
                            previous = dict(part)
                        # Only send original source, never existing machine prose.
                        if part.pop("repaired", False) and not translation.BROKEN.search(part["en"]):
                            part.pop("broken", None)
                        for k in (
                            "zh",
                            "method",
                            "flag",
                            "reflow",
                            "mathMissing",
                            "substitutionRisk",
                            "substitutionHint",
                        ):
                            part.pop(k, None)
                        page_changed = True
                    text = part["en"]
                    template, values, value = rules.prepare(text, runs)
                    if value:
                        part.update(zh=value, method="glossary" if text != value else "keep")
                        direct += 1
                        continue
                    key = dumps([text, template, values])
                    part["key"] = key
                    if previous:
                        part["_previous"] = previous
                    if key in memory:
                        self.known[key] = memory[key]
                        used += 1
                    elif key in fresh:
                        repeat += 1
                    else:
                        fresh[key] = (key, template, values)
                if repair and page_changed:
                    self.documents.setdefault(did, []).append(page)
            if not repair:
                self.documents[did] = pages
            details.append(
                dict(
                    deck=did,
                    pages=len(pages),
                    memory=used,
                    repeat=repeat,
                    direct=direct,
                    unread=unread,
                    retained=retained,
                    updates=len(self.documents.get(did, [])),
                )
            )
        self.pending = list(
            _batches(
                fresh.values(), offline, cpu_batch=64 if self.offline_engine == install_mt.DEFAULT else 8
            )
        )
        return dict(
            documents=details,
            repair=repair,
            unique=len(fresh),
            calls=0 if offline else len(self.pending),
            batches=len(self.pending),
            chars=sum(len(v[1]) for v in fresh.values()),
        )

    def flush(self):
        """Materialize only complete pages; never replace good work by half a page."""
        records = []
        for did, pages in self.documents.items():
            wait = []
            for p in pages:
                if any("key" in x and x["key"] not in self.known for x in p["parts"]):
                    wait.append(p)
                    continue
                missing = True
                issues = 0
                for x in p["parts"]:
                    if key := x.pop("key", None):
                        zh, flag = self.known[key]
                        if self.provider == "offline":
                            zh, flag = translation.offline_result(x["en"], zh, flag)
                        previous = x.pop("_previous", None)
                        if previous and not zh:
                            x.update(previous)
                        else:
                            if zh:
                                x["zh"] = zh
                            if flag:
                                x["flag"] = flag
                    if x.get("zh") and x["zh"] != x["en"]:
                        missing = False
                    if x.get("flag") or x.get("broken") or x.get("ocr"):
                        issues += 1
                p.update(issues=issues + int(missing), noText=missing)
                records.append((did, p["n"], self.provider, dumps(p)))
            self.documents[did] = wait
        if records:
            with database() as db:
                for did in {v[0] for v in records}:
                    _check_deck(db, self.course, did)
                db.executemany("INSERT OR REPLACE INTO studio_translations VALUES (?,?,?,?)", records)
        return len(records)

    def check_editions(self):
        # A second preview may remain open while another tab publishes a better
        # translation. Never put an older edition back over it.
        with database() as db:
            if any(_edition(db, did) != revision for did, revision in self.editions.items()):
                raise ValueError("译文已经更新，请重新预览。")

    def execute(self, batch, model, cpu=None):
        if model is None:
            values = cpu.translate(batch)
            mode = "offline"
        else:
            prompts = translation.messages([v[1] for v in batch])
            values, mode = tutor.complete(
                self.course,
                model,
                prompts,
                scope=("translate", translation.VERSION),
                schema=translation.SCHEMA,
                parse=lambda s: translation.validate(s, batch),
            )
        with database() as db:
            for item, (text, flag) in zip(batch, values, strict=True):
                self.known[item[0]] = (text, flag)
                db.execute(
                    "INSERT OR REPLACE INTO studio_memory VALUES (?,?,?,?,?)",
                    (self.course, self.engine, item[0], text, flag),
                )
        return mode


def _edition(db, did):
    return db.execute("SELECT max(rowid) FROM studio_translations WHERE deck=?", (did,)).fetchone()[0]


def _taught_pages(db, course):
    """Input ranges, glossary entries and doubts are not worked explanations."""
    taught = {}
    for did, n in db.execute(
        """SELECT s.deck, json_extract(p.value,'$.page') FROM studio_lessons s JOIN decks d ON d.id=s.deck
           JOIN json_each(s.body,'$.steps') p
           WHERE d.course=? AND d.archived=0 AND s.hidden=0""",
        (course,),
    ):
        taught.setdefault(did, set()).add(n)
    return taught


@dataclass
class Plan:
    course: str
    what: str
    identity: list
    version: str
    provider: str
    offline_engine: str = install_mt.DEFAULT
    token: str = field(default_factory=uid)
    time: float = field(default_factory=time.monotonic)
    packets: dict = field(default_factory=dict)
    translation: TranslationPlan | None = None

    def preview(self, decks, body):
        result = dict(token=self.token, what=self.what, provider=self.provider)
        if self.what == "translate":
            self.translation = TranslationPlan(self.course, self.identity, self.provider, self.offline_engine)
            if self.provider == "offline":
                result["offlineEngine"] = self.offline_engine
                result["engineLabel"] = install_mt.model_for(self.offline_engine).label
            result.update(
                self.translation.prepare(decks, body.get("glossary", ""), repair=bool(body.get("repair")))
            )
            return result
        index = atlas_store.load(self.course)
        overview = {d["id"]: d for d in index["decks"]}
        exam_targets = studio_plan.exam_links(index)
        images = bool(body.get("images"))
        if images and self.provider == "mcp":
            raise ValueError("MCP 连接只支持文字。")
        figure_choices = body.get("figureChoices", {})
        if not isinstance(figure_choices, dict) or figure_choices.keys() - {d["id"] for d in decks}:
            raise ValueError("附图选择不在本次资料范围内。")
        with database() as db:
            taught = _taught_pages(db, self.course)
            saved = {
                (r["deck"], r["spec"]): dict(id=r["id"], hidden=bool(r["hidden"]))
                for r in db.execute(
                    """SELECT s.id,s.deck,s.spec,s.hidden FROM studio_lessons s JOIN decks d
                 ON d.id=s.deck WHERE d.course=?""",
                    (self.course,),
                )
            }
        tasks = []
        excluded = {}
        target = body.get("target") or {}
        for d in decks:
            did = d["id"]
            if did not in overview:
                raise ValueError("精讲只处理课程课件。")
            edits = figure_choices.get(did, {})
            if not isinstance(edits, dict) or any(
                not isinstance(n, str)
                or not n.isascii()
                or not n.isdecimal()
                or n.startswith("0")
                or len(n) > 9
                or type(v) is not bool
                for n, v in edits.items()
            ):
                raise ValueError("附图页码或选择无效。")
            packets, excluded[did] = studio_plan.plan(
                d,
                overview[did],
                body.get("depth", "balanced"),
                images,
                focus_page=target.get("n") if target.get("deck") == did else None,
                choices={int(n): v for n, v in edits.items()},
                folder=ASSETS / did,
                taught=taught.get(did, ()),
                exam_targets=exam_targets,
            )
            for packet in packets:
                key = uid()
                spec = dumps([lessons.VERSION, self.identity, packet["material"]])
                packet.update(spec=spec, saved=saved.get((did, spec)))
                self.packets[key] = packet
                data = {k: v for k, v in packet.items() if k not in ("spec", "material", "evidence")}
                tasks.append(dict(data, key=key))
        result.update(
            tasks=tasks,
            excluded=excluded,
            calls=sum(
                1
                for p in tasks
                if p["eligible"]
                and not p["saved"]
                and (
                    target.get("deck") == p["deck"] and target.get("n") in p["pages"]
                    if target
                    else not p["taught"]
                )
            ),
            imageBatches=sum(p["imageSplit"] for p in tasks),
        )
        return result

    def peek(self, key):
        if self.translation:
            i = int(key)
            if not 0 <= i < len(self.translation.pending):
                raise ValueError("没有这批译文。")
            return dict(messages=translation.messages([v[1] for v in self.translation.pending[i]]))
        return dict(messages=lessons.messages(self.packets[key]))

    def validate(self, keys, model, offline_engine=install_mt.DEFAULT):
        if _identity(model, offline_engine) != self.identity:
            raise ValueError("连接已改变，请重新预览。")
        if self.version != stamp(self.course):
            raise ValueError("课程已改变，请重新预览。")
        if self.translation:
            if model is None and self.translation.pending and not translation.available(self.offline_engine):
                selected = install_mt.model_for(self.offline_engine)
                raise ValueError(
                    selected.requirement() if selected.installed() else "请先下载 " + selected.label + "。"
                )
            self.translation.check_editions()
            if self.translation.repair and not self.translation.documents:
                raise ValueError("当前没有可重译的待核句段。")
            return len(self.translation.pending)
        if (
            not keys
            or len(set(keys)) != len(keys)
            or not all(k in self.packets and self.packets[k]["eligible"] for k in keys)
        ):
            raise ValueError("请选择有效的讲解小节。")
        with database() as db:
            taught = _taught_pages(db, self.course)
        for key in keys:
            task = self.packets[key]
            if not task["taught"] and not task["saved"] and any(
                n in taught.get(task["deck"], ()) for n in task["pages"]
            ):
                raise ValueError("选中的页刚刚生成了精讲，请重新预览，只补未讲过的页。")
        return len(keys)

    def write(self, key, model):
        p = self.packets[key]
        did = p["deck"]
        if p["saved"]:
            hide(self.course, p["saved"]["id"], False)
            return p["saved"]["id"], "reuse"
        images = [attachment(ASSETS / did, n) for n in p["figures"]]
        lesson, mode = tutor.complete(
            self.course,
            model,
            lessons.messages(p),
            scope=("lesson", lessons.VERSION, did, p["figures"]),
            attach=images,
            parse=lambda s: lessons.validate(s, p, require_checks=True),
            schema=lessons.SCHEMA,
        )
        return save_lesson(self.course, did, self.provider, p["spec"], lesson), mode


def _persist(info, *, create=False):
    args = (info["status"], dumps(info), info["id"])
    with database() as db:
        if create:
            db.execute(
                "INSERT INTO studio_jobs(status,info,id,course) VALUES (?,?,?,?)", (*args, info["course"])
            )
        else:
            db.execute("UPDATE studio_jobs SET status=?,info=? WHERE id=?", args)


def history(course):
    with database() as db:
        stamp_value = atlas_store._stamp(db, course, True)
        jobs = [
            json.loads(r[0])
            for r in db.execute(
                "SELECT info FROM studio_jobs WHERE course=? ORDER BY rowid DESC LIMIT 15", (course,)
            )
        ]
        hidden = [
            dict(r)
            for r in db.execute(
                """SELECT s.id,s.deck,json_extract(s.body,'$.title') AS title
                  FROM studio_lessons s JOIN decks d ON d.id=s.deck WHERE d.course=? AND d.archived=0
                  AND s.hidden=1 ORDER BY s.rowid DESC""",
                (course,),
            )
        ]
    return dict(
        jobs=jobs, hidden=hidden, available=translation.available(), usage=tutor.usage(), revision=stamp_value
    )


class Studio:
    def __init__(self):
        self.downloads = install_mt.Downloads()
        self.plans = {}
        self.guard = threading.RLock()
        self.queue = Queue()
        self.events = {}
        self.shutdown = threading.Event()
        self.worker = threading.Thread(target=self._loop, name="lecture-writer", daemon=True)

    def start(self):
        with database() as db:
            db.execute("""UPDATE studio_jobs SET status='stopped',
                       info=json_set(info,'$.status','stopped','$.message','服务已重启。重新预览即可接着处理。')
                       WHERE status IN ('queued','running','stopping')""")
        self.worker.start()

    def stop(self):
        self.shutdown.set()
        self.downloads.close()
        with self.guard:
            for event in self.events.values():
                event.set()
        self.worker.join(timeout=2)

    def preview(self, course, body):
        version = stamp(course)
        what = body.get("what")
        model = body.get("model")
        offline_engine = (
            body.get("offlineEngine", install_mt.DEFAULT) if model is None else install_mt.DEFAULT
        )
        if what not in ("lessons", "translate") or what == "lessons" and not model:
            raise ValueError("请选择生成方式和模型。")
        book = json.loads(store.snapshot(course))
        by_id = {d["id"]: d for d in book["decks"] if not d["sourceCode"]}
        selection = list(dict.fromkeys(body["decks"]))
        if not selection or any(key not in by_id for key in selection):
            raise ValueError("请先选择此课程的资料。")
        selected = [by_id[k] for k in selection]
        if (
            model is not None
            and what == "translate"
            and any(d["kind"] in {"homework", "lab"} for d in selected)
        ):
            raise ValueError("作业和实验只支持离线翻译。")
        plan = Plan(
            course,
            what,
            _identity(model, offline_engine),
            version,
            model.get("provider", "api") if model is not None else "offline",
            offline_engine,
        )
        result = plan.preview(selected, body)
        with self.guard:
            self.plans = {k: p for k, p in self.plans.items() if time.monotonic() - p.time < 1800}
            while len(self.plans) >= 8:
                self.plans.pop(next(iter(self.plans)))
            self.plans[plan.token] = plan
        return result

    def get(self, course, token):
        with self.guard:
            plan = self.plans.get(token)
            if plan is None or plan.course != course or time.monotonic() - plan.time > 1800:
                raise ValueError("预览已失效，请重新查看范围。")
            return plan

    def submit(self, course, body):
        with self.guard:
            plan = self.get(course, body["token"])
            keys = body.get("keys", [])
            model = body.get("model")
            total = plan.validate(keys, model, body.get("offlineEngine", install_mt.DEFAULT))
            limit = body.get("limit")
            if limit is not None:
                if not plan.translation or model is None or type(limit) is not int or not 1 <= limit <= total:
                    raise ValueError("请选择预览范围内的翻译批次。")
                total = limit
            if any(cid == course for cid, _ in self.events):
                raise ValueError("这门课已有任务在进行。可在后台进度中暂停。")
            ident = uid()
            info = dict(
                id=ident,
                course=course,
                what=plan.what,
                provider=plan.provider,
                status="queued",
                current=0,
                total=total,
                finished=0,
                models=0,
                hits=0,
                errors=[],
                message="等待处理",
                lessons=[],
            )
            if plan.provider == "offline":
                info["engineLabel"] = install_mt.model_for(plan.offline_engine).label
            event = threading.Event()
            _persist(info, create=True)
            self.events[course, ident] = event
            del self.plans[plan.token]
            self.queue.put((plan, keys, model, info, event))
            return dict(id=ident)

    def cancel(self, course, ident):
        with self.guard:
            event = self.events.get((course, ident))
            if event:
                event.set()
        return dict(ok=True)

    def _loop(self):
        while not self.shutdown.is_set():
            try:
                job = self.queue.get(timeout=0.4)
            except Empty:
                continue
            try:
                self._execute(*job)
            finally:
                with self.guard:
                    self.events.pop((job[0].course, job[3]["id"]), None)
                self.queue.task_done()
                del job

    def _execute(self, plan, keys, model, info, event):
        tr = plan.translation
        runtime = ExitStack()
        cpu = None
        try:
            info.update(status="running", message="准备原页")
            _persist(info)
            if tr and not event.is_set():
                if stamp(plan.course) != plan.version:
                    raise ValueError("课程资料已经改变，请重新预览。")
                info["finished"] += tr.flush()
            for i, item in enumerate(tr.pending[: info["total"]] if tr else keys):
                if event.is_set():
                    break
                if stamp(plan.course) != plan.version:
                    raise ValueError("课程或页面分类已改变，任务暂停。请重新预览。")
                info["message"] = f"翻译第 {i + 1} 批" if tr else plan.packets[item]["title"]
                _persist(info)
                try:
                    if tr:
                        if model is None and cpu is None:
                            cpu = runtime.enter_context(translation.local(plan.offline_engine))
                        mode = tr.execute(item, model, cpu)
                        info["finished"] += tr.flush()
                    else:
                        ident, mode = plan.write(item, model)
                        info["lessons"].append(ident)
                        info["finished"] += 1
                    if mode == "model":
                        info["models"] += 1
                    if mode in ("cache", "reuse"):
                        info["hits"] += 1
                except lessons.BadOutput as exc:
                    # A bad section doesn't replace the reader or trigger
                    # another paid attempt. Stop on systematic bad responses.
                    info["errors"].append(dict(index=i + 1, title=info["message"], message=str(exc)))
                    if len(info["errors"]) >= 2 and info["errors"][-2]["index"] == i:
                        raise ValueError("连续两组结果未通过核对，已暂停以节省额度。") from exc
                info["current"] = i + 1
                _persist(info)
            if event.is_set():
                info.update(status="stopped", message="已暂停。重新预览即可复用完成的部分。")
            elif info["errors"]:
                info.update(status="partial", message="部分内容未通过核对，可以单独重试。")
            elif tr and info["total"] < len(tr.pending):
                info.update(status="stopped", message="本次选择的批次已完成。重新预览可从未译段落继续。")
            else:
                info.update(status="done", message="完成")
        except ValueError as exc:
            info.update(status="failed", message=str(exc))
        except Exception:
            # No exception body, request headers or tool output in job history.
            info.update(
                status="failed", message="本机处理失败，请检查模型文件和可用空间。已完成的部分仍可使用。"
            )
        finally:
            try:
                runtime.close()
            finally:
                _persist(info)
