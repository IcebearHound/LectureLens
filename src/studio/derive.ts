/** Extract demonstrations from the current lesson. No course, filename, page
 * index, precomputed frames or example-specific constants select a demo. */
import { mathSpans } from '../markup.ts'
import type { Article, Board, Experiment } from './types.ts'
import { checkExperiment, compile, symbol, type Equation } from './scalar.ts'
const spans = (s: string) => (s && !s.includes('\x60') ? mathSpans(s).map((m) => m.source) : [])
const equations = (s: string) => spans(s).filter((f) => f.includes('='))
const toEquation = (s: string) => {
  try {
    return compile(s)
  } catch {
    return
  }
}

function number(s: string) {
  const normalized = s
    .trim()
    .replace(/−/g, '-')
    .replace(/^(-?)\\frac\{(\d+)\}\{(\d+)\}$/, '$1$2/$3')
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:\/\d+)?$/.test(normalized)) return
  const [a, b = 1] = normalized.split('/').map(Number)
  if (b && Number.isFinite(a / b)) return a / b
}
function constants(text: string) {
  const values = new Map<string, number>(),
    conflicts = new Set<string>()
  for (const f of equations(text)) {
    const parts = f.split('=').map((x) => x.trim())
    const value = number(parts.pop()!)
    if (value === undefined) continue
    for (const name of parts.map(symbol)) {
      if (!name) continue
      if (values.has(name) && values.get(name) !== value) conflicts.add(name)
      values.set(name, value)
    }
  }
  for (const name of conflicts) values.delete(name)
  return values
}
export function lessonNumbers(unit: Article) {
  const example = unit.example
  const facts = constants(example.given)
  for (const [k, v] of constants(example.work.join('\n'))) if (!facts.has(k)) facts.set(k, v)
  // Derive only when every operand is explicit and all eligible definitions agree.
  const definitions = unit.steps.flatMap((s) =>
    equations(s.body)
      .flatMap((t) => {
        const split = t.split('=')
        return split.slice(1).map((part) => split[0] + '=' + part)
      })
      .flatMap((t) => {
        const f = toEquation(t)
        return f && symbol(f.output) ? [f] : []
      }),
  )
  for (let round = 0; round < definitions.length; round++) {
    const found = new Map<string, number>()
    const conflict = new Set<string>()
    for (const f of definitions) {
      const name = symbol(f.output)!
      if (facts.has(name) || !f.variables.every((v) => facts.has(v))) continue
      const value = f.evaluate(facts)
      if (!Number.isFinite(value)) continue
      if (found.has(name) && Math.abs(found.get(name)! - value) > 1e-9) conflict.add(name)
      found.set(name, value)
    }
    for (const key of conflict) found.delete(key)
    if (!found.size) break
    for (const [k, v] of found) facts.set(k, v)
  }
  return facts
}
const root = (v: string) => v.split('_')[0]
function binaryIndex(lesson: string, name: string) {
  // Check a statement in the text, not an assumption about the subject matter.
  const base = root(name)
  return spans(lesson).some((t) => {
    const f = t.replace(/[\s{}]/g, '')
    const general =
      f.startsWith(base + '_') &&
      name.startsWith(base + '_') &&
      /^[a-zA-Z](?:\^2=1|=\\pm1|\\in(?:-1,1|1,-1))$/.test(f.slice(base.length + 1))
    return (
      general ||
      f === name + '^2=1' ||
      f === name + '=\\pm1' ||
      f === name + '\\in-1,1' ||
      f === name + '\\in1,-1'
    )
  })
}

