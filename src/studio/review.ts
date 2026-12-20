import type { Atlas } from '../atlas/model'
import type { Book } from '../model'

// Ranges describe input, not proof: an article may quote only part of a long
// demonstration. Never turn adjacent titles, extracted guides or task mentions
// into teaching credit.
export function review(book: Book, atlas: Atlas) {
  if (atlas.course !== book.id) return []
  const source = new Map(book.decks.map((d) => [d.id, d]))
  return atlas.decks.flatMap((d) => {
    const doc = source.get(d.id)
    if (!doc || doc.kind !== 'lecture' || doc.sourceCode) return []
    const cited = new Map<number, number[]>()
    const doubts = new Map<number, string[]>()
    const steps = new Set<number>()
    const terms = new Set<number>()
    const ranges = new Set<number>()
    for (const [i, a] of (doc.lessons || []).entries()) {
      for (const n of a.pages) ranges.add(n)
      for (const s of a.steps) steps.add(s.page)
      for (const t of a.terms) terms.add(t.page)
      for (const n of a.cited) cited.set(n, [...(cited.get(n) || []), i + 1])
      for (const e of a.doubts) doubts.set(e.page, [...(doubts.get(e.page) || []), e.reason])
    }
    return d.pages.map((r) => {
      const n = r.n
      const unit = doc.guides[r.guide - 1]
      const guide = unit && unit.kind !== 'extract' && n >= unit.start && n <= unit.end ? r.guide : 0
      const cards = r.cards.map((k) => d.cards[k]?.title).filter(Boolean)
      const baseline = !!(guide || cards.length || r.edit?.note || r.note)
      const direct = cited.get(n) || []
      const lessons = direct.map((i) => doc.lessons![i - 1].title)
      const tasks = r.targets.map((k) => atlas.objectives[k]?.label).filter(Boolean)
      const body = r.coverage !== 'context' && r.coverage !== 'meta'
      const raw = body && !direct.length && !baseline
      const reasons = Array.from(
        new Set([
          ...(doubts.get(n) || []),
          ...r.issues.map((k) => atlas.issues[k] || k),
          ...(r.note.startsWith('原稿疑点') ? [r.note] : []),
        ]),
      )
      const m = r.metrics
      const signal: string[] = []
      if (body) {
        if (m.native < 22 && (m.picture >= 10 || m.ocr || m.paths || r.role === 'diagram'))
          signal.push('少字图页')
        if (m.overprint >= 10 || m.steps >= 24) signal.push('长演示或叠层')
        if (!steps.has(n)) {
          if (tasks.length) signal.push('任务关联页未逐步引证')
          if (r.priority === 'key' && ['reason', 'method', 'code'].includes(r.role))
            signal.push('关键算法或推导未逐步引证')
        }
        if (raw && ranges.has(n)) signal.push('在分组内，但未被直接引用')
      }
      const priority =
        (raw ? 20 : 0) +
        (reasons.length ? 16 : 0) +
        (!steps.has(n) && tasks.length ? 12 : 0) +
        (r.priority === 'key' ? 4 : 0) +
        signal.length * 2
      return {
        did: d.id,
        deck: d.title,
        n,
        title: r.edit?.title || r.label || doc.pages[n - 1]?.title || d.title,
        role: atlas.roles[r.role] || r.role,
        body,
        guide,
        cards,
        baseline,
        raw,
        step: steps.has(n),
        term: terms.has(n),
        direct,
        lessons,
        tasks,
        reasons,
        signal,
        priority,
        focus: body && !!(reasons.length || signal.length || (raw && r.priority === 'key')),
        protected: r.protected,
      }
    })
  })
}
export type ReviewRow = ReturnType<typeof review>[number]
export function totals(rows: ReviewRow[]) {
  const main = rows.filter((r) => r.body)
  return {
    total: rows.length,
    body: main.length,
    raw: main.filter((r) => r.raw).length,
    baseline: main.filter((r) => r.baseline).length,
    cited: main.filter((r) => r.direct.length).length,
    steps: main.filter((r) => r.step).length,
    focus: main.filter((r) => r.focus).length,
    tasks: main.filter((r) => r.tasks.length).length,
  }
}
