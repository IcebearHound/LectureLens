import type { Activity, Deck } from '../model'
import type { Exercise } from './solver.worker'
import type { ParseMode } from './grammar'
import type { ItemTrace } from '../atlas/ItemReader'

// Transcribed from the original slides, not from lossy PDF math text.
// Each entry names only the pages on which that example is being worked.
export type CourseExercise = {
  code: string
  fromDeck?: string
  pages: number[]
  label: string
  note: string
  task: Exercise
}

function exercise(
  code: string,
  pages: number[],
  kind: Activity,
  label: string,
  source: string,
  input: string,
  note: string,
  mode: ParseMode = 'LL(1)',
): CourseExercise {
  return {
    code,
    pages,
    label,
    note,
    task: {
      kind,
      source,
      mode,
      registers: 2,
      word: kind === 'block' ? '' : input,
      outputs: kind === 'block' ? input : '',
      ...(kind === 'lr' ? { order: 'items' as const } : {}),
    },
  }
}
const repeated = '(a|b)*(aa|bb)(a|b)*'
const parity = '((10|01)(00|11)*(10|01)|00|11)*'
const arithmetic = 'E → E+T | T\nT → T*P | P\nP → F^P | F\nF → (E) | i'
const needLook = 'S → aAaAb | aBb\nA → a\nB → a'
const twoParts = 'S → QQ\nQ → oQ | p'
export const courseExamples: CourseExercise[] = [
  exercise(
    '02',
    [48],
    'regex',
    '0、1 的个数都为偶数',
    parity,
    '010010',
    '试试空串和 01。两个计数的奇偶性共有四种组合。',
  ),
  exercise(
    '03',
    [35, 34, 45, 46, 47, 48, 49, 66, 67, 68, 109, 113],
    'regex',
    '出现连续的 aa 或 bb',
    repeated,
    'abaa',
    '按 Thompson 法建图，中间状态不必和手绘图相同。用 abab 和 abba 检查语言，再比较最小 DFA。',
  ),
  exercise(
    '03',
    [50, 51, 52, 53, 54, 55, 56, 57, 73, 74, 75],
    'regex',
    '偶偶串的确定化',
    parity,
    '010010',
    '按两个字符分组，01 或 10 同时翻转两项奇偶性。看最小化后哪些状态能合并。',
  ),
  exercise(
    '03',
    [78],
    'regex',
    '作业 3-1 · 变量声明',
    '(i|r)v(,v)*',
    'iv,v',
    'i、r 表示类型，v 表示名字。逗号是输入字符，原题星号后的分号按行文标点处理。',
  ),
  exercise(
    '04',
    [29],
    'll',
    '多级可空与 FIRST',
    'S → ABCDE\nA → a | ε\nB → bC | ε\nC → DE | ε\nD → Ec | ε\nE → dA | ε',
    'abc',
    '把每个可空符号后面的 FIRST 也向前传。能求出 FIRST 不代表这个文法满足 LL(1)。',
  ),
  exercise(
    '04',
    [34, 40, 44, 45],
    'll',
    '表达式的预测分析',
    'E → TE′\nE′ → +TE′ | ε\nT → FT′\nT′ → *FT′ | ε\nF → (E) | i',
    'i+(i+i)*i',
    '第 44 页的 x+(y+z)*2 已按词法类别替换：x、y、z 和 2 均按 i 匹配。',
  ),
  exercise(
    '04',
    [47, 48, 49, 50, 51, 52],
    'll',
    '提取左因子之后的 else',
    'S → ibtSA | s\nA → eS | ε',
    'ibtibtses',
    '使用 i、b、t、e、s 依次代表 if、条件、then、else 和简单语句。遇到 e 时，试试优先选择 A → eS。',
  ),
  exercise(
    '04',
    [122, 126],
    'lr',
    'abbc 的移进与归约',
    'S → aA\nA → bA | c',
    'abbc',
    '先从栈顶归约 c。每次归约 bA 时，从弹栈后的状态查 GOTO。',
    'LR(0)',
  ),
  exercise(
    '04',
    [128, 129],
    'lr',
    '表达式 · LR(0) 冲突',
    arithmetic,
    'i+i*i^i',
    '先找出冲突列，再把分析方法改成 SLR(1)，看哪些归约被 FOLLOW 限制。',
    'LR(0)',
  ),
  exercise(
    '04',
    [135, 136],
    'lr',
    '表达式 · SLR 表',
    arithmetic,
    'i+i*i^i',
    '和第 129 页用相同的项目集。切回 LR(0)，比较 * 和 ^ 列上的动作。',
    'SLR(1)',
  ),
  exercise(
    '04',
    [138, 139, 140, 141],
    'lr',
    'SLR 的归约冲突',
    needLook,
    'aab',
    '输入 aab 和 aaaab。比较 A、B 的 FOLLOW 集，再改成 LR(1) 验证。',
    'SLR(1)',
  ),
  exercise(
    '04',
    [147, 150, 151],
    'lr',
    '用展望符区分两个 a',
    needLook,
    'aaaab',
    '在 I5 读 a 和 b 时分别选哪条归约？把输入改成 aab，再走一遍。',
    'LR(1)',
  ),
  exercise(
    '04',
    [154, 156],
    'lr',
    '同心集合并成功',
    twoParts,
    'oopp',
    '对照第 154 页，I3 和 I6 的核心相同。合并时按项目合并展望符。',
    'LALR(1)',
  ),
  exercise(
    '04',
    [157],
    'lr',
    '同心集合并引入冲突',
    'S → aAd | bBd | bAe | aBe\nA → c\nB → c',
    'acd',
    '改用 LR(1) 对照 I6、I9。核对第 12 步：I5 中圆点后是 e，沿 e 到 I11。',
    'LALR(1)',
  ),
  exercise(
    '04',
    [160, 161, 162],
    'lr',
    '悬空 else',
    'S → iSeS | iS | a',
    'iiaeia',
    'i 表示 if 条件 then，e 表示 else，a 表示简单语句。发生移进与归约冲突时，优先移进对应就近匹配。',
    'LR(1)',
  ),
  exercise(
    '04',
    [165, 166, 167, 168, 169, 170, 171],
    'lr',
    '二义表达式的消歧',
    'E → E+E | E*E | (E) | i',
    'i*(i+i*i)*i',
    '原表已按优先级和结合性消歧。这里先保留冲突：乘法比加法优先，同级左结合。',
    'LR(1)',
  ),
  exercise(
    '08',
    [84],
    'block',
    '合并常量和重复运算',
    '$1 = 3\n$2 = 2 * $1\n$3 = x * y\na = $2 * $3\nb = a\n$4 = 2 * $1\n$5 = x * y\n$6 = $4 * $5\n$7 = y - x\nb = $6 * $7',
    'a,b',
    '先看 $2、$4 为什么指向同一结点，再找出被后续赋值覆盖的 b。假设出口要保留 a、b。',
  ),
  exercise(
    '08',
    [85],
    'block',
    '同名变量的不同值',
    '$1 = a * b\n$2 = 2 * 3\n$3 = $1 - $2\nx = $3\nc = 5\n$4 = a * b\nc = 2\n$5 = 18 + c\n$6 = $4 * $5\ny = $6\n$4 = $1 * $5\n$1 = y',
    'x,y,c',
    '先按出口保留 x、y、c 推演。添加 $1、$4 再观察临时名和旧值的去向。',
  ),
  exercise(
    '08',
    [93],
    'block',
    '作业 8-2 · 基本块 DAG',
    '$1 = x + y\n$2 = x - y\nu = $1 * $2\n$3 = x + y\n$4 = x - y\nv = $3 * $4\n$1 = $1 + u\n$3 = $3 + v\nu = $1 * $3',
    'u,v',
    '采用作业 8-2 表格的九条四元式。假设出口只保留 u、v，检查 $1 和 $3 的旧值分别用了几次。',
  ),
  exercise(
    '11',
    [52],
    'block',
    '作业 11-1 · 两个寄存器',
    'T1 = x + y\nT2 = x - y\nu = T1 * T2\nT1 = x - y\nT2 = x + y\nT3 = x * y\nT1 = T2 * T1\nv = T1 * T3',
    'u,v',
    '按 T1 至 T3 是临时量、u 和 v 要写回、x 和 y 不改写推演。可比较不同的合法指令顺序。',
  ),
]

export function forPage(deck: Pick<Deck, 'id' | 'code' | 'kind'>, n: number) {
  if (deck.kind !== 'lecture' || deck.id !== 'compiler-' + deck.code) return
  return courseExamples.find((s) => s.code === deck.code && s.pages.includes(n))
}

export function fromItems(deck: Deck, n: number, trace?: ItemTrace): CourseExercise | undefined {
  if (!trace || deck.kind !== 'lecture') return
  return {
    ...exercise(
      deck.code,
      [n],
      'lr',
      '从项目集还原文法',
      trace.grammar,
      trace.word,
      '从本页项目还原产生式。输入串取一个最短例子；重算时状态编号可能不同，请按项目内容对照。',
      trace.mode,
    ),
    fromDeck: deck.id,
  }
}
