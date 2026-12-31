import type { Book, Guide, Page } from '../model'
import { compilerEdition } from '../lens/compiler.ts'
import { mlEdition } from './paperIndex.ts'
import { mlFocus, mlReview } from './mlPriorities.ts'
import originals from '../../site/compiler-originals.json' with { type: 'json' }

// These are first-pass study suggestions, not personal marks or visibility rules.
// One-based original pages, including the PDF. Sections marked “不讲” in the
// course guides keep their covers instead of acquiring a second recommendation.
export const levels = ['核心', '重点', '了解', '可跳过'] as const
export type Priority = (typeof levels)[number]
export type Span = [first: number, last: number, level: Priority, cue: string, exercise?: '作业']
export const priorities: Record<string, Span[]> = {
  '01': [
    [9, 11, '了解', '分清编译器、解释器和汇编器的输入与输出。'],
    [12, 19, '可跳过', '先略过 T 形图、自编译和移植。'],
    [21, 50, '可跳过', '不必逐一记忆语言分类和各语言的语法。'],
    [52, 94, '可跳过', '汇编细节先略过。目标代码题用第 11 章的指令模型。'],
    [96, 98, '了解', '看懂中间代码连接哪两个阶段。'],
    [99, 101, '重点', '简答与计算：按优先级和结合性把中缀式写成后缀式。'],
    [103, 103, '了解', '区分语法树和共享子表达式的 DAG。'],
    [105, 109, '重点', '综合 2.4：拆分表达式，按运算顺序写四元式。'],
    [111, 123, '重点', '流程图必考。照 P112 默画五个阶段、输入输出、符号表管理和错误处理。'],
    [125, 126, '了解', '区分阶段与遍，知道前端和后端各做什么。'],
    [127, 127, '重点', '先做作业 1-1、1-2：默画编译过程，再写后缀式。', '作业'],
    [129, 139, '可跳过', '集合与图论按需回查，不必专练可达矩阵。'],
  ],
  '02': [
    [4, 15, '了解', '分清空串与空集，能读懂文法的四个组成部分。'],
    [17, 18, '重点', '写最左、最右推导，把最右推导倒过来做规范归约。'],
    [20, 29, '了解', '看懂文法生成的语言，能辨认正规文法和上下文无关文法。'],
    [31, 38, '重点', '简答与计算：画树，找短语、直接短语和句柄。'],
    [39, 44, '重点', '简答与计算：用同一个句子的两棵不同语法树证明二义性。'],
    [46, 51, '重点', '综合 2.1：分清选择、连接和闭包，能化简正规式。'],
    [53, 59, '可跳过', '先略过复杂文法设计，直接看 P61–62 的优先级和结合性。'],
    [61, 62, '重点', '综合 2.3：根据优先级和结合性解决分析表冲突。'],
    [63, 63, '重点', '先做作业 2-1、2-2：找句柄、证明二义性。'],
  ],
  '03': [
    [4, 7, '重点', '能说明词法分析过程：读入字符，识别单词并输出单词符号。'],
    [9, 17, '了解', '看懂状态转换图，双缓冲和超前搜索的实现可略过。'],
    [19, 36, '重点', '综合 2.1：区分 DFA 和 NFA，判断输入串是否被接受。'],
    [38, 57, '重点', '综合 2.1：单符化后求 ε 闭包，逐行填子集转移表。'],
    [59, 77, '重点', '综合 2.1：去掉不可达状态，再反复细分等价类。'],
    [78, 78, '重点', '作业 3-1：从正规式一路做到最小 DFA。'],
    [80, 83, '重点', '简答与计算：消去中间状态，从 FA 写出正规式。'],
    [84, 87, '重点', '综合 2.1：会画选择、连接和闭包的 NFA，不必背等价性证明。'],
  ],
  '04': [
    [2, 3, '重点', '能说明语法分析过程，区分自上而下推导与自下而上归约。'],
    [5, 10, '了解', '看懂回溯和左递归为什么会妨碍预测。'],
    [12, 21, '重点', '简答与计算：直接和间接左递归都要会消除。'],
    [23, 25, '重点', '提取左公因子，注意保留空候选式。'],
    [27, 35, '重点', '综合 2.2：算 FIRST、FOLLOW，检查可空前缀和结束符。'],
    [37, 52, '重点', '综合 2.2：填预测表、处理悬空 else，写出识别过程。'],
    [54, 56, '可跳过', '不必手写递归下降程序，预测分析栈仍要会写。'],
    [57, 57, '重点', '作业 4-1：从消除左递归做到 LL(1) 句子识别。'],
    [98, 101, '了解', '理解 LR 读入顺序和归约方向。'],
    [102, 126, '重点', '综合 2.3：练拓广、闭包、GOTO、填表和识别。补考一般侧重 LR(0)。'],
    [128, 132, '重点', '综合 2.3：找到 LR(0) 表中的冲突格，判断冲突类型。'],
    [134, 141, '可跳过', '正考先做 P143–151 的 LR(1)，有余力再练 SLR(1)。'],
    [143, 151, '重点', '综合 2.3：正考一般侧重 LR(1)。算展望符，构造项目集规范族和分析表。'],
    [153, 158, '可跳过', '构造 LR(1) 规范族时不用合并同心集。'],
    [160, 171, '重点', '综合 2.3：处理悬空 else 和表达式的移进、归约冲突。'],
    [173, 173, '重点', '作业 4-2：构造 LR(1) 分析表，处理冲突后识别句子。'],
  ],
  '07': [
    [3, 14, '了解', '分清综合属性和继承属性从哪里取值。'],
    [16, 28, '可跳过', '题目给出翻译模式，先练执行语义动作，不必专练依赖图和树遍历。'],
    [30, 44, '了解', '看懂归约时怎样计算属性，不必从零构造全部规则。'],
    [46, 49, '重点', '综合 2.4：按给出的翻译模式，找准每个语义动作的执行时机。'],
    [51, 61, '可跳过', '先按顺序执行给定的翻译模式，不必专练改写属性文法。'],
    [63, 66, '重点', '综合 2.4：按声明填符号表，核对类型、字宽、偏移量和入表顺序。'],
    [68, 74, '可跳过', '先做 P66 的普通声明，再看嵌套过程的建表细节。'],
    [76, 84, '了解', '会算数组占用空间和行优先偏移量。'],
    [86, 88, '可跳过', '先算普通变量和数组的偏移量，再看结构体声明。'],
    [90, 94, '了解', '看懂 C 风格声明和作用域。'],
    [95, 97, '重点', '综合 2.4：按类型宽度填变量和数组的偏移量。'],
    [98, 100, '了解', '对照示例检查符号表。'],
    [102, 104, '重点', '综合 2.4：按顺序生成临时变量、运算和赋值四元式。'],
    [106, 114, '了解', '配合作业 7-3，练一次二维数组下标到字节偏移的换算。'],
    [116, 121, '可跳过', '先练数组下标换算，再看结构体成员引用。'],
    [123, 126, '重点', '区分布尔表达式求值和条件跳转。'],
    [128, 130, '可跳过', '先略过指针引用，P123–126 的布尔表达式仍要练。'],
    [132, 140, '重点', '综合 2.4：跟踪真假出口链，练习合并和回填。'],
    [142, 146, '重点', '综合 2.4：翻译嵌套的 if 和 while，检查回跳和退出地址。'],
    [148, 156, '了解', '能跟踪 for 的初始化、测试、循环体和步进。'],
    [158, 184, '可跳过', '先练熟 if 和 while，再看其他控制语句。'],
    [186, 192, '可跳过', '先练控制流的跳转和回填，再看过程调用和返回。'],
    [194, 207, '了解', '能跟踪混合运算的类型转换，不必背类型检查规则。'],
    [208, 208, '重点', '作业 7-3：填符号表，翻译含数组引用的嵌套循环。'],
  ],
  '08': [
    [2, 16, '了解', '能划分基本块、看懂流图。综合 2.5 通常直接给出基本块。'],
    [18, 45, '可跳过', '给定单个基本块时，无需构造支配树或识别循环。'],
    [47, 68, '了解', '理解公共子表达式、复写传播、常量合并和无用赋值。'],
    [70, 92, '重点', '综合 2.5：画 DAG，合并公共子表达式，更新变量标记并重写中间代码。'],
    [93, 93, '重点', '先做作业 8-2，再接第 11 章 P52 的完整题。'],
    [95, 154, '可跳过', '可略过跨基本块的数据流方程。块内活跃性仍要练，见第 11 章 P17–20。'],
    [156, 175, '可跳过', '先练 8.3 的局部优化，再看跨基本块的优化。'],
    [177, 201, '可跳过', '单个基本块的 DAG 题不要求识别循环或消除归纳变量。'],
  ],
  '11': [
    [3, 6, '了解', '理解目标代码生成器的输入和输出。'],
    [8, 12, '重点', '综合 2.5：会写装入、运算、写回和跳转，注意操作数方向。'],
    [14, 15, '了解', '对照示例找出多余的存取指令。'],
    [17, 20, '重点', '综合 2.5：从基本块出口倒推待用信息和活跃信息。'],
    [22, 31, '重点', '综合 2.5：更新寄存器和地址描述表，选寄存器并检查出口写回。'],
    [33, 40, '可跳过', '先略过循环内固定分配的代价公式，块内寄存器选择仍要会。'],
    [42, 46, '重点', '综合 2.5：按 DAG 依赖重排结点，单独写出调整后的中间代码。'],
    [48, 51, '可跳过', '先略过窥孔优化，别跳过 P52 的综合题。'],
    [52, 52, '重点', '作业 11-1：画 DAG、写优化代码、调整计算顺序，再用两个寄存器生成目标代码。', '作业'],
  ],
}

