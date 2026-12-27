// Geometry is stored in ten-thousandths of the slide, never in viewport pixels.
export const inkKey = (deck: string, page: number) => 'ink:' + deck + ':' + page
export const inkLabels = {
  pen: '画笔',
  highlight: '荧光笔',
  box: '方框',
  comment: '评论',
  definition: '释义',
}
export const palette = ['#dc354d', '#2563eb', '#009577', '#ffca16']
type Base = { id: string; points: number[]; color: number }
export type Pin = Base & { kind: 'comment' | 'definition'; quote: string; body: string }
export type Stroke = Base & { kind: 'pen' | 'highlight' | 'box' }
export type Ink = Pin | Stroke

// Imported records may come from another reader. Project only the fields we
// render and sync; in particular never accept arbitrary SVG or CSS values.
export function slideInk(value: unknown): Ink[] {
  if (!Array.isArray(value)) return []
  const marks: Ink[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const { id, kind, color, points, quote, body } = item
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9-]{1,64}$/.test(id) ||
      seen.has(id) ||
      !Number.isInteger(color) ||
      !palette[color] ||
      !Array.isArray(points) ||
      !points.length ||
      points.length % 2 ||
      points.length > 8192 ||
      !points.every((v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10000)
    )
      continue
    if (
      (kind === 'comment' || kind === 'definition') &&
      points.length === 2 &&
      typeof quote === 'string' &&
      typeof body === 'string'
    ) {
      marks.push({ id, kind, color, points, quote, body })
    } else if (kind === 'pen' || ((kind === 'highlight' || kind === 'box') && points.length === 4)) {
      marks.push({ id, kind, color, points })
    } else continue
    seen.add(id)
  }
  return marks
}
