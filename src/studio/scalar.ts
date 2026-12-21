/** Small arithmetic language, shared by the MCP verifier and browser.
 * No JS, property access, dynamic code, symbolic simplification or fitting.
 * Unknown/ambiguous TeX stays in the original lesson, never an approximation.
 */
import type { Experiment } from './types.ts'
type Numeric = (values: ReadonlyMap<string, number>) => number
export type Equation = {
  source: string
  output: string
  variables: string[]
  argument?: string
  evaluate: Numeric
}
type Token = { kind: 'symbol' | 'number' | 'operation' | 'function'; text: string }
const symbolPattern =
  /^(?:\\(?:wide)?(?:hat|bar|tilde)\s*)?(?:[a-zA-Zα-ωΑ-Ω]|\\(?:alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega)(?![a-zA-Z])|\\mathrm\{const\d*\})(?:_(?:\{[a-zA-Z0-9]+\}|[a-zA-Z0-9]))?(?:\^\+|')?/
const finite = (v: number) => (Number.isFinite(v) ? v : NaN)
const mathFunctions: Record<string, (n: number) => number> = {
  sqrt: Math.sqrt,
  ln: Math.log,
  sin: Math.sin,
  cos: Math.cos,
  exp: Math.exp,
  abs: Math.abs,
}
const canonical = (s: string) =>
  s
    .trim()
    .replace(/_\{([a-zA-Z0-9])\}/g, '_$1')
    .replace(/(\\(?:wide)?(?:hat|bar|tilde))\s+(?=\\)/g, '$1')
export const symbol = (text: string) => {
  const name = canonical(text)
  return symbolPattern.exec(name)?.[0] === name ? name : undefined
}
const fail = (): never => {
  throw Error('请用明确的标量等式，例如 y=a x^2+b，或用分数、根号和括号写清运算顺序。')
}
function tokens(source: string) {
  if (!source || source.length > 800) fail()
  let text = source
    .replace(/\\(?:left|right|big|Big)(?![a-zA-Z])/g, '')
    .replace(/\\(?:[,;! ]|quad\b)/g, ' ')
    .replace(/−/g, '-')
    .replace(/(?:[×·]|\\(?:times|cdot)(?![A-Za-z]))/g, '*')
    .replace(/÷/g, '/')
    .replace(/\\(?:d|t)?frac\s*(\d)\s*(\d)/g, '\\frac{$1}{$2}')
    .replace(/\\(?:d|t)?frac\s*(\d)\s*\{/g, '\\frac{$1}{')
    .trim()
  const parts: Token[] = []
  while (text) {
    // Do not silently turn an unsupported function or a word (e.g. rate)
    // into a product of letters. Longer products can use explicit spacing.
    if (/^[a-zA-Z]{3}/.test(text)) fail()
    let kind: Token['kind'] = 'operation'
    let value: string
    const fn = /^\\(sqrt|ln|cos|sin|exp|abs|[dt]?frac|min|max|pi)(?![a-zA-Z])/.exec(text)
    const num = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(text)
    const id = symbolPattern.exec(text)
    if (fn) {
      kind = 'function'
      value = fn[0]
    } else if (num) {
      kind = 'number'
      value = num[0]
    } else if (id) {
      kind = 'symbol'
      value = id[0]
    } else if ('+-*/^{}()[],'.includes(text[0])) value = text[0]
    else return fail()
    parts.push({ kind, text: canonical(value) })
    text = text.slice(value.length).trimStart()
  }
  return parts
}
function expression(text: string) {
  const list = tokens(text)
  let i = 0
  const variables = new Set<string>()
  const next = () => list[i]?.text
  const accept = (s: string) => (next() === s ? (i++, true) : false)
  const expect = (s: string) => {
    if (!accept(s)) fail()
  }
  function group(): Numeric {
    if (!['{', '(', '['].includes(next())) return fail()
    const end = { '(': ')', '{': '}', '[': ']' }[list[i++].text]!
    const f = sum()
    expect(end)
    return f
  }
  function atom(): Numeric {
    const token = list[i]
    if (!token) return fail()
    if (token.kind === 'operation') return group()
    i++
    if (token.kind === 'number') {
      const n = Number(token.text)
      if (!Number.isFinite(n)) return fail()
      return () => n
    }
    if (token.kind === 'symbol') {
      if (/^[a-zA-Z]$/.test(token.text) && next() === '(') fail()
      variables.add(token.text)
      return (m) => m.get(token.text) ?? NaN
    }
    const name = token.text.slice(1)
    if (name === 'pi') return () => Math.PI
    if (name.endsWith('frac')) {
      const a = group(),
        b = group()
      return (m) => finite(a(m) / b(m))
    }
    if (name === 'min' || name === 'max') {
      const end = { '(': ')', '{': '}', '[': ']' }[next()]
      if (!end) return fail()
      i++
      const args = [sum()]
      while (accept(',')) args.push(sum())
      expect(end)
      const fn = name === 'min' ? Math.min : Math.max
      return (m) => fn(...args.map((x) => x(m)))
    }
    const f = group()
    return (m) => finite(mathFunctions[name](f(m)))
  }
  function unary(): Numeric {
    if (accept('-')) {
      const f = unary()
      return (m) => -f(m)
    }
    if (accept('+')) return unary()
    const a = atom()
    if (!accept('^')) return a
    const braces = accept('{')
    const sign = accept('-') ? -1 : 1
    if (list[i]?.kind !== 'number') return fail()
    const b = Number(list[i++].text) * sign
    if (!Number.isSafeInteger(b) || Math.abs(b) > 24 || next() === '^') return fail()
    if (braces) expect('}')
    return (m) => {
      const x = a(m)
      return !Number.isFinite(x) || (!x && !b) ? NaN : finite(Math.pow(x, b))
    }
  }
  function product(): Numeric {
    let result = unary(),
      fraction = false
    while (i < list.length && !['+', '-', ')', '}', ']', ','].includes(next())) {
      const a: Numeric = result
      const divide = accept('/')
      const multiply = !divide && accept('*')
      if (!divide && !multiply && (fraction || list[i]?.kind === 'number')) return fail()
      const b = unary()
      result = divide ? (m) => finite(a(m) / b(m)) : (m) => finite(a(m) * b(m))
      fraction = divide
    }
    return result
  }
  function sum(): Numeric {
    let result = product()
    while (next() === '-' || next() === '+') {
      const a: Numeric = result
      const minus = list[i++].text === '-'
      const b = product()
      result = minus ? (m) => finite(a(m) - b(m)) : (m) => finite(a(m) + b(m))
    }
    return result
  }
  const f = sum()
  if (i !== list.length) fail()
  const evaluate: Numeric = (m) => {
    const n = f(m)
    return Number.isFinite(n) ? n : NaN
  }
  return { evaluate, variables: [...variables] }
}

export function compile(source: string): Equation {
  if (typeof source !== 'string' || source.length > 840) return fail()
  const parts = source.split('=').map((s) => s.trim())
  if (parts.length !== 2) fail()
  const [output, rhs] = parts
  const call = /^([^()]+)\(([^()]+)\)$/.exec(output)
  const argument = (call && symbol(call[2])) || undefined
  if (call ? !argument || !symbol(call[1]) : !symbol(output)) fail()
  const result = expression(rhs)
  if (
    !result.variables.length ||
    result.variables.includes(canonical(output)) ||
    (argument && !result.variables.includes(argument))
  )
    fail()
  return { source, output, argument, ...result }
}

export function checkExperiment(e: Experiment) {
  const fn = compile(e.equation)
  const values = new Map<string, number>()
  if (!Array.isArray(e.controls)) fail()
  for (const c of e.controls) {
    const variable = typeof c?.symbol === 'string' && symbol(c.symbol)
    if (!variable || !fn.variables.includes(variable) || values.has(variable))
      throw Error('变量名必须与等式右边一致，且不能重复。')
    if (
      ![c.min, c.initial, c.max].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e100) ||
      !(c.min < c.max && c.min <= c.initial && c.initial <= c.max)
    )
      throw Error(variable + ' 的演示值或可调范围不对。')
    values.set(variable, c.initial)
  }
  const missing = fn.variables.filter((v) => !values.has(v))
  if (missing.length) throw Error('缺少可调参数：' + missing.join('、'))
  if (typeof e.axis !== 'string' || !values.has(canonical(e.axis)))
    throw Error('请选择等式右边的一个参数做横轴。')
  if (!Number.isFinite(fn.evaluate(values))) throw Error('请换一组能让公式算出实数的初始值。')
  return { fn, values, axis: canonical(e.axis) }
}
