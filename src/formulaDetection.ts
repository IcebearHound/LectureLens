import type { Region } from './model'

export type GlyphLine = [string, Region[]]
export type FormulaRegion = { source: string; box: Region }
type Run = { text: string; x: number; y: number; width: number; height: number }
type Fragment = { start: number; end: number; source: string }

// PDF.js may split a single equation into different fonts, including a lower
// baseline for every subscript. Never join across columns or separate rows.
export function textLines(runs: Run[], width: number, height: number): GlyphLine[] {
  const lines: GlyphLine[] = []
  let last: Run | undefined
  for (const run of runs) {
    const { text, x, y, width: w, height: h } = run
    const size = Math.max(h, last?.height || 0)
    if (
      !last ||
      Math.abs(y - last.y) > size * 0.55 ||
      x < last.x + last.width - 0.5 * size ||
      x > last.x + last.width + size * 1.5
    ) {
      lines.push(['', []])
    }
    const line = lines.at(-1)!
    const chars = [...text]
    const dx = w / chars.length
    line[0] += text
    chars.forEach((_, i) =>
      line[1].push([
        ((x + i * dx) * 10000) / width,
        ((y - 0.85 * h) * 10000) / height,
        ((x + (i + 1) * dx) * 10000) / width,
        ((y + 0.22 * h) * 10000) / height,
      ]),
    )
    last = run
  }
  return lines
}

export function normalizeScripts(s: string) {
  return s
    .replace(/Vₙ(\s*[,，]\s*)Vₜ/g, 'V_N$1V_T')
    .replace(/[₀-₉ₐₑₒₓₕₖₗₘₙₚₛₜᵢⱼ]+/gu, (sub) => '_' + sub.normalize('NFKC'))
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿⁱ]+/gu, (sup) => '^' + sup.normalize('NFKC'))
    .normalize('NFKC')
}

