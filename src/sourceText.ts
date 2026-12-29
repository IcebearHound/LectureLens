import type { Region } from './model'
import type { GlyphLine } from './formulaDetection'

export type TextLayer = GlyphLine[]
export type Point = [number, number]
export const limit = (n: number) => Math.round(Math.min(10000, Math.max(0, n)))

// Treat package contents as data only. A coordinate belongs to a Unicode
// code point, not a UTF-16 unit (in particular for mathematical symbols).
export function readableLayer(data: TextLayer) {
  if (!Array.isArray(data)) throw Error('无法读取原页文字。')
  return data.filter(
    (row) =>
      Array.isArray(row) &&
      typeof row[0] === 'string' &&
      Array.isArray(row[1]) &&
      row[1].every((box) => Array.isArray(box) && box.length === 4 && box.every(Number.isFinite)),
  )
}

function span(a: number, b: number): [number, number] {
  const middle = (a + b) / 2
  return [limit(Math.min(a, b, middle - 60)), limit(Math.max(a, b, middle + 60))]
}

// A horizontal text sweep is intentional. Snap it to the glyphs it crosses,
// without changing the rectangle of a normal diagonal drag.
export function dragBox([x, y]: Point, [r, b]: Point, layer: TextLayer): Region {
  const [left, right] = span(x, r)
  const [top, bottom] = span(y, b)
  const middle = (top + bottom) / 2
  let nearest: Region | undefined
  let distance = Infinity
  for (const [, boxes] of layer) {
    for (const box of boxes) {
      const [l, t, w, h] = box
      if (w < left || l > right || middle < t || middle > h || bottom - top >= h - t) continue
      const delta = Math.abs((t + h) / 2 - middle)
      if (delta < distance) {
        nearest = box
        distance = delta
      }
    }
  }
  return nearest ? [left, limit(nearest[1]), right, limit(nearest[3])] : [left, top, right, bottom]
}

// Office can paint the same text twice for emphasis. Keep distinct occurrences.
const rowKey = (x: number, y: number, line: string) =>
  [Math.round(x / 10), Math.round(y / 10), line].join(':')

export function readBox(layer: TextLayer, [l, t, r, b]: Region) {
  const rows: string[] = [],
    highlights: Region[] = []
  const seen = new Set<string>()
  for (const [text, boxes] of layer) {
    let index = 0,
      line = ''
    let area: Region | undefined
    for (const char of text) {
      const rect = boxes[index++]
      if (!rect) break
      const [x, y, right, bottom] = rect
      const cx = (x + right) / 2,
        cy = (y + bottom) / 2
      if (cx < l || cx >= r || cy < t || cy >= b || /[\ufffc\ufffd]/.test(char)) continue
      line += char
      if (!area) area = [...rect]
      else {
        area[0] = Math.min(area[0], x)
        area[1] = Math.min(area[1], y)
        area[2] = Math.max(area[2], right)
        area[3] = Math.max(area[3], bottom)
      }
    }
    line = line.trim()
    if (!line || !area) continue
    const key = rowKey(area[0], area[1], line)
    if (seen.has(key)) continue
    seen.add(key)
    highlights.push([limit(area[0]), limit(area[1]), limit(area[2]), limit(area[3])])
    rows.push(line)
  }
  return { text: rows.join('\n'), highlights }
}

function bounds(boxes: Region[]): Region {
  const result: Region = [10000, 10000, 0, 0]
  for (const [x, y, r, b] of boxes) {
    result[0] = Math.min(result[0], x)
    result[1] = Math.min(result[1], y)
    result[2] = Math.max(result[2], r)
    result[3] = Math.max(result[3], b)
  }
  return result.map(limit) as Region
}

// PDF extraction can put the footer first and append OCR after native text.
// Index the visible rows once, in page order, without changing the formula layer.
export function textRows(layer: TextLayer) {
  const seen = new Set<string>()
  return layer
    .flatMap((line) => {
      if (!line[1].length) return []
      const [l, t, r, b] = bounds(line[1])
      const key = rowKey(l, t, line[0])
      if (seen.has(key)) return []
      seen.add(key)
      return [{ line, l, t, r, b, y: (t + b) / 2 }]
    })
    .sort((a, b) => a.y - b.y || a.l - b.l)
}

function nearest(rows: ReturnType<typeof textRows>, [x, y]: Point, requireHit: boolean) {
  let index = -1,
    best = Infinity
  rows.forEach((row, i) => {
    const outside = Math.max(0, row.l - x, x - row.r)
    if (
      requireHit &&
      (outside ||
        y < row.t ||
        y > row.b ||
        !row.line[1].some(([l, t, r, b]) => l <= x && x <= r && t <= y && y <= b))
    )
      return
    const distance = Math.abs(y - row.y) + outside * 0.025
    if (distance < best) {
      best = distance
      index = i
    }
  })
  return index
}

// A bare right-click selects the visible line, not an arbitrary rectangle
// containing fragments of the lines above and below it.
export function textAt(rows: ReturnType<typeof textRows>, at: Point) {
  const row = rows[nearest(rows, at, true)]
  if (!row) return
  const part = readBox([row.line], [0, 0, 10000, 10000])
  if (part.text) return { box: part.highlights[0], ...part }
}

// Start on a glyph to select in reading order. Starting in blank space, or
// choosing the explicit box tool, leaves the two-dimensional crop intact.
export function textSweep(rows: ReturnType<typeof textRows>, start: Point, end: Point) {
  const a = nearest(rows, start, true)
  if (a < 0) return
  const b = nearest(rows, end, false)
  const forward = a < b || (a === b && start[0] <= end[0])
  const [first, last, left, right] = forward ? [a, b, start[0], end[0]] : [b, a, end[0], start[0]]
  const parts: string[] = []
  const highlights: Region[] = []
  for (let i = first; i <= last; i++) {
    const { text, highlights: rects } = readBox(
      [rows[i].line],
      [i === first ? left : 0, 0, i === last ? right : 10000, 10000],
    )
    if (!text) continue
    parts.push(text)
    highlights.push(...rects)
  }
  if (!highlights.length) return
  return { box: bounds(highlights), text: parts.join('\n'), highlights }
}