// Imported lectures can have empty or repeated chapter codes. Match the document
// itself and require the page count of the annotated edition.
export function reviewCode(book: Book | undefined, id: string) {
  const code = id.replace(/^compiler-/, '')
  if (!book) return Object.hasOwn(priorities, code) ? code : '' // Built-in compiler reader.
  if (Object.hasOwn(mlReview, id) && mlEdition(book)) {
    const chapter = mlReview[id]
    const deck = book.decks.find((d) => d.id === id)
    return deck?.kind === 'lecture' && deck.count === chapter.spans.at(-1)?.[1] ? id : ''
  }
  const original = originals[code as keyof typeof originals]
  if (!Object.hasOwn(priorities, code) || !original || !compilerEdition(book)) return ''
  const deck = book.decks.find((d) => d.id === 'compiler-' + code)
  return deck?.kind === 'lecture' && deck.count === original.pages ? code : ''
}

export function pagePriority(code: string, page: Pick<Page, 'n' | 'outline'>) {
  const spans = mlReview[code]?.spans ?? (!page.outline ? priorities[code] : undefined)
  return spans?.find(([a, b]) => a <= page.n && page.n <= b)
}

export type Lesson = Pick<Guide, 'start' | 'end'> & {
  id?: string
  anchor?: number
  section?: string
  pages?: number[]
  steps?: Guide['steps'] | { page: number }[]
}
export function lessonPriorities(code: string, { start, end, pages }: Lesson) {
  return (
    (mlReview[code]?.spans ?? priorities[code])?.filter(
      ([a, b]) => a <= end && start <= b && (!pages?.length || pages.some((n) => a <= n && n <= b)),
    ) ?? []
  )
}

// A guide's anchor identifies its topic: the SLR guide starts with a recap of
// LR(0), for example. For in-depth lessons use the pages actually taught.
export function mainPriority(spans: Span[], lesson?: Lesson): Span | undefined {
  const anchor = lesson?.anchor ?? (lesson?.id && mlFocus[lesson.id])
  if (anchor) {
    const match = spans.find(([a, b]) => a <= anchor && anchor <= b)
    if (match) return match
  }
  const steps = lesson?.steps
  if (steps && spans.length > 1) {
    const hits = spans.map(([a, b]) => steps.filter((s) => 'page' in s && a <= s.page && s.page <= b).length)
    const max = Math.max(...hits)
    if (max) return spans[hits.indexOf(max)]
  }
  // A separate exercise at the end (e.g. Ch11 P52) doesn't upgrade the preceding section.
  return (
    spans.find((s) => s[2] === '核心') ??
    spans.find((s) => s[2] === '重点' && !s[4]) ??
    spans.find((s) => s[2] === '了解') ??
    spans[0]
  )
}