// Keep ordinary words, prices, source code and identifiers out of the math
// layer. Angle-bracketed grammar symbols are allowed within an expression.
const expression =
  /(?:[<〈]\s*[\p{Script=Han}]{1,12}\s*[>〉]|[A-Za-z0-9Α-Ωα-ω𝑎-𝑧𝐴-𝑍₀-₉ₙₜᵢⱼ⁰¹²³⁴⁵⁶⁷⁸⁹ⁿⁱ_′'()[\]{}=＋+×÷−*/^∑∏∈∉∩∪⊆∅∞→⇒⇔↦≤≥≠∣|·…,.\-]|[ \t])+/gu
const relation = /[=→⇒⇔↦≤≥≠∈∉⊆]/
export function plainFormulas(text: string): Fragment[] {
  const out: Fragment[] = []
  for (const match of text.matchAll(expression)) {
    let raw = match[0].trim().replace(/^[,.]+|[,.]+$/g, '')
    if (raw.length < 2 || raw.length > 320) continue
    if (
      raw.startsWith('(') &&
      raw.endsWith(')') &&
      relation.test(raw.slice(1, -1)) &&
      !raw.slice(1, -1).includes(')')
    )
      raw = raw.slice(1, -1)
    const normalized = normalizeScripts(raw)
    const tight = normalized.replace(/\s/g, '')
    if (!/[A-Za-zΑ-Ωα-ω]/.test(tight) && !/[<〈].+[>〉]→/.test(tight)) continue
    if (
      /[A-Za-z]{4,}/.test(normalized.replace(/\b(?:sin|cos|tan|log|lim|exp|sqrt|FIRST|FOLLOW)\b/g, '')) ||
      /(?:==|=>|:=|\/\/|->)/.test(tight)
    )
      continue
    if (!(
      relation.test(tight.slice(1, -1)) ||
      /[A-Za-zΑ-Ωα-ω][_^][A-Za-zΑ-Ωα-ω0-9{]/.test(tight) ||
      /^[A-Za-zΑ-Ωα-ω]\([A-Za-zΑ-Ωα-ω0-9_+,.-]+\)$/.test(tight) ||
      /[a-zΑ-Ωα-ω][+×÷*/][a-zΑ-Ωα-ω]/.test(tight)
    ))
      continue
    const start = match.index + match[0].indexOf(raw)
    out.push({ start, end: start + raw.length, source: raw })
  }
  return out
}

// Office has the original scripts, grouping and alternation bars. PDF text can
// lose those marks, so index only the shared ink and retain the Office spelling.
const anchor = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\s_^{}()[\],|∣]/gu, '')
    .replace(/⋯/g, '...')
const clamp = (n: number) => Math.round(Math.min(10000, Math.max(0, n)))
export function formulaRegions(lines: GlyphLine[], formulas: string[] = []): FormulaRegion[] {
  const result: FormulaRegion[] = []
  const native = formulas
    .filter((s) => typeof s === 'string' && s.length <= 512)
    .flatMap((s) => s.split(/[;；\n]/))
    .map((s) => s.trim().replace(/[,，]$/, ''))
    .map((source) => ({ source, key: anchor(source) }))
    .filter((f) => f.key.length >= 2)
    .sort((a, b) => b.key.length - a.key.length)
  for (const [line, boxes] of lines) {
    if (result.length >= 250) break
    if (line.length > 4096) continue
    const chars = [...line]
    if (chars.length !== boxes.length) continue
    const used = new Set<number>()
    const add = (start: number, end: number, source: string) => {
      if (end <= start || start < 0 || end > boxes.length) return
      for (let i = start; i < end; i++) if (used.has(i)) return
      const coords = boxes.slice(start, end)
      const box: Region = [
        clamp(Math.min(...coords.map((r) => r[0]))),
        clamp(Math.min(...coords.map((r) => r[1]))),
        clamp(Math.max(...coords.map((r) => r[2]))),
        clamp(Math.max(...coords.map((r) => r[3]))),
      ]
      if (box[2] <= box[0] || box[3] <= box[1]) return
      result.push({ source, box })
      for (let i = start; i < end; i++) used.add(i)
    }
    let key = ''
    const offsets: number[] = []
    chars.forEach((c, i) => {
      const token = anchor(c)
      key += token
      for (let k = 0; k < token.length; k++) offsets.push(i)
    })
    for (const f of native) {
      for (let idx = key.indexOf(f.key); idx !== -1; idx = key.indexOf(f.key, idx + f.key.length)) {
        let start = offsets[idx],
          end = offsets[idx + f.key.length - 1] + 1
        while (start && /[({\[]/.test(chars[start - 1]) && f.source.startsWith(chars[start - 1])) start--
        while (end < chars.length && /[)}\]]/.test(chars[end]) && f.source.endsWith(chars[end])) end++
        if (end - start > f.source.length * 3 + 6) continue
        add(start, end, f.source)
      }
    }
    // A repeated reference such as “确定 G₁ 对应的语言” has no equals sign.
    // Only mark a lowered index when its base and index occur in an equation.
    for(let i=1;i<chars.length;i++){
      if(used.has(i)||!/^\d$/.test(chars[i])||!/^[A-Za-zΑ-Ωα-ω]$/.test(anchor(chars[i-1]))) continue
      const curr=boxes[i], prev=boxes[i-1]
      if(curr[1]<=prev[1] || curr[3]<=prev[3] || curr[3]-curr[1]>=.88*(prev[3]-prev[1])) continue
      const base=anchor(chars[i-1])
      if(native.some(f=>f.key.includes(base+chars[i])))add(i-1,i+1,base+'_'+chars[i])
    }
    for (const fragment of plainFormulas(line)) {
      const start = [...line.slice(0, fragment.start)].length
      const end = start + [...fragment.source].length
      // Restore simple raised and lowered characters on plain PDF equations.
      let source = ''
      for (let i = start; i < end; i++) {
        const curr = boxes[i],
          prev = boxes[i - 1]
        if (i > start && /[\p{L}\d]/u.test(chars[i]) && curr[3] - curr[1] < 0.88 * (prev[3] - prev[1])) {
          if (curr[1] > prev[1] && curr[3] > prev[3]) source += '_'
          if (curr[1] < prev[1] && curr[3] < prev[3]) source += '^'
        }
        source += chars[i]
      }
      add(start, end, normalizeScripts(source))
    }
  }
  return result
}
