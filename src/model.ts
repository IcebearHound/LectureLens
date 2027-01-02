import { isPaper, isMlPaper, mlEdition, isSummary, type PaperKey } from './exam/paperIndex.ts'
import { compilerEdition } from './lens/compiler.ts'
import { createContext, useContext } from 'react'
import { reader } from './lens/portable.ts'
import { needsLink, serviceFetch } from './service.ts'
import { conclusion } from './studio/derive.ts'
import type { Marks } from './pageMarks'
import type { CourseExercise } from './practice/courseExamples'

import type { Article, Engine, LessonTerm } from './studio/types'
export type Group = { id: string; name: string }
export type Course = Group & { gid: string; pages: number; decks: number; archived: number; revision: number }
export type Usage = { calls: number; hits: number }
export const kindNames = { lecture: '课程课件', homework: '作业', lab: '实验', textbook: '教材原本' } as const
export type Kind = keyof typeof kindNames
export const kinds = Object.keys(kindNames) as Kind[]
export type Category = Kind | ''
export type Suggestion = { kind: Category; basis: string }
export type TocItem = { n: number; title: string; level: number }
export type Task = {
  answer?: string
  kind: 'lab' | 'homework'
  n: number
  end: number
  label: string
  title: string
  lessons: [string, number][]
  matches?: { deck: string; n: number; term: string }[]
}
export type Job = {
  id: string
  course: string
  filename: string
  status: 'waiting' | 'active' | 'staged' | 'done' | 'duplicate' | 'error'
  message: string
  current: number
  total: number
  batch?: string | null
  percent?: number | null
  gpu?: string | null
  gpuPages?: number | null
  kind: Category
  basis?: string
}
export type Library = { groups: Group[]; courses: Course[]; jobs: Job[]; usage: Usage; launcher?: number }

export type Term = {
  name: string
  en: string
  meaning: string
  translation?: { name: string; original: string }
  example: string
  tip: string
  aliases: string[]
  source: 'course' | 'definition' | 'excerpt' | 'scan' | 'user' | 'assist'
  support?: 'fragment' | 'mention' | 'context' | 'scan'
  lesson?: LessonTerm
  article?: string
  aligned?: boolean
  deck: string
  page: number
}
export type Quiz = { q: string; options: string[]; answer: number; why: string }
export type Guide = {
  title: string
  summary: string
  kind: string
  anchor: number
  start: number
  end: number
  section: string
  steps: [string, string, string][]
  terms: string[]
  tip: string
  quiz: Quiz | null
  trail?: { n: number; role: string }[]
  contextOnly?: boolean
  holdQuiz?: boolean
  repeatQuiz?: { n: number; name: string }
}
export type Hit = [string, number, number, number, number, number]
export type Arrow = { start: string; end: string; step?: number }
type Reach = { counts: Record<string, number>; satisfied: number }
export type Drawing = {
  nodes: { id: string; label: string; box: [number, number, number, number] }[]
  edges: Arrow[]
  proof?: {
    table: number
    terms: Record<string, [string, string]>
    defined: number
    expected: Arrow[]
    extra: Arrow[]
    missing: Arrow[]
    drawn: Reach
    derived: Reach
  }
}
/** Normalized PDF coordinates (ten-thousandths) and width in font em. */
export type MathBox = [number, number, number, number, number]
export type MathRun = [string, MathBox, number?]
export type MathBlock = [number, number, MathBox | null]
export type Page = {
  ligatures?: [string, string][]
  mathBlocks?: MathBlock[]
  mathJoins?: number[]
  mathRuns?: MathRun[]
  n: number
  title: string
  section: string
  ratio: number
  text: string
  ocr?: string
  missingGlyphs?: number
  formulas?: string[]
  passages?: [number, number, string, number][]
  tables?: string[][][]
  tablePlaces?: string[]
  precedence?: Precedence[]
  connectors?: number
  diagram?: Drawing
  terms: string[]
  hits: Hit[]
  outline: boolean
  source?: { name: string; code: boolean; start: number; text: string }
}
// Apply verified whole paragraphs only to reading text. Selection geometry,
// search coordinates and the source image still refer to the original page.
export function readingText(page: Page) {
  if (!page.passages?.length) return page.text
  const lines = page.text.split('\n')
  for (const [start, end, value] of [...page.passages].reverse()) {
    lines.splice(start, end - start, value)
  }
  return lines.join('\n')
}
export type DeckMeta = {
  id: string
  title: string
  code: string
  filename: string
  count: number
  kind: Kind
  detected: Kind
  manual: boolean
  basis: string
  sourceCode: boolean
}
export type Deck = DeckMeta & {
  pptFirst?: boolean
  pages: Page[]
  guides: Guide[]
  toc: TocItem[]
  tasks: Task[]
  homeworkIndex?: number
  english?: boolean
  lessons?: Article[]
  translation?: { total: number; issues: number }
}
export type Book = { id: string; decks: Deck[]; terms: Term[]; archived: DeckMeta[]; ignored: string[] }
export type Mode = 'guide' | 'page' | 'lesson' | 'parallel'
export type SummaryLevel = 'chapter' | 'section' | 'exam' | PaperKey
export type Place = {
  deck: string
  mode: Mode
  n: number
  article?: string
  step?: number
  /** Two presentations of the same page share its bookmark, notes and text selections. */
  ppt?: true
  summary?: SummaryLevel
  note?: string
}
export type Stage = 'study' | 'materials' | 'terms' | 'review' | 'notes' | 'map'
export type Route = { cid: string; stage: Stage; place?: Place; term?: string }
export type Panel = 'terms' | 'chat' | 'notes'
export type Activity = 'regex' | 'll' | 'lr' | 'block'
export type DialogName =
  | 'setup'
  | 'new'
  | 'tour'
  | 'backend'
  | 'agent'
  | ''
  | 'library'
  | 'import'
  | 'bookImport'
  | 'preferences'
  | 'settings'
  | 'search'
  | 'custom'
  | 'manage'
  | 'keys'
  | 'paths'
  | 'jump'
  | 'sources'
  | 'studio'
  | 'translate'
  | 'package'
  | Activity
