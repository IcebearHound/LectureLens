import {
  BlobReader,
  BlobWriter,
  ZipReader,
  ZipWriter,
  TextReader,
  type FileEntry,
} from '@zip.js/zip.js/index-native.js'
import { type Book, type Hit, type Study, kinds, lessonPlace } from '../model'
import type { Atlas, Timeline } from '../atlas/model'
import { reviewKinds, type Article, type Translation } from '../studio/types'
import { validBoard, validPlot } from '../studio/visuals'
import { checkExperiment } from '../studio/scalar'
import { isBox } from '../pdfRanges'
import type { MathBlock, MathRun } from '../model'
import type { LensReader, Summary } from './portable'
import { loadProgress, updateProgress } from './shelf'
import { openLayer } from './textLayer'
import { compilerEdition, guideRecords, publicStudy } from './compiler'

type Doc = {
  id: string
  source: string
  frames: number
  timelines: number
  translation: boolean
  scan: boolean
}
type Manifest = Summary & { format: string; version: number; documents: Doc[] }
type Playback = Timeline & { offset?: number; hits?: Hit[][] }

const invalid = '课程包不完整或已损坏，请重新导出 .lens 文件。'
const id = /^[a-z0-9-]+$/
const source =
  /^(?:document\.pdf|source\.(?:pptx?|docx?|epub|zip|png|jpe?g|webp|txt|md|markdown|c|h|cpp|hpp|cc|cxx|cs|java|py|rs|go|js|ts|sql|m|r|v|sv|scala|kt|asm))$/
const text = (v: unknown) => typeof v === 'string'
function check(condition: unknown, message = invalid): asserts condition {
  if (!condition) throw new Error(message)
}
function goodId(value: string) {
  return text(value) && id.test(value) && !Object.hasOwn(Object.prototype, value)
}
const prefix = (did: string) => 'docs/' + did + '/'

async function contents(file: Blob) {
  const archive = new ZipReader(new BlobReader(file), { useWebWorkers: false, checkCrc32: true })
  const entries = new Map<string, FileEntry>()
  try {
    for await (const e of archive.getEntriesGenerator()) {
      const name = e.filename
      check(
        !e.directory &&
          !e.encrypted &&
          !e.symlink &&
          (e.compressionMethod === 8 || e.compressionMethod === 0),
      )
      check(
        !entries.has(name) &&
          /^[a-z0-9-]+(?:\.[a-z]+|\/[a-z0-9-]+\/[a-z.]+)$/.test(name) &&
          !name.includes('..'),
      )
      check(
        Number.isSafeInteger(e.uncompressedSize) && e.uncompressedSize > 0 && e.compressedSize <= file.size,
      )
      entries.set(name, e)
    }
    check(entries.has('manifest.json'), '这不是 LectureLens 课程包，请用本机版导出 .lens 文件。')
  } catch (e) {
    await archive.close()
    throw Error(e instanceof Error && e.message.includes('课程包') ? e.message : invalid)
  }
  async function read(name: string, max = Number.MAX_SAFE_INTEGER) {
    const entry = entries.get(name)
    check(entry)
    check(entry.uncompressedSize <= max, '课程索引过大，无法在此浏览器安全展开。')
    try {
      const blob = await entry.getData(new BlobWriter('application/octet-stream'), {
        checkCrc32: true,
        useWebWorkers: false,
      })
      check(blob.size === entry.uncompressedSize)
      return blob
    } catch {
      throw Error('课程包校验失败：' + name + '。请重新导出。')
    }
  }
  return { entries, read }
}

function jsonReader(read: (name: string, max: number) => Promise<Blob>) {
  return async function json<T>(name: string, max = 192 * 1024 * 1024): Promise<T> {
    const blob = await read(name + '.json', max)
    try {
      return JSON.parse(await blob.text())
    } catch {
      throw Error(invalid)
    }
  }
}

