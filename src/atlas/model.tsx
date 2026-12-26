import { createContext, useState, useCallback, useContext, useEffect, type ReactNode } from 'react'
import { api, errorText, useRoom, type Deck, type Review, schedule, reviewTime } from '../model'
import { compilerEdition, withStandaloneExamples } from '../lens/compiler'

export type Priority = 'key' | 'normal' | 'extra' | 'meta'
export type Edit = {
  role?: string
  priority?: string
  title?: string
  note?: string
  question?: string
  answer?: string
  join?: string
  state?: string
}
export type AtlasPage = {
  frames?: number
  n: number
  role: string
  originalRole: string
  priority: Priority
  guide: number
  anchor: number
  protected: boolean
  why: string[]
  issues: string[]
  contrasts?: { n: number; quote: string; focus?: string; step?: number }[]
  references?: { title: string; url: string }[]
  arrowSteps?: Record<string, string>
  itemTrace?: import('./ItemReader').ItemTrace
  flow?: import('./Flow').Flow
  avoidTables?: number[]
  variant?: string
  versionScope?: { before: string; after: string; quote: string }
  action?: string
  batch?: number
  rank: number
  targets: number[]
  examplePage?: number
  methodPages?: number[]
  metrics: {
    native: number
    ocr: number
    similar: number
    picture: number
    change: number
    paths: number
    steps: number
    formulas: number
    tables: number
    tableAnswers: number
    drillCells: number
    tableChecks: number
    ruleViolations: number
    connectors: number
    arrows: number
    inconsistentArrows: boolean
    preview?: number
    overprint: number
    overlays?: number
    swaps?: number
    ink: number
  }
  checked: boolean
  label: string
  note: string
  edit: Edit | null
  segment: number
  cards: number[]
  coverage: 'meta' | 'context' | 'note' | 'guide' | 'source'
  confidence: 'high' | 'medium' | 'low'
}
export type Assessment = {
  kind: 'exam' | 'lab' | 'homework'
  n: number
  deck: string
  label: string
  title: string
  basis: string
  goal?: string
  missing: number
  unresolved?: number[]
  hints?: { deck: string; n: number; step: number; title: string; body: string }[]
  targets: {
    deck: string
    n: number
    guide: number
    match?: string[]
    cue?: string
    part?: number
    shared?: string[]
    inherited?: boolean
    background?: boolean
    trace?: boolean
    also?: string
  }[]
}
export type Note = {
  standalone?: boolean
  start: number
  end: number
  guide: number
  title: string
  body: string
  question: string
  answer: string
  personal?: boolean
}
export type Segment = {
  start: number
  end: number
  title: string
  anchor: number
  guides: number[]
  cards: number[]
  terms: string[]
  links: number[]
  priority: Priority
  pending: number
}
export type AtlasDeck = {
  id: string
  code: string
  title: string
  count: number
  guideCount: number
  segments: Segment[]
  pages: AtlasPage[]
  cards: Note[]
}
export type Atlas = {
  course: string
  firstLook?: Record<string, string[]>
  implicit?: Record<
    string,
    { deck: string; n: number; step: number; kind: string; reason: string; question: string; answer: string }
  >
  stamp: string
  revision: number
  decks: AtlasDeck[]
  objectives: Assessment[]
  roles: Record<string, string>
  priorities: Record<string, string>
  issues: Record<string, string>
  actions: Record<string, string>
  plan: { deck: string; segment: number; mode: 'overview' | 'detail'; pages: number[]; rank: number }[]
  stats: {
    pages: number
    steps: number
    staged: number
    overprint: number
    guided: number
    nativeEmpty: number
    ocr: number
    segments: number
    teaching: number
    lessons: number
    cards: number
    pending: number
    priority: number
    replayFirst: number
    exampleFirst: number
    paired: number
    vision: number
    batches: number
    reviewed: number
    manual: number
  }
}
export type EventStep = {
  action: 'in' | 'out' | 'move' | 'accent'
  text: string
  box: [number, number, number, number] | null
  shape: string
}
export type StepCue = { step: number; end: number; title: string; note: string }
export type RuleCue = StepCue & { method: number; top: number; bottom: number }
export type Timeline = {
  frames: EventStep[][]
  skipped: number
  images?: number
  cues: StepCue[]
  rules: RuleCue[]
}