export type ModelConfig = {
  name: string
  url: string
  key: string
  budget: number | null
  enabled: boolean
  provider?: Engine
  mcpModel?: string
  mcpRequired?: boolean
  codexModel?: string
  reasoningEffort?: string
  maxCompletionTokens?: number
  temperature?: number
  capabilities?: {
    model: boolean
    models: string[]
    effort: string
    levels: string[]
    effortRequired: boolean
  }
  codexModels?: { name: string; levels: string[]; default?: string }[]
}
export type Review = { due: number; level: number; count: number; at: number }
export type Grade = { choice: number; ok: boolean; at: number }
export type Study = Record<string, unknown> & {
  last?: Place
  lastLecture?: Place
  lastDeep?: Place
  pageMarks?: Marks
}
export type Ref = { deck: string; page: number; title: string; step?: number }
export type Precedence = {
  source: number
  relation: number
  defined: number
  sample: string[][] | null
  functions: {
    n: number
    table: number
    failures: { left: string; right: string; expected: string; actual: string; f: number; g: number }[]
  }[]
}
// Left, top, right and bottom in 1/10,000 of the original page.
export type Region = [number, number, number, number]
export type AskOptions = { image?: boolean; localOnly?: boolean; region?: Region }
export type ReadingRequest = { wholePage?: boolean; chatQuestion?: string }
export type Answer = {
  mode: 'local' | 'cache' | 'model'
  text: string
  refs: Ref[]
  terms: string[]
  usage: Usage
  lessons?: { deck: string; n: number; title: string }[]
}
export type Exchange = {
  q: string
  answer?: Answer
  error?: string
  model: boolean
  provider?: string
  image: boolean
  region?: Region
  pending?: boolean
}
export type UserChat = Record<string, Exchange[]>

export interface Room {
  course: Course
  group: string
  book: Book
  deck: Deck
  place: Place
  guide: Guide
  article?: Article
  page: Page
  route: Route
  guided: boolean
  rendered: boolean
  gid: number
  names: string[]
  terms: Map<string, Term>
  term?: Term
  turn: (by: number) => void
  go: (place: Place, term?: string, replace?: boolean) => void
  selectTerm: (name: string) => void
  navigate: (stage: Stage, term?: string) => void
  panel: Panel
  showPanel: (p: Panel) => void
  changePanel: (p: Panel) => void
  marked: boolean
  toggleMarked: () => void
  immersive: boolean
  expand: () => void
  showLeft: boolean
  toggleLeft: () => void
  showRight: boolean
  toggleRight: () => void
  mobile: boolean
  closeDrawers: () => void
  open: (dialog: DialogName, editTerm?: Term) => void
  rehearse: (exercise: CourseExercise, n: number) => void
  notice: (message: string) => void
  state: Study
  save: (patch: Study) => void
  progress: { done: number; total: number }
  config: ModelConfig
  applyModel: (value: ModelConfig) => void
  usage: Usage
  chat: Exchange[]
  ask: (question: string, options?: AskOptions) => Promise<void>
  readingAnswer: (
    question: string | undefined,
    request: () => Promise<Answer>,
    region?: Region,
  ) => Promise<string>
  clearChat: () => void
}

