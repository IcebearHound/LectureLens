import type { Book, Deck, Page, Task } from './model'
import { courseAnswer } from './courseAnswers.ts'

type Original = { d: Deck; n: number; label: string; text: string }
type Gap = { n: number; numbers: string[]; question: string }
export type Solution = { originals: Original[]; prepared: string[]; topic?: number; gaps: Gap[] }
const answerName = /(?:参考答案|答案(?:汇总)?|参考解答|习题解答|作业解答|\b(?:answers?|solutions?)\b)/i
const source = (p: Page) => [p.text, p.ocr].filter(Boolean).join('\n').trim()
const heading =
  /(?:^|\n)\s*(?:(?:【|\[)(?:参考答案|答案|参考解答|解答|解|答|解析|answer|solution)(?:】|\])\s*[:：]?|(?:参考答案|答案|参考解答|解答|解|答|解析|answer|solution)\s*(?:[:：]|\n))\s*/i
function writtenAnswer(question: string) {
  const match = heading.exec(question) || /(?:【(?:参考)?答案】|(?:参考)?答案[:：])\s*/.exec(question)
  return match && question.slice(match.index + match[0].length).trim()
}
const keyOf = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
const number = /^(?:第)?(\d+(?:[.-]\d+)+)(?![.\d-])/u

// Only index files explicitly identified as answer keys. An arbitrary number
// in a worked example or the slide footer must not count as an answer.
const indexes = new WeakMap<Book, Map<string, Original[]>>()
function byNumber(book: Book) {
  let index = indexes.get(book)
  if (index) return index
  index = new Map()
  for (const d of book.decks) {
    if (!answerFile(d)) continue
    let current: Original | undefined
    for (const p of d.pages) {
      for (const line of source(p).split('\n')) {
        const m = number.exec(
          line
            .trim()
            .normalize('NFKC')
            .replace(/^【?(?:作业|习题)\s*/, ''),
        )
        if (m) {
          current = { d, n: p.n, label: m[1], text: '' }
          const items = index.get(m[1]) || []
          items.push(current)
          index.set(m[1], items)
        } else if (/^第.+章(?:作业)?(?:答案)?\s*$/.test(line)) current = undefined
        if (current) current.text += line + '\n'
      }
    }
  }
  indexes.set(book, index)
  return index
}

function answerFile(d: Deck) {
  return d.kind !== 'textbook' && (answerName.test(d.title) || answerName.test(d.filename))
}

function numbers(text: string) {
  // In a list of textbook exercises, ignore edition/page numbers before
  // the heading and require whole lines of exercise numbers.
  const body = text.normalize('NFKC').split(/(?:实践习题|习题|(?:practice )?exercises?)\s*:?/i)
  if (body.length === 1) return []
  const ids = body
    .slice(1)
    .flatMap((s) =>
      s
        .split('\n')
        .flatMap((line) =>
          /^[\s•–—,:、-]*\d+\.\d+(?:[\s,、;–—-]+\d+\.\d+)*\s*$/.test(line)
            ? line.match(/\d+\.\d+/g) || []
            : [],
        ),
    )
  return [...new Set(ids)]
}

function excerpt(d: Deck, t: Task, p: Page) {
  const text = source(p)
  const peers = d.tasks.filter((v) => v.n === p.n)
  if (peers.length < 2) return text
  // Older indexes may have split a numbered list using synthetic labels.
  // Do not attribute the last item's answer to the first item.
  if (peers.some((v) => !text.includes(v.label))) return t.title
  const start = text.lastIndexOf(t.label)
  if (start < 0 || peers.some((v) => v !== t && v.label === t.label)) return t.title
  const ends = peers
    .filter((v) => v !== t)
    .map((v) => text.lastIndexOf(v.label))
    .filter((i) => i >= start + t.label.length)
  const end = Math.min(text.length, ...ends)
  const beforeLabel = (i: number) => (i > 0 && /[【\[]/.test(text[i - 1]) ? i - 1 : i)
  return text.slice(beforeLabel(start), end === text.length ? end : beforeLabel(end)).trim()
}

export function solutions(book: Book, d: Deck, t: Task): Solution {
  const result: Solution = { originals: [], prepared: [], gaps: [] }
  const { originals, prepared, gaps } = result
  const direct = typeof t.answer === 'string' && t.answer.trim()
  if (direct) {
    originals.push({ d, n: t.n, label: t.label, text: direct })
    return result
  }
  if (answerFile(d)) {
    originals.push({ d, n: t.n, label: d.title, text: '' })
    return result
  }
  const normal = (name: string) =>
    keyOf(
      name
        .replace(/\.[a-z0-9]+$/i, '')
        .replace(answerName, '')
        .replace(/[-_（）()]/g, ''),
    )
  const sameName = book.decks.filter(
    (a) =>
      a !== d &&
      answerFile(a) &&
      ((normal(a.title) && normal(a.title) === normal(d.title)) ||
        (normal(a.filename) && normal(a.filename) === normal(d.filename))),
  )
  if (sameName.length === 1 && d.kind === 'homework' && d.tasks.length === 1) {
    originals.push({ d: sameName[0], n: 1, label: t.label, text: '' })
    return result
  }
  // A following page headed only "答案" is safe when it immediately
  // follows a single question. Never borrow the next assignment's answer.
  if (
    t.n === t.end &&
    d.tasks.filter((v) => v.n === t.n).length === 1 &&
    !d.tasks.some((v) => v.n === t.n + 1)
  ) {
    const next = d.pages[t.n]
    if (next && heading.exec(source(next))?.index === 0 && !writtenAnswer(source(d.pages[t.n - 1]))) {
      originals.push({ d, n: next.n, label: t.label, text: writtenAnswer(source(next)) || '' })
      return result
    }
  }
  const index = byNumber(book)
  const id = number.exec(keyOf(t.label).replace(/^(?:作业|习题)/, ''))?.[1]
  const pages = d.pages.slice(t.n - 1, t.end)
  for (const p of pages) {
    const question = excerpt(d, t, p)
    const answer = writtenAnswer(question)
    if (answer) {
      originals.push({ d, n: p.n, label: t.label, text: answer })
      continue
    }
    const ids = id ? [id] : numbers(question)
    const missing = ids.filter((label) => {
      const matches = index.get(label)
      if (matches?.length !== 1) return true
      originals.push(matches[0])
      return false
    })
    if (ids.length && !missing.length) continue
    const builtIn = courseAnswer(book, d, t, p)
    if (d.id === '22e968dda59e42b58d93' && builtIn) {
      const n = p.n === 14 ? 15 : 18
      originals.push({ d, n, label: '课件中的解答', text: '' })
    }
    if (typeof builtIn === 'number') result.topic = builtIn
    else if (builtIn) prepared.push(builtIn)
    else gaps.push({ n: p.n, numbers: id ? [] : missing, question })
  }
  return result
}
