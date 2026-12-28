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
    // Office sometimes paints highlights as a second copy in the same spot.
    // Preserve repeated lines at different locations.
    const key = [Math.round(area[0] / 10), Math.round(area[1] / 10), line].join(':')
    if (seen.has(key)) continue
    seen.add(key)
    highlights.push([limit(area[0]), limit(area[1]), limit(area[2]), limit(area[3])])
    rows.push(line)
  }
  return { text: rows.join('\n'), highlights }
}
