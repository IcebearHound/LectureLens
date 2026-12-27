// P44: ^ denotes exponentiation in these examples, not bitwise XOR.
// @ is unary minus, as in the chapter's three-address code.
const levels = [
  ['=', ':='],
  ['?', '?:'],
  ['∨'],
  ['∧'],
  ['¬'],
  ['|'],
  ['⊕'],
  ['&'],
  ['==', '≠'],
  ['<', '≤', '>', '≥'],
  ['<<', '>>'],
  ['+', '-'],
  ['*', '/', '%'],
  ['^', '@'],
  ['~'],
]
const precedence = new Map(levels.flatMap((row, i) => row.map((s) => [s, i] as const)))
const unary = new Set(['@', '~', '¬'])
const right = new Set(['^', '?', '=', ':='])
const nonAssociative = new Set(['<', '≤', '>', '≥', '==', '≠'])
const substitutions = new Map([
  ['**', '^'],
  ['×', '*'],
  ['∗', '*'],
  ['÷', '/'],
  ['−', '-'],
  ['<=', '≤'],
  ['>=', '≥'],
  ['!=', '≠'],
  ['<>', '≠'],
  ['&&', '∧'],
  ['||', '∨'],
  ['!', '¬'],
  ['not', '¬'],
  ['and', '∧'],
  ['or', '∨'],
])
const tokens = (s: string) =>
  (s.match(/[A-Za-z_]\w*|\d+(?:\.\d+)?|\*\*|[<>!:=]=|\?:|<>|<<|>>|&&|\|\||\S/gu) || []).map(
    (t) => substitutions.get(t) || t,
  )
const atom = (s: string) => /^[\w]/.test(s)

export type Frame = { read: string; reason: string; stack: string[]; output: string[] }

// Produce the intermediate states and the parsed grouping from one operator
// stack. No source or student expression is ever executed.
export function postfix(input: string) {
  const source = tokens(input)
  if (!source.length) throw new Error('请输入一个中缀表达式。')
  if (source.length > 90) throw new Error('请先拆成不超过 90 个符号的小式子。')
  const frames: Frame[] = []
  const stack: string[] = [],
    output: string[] = [],
    parts: string[] = []
  let operand = true,
    operands = 0
  const take = () => {
    const op = stack.pop()!
    if (op === '(') throw new Error('左括号没有配对，请补上右括号。')
    if (op === '?') throw new Error('条件运算缺少对应的冒号和假分支。')
    const b = parts.pop()!
    if (op === '?:') {
      const yes = parts.pop()!
      parts.push('(' + parts.pop() + ' ? ' + yes + ' : ' + b + ')')
    } else if (unary.has(op)) parts.push('(' + (op === '@' ? '-' : op) + b + ')')
    else parts.push('(' + parts.pop() + ' ' + op + ' ' + b + ')')
    output.push(op)
    return op
  }
  const save = (read: string, reason: string) =>
    frames.push({ read, reason, stack: [...stack], output: [...output] })
  for (let op of source) {
    if (op === '-' && operand) op = '@'
    if (atom(op)) {
      if (!operand) throw new Error('两个操作数之间缺少运算符。')
      output.push(op)
      parts.push(op)
      operands++
      operand = false
      save(op, '操作数直接写入输出，运算符栈不变。')
    } else if (op === '(' || unary.has(op)) {
      if (!operand) throw new Error('左括号或前缀运算符前缺少运算符。')
      stack.push(op)
      save(
        op,
        op === '('
          ? '左括号入栈，先处理括号内的部分。'
          : op === '@'
            ? '此处还没有左操作数，负号是一元运算，记作 @ 入栈。'
            : '一元运算符先入栈，等待它的操作数。',
      )
    } else if (op === ')') {
      if (operand || !stack.includes('(')) throw new Error('请检查空括号、缺失的操作数或多余的右括号。')
      const popped = []
      while (stack.at(-1) !== '(') popped.push(take())
      stack.pop()
      save(
        op,
        (popped.length ? '依次输出 ' + popped.join('、') + '。' : '') + '弹出配对的左括号，括号本身不输出。',
      )
    } else if (op === ':') {
      if (operand) throw new Error('冒号前缺少真分支的值。')
      const popped = []
      while (stack.length && stack.at(-1) !== '?' && stack.at(-1) !== '(') popped.push(take())
      if (stack.at(-1) !== '?') throw new Error('冒号没有匹配的问号。')
      stack[stack.length - 1] = '?:'
      operand = true
      save(
        op,
        (popped.length ? '依次输出 ' + popped.join('、') + '。' : '') +
          '真分支已读完，将匹配的 ? 记作 ?:，等假分支完成后再输出。',
      )
    } else {
      if (op === '?:') throw new Error('问号和冒号之间还要写出真分支。')
      if (!precedence.has(op)) throw new Error('暂不支持符号「' + op + '」。请对照本章的运算符表。')
      if (operand) throw new Error(op + ' 前缺少左操作数。')
      const reasons = []
      while (stack.length && stack.at(-1) !== '(' && stack.at(-1) !== '?') {
        const top = stack.at(-1)!
        const diff = precedence.get(top)! - precedence.get(op)!
        if (diff < 0) {
          reasons.push(op + ' 比栈顶 ' + top + ' 优先，暂不弹栈。')
          break
        }
        if (diff === 0 && nonAssociative.has(op))
          throw new Error('本章约定同级关系运算不可结合，请加括号明确分组。')
        if (diff === 0 && right.has(op)) {
          reasons.push('同级且右结合，新读到的 ' + op + ' 应先算。保留栈顶 ' + top + '，不弹出。')
          break
        }
        reasons.push((diff === 0 ? '同级且左结合' : '栈顶优先级更高') + '，先输出 ' + take() + '。')
      }
      stack.push(op)
      operand = true
      save(op, reasons.join('') + '将 ' + op + ' 压栈。')
    }
  }
  if (operand) throw new Error('式子还缺少一个操作数。')
  while (stack.length) {
    const op = take()
    save('收尾', '从栈顶弹出 ' + op + ' 并输出。' + (stack.length ? '继续清栈。' : '栈已空，转换完成。'))
  }
  return { frames, answer: output.join(' '), grouping: parts[0], operands }
}

export function compareAnswer(text: string, answer: string) {
  const expected = answer.split(' ')
  const compact = !/\s/.test(text.trim()) && expected.every((t) => t.length === 1)
  const actual = compact ? [...text.trim()].map((t) => substitutions.get(t) || t) : tokens(text)
  const i = expected.findIndex((t, j) => t !== actual[j])
  if (i < 0) return actual.length === expected.length ? '正确。' : '式子已完成，末尾多写了符号。'
  return (
    '从第 ' +
    (i + 1) +
    ' 个符号开始不一致。' +
    (actual[i] ? '请检查「' + actual[i] + '」的位置。' : '后面还有未写出的部分。')
  )
}
