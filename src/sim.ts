/** Small executable models used inside the teaching slides. They never run input as code. */
export function lex(input: string) {
  const keywords = new Set(
    'int float char long unsigned void if else for do while break continue return const double switch case default struct sizeof short static auto signed enum extern typedef union goto register volatile'.split(
      ' ',
    ),
  )
  const matches = input.matchAll(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|[a-zA-Z_]\w*|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])'|>>=|<<=|==|!=|<=|>=|\+\+|--|&&|\|\||\+=|-=|\*=|\/=|%=|<<|>>|&=|\|=|\^=|->|\S/gu,
  )
  const result = []
  for (const match of matches) {
    const value = match[0]
    const kind = keywords.has(value)
      ? '关键字'
      : /^[a-z_]/i.test(value)
        ? '标识符'
        : /^(\d|\.\d|["'])/.test(value)
          ? '常数'
          : /^\/[*/]/.test(value)
            ? '预处理'
            : /^[,;()[\]{}]$/.test(value)
              ? '界符'
              : /^[+\-/*.=<>!&|^%?:~]/.test(value)
                ? '运算符'
                : '未识别'
    result.push({ value, kind })
  }
  return result
}

export type Frame = { stack: string; rest: string; action: string; note: string; ok?: boolean }
const fail = (stack: string, rest: string, note: string): Frame => ({
  stack,
  rest,
  action: '报错',
  note,
  ok: false,
})

/** LL(1) grammar: S → Ab, A → aA | ε. Stack top is on the right. */
export function predict(input: string): Frame[] {
  if (/[^ab]/.test(input)) return [fail('#S', input, '本例的输入字母表只有 a、b，不需要手动输入结束符。')]
  const frames: Frame[] = []
  const stack = ['#', 'S']
  let rest = input + '#'
  while (stack.length) {
    const top = stack.at(-1)!
    const s = stack.join(' ')
    const look = rest[0]
    const record = (action: string, note: string) => frames.push({ stack: s, rest, action, note })
    if (top === '#' && look === '#') {
      frames.push({ stack: s, rest, action: '接受', note: '栈和输入同时到达结束标记，匹配成功。', ok: true })
      break
    }
    if (top === look) {
      record('匹配 ' + top, '终结符相同，弹出栈顶并将输入向右移动一位。')
      stack.pop()
      rest = rest.slice(1)
    } else if (top === 'S' && look !== '#') {
      record('S → Ab', '查表展开 S，先压 b 后压 A，输入不动。')
      stack.pop()
      stack.push('b', 'A')
    } else if (top === 'A' && look === 'a') {
      record('A → aA', 'a 在 FIRST(aA) 中，先压 A 后压 a。')
      stack.pop()
      stack.push('A', 'a')
    } else if (top === 'A' && look === 'b') {
      record('A → ε', 'b 在 FOLLOW(A) 中，A 可以展开为空，当前输入不动。')
      stack.pop()
    } else {
      frames.push(
        fail(
          s,
          rest,
          top === '#'
            ? '分析栈已经到达栈底，还有多余的输入。'
            : '不能用 ' + look + ' 匹配栈顶 ' + top + '。本例允许零个或多个 a，末尾必须恰有一个 b。',
        ),
      )
      break
    }
  }
  return frames
}

/** S′ → S, (1) S → aA, (2) A → b. The combined stack displays symbols and states. */
export function shiftReduce(input: string): Frame[] {
  if (/[^ab]/.test(input)) return [fail('0', input, '只输入 a 或 b，结束符 # 由分析器添加。')]
  const frames: Frame[] = []
  let rest = input + '#'
  const states = [0],
    symbols: string[] = []
  const rules = [
    ['S′', 1],
    ['S', 2],
    ['A', 1],
  ] as const
  const table: Record<number, Record<string, string>> = {
    0: { a: 's1' },
    1: { b: 's3' },
    2: { '#': 'acc' },
    3: { a: 'r2', b: 'r2', '#': 'r2' },
    4: { a: 'r1', b: 'r1', '#': 'r1' },
  }
  const go: Record<number, Record<string, number>> = { 0: { S: 2 }, 1: { A: 4 } }
  while (states.length) {
    const top = states.at(-1)!
    const stack = states.map((state, i) => (i ? symbols[i - 1] + ' ' + state : state)).join(' ')
    const action = table[top][rest[0]]
    if (!action) {
      frames.push(
        fail(stack, rest, 'ACTION[' + top + ', ' + rest[0] + '] 为空，无法继续。本例的文法只生成 ab。'),
      )
      break
    }
    if (action === 'acc') {
      frames.push({ stack, rest, action: '接受', note: '到达 S′ → S · 且输入为 #，分析成功。', ok: true })
      break
    }
    const number = Number(action[1])
    if (action.startsWith('s')) {
      frames.push({ stack, rest, action, note: '移进 ' + rest[0] + ' 和状态 ' + number + '，读头前进一位。' })
      states.push(number)
      symbols.push(rest[0])
      rest = rest.slice(1)
    } else {
      const [left, width] = rules[number]
      states.splice(-width)
      symbols.splice(-width)
      const old = states.at(-1)!
      const next = go[old][left]
      frames.push({
        stack,
        rest,
        action,
        note:
          '用 ' +
          (number === 2 ? 'A → b' : 'S → aA') +
          ' 归约，弹出 ' +
          width +
          ' 对符号与状态，再查 GOTO[' +
          old +
          ', ' +
          left +
          '] = ' +
          next +
          '。',
      })
      states.push(next)
      symbols.push(left)
    }
  }
  return frames
}

export const machines = {
  subsets: {
    initial: 'A',
    end: 'C',
    transitions: { A: { a: 'B', b: 'A' }, B: { a: 'B', b: 'C' }, C: { a: 'B', b: 'A' } },
  },
  parity: { initial: 'E', end: 'E', transitions: { E: { 0: 'E', 1: 'O' }, O: { 0: 'O', 1: 'E' } } },
}

export function automate(input: string, subset: boolean) {
  const machine = machines[subset ? 'subsets' : 'parity']
  const table: Record<string, Record<string, string>> = machine.transitions
  const states = [machine.initial]
  for (const c of input) {
    const dest = table[states.at(-1)!][c]
    if (!dest) return []
    states.push(dest)
  }
  return states
}