export type Constraint = {
  statement: string
  lead: string
  pairName?: string
  reason: string
  held: string
  constant: number
  first: string
  second: string
  a: string
  b: string
  values: [number, number]
  initial: number
  binary: boolean
  classes: boolean
}
function factors(text: string): string[] {
  const ids =
    text
      .replace(/\\(cdot|times)\b/g, '')
      .replace(/\s/g, '')
      .match(/(?:\\[a-zA-Z]+|[a-zA-Zα-ωΑ-Ω])(?:_(?:\{\w+\}|\w))?/g) || []
  return ids.join('') === text.replace(/\\(cdot|times)\b/g, '').replace(/\s/g, '') && ids.every(symbol)
    ? ids
    : []
}
export function constraint(unit: Article, at: number, facts: Map<string, number>): Constraint | undefined {
  const current = unit.steps[at]
  for (const statement of equations(current.body)) {
    const pair = statement.split('=')
    if (pair.length !== 2) continue
    const rhs = pair[1].trim()
    if (!symbol(rhs) && number(rhs) === undefined) continue
    const sides = pair[0].split('+')
    if (sides.length !== 2) continue
    const left = factors(sides[0]),
      right = factors(sides[1])
    if (!left.length || left.length > 2 || left.length !== right.length) continue
    const first = left.at(-1)!,
      second = right.at(-1)!
    if (first === second || left.includes(rhs) || right.includes(rhs)) continue
    if (left.length === 2 && (root(first) !== root(second) || root(left[0]) !== root(right[0]))) continue
    const a = left.length === 2 ? left[0] : '',
      b = right.length === 2 ? right[0] : ''
    if (a && [first, second].some((x) => x === a || x === b)) continue
    const all = unit.steps.map((s) => s.body).join('\n')
    const binary = !!a && binaryIndex(all, a) && binaryIndex(all, b)
    const av = a ? (facts.get(symbol(a)!) ?? 1) : 1,
      bv = b ? (facts.get(symbol(b)!) ?? 1) : 1
    if (!av || !bv || (binary && (Math.abs(av) !== 1 || Math.abs(bv) !== 1))) continue
    const held = symbol(rhs)
    const initial = facts.get(symbol(second)!) ?? 0
    const start = facts.get(symbol(first)!)
    const constant = held
      ? (facts.get(held) ?? (start !== undefined ? av * start + bv * initial : 0))
      : number(rhs)!
    if (
      ![constant, initial, av, bv, (constant - bv * initial) / av, bv / av].every(
        (v) => Number.isFinite(v) && Math.abs(v) <= 1e12,
      ) ||
      Math.abs(bv / av) < 1e-12
    )
      continue
    // Name a pair only when that noun and the fixed remainder are in the lesson.
    const pairName = /(?:固定(?:了)?(?:其余|其他))([\u3400-\u9fff]{1,5}?)(?=以后|之后|后|时|[，。])/.exec(
      current.body,
    )?.[1]
    const known = /(?:固定|保持|恒定|不变|常数|定值)/.test(current.body + current.why)
    if (!known && held) continue
    const lead = pairName
      ? '固定其他' + pairName + '后，剩下两个' + pairName + '不能独立调整。'
      : '等式右边固定时，$' + first + '$ 和 $' + second + '$ 不能独立调整。'
    const referents = wordsForSigns(all)
    let implication: string
    if (binary && referents && pairName) {
      implication =
        '两个同类' + referents + pairName + '的和（非同类' + referents + pairName + '的差）就得保持不变'
    } else if (binary) {
      implication =
        '$' + a + '$ 和 $' + b + '$ 同号时，$' + first + '$ 和 $' + second + '$ 的和不变；异号时，差不变'
    } else
      implication = a
        ? '在两个系数都固定且非零时，$' +
          second +
          '$ 每增加 $1$，$' +
          first +
          '$ 就得减去 $' +
          b +
          '/' +
          a +
          '$'
        : '$' + first + '$ 和 $' + second + '$ 的和就得保持不变'
    const reason =
      '由约束式 $' +
      statement +
      '$，' +
      (known ? '右边已经固定' : '把右边固定下来') +
      '，所以' +
      implication +
      '。'
    return {
      lead,
      pairName,
      reason,
      statement,
      first,
      second,
      a,
      b,
      held: rhs,
      constant,
      values: [av, bv],
      initial,
      binary,
      classes: !!(binary && referents && pairName),
    }
  }
}
function wordsForSigns(text: string) {
  if (!/标签|同类|异类|类别/.test(text)) return ''
  const candidates = [
    ...text.matchAll(
      /(?:第[一二]个|两个|每个)([\u3400-\u9fff]{1,4}?)(?:的(?:分类|标签|类别|得分|预测)|[，。])/gu,
    ),
  ]
  return (
    candidates.find(
      (m) =>
        text.includes(m[1] + '的标签') || text.includes(m[1] + '的分类') || text.includes(m[1] + '的得分'),
    )?.[1] || ''
  )
}

