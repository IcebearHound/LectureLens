/** Small grammars for hand derivations. All sets and rows preserve discovery order. */
export type Rule = { left: string; rhs: string[] }
export type Sets = Map<string, Set<string>>
export type ParseMode = 'LL(1)' | 'LR(0)' | 'SLR(1)' | 'LR(1)' | 'LALR(1)'
export type Grammar = {
  rules: Rule[]
  start: string
  variables: string[]
  letters: string[]
  first: Sets
  follow: Sets
  select: Set<string>[]
}
export type Item = { rule: number; dot: number; look: string }
export type Row = Map<string, string[]>
type Merge = {
  from: number[]
  byItem: number[][]
  newConflicts: string[]
}
export type Table = {
  grammar: Grammar
  mode: ParseMode
  rows: Map<string, Row>
  columns: string[]
  conflicts: [string, string][]
  states: Item[][]
  origins?: Merge[]
}
const EMPTY = 'ε'
const END = '#'
const variable = /^[A-Z]′*$/u
const symbols = (s: string): string[] => s.match(/[A-Z]′*|./gu) || []
export const ruleText = (r: Rule) => r.left + ' → ' + (r.rhs.join('') || EMPTY)

function add(dest: Set<string>, source: Iterable<string>, skip = '') {
  for (const s of source) if (s !== skip) dest.add(s)
}
function untilStable(sets: Sets, pass: () => void) {
  let size = 0
  for (;;) {
    pass()
    const next = [...sets.values()].reduce((a, b) => a + b.size, 0)
    if (size === next) return
    size = next
  }
}

/** FIRST of a sequence: scan until the first non-nullable symbol. */
function firstOf(seq: string[], first: Sets) {
  const result = new Set<string>()
  for (const x of seq) {
    const values = first.get(x)
    if (!values) {
      result.add(x)
      return result
    }
    add(result, values, EMPTY)
    if (!values.has(EMPTY)) return result
  }
  result.add(EMPTY)
  return result
}

