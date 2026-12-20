/** Pure scalar basic blocks, without pointers, calls, overflow or side effects. */
export type Instruction = { dest: string; left: string; op: string; right: string }
type Value = {
  id: number
  leaf: string
  op: string
  left: number
  right: number
  names: string[]
  need: number
}
type Event = { value: number; shared: boolean; old?: number }
type Emission = { assembly: string[]; registers: string[]; why: string }
export type Block = {
  original: Instruction[]
  events: Event[]
  values: Value[]
  live: Set<number>
  outputs: string[]
  variables: string[]
  code: Instruction[]
  compiled: Emission[]
  after: Map<string, number>[]
}
export function printLine(r: Instruction) {
  return r.dest + ' = ' + r.left + (r.op ? ' ' + r.op + ' ' + r.right : '')
}

const ident = '(?:[a-zA-Z_][a-zA-Z_0-9]*|\\$[0-9]+)'
const operand = '(?:' + ident + '|[0-9]+)'
const assign = new RegExp(
  '^(' + ident + ')\\s*(?::?=|←)\\s*(' + operand + ')(?:\\s*([+*\\-])\\s*(' + operand + '))?$',
)
export function readBlock(source: string): Instruction[] {
  const lines = source
    .replace(/\/\/[^\n]*/gu, '')
    .split(/[;\n；]/u)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!lines.length) throw Error('请先输入基本块代码。')
  return lines.map((s, i) => {
    const m = assign.exec(s)
    if (!m || m.slice(1).some((v) => v && /^R\d+$/i.test(v)))
      throw Error('第 ' + (i + 1) + ' 行不符合示例。每行写 x = a + b 或 x = a，变量名不能使用寄存器编号。')
    return { dest: m[1], left: m[2], op: m[3] || '', right: m[4] || '' }
  })
}

function nextUse(lines: Instruction[], outputs: string[]) {
  const live = new Map<string, number>(outputs.map((s) => [s, Infinity]))
  const after: Map<string, number>[] = []
  for (let i = lines.length - 1; i >= 0; i--) {
    const r = lines[i]
    after[i] = new Map(live)
    live.delete(r.dest)
    for (const arg of [r.left, r.right]) if (arg && !/^\d+$/.test(arg)) live.set(arg, i + 1)
  }
  return after
}

/** Two-address convention: the first operand is overwritten. Spill a dirty value
 * only when the current right operand or a future instruction still needs it. */
function generate(lines: Instruction[], outputs: string[], count: number): Emission[] {
  const regs = Array<string>(count).fill('')
  const dirty = new Set<string>()
  const after = nextUse(lines, [])
  const instr: Record<string, string> = { '+': 'ADD', '-': 'SUB', '*': 'MUL' }
  return lines.map((r, i) => {
    const assembly: string[] = [],
      notes: string[] = []
    const at = (v: string) => (regs.includes(v) ? 'R' + regs.indexOf(v) : v)
    const load = regs.indexOf(r.left)
    const exit = outputs.includes(r.dest)
    let k = load
    if (k < 0 || (!exit && after[i].has(r.left) && dirty.has(r.left) && regs.includes(''))) {
      const cost = (v: string) => {
        if (!v) return Infinity
        if (r.right === v && v !== r.left) return -1
        if (!after[i].has(v)) return Number.MAX_VALUE
        return after[i].get(v)!
      }
      k = 0
      for (let j = 1; j < count; j++) if (cost(regs[j]) > cost(regs[k])) k = j
    }
    const old = regs[k],
      reg = 'R' + k
    if (
      old &&
      dirty.has(old) &&
      (after[i].has(old) || (r.right === old && old !== r.left)) &&
      !(exit && old === r.left)
    ) {
      notes.push(old + ' 仍需使用，先写回内存。')
      assembly.push('MOV ' + old + ', ' + reg)
      dirty.delete(old)
    }
    if (old !== r.left) {
      assembly.push('MOV ' + reg + ', ' + at(r.left))
      regs[k] = r.left
      notes.push('取 ' + r.left + ' 到 ' + reg + '。')
    } else notes.push('复用 ' + reg + ' 中的 ' + r.left + '。')
    if (r.op) assembly.push(instr[r.op] + ' ' + reg + ', ' + at(r.right))
    if (exit) {
      assembly.push('MOV ' + r.dest + ', ' + reg)
      notes.push('将出口所需的 ' + r.dest + ' 写回。')
    } else {
      regs[k] = r.dest
      dirty.add(r.dest)
    }
    return { assembly, registers: [...regs], why: notes.join('') }
  })
}

