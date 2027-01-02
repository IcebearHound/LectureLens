import { isPaper, paperSet } from '../exam/paperIndex.ts'
import {
  lessonPlace,
  readingText,
  type Deck,
  type Guide,
  type Page,
  type Place,
  type Term,
} from '../model.ts'
import type { Article } from '../studio/types.ts'
import { outlineTitle } from '../outlineTitles.ts'
import { conclusion } from '../studio/derive.ts'
import { visualLines } from '../pdfRanges.ts'
import {
  matchingLine,
  milestones,
  relevance,
  sentence,
  sentences,
  shortReason,
  sourceParagraphs,
  sourceSentence,
} from './story.ts'

export type Link = { text: string; target: Place; title?: string; note?: string; page?: number }
export type Section = {
  heading: string
  start: number
  end: number
  question?: string
  lead: Link
  goals: Link[]
  terms: string[]
  points: Link[]
  extra: Link[]
  /** Base units can have multiple guides under a single section title. */
  guides: number[]
  generated?: boolean
  raw?: boolean
}
type ChapterSource = { id: string; guides: Guide[]; pages?: Page[]; lessons?: Article[] }
export type Outline = { sections: Section[]; focus: Section; index: number; standalone: boolean }
export const words = (rows: string[]) => Array.from(new Set(rows.filter((t) => t && t.trim())))
const key = (s: string) => s.replace(/[\s。！？?!.]/gu, '')
const distinct = (s: string, t: string) => key(s) !== key(t)
export function chapterTitle(title: string, guides: Guide[]) {
  const heading = guides[0]?.title
  if (!/^[a-z0-9 _-]+$/i.test(title) || !heading || heading.length > 75) return title
  // Only replace a file stem when the cover spells out the same name.
  const words = title
    .toLowerCase()
    .split(/[\s_-]+/g)
    .filter(Boolean)
  const cover = heading.toLowerCase().split(/[^a-z0-9]+/g)
  return words.length >= 2 && words.every((w) => cover.includes(w)) ? heading : title.replace(/[_-]+/g, ' ')
}
// An unreviewed slide isn't a lesson. Use complete, attributed source sentences
// and visually verifiable destinations, not a claim invented from the heading.
function sourceLine(p: Page, names: Map<string, Term>, did: string) {
  for (const word of p.terms) {
    const t = names.get(word)
    if (t?.page === p.n && t.deck === did && ['definition', 'course', 'user', 'assist'].includes(t.source)) {
      const fact = sourceSentence(t.meaning)
      if (fact && fact.length <= 170) return fact
    }
  }
  const blocks = p.mathBlocks || []
  const body = readingText(p)
  const raw = visualLines(body, body === p.text ? p.mathJoins : undefined).map((line, i) =>
    blocks.some(([a, b]) => i >= a && i < b) ? '' : line,
  )
  const lines = sourceParagraphs(raw).flatMap((line) => {
    const text = sourceSentence(line.trim().replace(/^[·●•◼◆]\s*/u, ''))
    if (
      !text ||
      text.length < 9 ||
      text.length > 190 ||
      !distinct(text, p.title) ||
      /[\uFFFD\uE000-\uF8FF@]|https?:|(?:联系方式|联系电话|办公地点|联系电话|学号|考勤)/iu.test(text)
    )
      return []
    if ((text.match(/[a-zA-Z\u3400-\u9fff]/gu) || []).length < text.length * 0.48) return []
    const define =
      /是指|可分为|可以|用于|能够|表示|称作|定义|叫做|因为|当.{1,25}时|如果|因此|\b(?:is|means|allows|when|use|if|then|uses|can|given|where|known as)\b/i.test(
        text,
      )
    const score =
      Number(define) * 3 +
      Number(/[.。！？?!]$/.test(text)) * 2 +
      Number(p.terms.some((w) => text.includes(w)))
    return score ? [{ text, score }] : []
  })
  return lines.sort((a, b) => b.score - a.score)[0]?.text || ''
}
const goal = (g: Guide) => {
  if (/[?？]$/.test(g.title)) return g.title
  const q = g.quiz?.q
  return q && !/____|下列|以下|选项|[（(]\s*[）)]/.test(q) ? q : ''
}
function group(source: ChapterSource, ids: number[], terms: Map<string, Term>): Section {
  const rows = ids.map((n) => source.guides[n - 1])
  const initial = rows[0],
    start = initial.start,
    end = rows[rows.length - 1].end
  const heading = outlineTitle(initial.section || initial.title)
  const points: Link[] = [],
    goals: Link[] = []
  const focus: Place = { deck: source.id, mode: 'guide', n: ids[0] }
  const names = words(rows.flatMap((g) => g.terms))
  for (const [i, g] of rows.entries()) {
    const target = { ...focus, n: ids[i] }
    const q = goal(g)
    if (q) goals.push({ text: q, target })
    if (g.kind === 'extract' && source.pages) {
      for (const page of source.pages.slice(g.start - 1, g.end)) {
        const line = sourceLine(page, terms, source.id)
        const labels = words(page.terms).filter((name) => terms.has(name))
        const title = page.title || page.section
        const text =
          line ||
          labels
            .filter((w) => w !== title)
            .slice(0, 5)
            .join(' · ') ||
          title
        points.push({
          title: distinct(title, text) ? title : undefined,
          text: text || '查看原图',
          target: { deck: source.id, mode: 'page', n: page.n },
        })
      }
    } else if (rows.length === 1 && g.steps.length) {
      for (const [title, mark, body] of g.steps) {
        points.push({
          title,
          text: body || mark,
          note: body && mark && distinct(mark, title) && distinct(mark, body) ? mark : undefined,
          target,
        })
      }
    } else
      points.push({
        title: g.title,
        text: g.summary || g.tip || g.title,
        note: g.tip && distinct(g.tip, g.summary) ? g.tip : undefined,
        target,
      })
  }
  const lead =
    initial.summary ||
    points.find((p) => p.text.length >= 10)?.text ||
    initial.tip ||
    points[0]?.text ||
    heading
  if (!goals.length) {
    const important = names.filter((n) => terms.has(n) && n.length > 1)
    const termsInText = important.filter((n) => points.some((p) => p.text.includes(n)))
    const selection = (termsInText.length ? termsInText : important).slice(0, 3)
    const head = selection[0]
    if (head) {
      goals.push({
        text: '能用自己的话解释' + selection.join('、') + '。',
        target: points.find((p) => p.text.includes(head))?.target || focus,
      })
    } else if (initial.tip) goals.push({ text: initial.tip, target: focus })
    else goals.push({ text: '看完原图，试着解释「' + heading + '」。', target: focus })
  }
  return {
    heading,
    start,
    end,
    question: /[？?]$/.test(initial.title) ? initial.title : undefined,
    lead: { text: lead, target: focus },
    goals,
    terms: names,
    points,
    guides: ids,
    extra: [],
    raw: rows.every((g) => g.kind === 'extract'),
  }
}
function authored(d: ChapterSource, a: Article, n: number): Section {
  const base = lessonPlace(d as Deck, n)
  const jump = (step: number): Place => (step === 1 ? base : { ...base, step })
  const points = a.steps.map((s, i) => ({
    title: s.title,
    text: s.mark,
    note: s.why.length < 9 ? shortReason(s) : sentence(s.why),
    target: jump(i + 1),
    page: s.page,
  }))
  const goals = (a.thread?.goals || milestones(a)).map((g) => ({ target: jump(g.step), text: g.text }))
  return {
    heading: a.title,
    start: a.start,
    end: a.end,
    question: a.question,
    lead: { text: a.thread?.gist || conclusion(a), target: base },
    goals,
    points,
    terms: a.terms.map((t) => t.name),
    guides: [],
    extra: [],
    generated: true,
  }
}