function checkRanges(count: number, ranges?: MathBlock[], runs?: MathRun[]) {
  if (ranges !== undefined) {
    let end = 0
    check(Array.isArray(ranges))
    for (const range of ranges) {
      check(Array.isArray(range) && range.length === 3)
      const [start, to, box] = range
      check(
        Number.isInteger(start) &&
          Number.isInteger(to) &&
          start >= end &&
          to > start &&
          to <= count &&
          (box === null || isBox(box)),
      )
      end = to
    }
  }
  if (runs !== undefined)
    check(
      Array.isArray(runs) &&
        runs.every(
          (r) =>
            Array.isArray(r) &&
            (r.length === 2 || (r.length === 3 && Number.isInteger(r[2]) && r[2]! >= 0 && r[2]! < count)) &&
            text(r[0]) &&
            isBox(r[1]),
        ),
    )
}

function checkLesson(a: Article, length: number) {
  const at = (n: number) => Number.isInteger(n) && n >= 1 && n <= a.steps.length
  const page = (n: number) => Number.isInteger(n) && n >= 1 && n <= length
  check(
    [
      a.title,
      a.question,
      a.takeaway,
      a.bridge,
      a.trap,
      a.example.given,
      a.example.result,
      a.figure.caption,
    ].every(text),
  )
  check(Array.isArray(a.example.work) && a.example.work.every(text) && page(a.figure.page))
  check(Array.isArray(a.pages) && a.pages.every(page) && Array.isArray(a.cited) && a.cited.every(page))
  check(a.terms.every((t) => [t.name, t.meaning, t.en, t.quote, t.example].every(text) && page(t.page)))
  check(a.steps.every((s) => [s.mark, s.body, s.title, s.why, s.quote].every(text) && page(s.page)))
  if (a.checks !== undefined) {
    check(
      Array.isArray(a.checks) &&
        a.checks.every(
          (c) =>
            at(c.step) && Object.hasOwn(reviewKinds, c.kind) && [c.question, c.answer, c.mistake].every(text),
        ),
    )
  }
  if (a.thread !== undefined) {
    check(text(a.thread.gist))
    for (const links of [a.thread.goals, a.thread.joins])
      check(Array.isArray(links) && links.every((j) => text(j.text) && at(j.step)))
  }
  for (const collection of [a.screens, a.experiments, a.labs, a.boards, a.plots, a.hotspots, a.tables]) {
    if (collection !== undefined) check(Array.isArray(collection))
  }
  for (const table of a.tables || []) {
    check(
      text(table.title) &&
        Array.isArray(table.columns) &&
        table.columns.every(text) &&
        Array.isArray(table.rows),
    )
    for (const row of table.rows)
      check(at(row.step) && row.cells.length === table.columns.length && row.cells.every(text))
  }
  for (const s of a.screens || [])
    check(
      at(s.step) &&
        text(s.cue) &&
        ['stage', 'side', 'notes'].includes(s.layout) &&
        ['violet', 'teal', 'blue', 'amber'].includes(s.tone),
    )
  for (const p of a.plots || []) check(at(p.step) && validPlot(p))
  for (const b of a.boards || []) check(at(b.step) && validBoard(b))
  for (const e of a.experiments || []) {
    check(at(e.step) && text(e.title) && text(e.insight) && e.controls.every((c) => text(c.label)))
    checkExperiment(e)
  }
  for (const s of a.hotspots || []) {
    check(at(s.step) && page(s.page) && text(s.title) && Array.isArray(s.marks) && s.marks.length)
    for (const m of s.marks)
      check(text(m.label) && text(m.reason) && Array.isArray(m.box) && isBox([...m.box, 1]))
  }
  for (const lab of a.labs || []) {
    check(at(lab.step) && text(lab.title) && Array.isArray(lab.states))
    const ids = new Set(lab.states.map((s) => s.id))
    check(ids.has(lab.start) && ids.size === lab.states.length)
    for (const s of lab.states) {
      check([s.id, s.label, s.note].every(text) && Array.isArray(s.cells) && Array.isArray(s.actions))
      check(
        s.cells.every((c) => text(c.name) && text(c.value)) &&
          s.actions.every((c) => text(c.label) && ids.has(c.to)),
      )
    }
  }
}
function verify(m: Manifest, book: Book, atlas: Atlas, entries: Set<string>, online: boolean) {
  const c = m.course,
    counts = m.counts
  check(goodId(c.id) && c.id === book.id && c.id === atlas.course && atlas.revision === c.revision)
  check(
    text(c.name) &&
      text(c.groupName) &&
      goodId(c.gid) &&
      c.archived === 0 &&
      text(m.createdAt) &&
      typeof m.personal === 'boolean',
  )
  check(
    Array.isArray(book.decks) &&
      c.decks === book.decks.length &&
      c.decks > 0 &&
      m.documents.length === c.decks,
  )
  check(
    Array.isArray(book.terms) &&
      book.terms.length === counts.terms &&
      book.terms.every((t) => text(t.name) && text(t.meaning) && Array.isArray(t.aliases)),
  )
  check(Array.isArray(atlas.decks) && atlas.stats.cards === counts.cards && Array.isArray(atlas.plan))
  const expected = new Set([
    'manifest.json',
    'book.json',
    'study.json',
    'atlas.json',
    online ? 'resources.json' : 'indexes.json',
  ])
  const found = new Set<string>()
  let pages = 0,
    guides = 0,
    lessons = 0,
    lessonSteps = 0,
    tables = 0,
    translatedPages = 0,
    frames = 0,
    timelines = 0
  for (const [i, d] of book.decks.entries()) {
    const info = m.documents[i]
    check(goodId(d.id) && d.id === info.id && !found.has(d.id) && kinds.includes(d.kind))
    found.add(d.id)
    check(text(d.title) && text(d.filename) && !/[\\/\0]/.test(d.filename) && text(d.code))
    const ext = d.filename.slice(d.filename.lastIndexOf('.')).toLowerCase()
    check(source.test(info.source) && info.source === (ext === '.pdf' ? 'document.pdf' : 'source' + ext))
    check(
      d.count > 0 &&
        Array.isArray(d.pages) &&
        d.count === d.pages.length &&
        Array.isArray(d.tasks) &&
        Array.isArray(d.toc),
    )
    check(
      d.pages.every(
        (p, i) =>
          p.n === i + 1 &&
          text(p.text) &&
          text(p.title) &&
          Array.isArray(p.terms) &&
          Array.isArray(p.hits) &&
          p.ratio > 0,
      ),
    )
    check(
      Array.isArray(d.guides) &&
        d.guides.every((g) => text(g.title) && d.pages[g.anchor - 1] && Array.isArray(g.steps)),
    )
    for (const p of d.pages) {
      if (p.mathBlocks || p.mathRuns || p.mathJoins !== undefined) {
        const count = p.text.split('\n').length
        if (p.mathJoins !== undefined)
          check(
            Array.isArray(p.mathJoins) &&
              p.mathJoins.every((n, j, a) => Number.isInteger(n) && n > (a[j - 1] || 0) && n < count),
          )
        checkRanges(count - (p.mathJoins?.length || 0), p.mathBlocks, p.mathRuns)
      }
      if (p.ligatures !== undefined)
        check(
          Array.isArray(p.ligatures) &&
            p.ligatures.every(
              ([a, b]) =>
                text(a) &&
                /^[A-Za-z]+[↵✏][A-Za-z]+$/.test(a) &&
                a.replaceAll('↵', 'ff').replaceAll('✏', 'ffl') === b,
            ),
        )
    }
    pages += d.count
    guides += d.guides.length
    for (const a of d.lessons || []) {
      check(
        goodId(a.id) &&
          text(a.title) &&
          a.steps.length &&
          a.steps.every((s) => d.pages[s.page - 1] && text(s.body)) &&
          Array.isArray(a.terms) &&
          Array.isArray(a.quiz.options),
      )
      checkLesson(a, d.count)
      lessons++
      lessonSteps += a.steps.length
      tables += a.tables?.length || 0
    }
    translatedPages += d.translation?.total || 0
    check(!!d.translation === info.translation)
    const files = [info.source, 'document.pdf']
    if (!online) {
      files.push('raw.json.gz')
      if (info.scan) files.push('scan.json.gz')
    }
    if (info.translation) files.push('translation.json')
    if (info.timelines) files.push('steps.json')
    if (info.frames) files.push('frames.pdf')
    for (const f of files) expected.add(prefix(d.id) + f)
    const layer = atlas.decks.find((v) => v.id === d.id)
    if (layer)
      check(
        layer.count === d.count &&
          layer.pages.length === d.count &&
          Array.isArray(layer.segments) &&
          Array.isArray(layer.cards),
      )
    const animated = layer?.pages.filter((p) => p.metrics.steps) || []
    check(
      animated.length === info.timelines &&
        animated.reduce((sum, p) => sum + (p.frames ? p.metrics.steps : 0), 0) === info.frames,
    )
    frames += info.frames
    timelines += info.timelines
  }
  check(expected.size === entries.size && [...expected].every((k) => entries.has(k)))
  check(
    c.pages === pages &&
      counts.guides === guides &&
      counts.lessons === lessons &&
      counts.lessonSteps === lessonSteps &&
      counts.tables === tables,
  )
  check(
    counts.frames === frames && counts.timelines === timelines && counts.translatedPages === translatedPages,
  )
  check(atlas.decks.every((d) => found.has(d.id)))
}