// A legacy takeaway may refer to a "relationship" without saying what it
// is. When the actual equality is known, put the derivation in front of it.
export function conclusion(unit: Article) {
  if (unit.thread || !/(?:关系|关联|相互依赖|相互影响)/.test(unit.takeaway)) return unit.takeaway
  const facts = lessonNumbers(unit)
  for (let i = 0; i < unit.steps.length; i++) {
    const pair = constraint(unit, i, facts)
    if (!pair?.classes || unit.takeaway.includes(pair.statement)) continue
    const first = unit.takeaway.split('。')[0]
    const subject = pair.pairName
    const rest =
      /^固定(?:了)?(?:其余|其他)[^$。]{1,8}后，[^$。，]{1,38}(?:关系|关联)，(?:因此|所以)(.+)$/.exec(first)
    if (subject && first.includes(subject) && rest)
      return pair.lead + pair.reason + '这样' + rest[1] + unit.takeaway.slice(first.length)
  }
  return unit.takeaway
}

/** Search the visible wording on each screen, not the serialised lesson or
 * control IDs. Results can point to the step that actually uses a phrase. */
export function stepText(unit: Article) {
  const rows = unit.steps.map((s) => [s.title, s.body, s.why, s.mark])
  const facts = lessonNumbers(unit)
  const designed = new Set<number>()
  for (const item of [...(unit.thread?.joins || []), ...(unit.thread?.goals || [])])
    rows[item.step - 1].push(item.text)
  for (const s of unit.screens || []) rows[s.step - 1].push(s.cue)
  for (const c of unit.checks || []) rows[c.step - 1].push(c.question, c.answer, c.mistake)
  for (const t of unit.tables || [])
    for (const r of t.rows) rows[r.step - 1].push(t.title, ...t.columns, ...r.cells)
  for (const visual of [
    ...(unit.boards || []),
    ...(unit.plots || []),
    ...(unit.hotspots || []),
    ...(unit.experiments || []),
    ...(unit.labs || []),
  ]) {
    const row = rows[visual.step - 1]
    designed.add(visual.step)
    row.push(visual.title)
    if ('nodes' in visual) for (const n of visual.nodes) row.push(n.label, n.value, n.detail)
    if ('marks' in visual) for (const m of visual.marks) row.push(m.label, m.reason)
    if ('insight' in visual) row.push(visual.insight)
    if ('points' in visual) row.push(visual.xAxis, visual.yAxis, ...visual.points.map((p) => p.label))
    if ('controls' in visual) row.push(visual.equation, ...visual.controls.map((c) => c.label))
    if ('states' in visual)
      for (const s of visual.states)
        row.push(
          s.label,
          s.note,
          ...s.cells.flatMap((c) => [c.name, c.value]),
          ...s.actions.map((a) => a.label),
        )
  }
  for (const [i, row] of rows.entries()) {
    if (designed.has(i + 1)) continue
    const pair = constraint(unit, i, facts)
    if (pair) row.push(pair.lead + pair.reason)
  }
  return rows
}

function controls(f: Equation, facts: Map<string, number>) {
  return f.variables.map((name) => {
    const v = facts.get(name)
    const initial = v ?? (name.startsWith('\\mathrm{const') ? 0 : 1)
    const width = Math.max(1, Math.abs(initial) * 2)
    return { symbol: name, label: '$' + name + '$', initial, min: -width, max: width }
  })
}