function forPage(s: Section, n: number) {
  return n >= s.start && n <= s.end
}
export function outline(source: ChapterSource, place: Place, terms: Map<string, Term>): Outline {
  const groups: number[][] = []
  source.guides.forEach((g, i) => {
    const last = groups.at(-1)
    if (last && g.section && g.section === source.guides[last[0] - 1].section) last.push(i + 1)
    else groups.push([i + 1])
  })
  const units = groups.map((ids) => group(source, ids, terms))
  if (!units.length && source.pages?.length) {
    const rows = source.pages.map((p) => ({
      text: sourceLine(p, terms, source.id) || p.title || '查看原图',
      target: { mode: 'page' as const, deck: source.id, n: p.n },
    }))
    units.push({
      heading: source.pages[0].title || '原稿',
      start: 1,
      end: source.pages.length,
      lead: rows[0],
      points: rows,
      goals: [],
      terms: words(source.pages.flatMap((p) => p.terms)),
      extra: [],
      guides: [],
      raw: true,
    })
  }
  const drafts = (source.lessons || []).map((a, i) => authored(source, a, i + 1))
  // Keep the authored chapter structure when the course has one. For raw
  // outlines, promote real lessons without concealing any uncovered pages.
  const sections: Section[] = []
  for (const u of units) {
    const matches = drafts.filter((a) => forPage(u, a.start))
    if (!u.raw) {
      u.extra = matches.map((a) => ({ text: a.heading, target: a.lead.target }))
      u.terms = words([...u.terms, ...matches.flatMap((m) => m.terms)])
    } else if (matches.length) {
      const taught = new Set(
        matches.flatMap((a) => source.lessons![a.lead.target.n - 1].steps.map((s) => s.page)),
      )
      if (u.points.every((p) => taught.has(p.target.n))) {
        matches[0].extra.push({ text: u.heading, target: u.lead.target })
        continue
      }
    }
    sections.push(u)
  }
  for (const s of drafts) {
    if (!units.some((u) => !u.raw && forPage(u, s.start))) sections.push(s)
  }
  sections.sort((a, b) => a.start - b.start || Number(!!b.generated) - Number(!!a.generated))
  const focus =
    (place.mode === 'lesson'
      ? drafts.find((s) => s.lead.target.article === place.article)
      : place.mode === 'guide'
        ? units.find((s) => s.guides.includes(place.n))
        : units.find((s) => forPage(s, place.n)) || drafts.find((s) => forPage(s, place.n))) || sections[0]
  const at = sections.indexOf(focus)
  return {
    sections,
    focus,
    index:
      at >= 0
        ? at
        : Math.max(
            0,
            sections.findIndex((u) => forPage(u, focus.start)),
          ),
    standalone: at < 0,
  }
}