type Online = { base: string; size: number }
type Resources = {
  files: Record<string, number>
  previews: Record<string, number>
  layers?: Record<string, number>
}

async function fetchFile(url: string, size?: number, signal?: AbortSignal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw Error('课程资源暂不可用，请稍后重试。')
  const blob = await response.blob()
  if (size !== undefined && blob.size !== size) throw Error('课程资源下载不完整，请重试。')
  return blob
}

// Local files never control a network location. Only the built-in shelf can
// opt in to fetching resources from its release directory.
export function openPackage(file: Blob) {
  return openArchive(file)
}
export async function openPublished(base: string, size: number) {
  return openArchive(await fetchFile(base + '/core.zip'), { base, size })
}

async function openArchive(file: Blob, online?: Online) {
  const { entries, read: local } = await contents(file)
  const resources = online ? await jsonReader(local)<Resources>('resources', 4 * 1024 * 1024) : undefined
  const names = new Set(entries.keys())
  if (resources) {
    check(entries.size === 5 && resources.files && resources.previews)
    for (const [name, length] of Object.entries(resources.files)) {
      check(name.startsWith('docs/') && Number.isSafeInteger(length) && length > 0)
      names.add(name)
    }
  }
  async function read(name: string, max = Number.MAX_SAFE_INTEGER) {
    if (!online || !resources || !name.startsWith('docs/')) return local(name, max)
    const size = resources.files[name] ?? resources.layers?.[name]
    check(size && Number.isSafeInteger(size) && size > 0 && size <= max)
    return fetchFile(online.base + '/' + name.replace(/\/source\.[a-z]+$/, '/source.bin'), size)
  }
  const json = jsonReader(read)
  const meta = await json<Manifest>('manifest', 4 * 1024 * 1024)
  check(meta?.format === 'LectureLens', '不是 LectureLens 课程包。')
  check(meta.version === 1, '这个 .lens 版本尚不支持，请更新阅读器或用新版后端重新导出。')
  const [book, atlas, initial] = await Promise.all([
    json<Book>('book'),
    json<Atlas>('atlas'),
    json<Study>('study'),
  ])
  try {
    verify(meta, book, atlas, names, !!online)
    check(initial && typeof initial === 'object' && !Array.isArray(initial))
  } catch {
    throw Error(invalid)
  }
  const { course, counts, createdAt, personal } = meta
  const summary: Summary = { course, counts, createdAt, personal }
  const compiler = compilerEdition(book)
  const docs = new Map(meta.documents.map((d) => [d.id, d]))
  const root = 'course/' + course.id
  const steps = new Map<string, Promise<Record<string, Playback>>>()
  async function timeline(did: string, n: string) {
    check(docs.get(did)?.timelines)
    if (!steps.has(did))
      steps.set(
        did,
        json<Record<string, Playback>>(prefix(did) + 'steps').catch((error) => {
          steps.delete(did)
          throw error
        }),
      )
    const data = (await steps.get(did)!)[n]
    check(data && Array.isArray(data.frames) && Array.isArray(data.cues))
    return data
  }
  async function frame(did: string, n: string, i: number) {
    const t = await timeline(did, n)
    check(
      t.images &&
        t.hits &&
        t.offset !== undefined &&
        Number.isInteger(t.offset) &&
        i > 0 &&
        i <= t.frames.length &&
        t.hits.length === t.frames.length,
    )
    return { n: t.offset + i, hits: t.hits[i - 1] }
  }
  let renderer: Promise<ReturnType<typeof import('./pdf').renderer>> | undefined
  function pdf() {
    return (renderer ??= import('./pdf').then((m) => m.renderer(read, online?.base)))
  }
  // Keep a single document's positions, not a second copy of the entire course.
  let current: { did: string; layer: ReturnType<typeof openLayer> } | undefined
  async function loadLayer(doc: Doc) {
    const root = prefix(doc.id),
      max = 48 * 1024 * 1024
    const [raw, scan] = await Promise.all([
      read(root + 'raw.json.gz', max),
      doc.scan ? read(root + 'scan.json.gz', max) : undefined,
    ])
    return openLayer(raw, scan)
  }
  async function pageText(did: string, n: number) {
    const doc = docs.get(did)
    check(doc && book.decks.find((d) => d.id === did)?.pages[n - 1])
    if (!online || resources?.layers) {
      if (current?.did !== did) current = { did, layer: loadLayer(doc) }
      const entry = current
      try {
        return (await entry.layer)(n)
      } catch {
        if (current === entry) current = undefined
      }
    }
    return (await pdf()).lines(prefix(did) + 'document.pdf', n)
  }
  async function image(path: string, signal: AbortSignal) {
    const original = /^\/api\/files\/([a-z0-9-]+)\/(\d+)\.(png|webp)$/.exec(path)
    const build = /^\/api\/course\/([a-z0-9-]+)\/atlas\/frame\/([a-z0-9-]+)\/(\d+)\/(\d+)\.png\?v=\d+$/.exec(
      path,
    )
    let file: string, n: number
    if (original && docs.has(original[1])) {
      file = prefix(original[1]) + 'document.pdf'
      n = Number(original[2])
      const preview = prefix(original[1]) + n + '.jpg'
      if (online && original[3] === 'webp' && resources?.previews[preview])
        return fetchFile(online.base + '/' + preview, resources.previews[preview], signal)
    } else if (build && build[1] === course.id) {
      file = prefix(build[2]) + 'frames.pdf'
      n = (await frame(build[2], build[3], Number(build[4]))).n
    } else throw Error(invalid)
    return (await pdf()).image(file, n, original?.[3] === 'webp', signal)
  }
  async function original(did: string) {
    const info = docs.get(did)
    check(info)
    return read(prefix(did) + info.source)
  }
  async function copy(study: Study, personal: boolean) {
    if (online) {
      const full = await fetchFile(online.base + '.lens', online.size)
      const pack = await openPackage(full)
      check(
        !pack.summary.personal &&
          pack.summary.createdAt === createdAt &&
          pack.summary.course.id === course.id,
      )
      if (!personal) return full
      return (await pack.connect()).copy(study, true)
    }
    const output = new ZipWriter(new BlobWriter('application/octet-stream'), { useWebWorkers: false })
    // Filter during the copy, rather than merely removing the central directory
    // entry. The old private records must not survive in the file's bytes.
    await output.appendZip(new BlobReader(file), {
      filter: (e) => entries.has(e.filename) && e.filename !== 'manifest.json' && e.filename !== 'study.json',
    })
    const records = personal
      ? Object.fromEntries(Object.entries(study).filter(([, v]) => v != null))
      : { pageMarks: initial.pageMarks || {} }
    await output.add('study.json', new TextReader(JSON.stringify(records)))
    await output.add(
      'manifest.json',
      new TextReader(JSON.stringify({ ...meta, personal, createdAt: new Date().toISOString() })),
    )
    return output.close()
  }
  async function connect(key?: string, published = false): Promise<LensReader> {
    const previous = online && compiler ? publicStudy() : {}
    const imported = guideRecords(previous, true)
    const study: Study = {
      ...initial,
      ...imported,
      ...(key ? await loadProgress(key) : {}),
    }
    // Both views existed before the merge. Keep both texts when a learner
    // wrote different notes at the same address in the two readers.
    for (const [id, original] of Object.entries(imported)) {
      const saved = study[id]
      if (
        id.startsWith('note:') &&
        typeof original === 'string' &&
        original &&
        typeof saved === 'string' &&
        !saved.includes(original)
      )
        study[id] = original.includes(saved) ? original : original + '\n\n' + saved
      if (id.startsWith('selection:') && Array.isArray(original) && Array.isArray(saved)) {
        const existing = new Set(saved.map((v) => JSON.stringify(v)))
        study[id] = [...saved, ...original.filter((v) => !existing.has(JSON.stringify(v)))]
      }
    }
    if (compiler && (!study.last || (online && !location.hash && !study.last.ppt))) {
      if (study.last?.mode === 'lesson') study.lastDeep = study.last
      const [code, n] = String(previous.position || '').split('/')
      const start = book.decks.find((d) => d.code && d.code === code && d.guides[Number(n) - 1])
      study.last = start
        ? { deck: start.id, mode: 'guide', n: Number(n) }
        : study.last?.mode === 'guide'
          ? study.last
          : { deck: 'compiler-01', mode: 'guide', n: 1 }
    } else if (!study.last && !book.decks.find((d) => d.kind === 'lecture')?.pptFirst) {
      const start = book.decks.find((d) => d.lessons?.length)
      if (start) study.last = lessonPlace(start, 1)
    }
    async function request(url: string, payload?: unknown) {
      if (url === root + '/study') {
        if (payload !== undefined) {
          check(!!payload && typeof payload === 'object')
          if (key) await updateProgress(key, payload as Study, published)
          Object.assign(study, payload)
        }
        return { ...study }
      }
      check(payload === undefined, '请在本机版编辑或生成课程内容。')
      if (url === 'library')
        return {
          groups: [{ id: course.gid, name: course.groupName }],
          courses: [course],
          jobs: [],
          usage: { calls: 0, hits: 0 },
        }
      const lines = /^files\/([a-z0-9-]+)\/([1-9]\d*)\.lines\.json$/.exec(url)
      if (lines) return pageText(lines[1], Number(lines[2]))
      if (url === root) return book
      if (url === root + '/atlas') return atlas
      check(url.startsWith(root + '/'))
      const tail = url.slice(root.length + 1)
      const tr = /^translations\/([a-z0-9-]+)$/.exec(tail)
      if (tr && docs.get(tr[1])?.translation) {
        const data = await json<Translation>(prefix(tr[1]) + 'translation')
        const d = book.decks.find((d) => d.id === tr[1])!
        check(
          data.count === d.count &&
            data.pages.length === d.translation?.total &&
            data.pages.every((p) => d.pages[p.n - 1] && Array.isArray(p.parts)),
        )
        for (const p of data.pages) {
          checkRanges(p.parts.length, p.mathBlocks)
          for (const s of p.parts) {
            check(text(s.en) && (s.zh == null || text(s.zh)))
            checkRanges(0, undefined, s.mathRuns)
            checkRanges(0, undefined, s.zhRuns)
          }
        }
        return data
      }
      const step = /^atlas\/steps\/([a-z0-9-]+)\/(\d+)$/.exec(tail)
      if (step) return timeline(step[1], step[2])
      const visible = /^atlas\/frame\/([a-z0-9-]+)\/(\d+)\/(\d+)\.lines\.json$/.exec(tail)
      if (visible) {
        const info = await frame(visible[1], visible[2], Number(visible[3]))
        return (await pdf()).lines(prefix(visible[1]) + 'frames.pdf', info.n)
      }
      const hit = /^atlas\/frame\/([a-z0-9-]+)\/(\d+)\/(\d+)\.json$/.exec(tail)
      if (hit) return { hits: (await frame(hit[1], hit[2], Number(hit[3]))).hits, revision: course.revision }
      throw Error('此操作需要本机版。')
    }
    return {
      summary,
      request,
      image,
      original,
      copy,
      persistent: !!key,
      shelfKey: key,
      online: !!online,
      compiler,
    }
  }
  return { summary, connect }
}
