import MarkdownIt, { type Token } from 'markdown-it'

// Parse math before emphasis, link syntax and backslash escapes. Never turn the
// renderer's HTML into DOM: only the tokens allowed in Prose.tsx can render.
const md = MarkdownIt({ html: false, linkify: false, breaks: true, maxNesting: 30 })
const envStart = /^\\begin\{(align(?:ed)?\*?|gather(?:ed)?\*?|equation\*?|[pbBvV]?matrix|cases|split|array)\}/
const dollar = /\$\$|\\{1,2}(?:\[|\()|\\begin\{|\$/g
export type MathSpan = { start: number; end: number; display: boolean; source: string }

function mathAt(text: string, start: number): MathSpan | undefined {
  const pair = text.slice(start, start + 2)
  let open = pair,
    close = pair,
    display = false,
    whole = false
  if (pair === '\\\\' && ['[', '('].includes(text[start + 2])) {
    open = pair + text[start + 2]
    display = text[start + 2] === '['
    close = pair + (display ? ']' : ')')
  } else if (pair === '\\[') {
    close = '\\]'
    display = true
  } else if (pair === '\\(') close = '\\)'
  else if (pair === '$$') display = true
  else if (pair[0] === '$') {
    open = close = '$'
  } else if (pair === '\\b') {
    const env = envStart.exec(text.slice(start, start + 30))
    if (!env) return
    open = env[0]
    close = '\\end{' + env[1] + '}'
    display = whole = true
  } else return
  const at = start + open.length
  let stop = text.indexOf(close, at)
  while (stop !== -1 && text[stop - 1] === '\\' && text[stop - 2] !== '\\')
    stop = text.indexOf(close, stop + close.length)
  if (stop <= at) return
  const end = stop + close.length
  const src = whole ? text.slice(start, end) : text.slice(at, stop)
  if (!src.trim()) return
  if (open === '$') {
    // Prices, shell variables and parser actions such as $1=x, $2=y are not TeX.
    if (
      /[\r\n]/.test(src) ||
      /\d/.test(text[end] || '') ||
      /^\s*\d+(?:[.,]\d+)?\s*(?:元|美元|[,，、;；]|[一-鿿]|\s+[a-z]{2,})/i.test(src) ||
      /^\d+\s*=[^\\]*[，,;；]\s*$/.test(src) ||
      (/\s/.test(src[0]) && /\s/.test(src.at(-1)!) && /[一-龥]{2,}/.test(src))
    )
      return
  }
  return { start, end, display, source: src.trim() }
}

// Also used to frame equations on the interactive board without breaking TeX.
export function mathSpans(text: string): MathSpan[] {
  const spans: MathSpan[] = []
  for (const m of text.matchAll(dollar)) {
    const i = m.index!
    if (i < (spans.at(-1)?.end || 0) || (text[i - 1] === '\\' && text[i - 2] !== '\\')) continue
    const hit = mathAt(text, i)
    if (hit) spans.push(hit)
  }
  return spans
}

md.inline.ruler.before('escape', 'formula', (state, silent) => {
  const hit = mathAt(state.src, state.pos)
  if (!hit || hit.end > state.posMax) return false
  if (!silent) state.push(hit.display ? 'math_block' : 'math_inline', 'math', 0).content = hit.source
  state.pos = hit.end
  return true
})

// GFM tables split on pipes before the inline parser sees them. Escape just
// the pipes inside math, leaving column separators and the source untouched.
function protectTable(text: string) {
  if (!text.includes('|')) return text
  let fenced = '',
    table = false
  const rows = text.split('\n')
  const delimiter = (s: string) =>
    s.includes('|') && /^ {0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(s)
  return rows
    .map((line, i) => {
      const fence = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1]
      if (fence) {
        table = false
        fenced = fenced ? (fence.startsWith(fenced) ? '' : fenced) : fence
        return line
      }
      if (fenced || !line.includes('|')) {
        table = false
        return line
      }
      if (!table && !delimiter(rows[i + 1] || '')) return line
      table = true
      const spans = mathSpans(line)
      let out = '',
        pos = 0
      for (const { start, end } of spans) {
        out += line.slice(pos, start) + line.slice(start, end).replaceAll('|', '\\|')
        pos = end
      }
      return out + line.slice(pos)
    })
    .join('\n')
}

const blockPattern =
  /^(?: {0,3}(?:#{1,6}\s+|>{1,3}\s|(?:[-+*]|\d+[.)])\s+|\x60{3}|~{3}|---+$|\*\*\*+$|\|.*\|)|\s*:?-+:?\s*\|)|\n[ \t]*\n/m
const inlinePattern =
  /[$\x60]|\\(?:\[|\(|begin\{)|\*{2}|__|~~|\]\(|(?:^|[\s，。？！：、（(])(?:\*[^*\n]+\*|_[^_\n]+_)(?![\w*])|<https?:/i
export function parseMarkup(input: string, blocks = true): Token[] | null {
  // Ordinary grammar expressions (a|b)*abb, i*(i+i*i)*i and end markers
  // shouldn't have their punctuation removed by Markdown.
  const block = blocks && blockPattern.test(input)
  if (!block && !inlinePattern.test(input)) return null
  return block ? md.parse(protectTable(input), {}) : md.parseInline(input, {})[0]?.children || []
}