// Rank by chapter vocabulary and concepts shared across sections, not page
// position. The full sequence stays in the outline even when a goal is omitted.
function rank(sections: Section[], title: string) {
  const main = sections.filter((s) => !s.raw)
  const units = main.length ? main : sections
  const onTopic = relevance(title)
  const terms = new Map<string, number>()
  for (const u of units) for (const t of words(u.terms)) terms.set(t, (terms.get(t) || 0) + 1)
  const keyTerms = [...terms]
    .filter(([w, n]) => n >= 2 && w.length > 1)
    .map(([w]) => w)
    .join(' ')
  const joint = relevance(keyTerms)
  const score = (text: string) => onTopic(text) * 2 + joint(text)
  return units.map((u, i) => ({
    u,
    i,
    score: score(u.heading + ' ' + u.lead.text) + Number(i === 0) * 2,
    weight: score,
  }))
}
export function highlights(sections: Section[], count: number, title = '') {
  const units = rank(sections, title)
  const pool = units.flatMap(({ u, i, score, weight }) =>
    u.goals.map((g, k) => ({ g, i, k, score: score + weight(g.text) })),
  )
  const selected: typeof pool = []
  const seen = new Set<string>()
  while (selected.length < count) {
    let best: (typeof pool)[number] | undefined,
      high = -Infinity
    for (const p of pool) {
      if (seen.has(key(p.g.text))) continue
      const score = p.score - (selected.some((item) => item.i === p.i) ? 100 : 0) - p.k * 0.05
      if (score > high) {
        best = p
        high = score
      }
    }
    if (!best) break
    seen.add(key(best.g.text))
    selected.push(best)
  }
  return selected.sort((a, b) => a.i - b.i || a.k - b.k).map((p) => p.g)
}