export const span = (r: { start: number; end: number }) =>
  'P' + r.start + (r.end !== r.start ? '–' + r.end : '')
export const pathTo = (did: string, n: number) => did + '/' + n
export const apiRoot = (cid: string) => 'course/' + cid + '/atlas'
export const framePath = (cid: string, did: string, n: number, step: number) =>
  apiRoot(cid) + '/frame/' + pathTo(did, n) + '/' + step
export const frameSrc = (cid: string, did: string, n: number, step: number, version: number) =>
  '/api/' + framePath(cid, did, n, step) + '.png?v=' + version
export const previewStep = (p: AtlasPage) =>
  p.frames && p.metrics.overprint >= 10 ? (p.metrics.preview ?? p.metrics.steps) : 0
export const evidence = (row: AtlasPage) => row.edit?.note || row.note
export const refName = (deck: AtlasDeck) =>
  deck.code === 'exam' ? '题型说明' : deck.code ? Number(deck.code) + ' · ' + deck.title : deck.title
export const isEligible = (p: AtlasPage) => !p.protected && !['admin', 'cover', 'task'].includes(p.role)
export const isCaution = (p: AtlasPage) => p.note.startsWith('原稿疑点')
export type Change = { n: number; edit: Edit | null }

interface AtlasState {
  data?: Atlas
  error: string
  retry: () => void
  edit: (deck: string, changes: Change[]) => Promise<void>
  refresh: () => Promise<void>
}
const Context = createContext<AtlasState | null>(null)

export function AtlasProvider({
  children,
  epoch,
  refresh,
}: {
  children: ReactNode
  epoch: number
  refresh: () => Promise<void>
}) {
  const { course, book } = useRoom()
  const [data, set] = useState<Atlas>()
  const [error, fail] = useState('')
  const [attempt, again] = useState(0)
  const cid = course.id
  const retry = useCallback(() => again((i) => i + 1), [])
  const ready = book.decks.some((d) => d.kind === 'lecture' && !d.sourceCode)
  const compiler = compilerEdition(book)
  useEffect(() => {
    let disposed = false
    fail('')
    if (!ready) {
      set(undefined)
      return
    }
    api<Atlas>(apiRoot(cid))
      .then((value) => (compiler ? withStandaloneExamples(value) : value))
      .then((value) => {
        if (disposed) return
        if (value.revision !== course.revision) {
          void refresh()
          return
        }
        set(value)
      })
      .catch((e) => {
        if (!disposed) fail(errorText(e))
      })
    return () => {
      disposed = true
    }
  }, [cid, course.revision, epoch, attempt, ready, refresh, compiler])
  const current = ready && data?.course === cid && data.revision === course.revision ? data : undefined
  const edit = async (deck: string, changes: Change[]) => {
    if (!current) throw Error('请等待本机分析完成。')
    const fresh = await api<Atlas>(apiRoot(cid) + '/edit', { deck, changes, stamp: current.stamp })
    set(compiler ? await withStandaloneExamples(fresh) : fresh)
  }
  return (
    <Context.Provider value={{ data: current, error, retry, edit, refresh }}>{children}</Context.Provider>
  )
}

export function useAtlas() {
  const ctx = useContext(Context)
  if (!ctx) throw Error('Missing course atlas')
  return ctx
}

export function supplementId(did: string, card: Note) {
  return (
    (card.personal ? 'u:' : card.standalone ? 'example:' : 'a:') + did + ':' + card.start + ':' + card.end
  )
}
export function personalNote(p: AtlasPage): Note | undefined {
  const value = p.edit
  if (!value?.question || !value.answer) return
  return {
    start: p.n,
    end: p.n,
    guide: p.guide,
    title: value.title || p.label,
    body: value.note || '',
    question: value.question,
    answer: value.answer,
    personal: true,
  }
}
export function useAddRecall() {
  const { state, save, notice } = useRoom()
  return (deck: Pick<Deck, 'id'>, card: Note, rating: 0 | 1 | 2) => {
    const key = 'due:' + supplementId(deck.id, card)
    const next = schedule(state[key] as Review | undefined, rating)
    save({ [key]: next })
    notice('已加入复习室 · ' + reviewTime(next))
  }
}