export function grammarFor(source: string): Grammar {
  const rules: Rule[] = []
  const defined = new Set<string>()
  const seen = new Set<string>()
  const lines = source
    .replace(/[’']/gu, '′')
    .replace(/[｜∣]/gu, '|')
    .replace(/ϵ/gu, EMPTY)
    .split(/[\n;；]/u)
  for (const raw of lines) {
    const line = raw.replace(/\s+/gu, '')
    if (!line) continue
    const parts = line.split(/→|->|::=|⇒/u)
    if (parts.length !== 2 || !variable.test(parts[0]))
      throw Error('请把每条规则写成 A → aA | ε，左部用单个大写字母，可带 ′。')
    const [left, choices] = parts
    defined.add(left)
    for (const choice of choices.split('|')) {
      if (!choice) throw Error('空候选式请写 ε，不要把右部留空。')
      if (choice.includes(END) || (choice.includes(EMPTY) && choice !== EMPTY))
        throw Error('ε 只能单独作右部，# 留作结束标记。')
      if (seen.has(left + '→' + choice)) continue
      seen.add(left + '→' + choice)
      const rhs = choice === EMPTY ? [] : symbols(choice)
      if (rhs.includes('′')) throw Error('撇号 ′ 只能跟在非终结符后面。')
      rules.push({ left, rhs })
    }
  }
  if (!rules.length) throw Error('请先输入文法。')
  const letters = new Set<string>()
  for (const r of rules)
    for (const s of r.rhs) {
      if (variable.test(s) && !defined.has(s)) throw Error('缺少非终结符 ' + s + ' 的产生式。')
      if (!defined.has(s)) letters.add(s)
    }
  const variables = [...defined],
    start = variables[0]
  const makeSets = () => new Map(variables.map((v) => [v, new Set<string>()]))
  const first = makeSets(),
    follow = makeSets()
  untilStable(first, () => {
    for (const { left, rhs } of rules) add(first.get(left)!, firstOf(rhs, first))
  })
  follow.get(start)!.add(END)
  untilStable(follow, () => {
    for (const { left, rhs } of rules)
      rhs.forEach((s, i) => {
        const dest = follow.get(s)
        if (!dest) return
        const suffix = firstOf(rhs.slice(i + 1), first)
        add(dest, suffix, EMPTY)
        if (suffix.has(EMPTY)) add(dest, follow.get(left)!)
      })
  })
  const select = rules.map(({ left, rhs }) => {
    const set = firstOf(rhs, first)
    if (set.delete(EMPTY)) add(set, follow.get(left)!)
    return set
  })
  let top = start + '′'
  while (defined.has(top)) top += '′'
  rules.unshift({ left: top, rhs: [start] })
  select.unshift(new Set())
  return { rules, start, variables, letters: [...letters], first, follow, select }
}

function put(row: Row, column: string, action: string) {
  const cell = row.get(column) || []
  if (!cell.includes(action)) cell.push(action)
  row.set(column, cell)
}
function key(i: Item) {
  return JSON.stringify([i.rule, i.dot, i.look])
}

/** Combine canonical states only when the *whole* LR(0) core agrees.
 * Keep the provenance of each lookahead so that a new conflict can be
 * explained from the original states instead of being silently resolved.
 */
function mergeCores(canonical: Item[][], oldRows: Map<string, Row>) {
  const groups = new Map<string, number>()
  const origins: Merge[] = []
  const target = canonical.map((items, n) => {
    const core = [...new Set(items.map((i) => i.rule + ':' + i.dot))].sort().join(',')
    if (!groups.has(core)) {
      groups.set(core, origins.length)
      origins.push({ from: [], byItem: [], newConflicts: [] })
    }
    const dest = groups.get(core)!
    origins[dest].from.push(n)
    return dest
  })
  const rows = new Map<string, Row>()
  const states = origins.map((group, n) => {
    const items: Item[] = []
    const seen = new Map<string, number>()
    const row: Row = new Map()
    rows.set(String(n), row)
    for (const old of group.from) {
      for (const item of canonical[old]) {
        const tag = key(item)
        if (!seen.has(tag)) {
          seen.set(tag, items.length)
          items.push(item)
          group.byItem.push([])
        }
        group.byItem[seen.get(tag)!].push(old)
      }
      for (const [col, actions] of oldRows.get(String(old))!) {
        for (const value of actions) {
          // Remap shift and GOTO destinations, never production numbers.
          const move = /^(s?)(\d+)$/.exec(value)
          put(row, col, move ? move[1] + target[Number(move[2])] : value)
        }
      }
    }
    for (const [col, actions] of row) {
      if (
        actions.length > 1 &&
        group.from.every((old) => (oldRows.get(String(old))!.get(col)?.length || 0) < 2)
      )
        group.newConflicts.push(col)
    }
    return items
  })
  return { states, rows, origins }
}

export function buildTable(source: string, mode: ParseMode, order?: 'items' | 'columns'): Table {
  const g = grammarFor(source)
  let states: Item[][] = []
  let rows = new Map<string, Row>()
  let origins: Merge[] | undefined
  const terminals = [...g.letters, END]
  const columns = mode === 'LL(1)' ? terminals : [...terminals, ...g.variables]
  if (mode === 'LL(1)') {
    for (const v of g.variables) rows.set(v, new Map())
    g.rules.forEach((r, i) => {
      for (const col of g.select[i]) put(rows.get(r.left)!, col, 'p' + i)
    })
  } else {
    const lookahead = mode === 'LR(1)' || mode === 'LALR(1)'
    const byLeft = new Map(g.variables.map((v) => [v, g.rules.flatMap((r, i) => (r.left === v ? [i] : []))]))
    const known = new Map<string, number>()
    // Each distinct (rule, dot, lookahead) is enqueued once per item set. LR(1)
    // states with the same LR(0) core but different lookaheads remain separate.
    function intern(kernel: Item[]) {
      const items: Item[] = [],
        seen = new Set<string>()
      function offer(i: Item) {
        const id = key(i)
        if (!seen.has(id)) {
          items.push(i)
          seen.add(id)
        }
      }
      kernel.forEach(offer)
      for (const item of items) {
        const { rhs } = g.rules[item.rule]
        const rules = byLeft.get(rhs[item.dot])
        if (!rules) continue
        const look = lookahead ? firstOf([...rhs.slice(item.dot + 1), item.look], g.first) : ['']
        for (const rule of rules) for (const l of look) offer({ rule, dot: 0, look: l })
      }
      const id = JSON.stringify([...seen].sort())
      const prior = known.get(id)
      if (prior !== undefined) return prior
      const n = states.length
      known.set(id, n)
      states.push(items)
      return n
    }
    intern([{ rule: 0, dot: 0, look: lookahead ? END : '' }])
    for (const [n, items] of states.entries()) {
      const row: Row = new Map()
      rows.set(String(n), row)
      const outgoing = new Map<string, Item[]>()
      for (const i of items) {
        const r = g.rules[i.rule]
        if (i.dot === r.rhs.length) {
          if (!i.rule) {
            put(row, END, 'acc')
            continue
          }
          const targets = lookahead ? [i.look] : mode === 'SLR(1)' ? g.follow.get(r.left)! : terminals
          for (const col of targets) put(row, col, 'r' + i.rule)
        } else {
          const symbol = r.rhs[i.dot]
          if (!outgoing.has(symbol)) outgoing.set(symbol, [])
          outgoing.get(symbol)!.push({ ...i, dot: i.dot + 1 })
        }
      }
      // Number canonical LR(1) states by the first occurrence of each
      // transition in the item set. This makes their paths directly
      // comparable to the lecture's construction; table columns stay fixed.
      const byItem = order ? order === 'items' : lookahead
      for (const s of byItem ? outgoing.keys() : columns)
        if (outgoing.has(s)) {
          const dest = intern(outgoing.get(s)!)
          put(row, s, (g.first.has(s) ? '' : 's') + dest)
        }
    }
  }
  if (mode === 'LALR(1)') {
    const merged = mergeCores(states, rows)
    states = merged.states
    rows = merged.rows
    origins = merged.origins
  }
  const conflicts: [string, string][] = []
  for (const [key, row] of rows)
    for (const [col, actions] of row) if (actions.length > 1) conflicts.push([key, col])
  return { grammar: g, rows, columns, conflicts, states, mode, origins }
}

export function formatItem(i: Item, g: Grammar) {
  const r = g.rules[i.rule],
    rhs = r.rhs.slice()
  rhs.splice(i.dot, 0, '·')
  return r.left + ' → ' + rhs.join('') + (i.look ? ', ' + i.look : '')
}

export type Stack = { symbols: string[]; states: string[]; cursor: number }
export const initialStack = (t: Table): Stack =>
  t.mode === 'LL(1)'
    ? { symbols: [END, t.grammar.start], states: [], cursor: 0 }
    : { symbols: [], states: ['0'], cursor: 0 }
export type Move = {
  row: string
  look: string
  note: string
  status: 'accept' | 'error' | 'step' | 'choose'
  choices?: string[]
  next?: Stack
}
export function actionName(action: string, g: Grammar) {
  return action[0] === 'p' ? ruleText(g.rules[Number(action.slice(1))]) : action
}

/** One action at a time, even for nullable or conflicting grammars. No guessed resolution. */
export function move(t: Table, s: Stack, input: string, choice?: string): Move {
  const { grammar: g } = t
  const ll = t.mode === 'LL(1)'
  const symbols = s.symbols.slice(),
    states = s.states.slice(),
    cursor = s.cursor
  const tape = Array.from(input.replace(/\s+/gu, ''))
  const row = (ll ? symbols : states).at(-1)!,
    look = tape[cursor] ?? END
  const error = (note: string): Move => ({ row, look, status: 'error', note })
  const accepted: Move = { row, look, status: 'accept', note: '接受。输入已读完，分析成功。' }
  const step = (note: string, consume = false): Move => ({
    row,
    look,
    status: 'step',
    note,
    next: { symbols, states, cursor: cursor + Number(consume) },
  })
  if (cursor < tape.length && !g.letters.includes(look)) {
    return error(look === END ? '不需要手动输入 #。' : '字符 ' + look + ' 不在文法的终结符中。')
  }
  if (ll && !g.first.has(row)) {
    if (row !== look) return error('栈顶为 ' + row + '，无法与 ' + look + ' 匹配。')
    if (row === END) return accepted
    symbols.pop()
    return step('匹配 ' + row + '，弹栈并向右读取一个字符。', true)
  }
  const cell = t.rows.get(row)?.get(look)
  if (!cell) return error('查表 [' + row + ', ' + look + '] 为空，拒绝该输入。')
  if (cell.length > 1 && (!choice || !cell.includes(choice))) {
    return {
      row,
      look,
      status: 'choose',
      note: '该格存在冲突。按你的消歧约定选择这一步的动作。',
      choices: cell,
    }
  }
  const action = choice && cell.includes(choice) ? choice : cell[0]
  if (action === 'acc') return accepted
  const number = Number(action.slice(1))
  if (action[0] === 's') {
    symbols.push(look)
    states.push(String(number))
    return step(action + '：移进 ' + look + ' 和状态 ' + number + '，读头前进一位。', true)
  }
  const rule = g.rules[number]
  if (ll) {
    symbols.pop()
    symbols.push(...rule.rhs.slice().reverse())
    return step(
      '选择 ' +
        ruleText(rule) +
        (rule.rhs.length ? '，逆序压入右部，输入不动。' : '，只弹出栈顶，输入不动。'),
    )
  }
  const size = rule.rhs.length
  symbols.splice(symbols.length - size)
  states.splice(states.length - size)
  const top = states.at(-1)!
  const next = t.rows.get(top)?.get(rule.left)?.[0]
  if (next === undefined) return error('归约后没有相应的 GOTO 项。')
  symbols.push(rule.left)
  states.push(next)
  return step(
    action +
      '：用 ' +
      ruleText(rule) +
      ' 归约，弹出 ' +
      size +
      ' 对符号和状态，再查 GOTO[' +
      top +
      ', ' +
      rule.left +
      '] = ' +
      next +
      '。',
  )
}
