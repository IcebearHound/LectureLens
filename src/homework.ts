import type { Book, Deck, Page, Task } from './model'
import rules from './homework-rules.json' with { type: 'json' }

const heading = new RegExp(rules.label, 'i')
const ignore = new RegExp(rules.ignore, 'i')
const directive = new RegExp(rules.directive, 'i')
const skip = new RegExp(rules.skipLine, 'i')
const item = new RegExp(rules.item, 'i')

// Older snapshots and downloaded .lens files have only the original slide
// text. Recover missing tasks without rewriting the file or stored study keys.
function onSlide(page: Page): Task[] {
  const text = (page.text + '\n' + (page.ocr || '')).normalize('NFKC')
  const lines = [
    ...new Set(
      text
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ]
  const hits: { i: number; label: string; first: string }[] = []
  lines.forEach((line, i) => {
    if (ignore.test(line)) return
    const m = heading.exec(line)
    if (m)
      hits.push({ i, label: m[1], first: line.slice(m.index + m[0].length).replace(/^[ 】\]:、.-]+/, '') })
    else if (!hits.length && directive.test(line)) hits.push({ i, label: '课后作业', first: line })
  })
  const tasks: Task[] = []
  hits.forEach(({ i, label, first }, j) => {
    const parts = first === lines[i] ? [first] : [first, ...lines.slice(i + 1, hits[j + 1]?.i)]
    let body = parts.filter((s) => s && !skip.test(s))
    if (!body.length && i && /[?？]/.test(lines[i - 1])) body = lines.slice(Math.max(0, i - 2), i)
    if (!body.length && hits.length > 1) return
    const starts = body.flatMap((part, k) => (item.test(part) ? [k] : []))
    if (starts.length < 2 || starts[0] !== 0) starts.splice(0, starts.length, 0)
    starts.forEach((start, k) => {
      const name = k === 0 ? label : label + ' · ' + (k + 1)
      if (tasks.some((t) => t.label === name)) return
      let title = body
        .slice(start, starts[k + 1])
        .join(' ')
        .replace(/(?<=[一-龥]) +(?=[一-龥])/g, '')
      if (starts.length > 1) title = title.replace(item, '')
      tasks.push({
        n: page.n,
        end: page.n,
        kind: 'homework',
        label: name,
        title: title.slice(0, 180) || label,
        lessons: [],
      })
    })
  })
  return tasks
}

function recover(d: Deck): Deck {
  if (d.kind === 'homework' && !d.tasks.length) {
    return {
      ...d,
      tasks: [{ n: 1, end: d.count, kind: 'homework', label: d.title, title: d.title, lessons: [] }],
    }
  }
  if (d.kind !== 'lecture' || d.homeworkIndex === 1 || d.sourceCode) return d
  const existing = new Map(d.tasks.map((t) => [t.n, t]))
  const tasks = [...d.tasks]
  for (const page of d.pages) {
    if (page.outline) continue
    const old = existing.get(page.n)
    if (old && (old.kind !== 'homework' || old.label !== page.title || old.lessons.length)) continue
    const extra = onSlide(page)
    if (old && extra.length) {
      const first = extra.shift()!
      tasks[tasks.indexOf(old)] = { ...old, title: first.title }
    }
    for (const task of extra) {
      if (!old || !tasks.some((t) => t.n === task.n && t.label === task.label)) tasks.push(task)
    }
  }
  return { ...d, tasks: tasks.sort((a, b) => a.n - b.n) }
}

// A teacher may put a worked example between two numbered questions.
// Require a declared count, the next number and a question on the actual
// slide; never treat arbitrary following slides as part of an assignment.
function continuations(d: Deck): Deck {
  if (d.kind !== 'lecture') return d
  const tasks = [...d.tasks]
  for (const task of d.tasks) {
    if (task.kind !== 'homework' || !/^\(1\)/.test(task.title)) continue
    const count = /([二两三四五六七八九2-9])[个道](?:思考题|习题|练习题)/.exec(task.label)?.[1]
    if (!count) continue
    const limit = Number(count) || '一二三四五六七八九'.indexOf(count.replace('两', '二')) + 1
    let next = 2
    for (const p of d.pages.slice(task.n, task.n + 2 * limit)) {
      if (p.outline || tasks.some((t) => t.n === p.n)) break
      const lines = (p.text + '\n' + (p.ocr || '')).normalize('NFKC').split('\n')
      const question = lines
        .map((line) => line.trim())
        .find((line) => line.startsWith('(' + next + ')') && line.includes('?'))
      if (!question) continue
      tasks.push({
        n: p.n,
        end: p.n,
        kind: 'homework',
        label: task.label + ' · ' + next,
        title: question.slice(0, 180),
        lessons: [],
      })
      if (++next > limit) break
    }
  }
  return tasks.length === d.tasks.length ? d : { ...d, tasks: tasks.sort((a, b) => a.n - b.n) }
}

export function withHomework(book: Book): Book {
  return { ...book, decks: book.decks.map((d) => continuations(recover(d))) }
}