type Illustration = Experiment & { binary: string[]; assumed: string[] }
export function experiment(unit: Article, at: number, facts: Map<string, number>): Illustration | undefined {
  const s = unit.steps[at]
  const context = s.body + unit.bridge + unit.question + unit.title
  // A line through a discrete domain would invent inadmissible inputs.
  if (/余数|模运算|整除|进制|离散|整数解|正整数|自然数|取模|remainder|modulo/i.test(context)) return
  const marks = equations(s.mark)
  const options = [...new Set([...marks, ...equations(s.body)])]
    .flatMap((t, i) => {
      const f = toEquation(t)
      if (!f || f.variables.length > 5 || f.source.length > 105 || symbol(f.source.split('=')[1])) return []
      // Don't infer a scalar model for matrix definitions, vectors or random
      // variables without an explicit, numerical worked example.
      if (
        !f.argument &&
        !f.variables.every((v) => facts.has(v)) &&
        /矩阵|向量|[一二三]维|维空间|概率密度|vector|matrix/i.test(context.replace(/支持向量机/g, ''))
      )
        return []
      const score =
        Number(i < marks.length) * 4 +
        Number(!!f.argument) * 2 +
        f.variables.filter((v) => facts.has(v)).length -
        f.variables.length * 0.35 +
        Number(f.source.includes('^2'))
      return [{ f, score }]
    })
    .sort((a, b) => b.score - a.score)
  const text = unit.steps.map((t) => t.body).join('\n')
  for (const { f } of options) {
    const items = controls(f, facts)
    const binary = f.variables.filter((v) => binaryIndex(text, v))
    const continuous = f.variables.filter((v) => !binary.includes(v))
    if (
      !continuous.length ||
      (f.argument && binary.includes(f.argument)) ||
      items.some((c) => binary.includes(c.symbol) && Math.abs(c.initial) !== 1)
    )
      continue
    const rhs = f.source.split('=')[1].replace(/\s/g, '')
    const axis =
      f.argument ||
      continuous.find((v) => rhs.includes(v + '^')) ||
      continuous.find((v) =>
        continuous.some((w) => root(v) === root(w) && v !== w && rhs.includes(v + '-' + w)),
      ) ||
      continuous[0]
    const assumed = f.variables.filter((v) => !facts.has(v))
    const e: Illustration = {
      step: at + 1,
      title: '$' + f.output + '$ 随 $' + axis + '$ 的变化',
      equation: f.source,
      axis,
      controls: items,
      binary,
      assumed,
      insight: assumed.length
        ? '这里给 ' + assumed.map((v) => '$' + v + '$').join('、') + ' 取了演示值。'
        : '初始值取自本节例题。',
    }
    try {
      checkExperiment(e)
      return e
    } catch {
      continue
    }
  }
}

function categories(unit: Article, at: number): Board | undefined {
  const step = unit.steps[at]
  const match =
    /([^，。；\n]{2,28}?)(?:可以|可|能)?分为(?:两|三|四|五|\d)?(?:个|种)?(?:方面|类型|情况|阶段|部分|类|组|步|种|项)?(?:[，,:：](?:即|分别是|分别为)?)?([^。；\n]+)[。；]/.exec(
      step.body,
    )
  if (!match) return
  const labels = match[2].split(/、/).map((s) => s.trim())
  if (labels.length < 2 || labels.some((s) => s.length > 36 || (s.match(/\$/g)?.length || 0) % 2)) return
  const rest = step.body.slice(match.index + match[0].length).split(/(?<=。)/)
  const explanation = step.why.split(/(?<=。)/)
  const nodes = labels.map((label, i) => {
    const detail = [...rest, ...explanation].find(
      (s) =>
        s.includes(label) ||
        (i === labels.length - 1 && /^最后一(?:类|种|组|步|项)/.test(s)) ||
        s.startsWith('第' + '一二三四五六七八九'[i] + '类') ||
        (i < 2 && labels.length > 2 && /前两(?:类|种|组|步|项)/.test(s)),
    )
    return { label: '', value: label, detail: label + '：' + (detail || step.why) }
  })
  return {
    title: step.title,
    step: at + 1,
    kind: 'split',
    focus: 1,
    nodes: [{ label: match[1], value: step.mark, detail: step.why }, ...nodes],
  }
}

// A comparison only exists when the cited table actually compares these
// entries. No made-up data points for a diagram that happened to be missing.
export function fromStep(unit: Article, at: number): Board | undefined {
  const t = unit.tables?.find((t) => t.rows.filter((r) => r.step === at + 1).length >= 2)
  if (t) {
    const nodes = t.rows
      .filter((r) => r.step === at + 1)
      .map(({ cells }) => ({
        label: cells[0],
        value: cells[1],
        detail: t.columns.map((h, i) => h + '：' + cells[i]).join('；'),
      }))
    if (nodes.every((n) => n.label.length + n.value.length <= 78))
      return { step: at + 1, title: t.title, nodes, kind: 'compare', focus: 1 }
  }
  return categories(unit, at)
}
