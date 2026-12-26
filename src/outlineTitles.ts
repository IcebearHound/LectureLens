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

// Keep literal question marks in formulas, source snippets and quoted text.
const literal =
  /~~~[\s\S]*?~~~|\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\n]*\x60|\$\$[\s\S]*?\$\$|\$[^$\n]*\$|“[^”]*”|「[^」]*」|"[^"\n]*"|https?:\/\/\S+/gu
function asks(text: string) {
  return /(?<!\s)？|[一-龥]\?|\S\?$|^(?:难道|为什么|怎么才能|能不能|你猜|先猜猜|试问|不妨问)|[吗呢][。！]?$/.test(
    text.replace(literal, '…').trim(),
  )
}

// For an older course without an exact revision, reuse its own explanation
// and keep the original prompts available for practice. Never invent answers.
function readingLesson(article: Article): Article {
  const title = lessonTitle(article)
  if (!article.steps?.length) return title === article.title ? article : { ...article, title }
  const prompts = new Set<string>()
  function revise(text: string, ...alternatives: (string | undefined)[]) {
    const edited = prose.get(text)
    if (edited) return edited
    if (!asks(text)) return text
    // Move a standalone lead-in only when it has a complete answer. An
    // embedded premise, equation or code block must stay with its derivation.
    const pair =
      /^(为什么|怎么|怎样|如何|能不能|难道|先猜猜|试问)([^。！？\n$\x60]*？)\s*([^？\n]{6,}[。！])$/u.exec(
        text,
      )
    if (pair && !asks(pair[3])) {
      prompts.add(pair[1] + pair[2])
      return pair[3]
    }
    const replacement = alternatives.find((s) => s && !asks(s))
    if (!replacement) return text
    prompts.add(text)
    return replacement
  }
  const { thread, figure } = article
  const steps = article.steps.map((s) => ({
    ...s,
    title: revise(s.title, s.mark),
    mark: revise(s.mark, s.title),
    body: revise(s.body),
    why: revise(s.why),
  }))
  const caption = <T extends { title: string; step?: number }>(item: T) => ({
    ...item,
    title: revise(item.title, item.step ? steps[item.step - 1]?.title : title),
  })
  const cue = (step: number, text: string) => revise(text, steps[step - 2]?.why, steps[step - 1]?.mark)
  const takeaway = revise(article.takeaway)
  const gist = thread ? revise(thread.gist, takeaway) : undefined
  return {
    ...article,
    title,
    question: revise(article.question, gist, takeaway, article.bridge, steps[0].body),
    bridge: revise(article.bridge),
    takeaway,
    trap: revise(article.trap),
    figure: { ...figure, caption: revise(figure.caption) },
    steps,
    thread: thread && {
      ...thread,
      gist: gist ?? thread.gist,
      goals: thread.goals.map((g) => ({ ...g, text: revise(g.text, steps[g.step - 1]?.title) })),
      joins: thread.joins.map((j) => ({ ...j, text: cue(j.step, j.text) })),
    },
    screens: article.screens?.map((s) => ({ ...s, cue: cue(s.step, s.cue) })),
    boards: article.boards?.map(caption),
    plots: article.plots?.map(caption),
    tables: article.tables?.map(caption),
    labs: article.labs?.map(caption),
    experiments: article.experiments?.map(caption),
    hotspots: article.hotspots?.map(caption),
    reviewPrompts: [...prompts],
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
