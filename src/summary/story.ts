import { mathSpans } from '../markup.ts'
import type { Article } from '../studio/types.ts'

export function sentences(text: string) {
  if (!text || text.includes('\x60\x60\x60')) return []
  const math = mathSpans(text)
  const parts: string[] = []
  let start = 0
  for (const match of text.matchAll(/[。！？?!]+[”」]?|\.(?=\s|$)|\n+/gu)) {
    const i = match.index!
    if (math.some((m) => m.start <= i && m.end > i)) continue
    const segment = text.slice(start, i + match[0].length).trim()
    if (segment.length > 3) parts.push(segment)
    start = i + match[0].length
  }
  const tail = text.slice(start).trim()
  if (tail.length > 3) parts.push(tail)
  return parts
}
export function sentence(text: string, last = false) {
  const parts = sentences(text)
  return (last ? parts.at(-1) : parts[0]) || ''
}

// A line break in an extracted slide can split a single sentence. Do not
// promote "If the pressure is greater than the" to a takeaway. Keep visual
// barriers (empty lines, displays and bullets) and separate headings intact.
const dangling =
  /(?:[,，、：:]|\b(?:a|an|the|and|as|by|for|from|if|in|into|is|are|of|on|or|than|that|their|to|with|which|when|without))$/iu
export function sourceSentence(text: string) {
  const line = sentence(text)
  return dangling.test(line) || /(?:\.\.\.|…)$/.test(line) ? '' : line
}
export function sourceParagraphs(lines: string[]) {
  const paragraphs: string[] = []
  for (const raw of lines) {
    const line = raw.trim()
    const prev = paragraphs.at(-1)
    if (
      prev &&
      /^[a-z]/.test(line) &&
      /[a-zA-Z]/.test(prev) &&
      (dangling.test(prev) || (prev.length >= 34 && !/[.!?;。！？；]$/.test(prev)))
    ) {
      paragraphs[paragraphs.length - 1] = prev + (prev.endsWith('-') ? '' : ' ') + line
    } else paragraphs.push(line)
  }
  return paragraphs
}

// Lexical overlap selects an existing passage, never manufactures an inference.
const fillers =
  /什么|怎么|怎样|如何|为什么|哪些|能不能|可以|一个|两个|几个|是否|所以|就能|因为|如果|给定|然后|已经|接下来|这一步|第一|第二|最后|得到|这里|判断|本章|本节|时候|其中|情况|因此|对于|这个|这些|那个|这样|还是|相同|需要|还有|我们|分析一下|[的地得了和与在是否能吗把从对用到来有]/gu
function tokens(text: string) {
  const result = new Set<string>()
  let plain = '',
    cursor = 0
  for (const { start, end, source } of mathSpans(text)) {
    plain += text.slice(cursor, start) + ' '
    cursor = end
    for (const symbol of source.match(/(?:\\[a-zA-Z]+|[a-zA-Z])(?:_\{?\w\}?)?/g) || []) {
      if (!/^\\(?:frac|left|right|begin|end|text|mathrm|cdot)$/.test(symbol)) result.add('$' + symbol)
    }
  }
  plain += text.slice(cursor)
  for (const match of plain.replace(fillers, ' ').matchAll(/[a-zA-Z][a-zA-Z0-9]{1,}|[\u3400-\u9fff]{2,}/g)) {
    const s = match[0]
    if (/^[a-z]/i.test(s)) {
      if (!/^(?:this|the|an|in|or|not|is|are|how|if|of|with|by|and|on|as|to|for|what)$/i.test(s))
        result.add(s.toLowerCase())
    } else for (let i = 1; i < s.length; i++) result.add(s.slice(i - 1, i + 1))
  }
  return result
}
export function relevance(topic: string) {
  const target = tokens(topic)
  return (text: string) => {
    let score = 0
    for (const t of tokens(text)) if (target.has(t)) score += t[0] === '$' ? 0.5 : 1
    return score
  }
}
export function matchingLine(source: string, topic: string) {
  const match = relevance(topic)
  let line = '',
    top = 0
  for (const part of sentences(source)) {
    if (part.length > 170 || /^(?:点击|看看下|试着|点选|如下图|图中红|如图所示)/.test(part)) continue
    const score = match(part)
    if (score > 0 && score >= top) {
      line = part
      top = score
    }
  }
  return line
}