export const RoomContext = createContext<Room | null>(null)
// Shared by the local classroom and the static reader. The latter has no
// authenticated course, source documents or server actions.
export type Teaching = Pick<
  Room,
  'guide' | 'terms' | 'marked' | 'selectTerm' | 'state' | 'save' | 'notice' | 'place'
>
export const TeachingContext = createContext<Teaching | null>(null)
export function useTeaching(): Teaching {
  const local = useContext(RoomContext)
  const reader = useContext(TeachingContext)
  const value = reader || local
  if (!value) throw new Error('No active lesson')
  return value
}
export function useRoom() {
  const room = useContext(RoomContext)
  if (!room) throw new Error('No active course')
  return room
}

export const placeKey = ({ deck, mode, n, article }: Place) => [deck, mode, article || n].join(':')
export const asPlace = (key: string): Place => {
  const [deck, mode, n] = key.split(':')
  if (mode === 'lesson') return { deck, mode, n: 1, article: n }
  return { deck, mode: mode as Mode, n: Number(n) }
}
export function lessonPlace(deck: Deck, n: number, sourcePage?: number): Place {
  const unit = deck.lessons?.[n - 1]
  const at = sourcePage ? unit?.steps.findIndex((s) => s.page === sourcePage) : undefined
  return { deck: deck.id, mode: 'lesson', n, article: unit?.id, ...(at && at > 0 ? { step: at + 1 } : {}) }
}
export function currentLesson(deck: Deck, page: number) {
  const seq = deck.lessons || []
  // Overlapping ranges are common. Prefer a worked step over a word, then a
  // related article. Ties favour the tighter range and more recent edition.
  let best = 0,
    rank = -Infinity,
    width = Infinity
  for (const [i, g] of seq.entries()) {
    const priority = g.steps.some((s) => s.page === page)
      ? 3
      : g.cited.includes(page)
        ? 2
        : g.pages.includes(page)
          ? 1
          : -Math.min(...g.cited.map((n) => Math.abs(n - page)))
    if (priority > rank || (priority === rank && g.pages.length <= width)) {
      best = i
      rank = priority
      width = g.pages.length
    }
  }
  return best + 1
}
export function sequenceSize(deck: Deck, mode: Mode) {
  return mode === 'lesson' ? deck.lessons?.length || 0 : mode === 'guide' ? deck.guides.length : deck.count
}
export { isBusy } from './importTotals.ts'
export const imgUrl = (did: string, n: number, small = false) =>
  '/api/files/' + did + '/' + n + (small ? '.webp' : '.png')
export const pad = (n: number) => String(n).padStart(2, '0')
export { norm } from './termTokens.ts'
// Keep symbols, case and subscripts: A→a and a→A differ, as do x² and x₂.
export const literal = (value: string) => value.normalize('NFC').replace(/\s+/gu, '')
export const flatten = (s: string) => s.replace(/\s+/gu, ' ').trim()
export const chapter = (deck: DeckMeta) =>
  deck.kind !== 'lecture'
    ? kindNames[deck.kind]
    : deck.code === 'exam'
      ? '题型'
      : deck.code
        ? '第 ' + Number(deck.code) + ' 章'
        : '课件'
export const taskKey = (d: DeckMeta, t: Task) => ['task', d.id, t.kind, t.n, t.label].join(':')
export const pptPlace = (deck: string, n: number): Place => ({ deck, n, mode: 'page', ppt: true })
export function resume(d: Deck, state: Study): Place {
  const record = state['read:' + d.id] as Place | undefined
  return record &&
    record.deck === d.id &&
    (d.kind === 'lecture' || record.mode === 'page' || record.mode === 'parallel')
    ? record
    : d.kind === 'lecture' && d.pptFirst
      ? pptPlace(d.id, 1)
      : !d.code && d.lessons?.length
        ? lessonPlace(d, 1)
        : { deck: d.id, mode: d.kind === 'lecture' ? 'guide' : 'page', n: 1 }
}
export const refLabel = (deck: DeckMeta, p: number) =>
  (deck.kind === 'textbook' ? '教材 · ' + deck.title : deck.code ? chapter(deck) : deck.title) +
  ' · 第 ' +
  p +
  ' 页'
