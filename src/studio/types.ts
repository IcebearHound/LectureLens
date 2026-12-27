import type { Deck, Quiz, Term, MathBlock, MathRun } from '../model'

export type Engine = 'api' | 'mcp' | 'codex'
export type Provider = Engine | 'offline' | 'editor' | 'agent'
export type Topic = 'lessons' | 'translate'
export type Depth = 'balanced' | 'compact' | 'deep'
export type Citation = { page: number; quote: string; source: 'text' | 'ocr' | 'figure' }
export type LessonTerm = Citation & {
  name: string
  en: string
  meaning: string
  example: string
  basis: 'named' | 'inferred'
}
export type LessonStep = Citation & { title: string; mark: string; body: string; why: string }
export const reviewKinds = {
  exam: '题型关联',
  key: '课件重点',
  practice: '练习关联',
  example: '例题',
  method: '方法与条件',
  basic: '基础',
  extra: '拓展',
}
export type ReviewTarget = {
  page: number
  kind: keyof typeof reviewKinds
  items: string[]
  goals?: string[]
  arrows?: [string, string][]
}
export type LessonCheck = {
  step: number
  kind: keyof typeof reviewKinds
  question: string
  answer: string
  mistake: string
}
export type BoardNode = { label: string; value: string; detail: string }
export type Board = {
  step: number
  kind: 'flow' | 'compare' | 'cycle' | 'split' | 'trace'
  title: string
  focus: number
  nodes: BoardNode[]
}
export type Plot = {
  step: number
  kind: 'line' | 'quadratic' | 'scatter'
  title: string
  xAxis: string
  yAxis: string
  points: { x: number; y: number; label: string }[]
  insight: string
}
export type Screen = {
  step: number
  layout: 'stage' | 'side' | 'notes'
  tone: 'violet' | 'teal' | 'blue' | 'amber'
  cue: string
}
export type Lab = {
  step: number
  title: string
  start: string
  states: {
    id: string
    label: string
    note: string
    cells: { name: string; value: string }[]
    actions: { label: string; to: string }[]
  }[]
}
export type Hotspot = {
  step: number
  page: number
  title: string
  marks: { label: string; box: [number, number, number, number]; reason: string }[]
}
export type Control = { symbol: string; label: string; min: number; max: number; initial: number }
export type Experiment = {
  step: number
  title: string
  equation: string
  controls: Control[]
  axis: string
  insight: string
}
export type Article = {
  checks?: LessonCheck[]
  experiments?: Experiment[]
  thread?: { gist: string; goals: { step: number; text: string }[]; joins: { step: number; text: string }[] }
  screens?: Screen[]
  labs?: Lab[]
  hotspots?: Hotspot[]
  boards?: Board[]
  plots?: Plot[]
  id: string
  provider: Provider
  start: number
  end: number
  pages: number[]
  cited: number[]
  images: number[]
  title: string
  /** Original prompts moved out of the explanation in the reading copy. */
  reviewPrompts?: string[]
  question: string
  bridge: string
  takeaway: string
  kind: 'flow' | 'compare' | 'cycle' | 'trace'
  figure: { page: number; caption: string }
  steps: LessonStep[]
  tables?: { title: string; columns: string[]; rows: { step: number; cells: string[] }[] }[]
  terms: LessonTerm[]
  example: { given: string; work: string[]; result: string }
  trap: string
  quiz: Quiz
  doubts: { page: number; reason: string }[]
}
export type Translation = {
  title: string
  count: number
  pages: {
    n: number
    provider: Provider
    mathBlocks?: MathBlock[]
    issues: number
    noText: boolean
    mixed?: boolean
    parts: {
      en: string
      repaired?: boolean
      reflow?: boolean
      mathRuns?: MathRun[]
      zhRuns?: MathRun[]
      mathMissing?: boolean
      substitutionRisk?: boolean
      substitutionHint?: string
      unclearScan?: boolean
      zh?: string
      ocr?: boolean
      broken?: boolean
      type: 'text' | 'keep'
      method?: string
      flag?: string
      continues?: number
      fromPage?: number
    }[]
  }[]
}
export type TaskPreview = {
  reviewTargets?: ReviewTarget[]
  deck: string
  taught?: boolean
  start: number
  end: number
  pages: number[]
  eligible: boolean
  key: string
  title: string
  titles: string[]
  chars: number
  figures: number[]
  resized: number[]
  figureChoices: { page: number; attached: boolean; reason: string; duplicateOf: number }[]
  imageSplit: boolean
  unpictured: number[]
  saved?: { id: string; hidden: boolean }
}
export type Preview = {
  token: string
  what: Topic
  calls: number
  provider: Provider
  engineLabel?: string
} & (
  | {
      what: 'lessons'
      tasks: TaskPreview[]
      imageBatches: number
      excluded: Record<string, { other: number[]; private: number[] }>
    }
  | {
      what: 'translate'
      repair: boolean
      batches: number
      unique: number
      chars: number
      documents: {
        deck: string
        pages: number
        memory: number
        repeat: number
        direct: number
        unread: number[]
        retained: number
        updates: number
      }[]
    }
)
export type JobInfo = {
  id: string
  course: string
  provider: Provider
  engineLabel?: string
  what: Topic
  message: string
  total: number
  current: number
  finished: number
  status: 'running' | 'queued' | 'done' | 'stopped' | 'failed' | 'partial'
  models: number
  hits: number
  errors: { title: string; index: number; message: string }[]
  lessons: string[]
}
export type StudioState = {
  jobs: JobInfo[]
  hidden: { id: string; deck: string; title: string }[]
  available: boolean
  usage: { calls: number; hits: number }
}
export const live = (j?: JobInfo) => j?.status === 'running' || j?.status === 'queued'
export const engineNames = {
  api: '模型 API',
  mcp: 'MCP',
  codex: 'Codex',
  offline: '本机翻译',
  editor: '核读补讲',
  agent: 'Agent 编排',
}
export const origin = (p: Provider) =>
  p === 'editor' || p === 'agent' ? engineNames[p] : engineNames[p] + ' · AI 精讲'
export const span = (a: number, b: number) => 'P' + a + (a === b ? '' : '–' + b)
// A lesson's definitions stay in context until the reader confirms them.
export function lessonTerm(t: LessonTerm, deck: string, article: string): Term {
  return { ...t, deck, source: 'excerpt', aliases: t.en ? [t.en] : [], tip: '', lesson: t, article }
}
export function lessonTerms(decks: Deck[], scope = '') {
  const items = new Map<string, Term>()
  for (const d of decks)
    if (!scope || scope === d.id) {
      for (const a of d.lessons || [])
        for (const t of a.terms) {
          const prev = items.get(t.name)
          if (!prev || (prev.lesson?.basis === 'inferred' && t.basis === 'named'))
            items.set(t.name, lessonTerm(t, d.id, a.id))
        }
    }
  return [...items.values()]
}
export const ranges = (numbers: number[]) => {
  const groups: [number, number][] = []
  for (const n of numbers) {
    const end = groups.at(-1)
    if (end && end[1] + 1 === n) end[1] = n
    else groups.push([n, n])
  }
  return groups.map(([a, b]) => span(a, b)).join('、')
}
