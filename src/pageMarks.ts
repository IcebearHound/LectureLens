import type { Book, Task, Deck } from './model'
import { withOutlineTitles } from './outlineTitles.ts'
import { withMlGlossary } from './mlGlossary.ts'

export type PageMark = { kind: Task['kind'] | 'skip'; title: string }
export type Marks = Record<string, Record<number, PageMark>>

/** Corrections belong to the learner. They never edit lecture files or
 * destroy the detected questions, so restoring automatic mode is lossless. */
export function corrected(book: Book, marks?: Marks): Book {
  if (!marks || !Object.keys(marks).length) return book
  const decks = book.decks.map((d) => {
    const choices = marks[d.id]
    if (d.kind !== 'lecture' || !choices) return d
    const tasks = d.tasks.filter((t) => !choices[t.n])
    for (const [n, m] of Object.entries(choices)) {
      const page = d.pages[Number(n) - 1]
      if (m.kind === 'skip' || !page) continue
      const source = d.tasks.filter((t) => t.n === page.n)
      const label = (m.kind === 'lab' ? '实验' : '作业') + ' · P' + n
      tasks.push({
        n: page.n,
        end: page.n,
        label,
        title: m.title || page.title,
        kind: m.kind,
        lessons: source
          .flatMap((t) => t.lessons)
          .filter(
            ([chapter, i], index, arr) => arr.findIndex(([a, b]) => a === chapter && b === i) === index,
          ),
      })
    }
    return { ...d, tasks: tasks.sort((a, b) => a.n - b.n) }
  })
  return { ...book, decks }
}

export function withReadings(book: Book): Book {
  // Rank task links against the original text before applying display titles.
  return withMlGlossary(withOutlineTitles(linkReadings(book)))
}

/** Match only concepts already indexed on both sides. No model, guessed
 * deadlines or links back to the very question being studied. */
function linkReadings(book: Book): Book {
  if (!book.decks.some((d) => d.tasks.some((t) => !t.lessons.length))) return book
  type Topic = { deck: string; n: number; title: string; first: string }
  const byTerm = new Map<string, Topic[]>()
  const meanings = new Map(book.terms.map((t) => [t.name, t]))
  for (const d of book.decks) {
    if (d.kind !== 'lecture' || d.sourceCode) continue
    d.guides.forEach((g, i) => {
      if (g.kind === 'extract' && d.tasks.some((t) => t.n === g.anchor)) return
      const target = { deck: d.id, n: i + 1, title: g.title, first: g.terms[0] }
      for (const term of new Set(g.terms)) {
        if (!byTerm.has(term)) byTerm.set(term, [])
        byTerm.get(term)!.push(target)
      }
    })
  }
  const readings = (d: Deck, t: Task) => {
    if (t.lessons.length) return t
    const names = new Set<string>()
    const multiple = d.tasks.some((s) => s !== t && s.n === t.n)
    for (const p of d.pages.slice(t.n - 1, t.end))
      for (const term of p.terms) {
        const inTitle = t.title.includes(term)
        if ((!multiple && !d.sourceCode) || inTitle) names.add(term)
      }
    const ranks = new Map<Topic, { score: number; term: string; best: number }>()
    for (const name of names) {
      const candidates = byTerm.get(name)
      if (!candidates?.length || name.length < 2) continue
      const direct = t.title.includes(name)
      const definition = meanings.get(name)
      for (const topic of candidates) {
        const relevant = topic.title.includes(name) || topic.first === name
        if (!direct && !relevant && candidates.length > 3) continue
        // Prefer exact concepts, especially when the lesson title names them.
        const value =
          ((direct ? 4 : 1) + (relevant ? 3 : 0) + (definition?.deck === topic.deck ? 1 : 0)) /
          Math.sqrt(candidates.length)
        const hit = ranks.get(topic) || { score: 0, term: name, best: 0 }
        hit.score += value
        if (hit.best < value) {
          hit.best = value
          hit.term = name
        }
        ranks.set(topic, hit)
      }
    }
    const matches = [...ranks]
      .sort((a, b) => b[1].score - a[1].score)
      .slice(0, 3)
      .map(([topic, hit]) => ({ deck: topic.deck, n: topic.n, term: hit.term }))
    return matches.length ? { ...t, matches } : t
  }
  return {
    ...book,
    decks: book.decks.map((d) => (d.tasks.length ? { ...d, tasks: d.tasks.map((t) => readings(d, t)) } : d)),
  }
}
