import type { Book } from './model'
import { mlEdition } from './exam/paperIndex.ts'
import entries from './mlDefinitions.json' with { type: 'json' }
import slideNames from './mlTerms.json' with { type: 'json' }

const definitions = new Map(Object.entries(entries))
const labels = new Map(Object.entries(slideNames))

// Some slides retain an abbreviation, others spell out the Chinese term.
export function slideTerm(name: string, text: string) {
  return [labels.get(name), name, definitions.get(name)?.[0]].find((s) => s && text.includes(s))
}

// English keys also identify page hits, bookmarks, review history and shared links.
// Apply the glossary at read time, including to previously downloaded packages.
export function withMlGlossary(book: Book): Book {
  if (!mlEdition(book)) return book
  const terms = book.terms.map((t) => {
    const entry = definitions.get(t.name)
    if (
      !entry ||
      t.lesson ||
      !['definition', 'excerpt', 'scan'].includes(t.source) ||
      /\p{Script=Han}/u.test(t.meaning)
    )
      return t
    const [name, meaning] = entry
    const aliases = new Set([...t.aliases, name])
    // A short caption like “识别” belongs on its slide, not every occurrence
    // of the word in the course (in this case the definition is about faces).
    const label = labels.get(t.name)
    if (label && label.length > 2) aliases.add(label)
    return { ...t, meaning, aliases: [...aliases], translation: { name, original: t.meaning } }
  })
  return { ...book, terms }
}
