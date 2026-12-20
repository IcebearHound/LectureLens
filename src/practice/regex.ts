/** Thompson fragments, epsilon closure, reachable subsets, and partition refinement. */
export type Edge = { from: number; label: string; to: number }
export type Graph = { start: number; end: number; count: number; letters: string[]; edges: Edge[] }
export type Dfa = { start: number; final: Set<number>; rows: Map<string, number>[] }
export type MachineResult = { nfa: Graph; dfa: Dfa; minimal: Dfa; subsets: number[][]; rounds: number[][][] }
const EPS = 'ε'

export function thompson(source: string): Graph {
  const tokens = Array.from(source.replace(/\s+/gu, '').replace(/[∣｜]/gu, '|').replace(/ϵ/gu, EPS))
  if (!tokens.length) throw Error('输入一个正规式。空串请用 ε 表示。')
  type Frag = { start: number; end: number }
  const parts: Frag[] = [],
    ops: string[] = [],
    letters = new Set<string>(),
    edges: Edge[] = []
  let count = 0
  const make = () => ({ start: count++, end: count++ })
  const link = (from: number, to: number, label = EPS) => edges.push({ from, to, label })
  const invalid = () => Error('检查括号和运算符。示例：(a|b)*abb，连接可省略 ·。')
  function combine() {
    const op = ops.pop(),
      right = parts.pop(),
      left = parts.pop()
    if (!left || !right || op === '(') throw invalid()
    if (op === '·') {
      link(left.end, right.start)
      parts.push({ start: left.start, end: right.end })
    } else {
      const group = make()
      for (const p of [left, right]) {
        link(group.start, p.start)
        link(p.end, group.end)
      }
      parts.push(group)
    }
  }
  function binary(op: string) {
    while (ops.at(-1) === '·' || (op === '|' && ops.at(-1) === '|')) combine()
    ops.push(op)
  }
  let ready = false
  for (const c of tokens) {
    if (c === '|' || c === '·') {
      if (!ready) throw invalid()
      binary(c)
      ready = false
    } else if (c === ')') {
      if (!ready) throw invalid()
      while (ops.length && ops.at(-1) !== '(') combine()
      if (ops.pop() !== '(') throw invalid()
    } else if (c === '*' || c === '+' || c === '?') {
      const p = parts.pop()
      if (!ready || !p) throw invalid()
      const group = make()
      link(group.start, p.start)
      link(p.end, group.end)
      if (c !== '+') link(group.start, group.end)
      if (c !== '?') link(p.end, p.start)
      parts.push(group)
    } else {
      if (ready) binary('·')
      if (c === '(') {
        ops.push(c)
        ready = false
        continue
      }
      if (/[\[\]{}\\^$]/u.test(c))
        throw Error('这里使用课程正规式，字符组请写成 (a|b) 等显式选择，不使用编程语言的转义或锚点。')
      const f = make()
      if (c !== '∅') {
        link(f.start, f.end, c)
        if (c !== EPS) letters.add(c)
      }
      parts.push(f)
      ready = true
    }
  }
  if (!ready) throw invalid()
  while (ops.length) combine()
  if (parts.length !== 1) throw invalid()
  return { ...parts[0], count, edges, letters: [...letters] }
}

export function determinize(nfa: Graph) {
  const all = Array.from({ length: nfa.count }, () => new Map<string, number[]>())
  for (const { from, label, to } of nfa.edges) {
    const map = all[from]
    if (!map.has(label)) map.set(label, [])
    map.get(label)!.push(to)
  }
  const rows: Map<string, number>[] = [],
    subsets: number[][] = [],
    final = new Set<number>()
  const known = new Map<string, number>()
  const visit = (states: number[]) => {
    const closure = new Set(states)
    // Set iteration visits newly reached states, including epsilon cycles.
    for (const q of closure) for (const t of all[q].get(EPS) || []) closure.add(t)
    const items = [...closure].sort((a, b) => a - b)
    const key = items.join(',')
    if (known.has(key)) return known.get(key)!
    const index = subsets.length
    known.set(key, index)
    subsets.push(items)
    if (closure.has(nfa.end)) final.add(index)
    return index
  }
  const start = visit([nfa.start])
  for (const subset of subsets) {
    const row = new Map<string, number>()
    for (const s of nfa.letters) row.set(s, visit(subset.flatMap((q) => all[q].get(s) || [])))
    rows.push(row)
  }
  return { subsets, dfa: { start, final, rows } }
}

export function minimize(dfa: Dfa) {
  const keys = Array.from(dfa.rows.keys())
  let partition = [keys.filter((q) => !dfa.final.has(q)), keys.filter((q) => dfa.final.has(q))].filter(
    (p) => p.length,
  )
  const rounds = [partition]
  const groups: number[] = []
  while (true) {
    partition.forEach((block, i) => block.forEach((q) => (groups[q] = i)))
    const next = partition.flatMap((block) => {
      const parts = new Map<string, number[]>()
      for (const q of block) {
        const signature = Array.from(dfa.rows[q].values(), (t) => groups[t]).join(',')
        if (!parts.has(signature)) parts.set(signature, [])
        parts.get(signature)!.push(q)
      }
      return [...parts.values()]
    })
    if (next.length === partition.length) break
    partition = next
    rounds.push(partition)
  }
  const rows = partition.map(([q]) => new Map([...dfa.rows[q]].map(([s, t]) => [s, groups[t]])))
  return {
    minimal: { start: groups[dfa.start], final: new Set(Array.from(dfa.final, (q) => groups[q])), rows },
    rounds,
  }
}

export function solveRegex(source: string): MachineResult {
  const nfa = thompson(source)
  const { subsets, dfa } = determinize(nfa)
  return { nfa, dfa, subsets, ...minimize(dfa) }
}

export function traceDfa(dfa: Dfa, word: string) {
  const path = [dfa.start]
  for (const c of word) {
    const state = dfa.rows[path.at(-1)!].get(c)
    if (state === undefined) return { path, bad: c, accept: false }
    path.push(state)
  }
  return { path, bad: '', accept: dfa.final.has(path.at(-1)!) }
}
