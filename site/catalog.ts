import { isSummary, isMlPaper, papers } from '../src/exam/paperIndex'
import { createContext, useContext } from 'react'
import data from 'virtual:teaching-texts'
import { placeKey, routeHash, type Guide, type Term, type Place, type SummaryLevel } from '../src/model'
import { norm } from '../src/termTokens'
import { chapterOne, goalInRange, goals } from '../src/exam/topics'

export const repo = 'https://github.com/IcebearHound/LectureLens'
export type Extra = {
  anchor: string
  sourcePage?: number
  title: string
  body: string
  question: string
  answer: string
}
export type LessonGuide = Guide & { extras: Extra[] }
export type Chapter = { code: string; title: string; guides: LessonGuide[] }
export type Course = { id: string; name: string; chapters: Chapter[]; terms: Term[] }
export type Item = {
  guide: LessonGuide
  chapter: Chapter
  place: Place
  id: string
  path: string
  index: number
  search: string
}
export type Reading = { item: Item; extra?: Extra; summary?: SummaryLevel }
export type Jump = (item: Item, highlight?: string, target?: Pick<Reading, 'summary' | 'extra'>) => void
export const address = ({ item, extra, summary }: Reading) =>
  item.place.deck === item.chapter.code
    ? '#/' + item.path + (summary ? '/' + summary : extra ? '/note/' + extra.anchor : '')
    : routeHash({ cid: 'compiler', stage: 'study', place: { ...item.place, summary, note: extra?.anchor } })
export function resolveReading(paths: Map<string, Item>, path: string, fallback: Item): Reading {
  const [base, anchor] = path.split('/note/')
  const cut = base.lastIndexOf('/')
  const summary = base.slice(cut + 1)
  const item = paths.get(isSummary(summary) ? base.slice(0, cut) : base)
  if (!item) return { item: fallback }
  if (isMlPaper(summary)) return { item }
  if (isSummary(summary)) return { item, summary }
  return { item, extra: item.guide.extras.find((e) => e.anchor === anchor) }
}
type Passage = Reading & { title: string; text: string; search: string }

export function searchPassages(passages: Passage[], query: string) {
  if (!query) return passages.filter((p) => !p.extra && !p.summary)
  const rank = (p: Passage) => {
    const title = norm(p.title)
    return title === query ? 0 : title.includes(query) ? 1 : 2
  }
  return passages.filter((p) => p.search.includes(query)).sort((a, b) => rank(a) - rank(b))
}
export const builtIn: Course = { ...data, id: 'compiler', name: '编译原理' }
export function catalog(course: Course, packaged = false) {
  const terms = new Map(course.terms.map((t) => [t.name, t]))
  const groups = new Map<string, Item[]>()
  const items: Item[] = []
  const passages: Passage[] = []
  const indexed = new Set<string>()
  const paths = new Map<string, Item>()
  for (const chapter of course.chapters) {
    const { code, guides } = chapter
    const group: Item[] = []
    for (const [i, guide] of guides.entries()) {
      const place: Place = { deck: packaged ? 'compiler-' + code : code, mode: 'guide', n: i + 1 }
      const content = [
        guide.title,
        guide.section,
        guide.summary,
        ...guide.terms,
        ...guide.steps.flat(),
        guide.tip,
      ]
      const main = content.map(norm).join('\n')
      const notes = guide.extras.map((e) => [e.title, e.body, e.question, e.answer].map(norm).join('\n'))
      const row = {
        guide,
        chapter,
        place,
        id: placeKey(place),
        path: code + '/' + (i + 1),
        index: items.length,
        search: [main, ...notes].join('\n'),
      }
      passages.push({ item: row, title: guide.title, text: guide.summary, search: main })
      if (code === 'exam' && i === 0) {
        for (const paper of papers) {
          const title = paper.date + ' · ' + paper.label
          passages.push({
            item: row,
            summary: paper.key,
            title,
            text: paper.note,
            search: [
              '往年原题 期末回忆 真题 参考答案',
              title,
              paper.title,
              paper.keywords,
              paper.note,
              paper.author,
            ]
              .map(norm)
              .join('\n'),
          })
        }
      }
      // Index a worked problem once, at a route that opens its solution first.
      const topic = code === '01' ? chapterOne[i] : undefined
      const matches = topic ? goals.filter((g) => g.guide === i + 1) : []
      const goal = topic ? undefined : goalInRange(code, guide.start, guide.end)
      if (topic || (goal && !indexed.has(goal.title))) {
        if (goal) matches.push(goal)
        matches.forEach((g) => indexed.add(g.title))
        const title = topic?.label ?? goal!.title
        const text = topic?.cue ?? goal!.question
        const terms = matches.flatMap((g) => [g.title, g.goal, g.question, ...g.steps, g.mistake])
        passages.push({
          item: row,
          summary: 'exam',
          title,
          text,
          search: ['考点精讲', title, text, ...terms].map(norm).join('\n'),
        })
      }
      guide.extras.forEach((extra, j) => {
        passages.push({ item: row, extra, title: extra.title, text: extra.body, search: notes[j] })
      })
      group.push(row)
      items.push(row)
      paths.set(row.path, row)
    }
    groups.set(code, group)
  }
  const links = new Map<string, Item[]>()
  for (const item of items) {
    for (const name of item.guide.terms) {
      if (!links.has(name)) links.set(name, [])
      links.get(name)!.push(item)
    }
  }
  for (const t of course.terms) {
    const match = groups.get(t.deck)?.find(({ guide: g }) => g.start <= t.page && t.page <= g.end)
    const refs = links.get(t.name) ?? []
    if (match && !refs.includes(match)) refs.unshift(match)
    if (refs.length === 0) {
      const q = norm(t.name)
      refs.push(...items.filter((it) => it.search.includes(q)).slice(0, 3))
    }
    links.set(t.name, refs)
  }
  return { course, items, passages, paths, groups, terms, links }
}
type Catalog = ReturnType<typeof catalog>
export const CatalogContext = createContext<Catalog | null>(null)
export function useCatalog() {
  const value = useContext(CatalogContext)
  if (!value) throw Error('课程未打开')
  return value
}

export function chapterLabel(chapter: Pick<Chapter, 'code'>) {
  return chapter.code === 'exam' ? '复习' : '第 ' + Number(chapter.code) + ' 章'
}
export const noteKey = (item: Item) => 'note:' + item.id
export const starKey = (name: string) => 'star:' + name
export const pinKey = (item: Item) => (item.place.deck === item.chapter.code ? 'pin:' : 'bookmark:') + item.id
