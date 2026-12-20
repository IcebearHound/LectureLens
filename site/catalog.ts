import { createContext, useContext } from 'react'
import data from 'virtual:teaching-texts'
import { placeKey, type Guide, type Term, type Place } from '../src/model'
import { norm } from '../src/termTokens'

export const repo = 'https://github.com/IcebearHound/LectureLens'
export type Extra = { title: string; body: string; question: string; answer: string }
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
export type Jump = (item: Item, highlight?: string) => void
export const builtIn: Course = { ...data, id: 'compiler', name: '编译原理' }
export function catalog(course: Course) {
  const terms = new Map(course.terms.map((t) => [t.name, t]))
  const groups = new Map<string, Item[]>()
  const items: Item[] = []
  const paths = new Map<string, Item>()
  for (const chapter of course.chapters) {
    const { code, guides } = chapter
    const group: Item[] = []
    for (const [i, guide] of guides.entries()) {
      const place: Place = { deck: code, mode: 'guide', n: i + 1 }
      const search = norm(
        [
          guide.title,
          guide.section,
          guide.summary,
          ...guide.terms,
          ...guide.steps.flat(),
          guide.tip,
          ...guide.extras.flatMap((e) => [e.title, e.body, e.question, e.answer]),
        ].join('\n'),
      )
      const row = {
        guide,
        chapter,
        place,
        id: placeKey(place),
        path: code + '/' + (i + 1),
        index: items.length,
        search,
      }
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
  return { course, items, paths, groups, terms, links }
}
type Catalog = ReturnType<typeof catalog>
export const CatalogContext = createContext<Catalog | null>(null)
export function useCatalog() {
  const value = useContext(CatalogContext)
  if (!value) throw Error('课程未打开')
  return value
}

export function chapterLabel(chapter: Chapter) {
  return chapter.code === 'exam' ? '复习' : '第 ' + Number(chapter.code) + ' 章'
}
export const noteKey = (item: Item) => 'note:' + item.id
export const starKey = (name: string) => 'star:' + name
export const pinKey = (item: Item) => 'pin:' + item.id
