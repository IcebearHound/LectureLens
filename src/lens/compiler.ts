import type { Book, Study } from '../model'
import type { Atlas } from '../atlas/model'

// Append rather than renumber: existing card indices and recall schedules belong
// to the slide examples. Never modify the original archive or local database.
export async function withStandaloneExamples(atlas: Atlas) {
  const { default: course } = await import('virtual:teaching-texts')
  let added = 0
  const decks = atlas.decks.map((deck) => {
    const chapter = course.chapters.find((c) => c.code === deck.code)
    if (!chapter) return deck
    const cards = [...deck.cards]
    const additions = new Map<number, number>()
    chapter.guides.forEach((guide, i) => {
      for (const example of guide.extras) {
        if (!example.sourcePage) continue
        const source = deck.cards.findIndex((c) => c.start === example.sourcePage && c.body === example.body)
        const original = guide.extras.find((e) => e.anchor === String(example.sourcePage))
        if (
          source < 0 ||
          !original ||
          cards.some((c) => c.start === example.sourcePage && c.body === original.body)
        )
          continue
        additions.set(source, cards.length)
        cards.push({ ...deck.cards[source], ...original, guide: i + 1, standalone: true })
        added++
      }
    })
    if (!additions.size) return deck
    const extend = <T extends { cards: number[] }>(row: T) => ({
      ...row,
      cards: row.cards.flatMap((id) => (additions.has(id) ? [additions.get(id)!, id] : [id])),
    })
    return { ...deck, cards, pages: deck.pages.map(extend), segments: deck.segments.map(extend) }
  })
  return { ...atlas, decks, stats: { ...atlas.stats, cards: atlas.stats.cards + added } }
}

// Only the published course and compatible copies have these stable lesson addresses.
export function compilerEdition(book: Book) {
  return (
    book.id === 'compiler' &&
    Object.entries({
      '01': 10,
      '02': 9,
      '03': 11,
      '04': 18,
      '07': 17,
      '08': 15,
      '11': 8,
      exam: 4,
    }).every(([code, count]) =>
      book.decks.some((d) => d.id === 'compiler-' + code && d.code === code && d.guides.length === count),
    )
  )
}

export const compilerStorage = 'lecturelens:pages:compiler:v1'

export function guideRecords(state: Study, toBook: boolean): Study {
  const records: Study = {}
  for (const [key, value] of Object.entries(state)) {
    const match =
      /^(note|time:note|wrong|done|quiz|selection|pin|bookmark|due:q):(compiler-)?(\d\d|exam):guide:(\d+)$/.exec(
        key,
      )
    if (match && !!match[2] !== toBook) {
      const kind =
        toBook && match[1] === 'pin' ? 'bookmark' : !toBook && match[1] === 'bookmark' ? 'pin' : match[1]
      records[kind + ':' + (toBook ? 'compiler-' : '') + match[3] + ':guide:' + match[4]] = value
    } else if (
      key.startsWith('star:') ||
      key.startsWith('selection:lookup:') ||
      /^outline-mark:\["(chapter|lesson)","(\d\d|exam)"/.test(key) ||
      key === 'noMarks'
    )
      records[key] = value
  }
  return records
}

export function publicStudy(): Study {
  try {
    const value = JSON.parse(localStorage.getItem(compilerStorage) || '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {
    // The package can still use IndexedDB without access to localStorage.
  }
  return {}
}
