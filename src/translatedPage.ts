import type { TextLayer } from './sourceText'
import type { Region, Hit } from './model'
import glossary from './mlTerms.json' with { type: 'json' }

// Source mask and fitted text in the same 0..10000 coordinate system as ink.
export type TranslationPage = [
  x: number,
  y: number,
  width: number,
  height: number,
  left: number,
  length: number,
  text: string,
  color: string,
  background: string,
][]

function coverage(translation: TranslationPage, x: number, y: number) {
  return translation.find(([l, t, w, h]) => l <= x && x <= l + w && t <= y && y <= t + h)
}

const unit = (ch: string) => (ch.codePointAt(0)! < 128 ? 0.55 : 1)
const widthOf = (s: string) => Array.from(s, unit).reduce((a, b) => a + b, 0)

// Keep lookup keys in the original language. Omit a stale underline if the
// corresponding phrase moved across a line break or has no direct match.
export function translatedHits(hits: Hit[], translation: TranslationPage): Hit[] {
  const words: Record<string, string> = glossary
  const result: Hit[] = []
  for (const hit of hits) {
    const [name, x, y, w, h, light] = hit
    const row = coverage(translation, x + w / 2, y + h / 2)
    if (!row) {
      result.push(hit)
      continue
    }
    const [, top, , height, left, length, text] = row
    const word = Object.hasOwn(words, name) && text.includes(words[name]) ? words[name] : name
    const start = text.indexOf(word)
    if (start < 0 || !word) continue
    const scale = length / widthOf(text)
    const l = Math.round(left + widthOf(text.slice(0, start)) * scale)
    if (!result.some(([key, x, y]) => name === key && x === l && y === top))
      result.push([name, l, top, Math.round(widthOf(word) * scale), height, light])
  }
  return result
}

export function translatedLines(lines: TextLayer, translation: TranslationPage): TextLayer {
  const result: TextLayer = []
  // Retain uncovered glyphs, including inline math between translated phrases.
  for (const [source, boxes] of lines) {
    let text = ''
    let keep: Region[] = []
    const flush = () => {
      if (text.trim()) result.push([text, keep])
      text = ''
      keep = []
    }
    let i = 0
    for (const char of source) {
      const box = boxes[i++]
      if (!box) break
      const x = (box[0] + box[2]) / 2
      const y = (box[1] + box[3]) / 2
      if (coverage(translation, x, y)) flush()
      else {
        text += char
        keep.push(box)
      }
    }
    flush()
  }
  for (const [, top, , height, left, length, text] of translation) {
    if (!text) continue
    const units = Array.from(text, unit)
    const scale = length / units.reduce((a, b) => a + b, 0)
    let x = left
    result.push([
      text,
      units.map((unit) => {
        const l = x
        x += unit * scale
        return [Math.round(l), top, Math.round(x), top + height]
      }),
    ])
  }
  return result.sort(([, [a]], [, [b]]) => a[1] - b[1] || a[0] - b[0])
}
