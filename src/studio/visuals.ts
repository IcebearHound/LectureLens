import type { Article, Board, Plot } from './types.ts'
import { mathSpans } from '../markup.ts'
import { shortReason } from '../summary/story.ts'

// An old article still has typed, evidence-bound steps. Keep its exact marks,
// rather than guessing at numeric data, branch conditions or plot equations.
export function stepBoard(unit: Article, at: number): Board {
  const start = Math.max(0, Math.min(at - 1, unit.steps.length - 3))
  const nodes = unit.steps
    .slice(start, start + 3)
    .map((s) => ({ label: s.title, value: s.mark, detail: shortReason(s) }))
  return {
    kind: unit.kind === 'cycle' && unit.steps.length > 3 ? 'flow' : unit.kind,
    step: at + 1,
    focus: at - start + 1,
    nodes,
    title: {
      flow: '这一步承接了什么？',
      compare: '分别适用于什么情况？',
      cycle: '这一轮怎样进入下一轮？',
      trace: '此刻的状态是怎样得到的？',
    }[unit.kind],
  }
}

export function boardText(text: string) {
  // Move wide equations to their own scrollable line; never split TeX or code.
  if (text.includes('\x60') || text.includes('\n|')) return text
  let out = '',
    pos = 0
  for (const { start, end, source, display } of mathSpans(text)) {
    if (display || source.length < 42) continue
    const tail = /^[，。；、：]/.test(text.slice(end, end + 1)) ? text[end] : ''
    out += text.slice(pos, start) + '$$' + source + (tail ? '\\text{' + tail + '}' : '') + '$$'
    pos = end + tail.length
  }
  return out + text.slice(pos)
}

export function validPlot(plot: Plot) {
  const { points, kind } = plot
  if (
    !['line', 'quadratic', 'scatter'].includes(kind) ||
    !Array.isArray(points) ||
    points.length < 2 ||
    (kind === 'quadratic' && points.length !== 3)
  )
    return false
  return (
    [plot.title, plot.xAxis, plot.yAxis, plot.insight].every((x) => typeof x === 'string') &&
    points.every(
      (p, i) =>
        p &&
        typeof p.label === 'string' &&
        [p.x, p.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e100) &&
        (kind === 'scatter' || !i || points[i - 1].x < p.x),
    )
  )
}
export function validBoard(b: Board) {
  return (
    ['flow', 'trace', 'split', 'compare', 'cycle'].includes(b.kind) &&
    typeof b.title === 'string' &&
    Array.isArray(b.nodes) &&
    b.nodes.length >= 2 &&
    Number.isInteger(b.focus) &&
    b.focus >= 1 &&
    b.focus <= b.nodes.length &&
    b.nodes.every((n) => n && [n.label, n.value, n.detail].every((s) => typeof s === 'string'))
  )
}

export function graph(plot: Plot) {
  const { points, kind } = plot
  const a = points[0],
    b = points[1],
    c = points[2]
  // Only an explicitly declared quadratic can be interpolated with a curve.
  // Scatter samples are never joined or fitted.
  const value = (x: number) => {
    if (kind === 'quadratic') {
      const slope = (b.y - a.y) / (b.x - a.x)
      const bend = ((c.y - b.y) / (c.x - b.x) - slope) / (c.x - a.x)
      return a.y + (x - a.x) * (slope + bend * (x - b.x))
    }
    const right = points.findIndex((p) => p.x >= x)
    if (right < 1) return (right < 0 ? points.at(-1)! : a).y
    const p = points[right - 1],
      q = points[right]
    return p.y + (q.y - p.y) * ((x - p.x) / (q.x - p.x))
  }
  const samples =
    kind === 'quadratic'
      ? Array.from({ length: 121 }, (_, i) => {
          const x = a.x + ((c.x - a.x) * i) / 120
          return { x, y: value(x) }
        })
      : points
  const range = (axis: 'x' | 'y') => {
    let min = Infinity,
      max = -Infinity
    for (const p of [...samples, ...points]) {
      min = Math.min(min, p[axis])
      max = Math.max(max, p[axis])
    }
    if (min === max) {
      const span = Math.max(1, Math.abs(min) * 0.1)
      min -= span
      max += span
    }
    return { min, max, scale: (t: number) => (t - min) / (max - min) }
  }
  const x = range('x'),
    y = range('y')
  if (![x.min, x.max, y.min, y.max].every(Number.isFinite) || x.min === x.max || y.min === y.max) return
  return { x, y, value, samples }
}
