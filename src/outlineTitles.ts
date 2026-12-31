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
  // An intentional question and its explanation belong together. Only
  // replace unedited prompts in labels or generic navigation copy.
  const revise = (text: string) => prose.get(text) ?? text
  function heading(text: string, ...alternatives: (string | undefined)[]) {
    if (prose.has(text) || !asks(text)) return revise(text)
    const replacement = alternatives.find((s) => s && !asks(s))
    if (!replacement) return text
    prompts.add(text)
    return replacement
  }
  const { thread, figure } = article
  const steps = article.steps.map((s) => ({
    ...s,
    title: heading(s.title, s.mark),
    mark: heading(s.mark, s.title),
    body: revise(s.body),
    why: revise(s.why),
  }))
  const caption = <T extends { title: string; step?: number }>(item: T) => ({
    ...item,
    title: heading(item.title, item.step ? steps[item.step - 1]?.title : title),
  })
  const cue = (step: number, text: string) =>
    /^(?:接下来|下一步|然后)(?:该|要)?(?:怎么办|怎么做|怎么计算|做什么|呢)[？?]$/.test(text)
      ? heading(text, steps[step - 2]?.why, steps[step - 1]?.mark)
      : revise(text)
  const takeaway = revise(article.takeaway)
  const repeatedOpening = thread && /[？?]$/.test(article.question) && /[？?]$/.test(thread.gist)
  const gist = thread && (repeatedOpening ? heading(thread.gist, takeaway) : revise(thread.gist))
  return {
    ...article,
    title,
    question: repeatedOpening
      ? heading(article.question, gist, takeaway, article.bridge, steps[0].body)
      : revise(article.question),
    bridge: revise(article.bridge),
    takeaway,
    trap: revise(article.trap),
    figure: { ...figure, caption: revise(figure.caption) },
    steps,
    thread: thread && {
      ...thread,
      gist: gist ?? thread.gist,
      goals: thread.goals.map((g) => ({ ...g, text: heading(g.text, steps[g.step - 1]?.title) })),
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

// Apply the course corrections to older .lens files and local snapshots.
const omittedSections = new Map([
  ['compiler-02', ['2.4 文法的等价变换']],
  ['compiler-03', ['3.3 正规文法', '3.4 单词的识别']],
  ['compiler-04', ['4.2 算符优先分析法']],
])
const omitted = '（不讲）'

export function sectionIdentity(deck: string, section: string) {
  // Only §4.2 already had the suffix when personal outline marks were introduced.
  if (deck === 'compiler-04') return section
  return omittedSections.get(deck)?.find((name) => name + omitted === section) ?? section
}

export function withOutlineTitles(book: Book): Book {
  return {
    ...book,
    decks: book.decks.map((deck) => {
      if (deck.kind !== 'lecture') return deck
      const corrections = book.id === 'compiler' ? omittedSections.get(deck.id) : undefined
      return {
        ...deck,
        guides: deck.guides.map((guide) => {
          const title = outlineTitle(guide.title)
          const section = corrections?.includes(guide.section) ? guide.section + omitted : guide.section
          return title === guide.title && section === guide.section ? guide : { ...guide, title, section }
        }),
        lessons: deck.lessons?.map(readingLesson),
      }
    }),
  }
}
