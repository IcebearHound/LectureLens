import type { Book } from './model'
import type { Article } from './studio/types'
import editions from './lessonTitles.json' with { type: 'json' }
import proseEditions from './lessonProse.json' with { type: 'json' }

// Match the original wording, not an ordinal: editions can reorder, hide or
// replace lessons. Existing .lens files and local snapshots share this view.
const titles = new Map<string, string>(Object.entries(editions))
const prose = new Map<string, string>(Object.entries(proseEditions))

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

// Editorial changes apply to the reading copy only. Leave quotations,
// exercises, code, and any independently revised wording intact.
function readingLesson(article: Article): Article {
  const title = lessonTitle(article)
  const opening = prose.get(article.question)
  if (!opening) return title === article.title ? article : { ...article, title }
  const revise = (text: string) => prose.get(text) ?? text
  const caption = <T extends { title: string }>(item: T) => ({ ...item, title: revise(item.title) })
  const { thread, figure } = article
  return {
    ...article,
    title,
    question: opening,
    bridge: revise(article.bridge),
    takeaway: revise(article.takeaway),
    trap: revise(article.trap),
    figure: { ...figure, caption: revise(figure.caption) },
    steps: article.steps.map((s) => ({
      ...s,
      mark: revise(s.mark),
      body: revise(s.body),
      why: revise(s.why),
    })),
    thread: thread && {
      ...thread,
      gist: revise(thread.gist),
      joins: thread.joins.map((j) => ({ ...j, text: revise(j.text) })),
    },
    boards: article.boards?.map(caption),
    plots: article.plots?.map(caption),
    tables: article.tables?.map(caption),
  }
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
        lessons: deck.lessons?.map(readingLesson),
      }
    }),
  }
}
