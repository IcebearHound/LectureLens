import type { MathBlock, MathBox, MathRun } from './model'

export function isBox(box: MathBox) {
  return (
    Array.isArray(box) &&
    box.length === 5 &&
    box.every(Number.isFinite) &&
    box[0] >= 0 &&
    box[1] >= 0 &&
    box[2] > box[0] &&
    box[3] > box[1] &&
    box[2] <= 10000 &&
    box[3] <= 10000 &&
    box[4] > 0
  )
}

export function regions<T>(items: T[], ranges?: MathBlock[]) {
  const result: { parts: T[]; box?: MathBox | null }[] = []
  let cursor = 0
  if (Array.isArray(ranges))
    for (const range of ranges) {
      if (!Array.isArray(range)) continue
      const [from, to, box] = range
      if (
        !Number.isInteger(from) ||
        !Number.isInteger(to) ||
        from < cursor ||
        to <= from ||
        to > items.length ||
        (box !== null && !isBox(box))
      )
        continue
      if (from > cursor) result.push({ parts: items.slice(cursor, from) })
      result.push({ parts: items.slice(from, to), box })
      cursor = to
    }
  if (cursor < items.length) result.push({ parts: items.slice(cursor) })
  return result
}

export function visualLines(text: string, joins?: number[]) {
  const parts = text.split('\n')
  if (!joins?.length) return parts
  const result: string[] = []
  const sameLine = new Set(joins)
  for (const [i, line] of parts.entries()) {
    if (i && sameLine.has(i)) result[result.length - 1] += line
    else result.push(line)
  }
  return result
}

export function inlineClips(text: string, runs?: MathRun[], firstLine?: number) {
  const clips: { from: number; to: number; box: MathBox }[] = []
  const starts = [0]
  if (firstLine !== undefined) for (const match of text.matchAll(/\n/g)) starts.push(match.index + 1)
  if (Array.isArray(runs))
    for (const run of runs) {
      if (!Array.isArray(run)) continue
      const [label, box, row] = run
      if (!label || typeof label !== 'string' || !isBox(box)) continue
      const line = row !== undefined && firstLine !== undefined ? row - firstLine : undefined
      if (line !== undefined && starts[line] === undefined) continue
      const from = text.indexOf(label, Math.max(line === undefined ? 0 : starts[line], clips.at(-1)?.to || 0))
      if (from >= 0 && (line === undefined || from + label.length <= (starts[line + 1] ?? text.length)))
        clips.push({ from, to: from + label.length, box })
    }
  return clips
}