export function solveBlock(source: string, exit: string | undefined, count = 2): Block {
  if (!Number.isInteger(count) || count < 1) throw Error('请提供寄存器。')
  const original = readBlock(source)
  const values: Value[] = [],
    events: Event[] = []
  const env = new Map<string, number>(),
    expressions = new Map<string, number>()
  const all = new Set<string>()
  function read(s: string) {
    const found = env.get(s)
    if (found !== undefined) return found
    const id = values.length
    const isVar = !/^\d+$/.test(s)
    values.push({ id, leaf: s, op: '', left: -1, right: -1, names: isVar ? [s] : [], need: 1 })
    if (isVar) all.add(s)
    env.set(s, id)
    return id
  }
  for (const r of original) {
    const left = read(r.left)
    let value = left,
      shared = false
    if (r.op) {
      const right = read(r.right)
      const key = JSON.stringify(r.op !== '-' && left > right ? [r.op, right, left] : [r.op, left, right])
      const prior = expressions.get(key)
      if (prior !== undefined) {
        value = prior
        shared = true
      } else {
        value = values.length
        const a = values[left].need,
          b = values[right].need
        values.push({
          id: value,
          leaf: '',
          op: r.op,
          left,
          right,
          names: [],
          need: a === b ? a + 1 : Math.max(a, b),
        })
        expressions.set(key, value)
      }
    }
    const old = env.get(r.dest)
    if (old !== undefined) values[old].names = values[old].names.filter((s) => s !== r.dest)
    values[value].names.push(r.dest)
    all.add(r.dest)
    env.set(r.dest, value)
    events.push({ value, shared, old })
  }
  const outputs = [...new Set((exit ?? original.at(-1)!.dest).split(/[\s,，]+/u).filter(Boolean))]
  const live = new Set<number>(),
    order: Value[] = []
  for (const output of outputs) {
    if (!all.has(output)) throw Error('出口变量 ' + output + ' 没有在基本块中出现。')
    // Depth-first postorder. Larger subtrees first is a heuristic, not a claim of optimality.
    const todo: [number, boolean][] = [[env.get(output)!, false]]
    while (todo.length) {
      const [id, emit] = todo.pop()!
      const node = values[id]
      if (emit) {
        order.push(node)
        continue
      }
      if (live.has(id)) continue
      live.add(id)
      if (node.leaf) continue
      const children = [node.left, node.right].sort((a, b) => values[a].need - values[b].need)
      todo.push([id, true], [children[0], false], [children[1], false])
    }
  }
  const code: Instruction[] = [],
    labels = values.map((v) => v.leaf)
  let serial = 0
  function fresh() {
    let name = ''
    do {
      name = '_t' + ++serial
    } while (all.has(name))
    return name
  }
  for (const v of order) {
    const dest = fresh()
    labels[v.id] = dest
    code.push({ dest, left: labels[v.left], op: v.op, right: labels[v.right] })
  }
  // Preserve initial values before writing live outputs (e.g. x=t; t=y; y=x).
  for (const v of values) {
    if (v.leaf && live.has(v.id) && outputs.includes(v.leaf) && env.get(v.leaf) !== v.id) {
      const dest = fresh()
      code.push({ dest, left: v.leaf, op: '', right: '' })
      labels[v.id] = dest
    }
  }
  for (const dest of outputs) {
    const left = labels[env.get(dest)!]
    if (left !== dest) code.push({ dest, left, op: '', right: '' })
  }
  const compiled = generate(code, outputs, count)
  return {
    values,
    events,
    live,
    original,
    outputs,
    variables: [...all],
    after: nextUse(original, outputs),
    code,
    compiled,
  }
}