export function guideFor(deck: Deck, page: number) {
  const exact = deck.guides.findIndex((g) => page >= g.start && page <= g.end)
  if (exact >= 0) return exact + 1
  let best = 0
  deck.guides.forEach((g, i) => {
    if (Math.abs(g.anchor - page) < Math.abs(deck.guides[best].anchor - page)) best = i
  })
  return best + 1
}
export function resolvePlace(book: Book, place?: Place) {
  const deck =
    book.decks.find((d) => d.id === place?.deck) ||
    book.decks.find((d) => d.kind === 'lecture') ||
    book.decks[0]
  if (!place && deck.kind === 'lecture' && deck.pptFirst) place = pptPlace(deck.id, 1)
  const pos = place?.article ? (deck.lessons?.findIndex((g) => g.id === place.article) ?? -1) : -1
  const mode: Mode =
    place?.mode === 'parallel' && deck.translation
      ? 'parallel'
      : !place && !deck.code && deck.lessons?.length
        ? 'lesson'
        : place?.mode === 'lesson' && deck.lessons?.length && (!place.article || pos >= 0)
          ? 'lesson'
          : place?.mode === 'page' ||
              place?.mode === 'parallel' ||
              deck.kind !== 'lecture' ||
              !deck.guides.length
            ? 'page'
            : 'guide'
  const limit = sequenceSize(deck, mode)
  const n =
    mode === 'lesson' && pos >= 0
      ? pos + 1
      : place?.deck === deck.id && Number.isInteger(place.n)
        ? Math.min(limit, Math.max(1, place.n))
        : 1
  const article = mode === 'lesson' ? deck.lessons?.[n - 1] : undefined
  const step =
    article && place?.step && Number.isInteger(place.step) && article.steps[place.step - 1] ? place.step : 1
  const anchor = article?.steps[step - 1]?.page
  const gid = mode === 'guide' ? n : guideFor(deck, anchor || n)
  const page = deck.pages[(anchor || (mode === 'guide' ? deck.guides[gid - 1].anchor : n)) - 1]
  // Document readers share the inspector, but don't manufacture lessons or quizzes.
  const guide: Guide = article
    ? {
        title: article.title,
        summary: conclusion(article),
        kind: 'studio',
        section: article.question,
        anchor: page.n,
        start: article.start,
        end: article.end,
        terms: article.terms.map((t) => t.name),
        tip: article.trap,
        steps: article.steps.map((s) => [s.title, s.mark, s.body]),
        quiz: article.quiz,
      }
    : (deck.guides[gid - 1] ?? {
        title: page.title,
        summary: '',
        kind: 'extract',
        anchor: n,
        start: n,
        end: n,
        section: page.section,
        steps: [],
        terms: page.terms,
        tip: '',
        quiz: null,
      })
  const rendered = mode === 'page' || guide.kind === 'extract'
  const actual: Place = article ? lessonPlace(deck, n) : { deck: deck.id, mode, n }
  if (mode === 'page' && deck.kind === 'lecture' && place?.ppt === true) actual.ppt = true
  if (mode === 'guide' && place?.note) actual.note = place.note
  if (
    deck.kind === 'lecture' &&
    place?.deck === deck.id &&
    isSummary(place.summary) &&
    (!isPaper(place.summary) ||
      (isMlPaper(place.summary)
        ? mlEdition(book)
        : compilerEdition(book) && deck.id === 'compiler-' + deck.code))
  )
    actual.summary = place.summary
  if (article && step > 1) actual.step = step
  const names = actual.ppt
    ? [
        ...new Set([
          ...(deck.lessons || []).flatMap((a) => a.terms.filter((t) => t.page === page.n).map((t) => t.name)),
          ...page.terms,
        ]),
      ]
    : deck.kind !== 'lecture' || mode === 'parallel'
      ? page.terms
      : mode === 'page' && (page.terms.length || n < guide.start || n > guide.end)
        ? page.terms
        : guide.terms
  return {
    deck,
    place: actual,
    guide,
    page,
    gid,
    guided: mode === 'guide' || mode === 'lesson',
    rendered,
    names,
    article,
  }
}

