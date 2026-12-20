import type { Book, Deck, Guide, Page, Place, Quiz, Review, Study, Term } from './model'
import type { Note } from './atlas/model'

// Page frequency measures reuse, not difficulty. One failed recall matters more
// than a word on every slide. Use the same evidence to offer new examples.
export function termPriorities(book: Book, state: Study) {
  const frequency = new Map<string, number>()
  const missed = new Set<string>()
  const recent = new Set<string>()
  for (const deck of book.decks) {
    for (const page of deck.pages) {
      if (!page.outline) for (const name of page.terms) frequency.set(name, (frequency.get(name) || 0) + 1)
    }
    deck.guides.forEach((guide, i) => {
      if (state['wrong:' + deck.id + ':guide:' + (i + 1)]) guide.terms.forEach((t) => missed.add(t))
    })
    const here = state.last
    if (here?.deck === deck.id) {
      const current = (here.mode === 'guide' ? deck.guides : deck.pages)[here.n - 1]
      current?.terms.forEach((t) => recent.add(t))
    }
  }
  return (t: Term) => {
    const count = frequency.get(t.name) || 0
    const review = state['due:t:' + t.name] as Review | undefined
    const hard = missed.has(t.name) || review?.level === 0
    const star = !!state['star:' + t.name]
    const here = recent.has(t.name)
    const score = (hard ? 12 : 0) + (star ? 7 : 0) + (here ? 5 : 0) + Math.min(4, Math.log2(1 + count))
    return { count, hard, star, here, score }
  }
}

export type Card = {
  id: string
  deck?: Deck
  q?: Quiz
  place?: Place
  term?: Term
  first?: boolean
  caution?: string
  note?: Note
  why?: string
}

/** Pick a short reading list based on new concepts and examples, not on how
 *  often a repeated outline mentions the same term. The full set is retained. */
export function sourcePages(deck: Deck, guide: Guide) {
  const all = deck.pages.slice(guide.start - 1, guide.end)
  const index = all.filter((p) => !p.outline || p.n === guide.anchor)
  const anchor = deck.pages[guide.anchor - 1]
  const read = new Set([anchor])
  const seen = new Set([...guide.terms, ...anchor.terms])
  const sections = new Set([anchor.section])
  const titles = new Set([anchor.title])
  const core = new Set(guide.terms)
  const example = (p: Page) =>
    /【例|例题|例\s*\d|[举示]例|作业|练习|example/i.test(p.title + ' ' + p.text.slice(0, 56))
  if (guide.trail?.length) {
    const picks = new Set(guide.trail.map((x) => x.n))
    return all.map((page) => ({
      page,
      chosen: picks.has(page.n),
      anchor: page.n === guide.anchor,
      example: example(page),
      extra: page.terms.filter((t) => !anchor.terms.includes(t)),
    }))
  }
  const goal = 1 + Math.ceil(Math.sqrt(index.length - 1))
  const gaps = new Map<Page, number>()
  let last = anchor
  while (read.size < goal) {
    let pick: Page | undefined
    let highest = -Infinity
    for (const p of index) {
      if (read.has(p)) continue
      const novel = p.terms.filter((t) => !seen.has(t))
      const gap = Math.min(gaps.get(p) ?? Infinity, Math.abs(last.n - p.n))
      gaps.set(p, gap)
      const score =
        Math.min(novel.length, 4) * 2 +
        (example(p) ? 3 : 0) +
        (p.section && !sections.has(p.section) ? 5 : 0) +
        (titles.has(p.title) ? -3 : 2) +
        Math.min(2, gap * 0.5) +
        Math.min(1, p.text.length / 105)
      if (score > highest) {
        highest = score
        pick = p
      }
    }
    if (!pick || highest < 0) break
    read.add(pick)
    last = pick
    pick.terms.forEach((n) => seen.add(n))
    sections.add(pick.section)
    titles.add(pick.title)
  }
  return all.map((page) => ({
    page,
    chosen: read.has(page),
    anchor: page.n === guide.anchor,
    example: example(page),
    extra: page.terms.filter((t) => !core.has(t)),
  }))
}

/** Never pull a scheduled card forward while new material remains. Interleave
 *  questions and words instead of presenting an entire dictionary in order. */
export function quickPractice(book: Book, state: Study, cards: Card[], now: number, size: number) {
  const rank = termPriorities(book, state)
  const ready: Card[] = []
  const later: Card[] = []
  const quiz: { card: Card; score: number }[] = []
  const words: { card: Card; score: number }[] = []
  const due = (c: Card) => (state['due:' + c.id] as Review | undefined)?.due || 0
  for (const card of cards) {
    const time = due(card)
    const wrong = !!(card.q && state['wrong:' + card.id.slice(2)])
    if (time > now) {
      later.push({ ...card, why: '提前复习' })
      continue
    }
    if (time || wrong) {
      ready.push({ ...card, why: wrong ? '错题重练' : '到期复习' })
      continue
    }
    if (card.term) {
      const { hard, star, here, count, score } = rank(card.term)
      const why = hard
        ? '关联错题'
        : star
          ? '已收藏'
          : here
            ? '本节术语'
            : card.first
              ? '建议先学'
              : count >= 3
                ? count + ' 页出现'
                : '新词'
      const priority = (card.first ? 3 : 0) + (card.term.source === 'definition' ? 1 : 0)
      words.push({ card: { ...card, why }, score: score + priority })
    } else if (card.note && card.place && card.deck) {
      const last = state.last
      const same = last?.deck === card.deck.id
      const here =
        same &&
        (last.mode === 'guide'
          ? last.n === card.note.guide
          : last.n >= card.note.start && last.n <= card.note.end)
      quiz.push({
        card: { ...card, why: here ? '本节补讲' : card.note.personal ? '我的自测' : '补讲自测' },
        score: here ? 5 : same ? 1 : -1,
      })
    } else if (card.q && card.place && card.deck) {
      const last = state.last
      const g = card.deck.guides[card.place.n - 1]
      const same = card.place.deck === last?.deck
      const here =
        same && (last.mode === 'guide' ? last.n === card.place.n : last.n >= g.start && last.n <= g.end)
      const done = !!state['done:' + card.id.slice(2)]
      const why = here ? '本节自测' : done ? '学完待测' : same ? '同章练习' : '新题'
      quiz.push({ card: { ...card, why }, score: here ? 6 : done ? 4 : same ? 2 : 0 })
    }
  }
  ready.sort((a, b) => due(a) - due(b))
  if (!ready.length && !words.length && !quiz.length)
    return later.sort((a, b) => due(a) - due(b)).slice(0, size)
  words.sort((a, b) => b.score - a.score)
  quiz.sort((a, b) => b.score - a.score)
  let w = 0,
    q = 0
  while (ready.length < size && (w < words.length || q < quiz.length)) {
    if (q < quiz.length && (q * 2 <= w || w >= words.length)) ready.push(quiz[q++].card)
    else ready.push(words[w++].card)
  }
  return ready.slice(0, size)
}