export function joinStep(a: Article, i: number) {
  const explicit = a.thread?.joins.find((j) => j.step === i + 1)?.text
  if (explicit) return explicit
  const previous = a.steps[i - 1],
    next = a.steps[i]
  if (!previous || !next) return ''
  const first = sentence(next.body)
  const reason = previous.why.length < 9 ? sentence(previous.body, true) + previous.why : previous.why
  const last = sentence(reason, true)
  const topic = next.title + ' ' + next.mark + ' ' + first
  const forward = /接下来|下一步|还得|还需要|代入|怎么|怎样|[？?]$/
  let linked = forward.test(last) ? last : matchingLine(reason, topic)
  // "It", "this comparison", etc. don't make sense on a new screen
  // without their referent. Keep the premises with the consequence.
  if (linked && /^(?:它|这时|这[一两]?个|因此|所以|这样|此时|这意味着|为此|前者|后者)/.test(linked)) {
    if (reason.length <= 108 && sentence(reason) !== linked) linked = reason
    else if (!forward.test(linked)) linked = matchingLine(previous.body, topic)
  }
  if (
    !linked &&
    reason.length <= 112 &&
    reason.length > 10 &&
    (relevance(previous.mark)(topic) > 0 || relevance(previous.body)(next.body) >= 3)
  )
    linked = reason
  if (!linked || linked === first || linked === next.why || linked === next.title || linked.length > 170)
    return ''
  return linked
}

// Reuse the next step's question. Only convert a heading when its grammar
// already names the operation and its operands, never infer a causal link.
export function nextQuestion(a: Article, i: number) {
  const explicit = a.thread?.joins.find((j) => j.step === i + 1)?.text
  if (explicit) return explicit
  const s = a.steps[i]
  if (!s) return ''
  const title = s.title.trim()
  if (/[?？]$/.test(title)) return title
  if (/^(?:为什么|如何|怎样|能不能|能否|哪一|何时|怎么)/.test(title)) return title + '？'
  if (/^[^。，；：？$]{2,32}$/.test(title)) {
    const m = /^(用|利用|根据)(.{2,11}?)(消去|判断|确定|求出|算出|得到|恢复|检查|算|替换)(.{2,15})$/.exec(
      title,
    )
    if (m)
      return m[1] === '根据'
        ? '根据' + m[2] + '，怎么' + m[3] + m[4] + '？'
        : '能不能用' + m[2] + m[3] + m[4] + '？'
    if (
      /^(?:确定|找出|计算|比较|恢复|构造|写出|判断|求出|选择)/.test(title) &&
      !/怎么|怎样|还是|是否|但|能否|如何|为什么/.test(title)
    )
      return '怎么' + title + '？'
  }
  return title
}

export function shortReason(step: Article['steps'][number]) {
  if (step.why.length >= 9) return step.why
  const premise = sentence(step.body, true)
  return (premise.length < 155 ? premise : '') + step.why
}

// Old articles have no goal-to-step map. Prefer concrete operations that
// address the actual opening question over decontextualised exam stems.
export function milestones(a: Article) {
  const topic = a.title + ' ' + a.question
  const headline = relevance(topic)
  const result = relevance(a.takeaway)
  const sorted = a.steps
    .map((s, i) => {
      const action =
        /利用|确定|比较|代回|求解|消去|恢复|更新|计算|检查|判断|改写|求导|验证|选择|写出|组成|转换|得到|找出|构造|预测|合并|区分|检验|推导|比较|能否/.test(
          s.title,
        )
      const score =
        headline(s.title) * 2 +
        result(s.title) +
        Number(action) * 2 +
        Number(/最终|确定|结果|选择/.test(s.title)) * 3 -
        Number(/^先看|^准备|^回顾/.test(s.title)) * 2
      return { step: i + 1, text: s.title, score }
    })
    .sort((a, b) => b.score - a.score || a.step - b.step)
  const selected: typeof sorted = []
  for (const p of sorted) {
    if (selected.length >= Math.min(3, Math.ceil(a.steps.length / 3))) break
    if (!p.score || selected.some((s) => Math.abs(s.step - p.step) < 2)) continue
    selected.push(p)
  }
  return selected.length >= 2 ? selected.sort((a, b) => a.step - b.step) : [{ step: 1, text: a.question }]
}