export function readRoute(): Route {
  const [cid, token, a, b, c, t, via] = location.hash.replace(/^#\/?/, '').split('/')
  const stage =
    token === 'terms' || token === 'notes' || token === 'review' || token === 'materials' || token === 'map'
      ? token
      : 'study'
  const base: Route = { cid: /^[\w-]+$/.test(cid) ? cid : '', stage }
  try {
    if (stage === 'study' && a && b && c) {
      const [, summary, mode] = /^(?:([\w-]+)-)?(guide|lesson|page|parallel)$/.exec(b) || []
      if (b === 'ppt') base.place = pptPlace(a, Number(c))
      else if (mode === 'lesson') {
        const [article, index] = c.split('~')
        base.place = { deck: a, mode: 'lesson', article, n: 1 }
        if (Number.isSafeInteger(Number(index)) && Number(index) > 1) base.place.step = Number(index)
      } else
        base.place = { deck: a, mode: mode === 'page' || mode === 'parallel' ? mode : 'guide', n: Number(c) }
      if (isSummary(summary)) base.place.summary = summary
      if (mode === 'guide' && t === 'note' && /^p?\d+$/.test(via || '')) base.place.note = via
      else base.term = t ? decodeURIComponent(t) : undefined
    } else if (stage === 'map' && a && b && /^[\w-]+$/.test(a) && /^\d+$/.test(b)) {
      base.term = a + '/' + b
      if (c === 'graph' || c === 'flow') base.term += '/' + c
      if (c === 'lr') {
        base.term += '/lr'
        if (t && /^\d{1,3}$/.test(t)) {
          base.term += '/' + t
          if (via && /^\d{1,3}$/.test(via)) base.term += '/' + via
        }
      }
      if (c && /^[1-9]\d*$/.test(c)) {
        base.term += '/' + c
        if (t && /^[1-9]\d*$/.test(t)) base.term += '/' + t
      }
    } else if ((stage === 'terms' || stage === 'review' || stage === 'materials') && a)
      base.term = decodeURIComponent(a)
  } catch {
    return { cid: '', stage: 'study' }
  }
  return base
}
export function routeHash(r: Route) {
  const segments = [r.cid, r.stage]
  if (r.stage === 'study' && r.place) {
    const { deck, mode, n, article, step } = r.place
    segments.push(
      deck,
      r.place.ppt ? 'ppt' : (r.place.summary ? r.place.summary + '-' : '') + mode,
      article ? article + (step && step > 1 ? '~' + step : '') : String(n),
    )
    if (mode === 'guide' && r.place.note && !r.term) segments.push('note', r.place.note)
  }
  if (r.term)
    segments.push(
      ...(r.stage === 'map' ? r.term.split('/').map(encodeURIComponent) : [encodeURIComponent(r.term)]),
    )
  return '#/' + segments.join('/')
}

export function schedule(prev: Review | undefined, rating: 0 | 1 | 2): Review {
  const at = Date.now(),
    level = rating === 0 ? 0 : rating === 1 ? 1 : Math.min((prev?.level || 1) + 1, 7)
  const mins = [10, 1440, 4320, 10080, 20160, 43200, 86400, 172800]
  return { due: at + mins[level] * 60000, level, count: (prev?.count || 0) + 1, at }
}
export const localDay = (t: number) =>
  new Date(t).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export function reviewTime(value: Review) {
  const minutes = (value.due - Date.now()) / 60000
  return minutes < 1
    ? '现在复习'
    : minutes < 60
      ? Math.ceil(minutes) + ' 分钟后'
      : minutes < 1439
        ? Math.ceil(minutes / 60) + ' 小时后'
        : Math.round(minutes / 1440) + ' 天后'
}

export async function api<T>(url: string, payload?: unknown): Promise<T> {
  // No implicit fall-through: only explicit local assistant operations
  // may leave a portable reader. Course data always comes from the package.
  if (reader && (needsLink() || !['studio/connect', 'lens/ask', 'lens/region', 'lens/usage'].includes(url)))
    return (await reader.request(url, payload)) as T
  const form = payload instanceof FormData
  const res = await serviceFetch(
    '/api/' + url,
    payload === undefined
      ? {}
      : {
          method: 'POST',
          keepalive: url.endsWith('/study') && JSON.stringify(payload).length < 16000,
          body: form ? payload : JSON.stringify(payload),
          headers: form
            ? { 'X-LectureLens': '1' }
            : { 'X-LectureLens': '1', 'Content-Type': 'application/json' },
        },
  )
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw Error(body.error || '请求失败 (' + res.status + ')，请确认本地服务正在运行。')
  }
  return res.json()
}

export function errorText(e: unknown) {
  if (e instanceof Error && e.message !== 'Failed to fetch') return e.message
  return '无法连接本地服务，请检查 LectureLens 是否正在运行。'
}
export function download(name: string, text: string) {
  const a = document.createElement('a')
  a.download = name.replace(/[\\/:*?"<>|]/g, '_')
  a.href = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
