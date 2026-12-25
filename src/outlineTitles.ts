import type { Book } from './model'
import type { Article } from './studio/types'
import editions from './lessonTitles.json' with { type: 'json' }

// Match the original wording, not an ordinal: editions can reorder, hide or
// replace lessons. Existing .lens files and local snapshots share this view.
const titles = new Map<string, string>(Object.entries(editions))

export function outlineTitle(text: string) {
  const exact = titles.get(text)
  if (exact) return exact
  // Imported guides can add a disambiguator after a shared heading.
  const at = text.indexOf(' · ')
  const heading = at > 0 && titles.get(text.slice(0, at))
  return heading ? heading + text.slice(at) : text
}

function lessonTitle(article: Article) {
  const title = outlineTitle(article.title)
  if (title !== article.title || !/[？?]$|为什么|怎样|如何|怎么|什么是|能否|是否|吗$/.test(title))
    return title
  // Older third-party lessons have no editorial revision. Use their own
  // indexed concepts rather than stripping punctuation from the question.
  const topics = article.terms.map((term) => term.name).filter((s) => s && !/[？?]/.test(s))
  return topics.slice(0, 2).join('与') || title
}

export function withOutlineTitles(book: Book): Book {
  return {
    ...book,
    decks: book.decks.map((deck) => {
      if (deck.kind !== 'lecture') return deck
      return {
        ...deck,
        guides: deck.guides.map((guide) => {
          const title = outlineTitle(guide.title)
          return title === guide.title ? guide : { ...guide, title }
        }),
        lessons: deck.lessons?.map((article) => {
          const title = lessonTitle(article)
          return title === article.title ? article : { ...article, title }
        }),
      }
    }),
  }
}