export function overview(sections: Section[], title: string): Link[] {
  const units = rank(sections, title)
  if (!units.length) return []
  // A definition, then a directly connected consequence or problem.
  const first = units[0].u
  const intro = sentences(first.lead.text)
  const focus = [first.heading, first.lead.text, ...first.terms].join(' ')
  const same = relevance(focus)
  const next = units
    .slice(1)
    .map((p) => ({ ...p, shared: same(p.u.heading + ' ' + p.u.lead.text) }))
    .filter((p) => p.shared >= 1)
    .sort((a, b) => b.shared + b.score - (a.shared + a.score))[0]?.u
  const text = intro.length
    ? intro.slice(0, /[？?]$/.test(intro[0]) || (first.generated && intro[1]?.length < 75) ? 2 : 1).join('')
    : first.lead.text
  const links = [{ ...first.lead, text }]
  if (next) {
    const fromNext = sentences(next.lead.text)
    const line = fromNext.slice(0, /[？?]$/.test(fromNext[0]) ? 2 : 1).join('')
    const question = next.question
    const bridge =
      question && !line.includes('？') && !line.includes(question) && question.length <= 45 ? question : ''
    if (line && distinct(line, text)) links.push({ ...next.lead, text: bridge + line })
  }
  return links
}

export function turnRecap(source: ChapterSource, place: Place, terms: Map<string, Term>, by: number): Place {
  const back = { ...place, summary: undefined }
  if (isPaper(place.summary)) {
    const papers = paperSet(place.summary)
    const next = papers[papers.findIndex((paper) => paper.key === place.summary) + by]
    return next ? { ...place, summary: next.key } : back
  }
  if (place.summary === 'exam') {
    const n = place.n + by
    return place.mode === 'guide' && n > 0 && n <= source.guides.length ? { ...place, n } : back
  }
  const { sections, index } = outline(source, place, terms)
  if (place.summary === 'chapter') return by > 0 && sections[0] ? sections[0].lead.target : back
  const next = sections[index + by]
  return next ? { ...next.lead.target, summary: 'section' } : { ...place, summary: 'chapter' }
}

export function sharedTerms(a: string[], b: string[], terms: Map<string, Term>) {
  return words(a).filter((t) => t.length > 1 && b.includes(t) && terms.has(t))
}

// Use the actual consequence and the next question. A shared word alone
// isn't evidence of a causal relationship between two different sections.
export function linkGuide(from: Guide, to: Guide) {
  const right = goal(to) || to.title
  const topic = right + ' ' + to.summary + ' ' + to.terms.join(' ')
  const left = matchingLine(from.tip, topic) || matchingLine(from.summary, topic)
  return { left, right }
}
export function linkPage(from: Page, to: Page, did: string, terms: Map<string, Term>) {
  const common = sharedTerms(from.terms, to.terms, terms)
  const next = sourceLine(to, terms, did)
  const before = sourceLine(from, terms, did)
  return {
    left: common.length || relevance(before)(next) ? before || from.title : '',
    right:
      next && next !== before
        ? next
        : to.title && to.title !== from.title
          ? to.title
          : common.length
            ? common.slice(0, 3).join(' · ')
            : '对照下一页的变化',
  }
}
