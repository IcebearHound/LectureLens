import type { Book, Deck, Guide, Page } from '../model'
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
    [3, 14, '了解', '分清属性从哪里取值。考前先练作业 6：P66 填符号表，P146 翻译嵌套语句。'],
    [16, 28, '可跳过', '题目给出翻译模式，先练执行语义动作，不必专练依赖图和树遍历。'],
    [30, 38, '了解', '看懂归约时怎样计算属性，不必从零构造全部规则。'],
    [40, 42, '可跳过', '先练给定翻译模式的执行过程，自动机构造可略读。'],
    [44, 44, '了解', '能读懂属性之间的依赖即可。'],
    [46, 49, '重点', '先看语义动作写在哪里。写在产生式末尾的动作，等右部归约时再执行。'],
    [51, 51, '可跳过', '题目已给出翻译模式，首轮不必练习改写左递归。'],
    [53, 54, '重点', '空产生式也会执行动作。作业 6 中，Q 初始化偏移量，M 记录下一条四元式的编号。'],
    [55, 59, '可跳过', '分析栈中继承属性的存放位置可略读。'],
    [61, 61, '重点', '看清右递归的名字列表怎样把类型传回每个标识符，再到 P66 核对入表顺序。'],
    [
      63,
      66,
      '核心',
      '按本题的归约顺序，同组名字从右往左填入符号表。先记 offset，再按 real 加 8、integer 加 4。',
    ],
    [68, 74, '可跳过', '先做 P66 的普通声明，再看嵌套过程的建表细节。'],
    [76, 84, '了解', '数组宽度留作扩展。作业 6 先算 integer 和 real 的偏移量。'],
    [86, 88, '可跳过', '普通变量的声明看 P63–66，结构体声明可略读。'],
    [90, 100, '可跳过', '作业 6 的类型写在名字列表之后，按 P64 的规则练习，先略过 C 风格声明。'],
    [102, 104, '核心', '四元式从 nxq=100 开始编号。先把加法结果存入临时量，再生成赋值，每生成一条就加 1。'],
    [106, 114, '了解', '做扩展题 7-3 时再练二维数组下标到字节偏移的换算。'],
    [116, 121, '可跳过', '结构体成员引用可略读，先练普通变量的赋值。'],
    [123, 126, '了解', '区分求布尔值和控制跳转。作业 6 的条件直接生成跳转，见 P139。'],
    [128, 130, '可跳过', '先略过指针引用，直接看 P132 的真假出口。'],
    [
      132,
      135,
      '核心',
      '每次比较生成一条条件跳转和一条无条件跳转。真假链里先记待填的指令号，目标确定后再回填。',
    ],
    [136, 137, '重点', '会用 merge 合并同一去向的链，用 backpatch 填目标地址即可，不必背链表实现。'],
    [139, 140, '核心', '用 M.quad 记录当前 nxq。按关系式的规则建真链和假链，逐条核对跳转目标。'],
    [
      142,
      144,
      '核心',
      '回填时区分两个假出口：内层 if 为假，回到循环测试；外层 while 为假，转到循环后的语句。',
    ],
    [145, 145, '重点', '对照有 else 的写法，找出 N 生成的跳转。没有 else 时不需要跳过假分支。'],
    [
      146,
      146,
      '核心',
      '作业 6 同型例题：先圈出循环体。题中没有用 begin/end 包住两条赋值，分号后的赋值在循环外。',
    ],
    [148, 156, '可跳过', '先做 P146 的 while 嵌套 if，首轮可略过各类 for 循环。'],
    [158, 184, '可跳过', '先练熟 if 和 while，再看其他控制语句。'],
    [186, 192, '可跳过', '先练控制流的跳转和回填，再看过程调用和返回。'],
    [194, 205, '了解', '能跟踪混合运算的类型转换，不必背类型检查规则。'],
    [207, 207, '可跳过', '作业 7-1、7-2 侧重设计属性文法，先练执行给定的翻译模式。', '作业'],
    [208, 208, '了解', '作业 7-3 是含数组的扩展题。先做单独的作业 6，核对符号表和循环回填。', '作业'],
  ],
  '08': [
    [2, 16, '了解', '作业 11-1 已给出基本块。考前先练 8.3 的 DAG 优化，再做第 11 章 P52 的完整题。'],
    [18, 45, '可跳过', '给定单个基本块时，无需构造支配树或识别循环。'],
    [47, 57, '了解', '理解公共子表达式、复写传播和无用赋值。手算时用 P82–85 的 DAG。'],
    [59, 68, '可跳过', '先做单个基本块的 DAG，代码外提、强度削弱和归纳变量留到第二轮。'],
    [70, 71, '重点', '分清消除重复计算和交换语句顺序。作业 11-1 要分别写出优化和调度后的代码。'],
    [73, 75, '核心', '画 DAG 时用 x、y 的入口值建叶结点。每次读 T₁、T₂，都要找它们当前指向的结点。'],
    [77, 77, '核心', '先找两个操作数当前的值，再处理左侧的赋值。特别检查 T₁ 同时出现在等号两边的那一行。'],
    [78, 81, '了解', '作业 11-1 没有常量运算，了解常量合并的条件即可。'],
    [
      82,
      83,
      '核心',
      '运算符和左右子结点都相同，就复用已有结点。临时量被重定义时移动名字，保留仍被引用的旧值。',
    ],
    [
      84,
      85,
      '核心',
      '重写代码时，每个共享结点只算一次。再按依赖调整顺序，用 R₀、R₁ 生成目标代码，完整题见第 11 章 P52。',
    ],
    [87, 89, '重点', '区分变量的入口值和新值，检查附加名字移走后哪些旧值仍有用。'],
    [91, 92, '可跳过', '作业 11-1 只涉及普通变量，首轮可略过数组读写对复用的影响。'],
    [
      93,
      93,
      '重点',
      '作业 8-2 可单练画图和改写代码。完整四问做第 11 章 P52 的作业 11-1，8-1 的流图可后补。',
      '作业',
    ],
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
    [
      52,
      52,
      '核心',
      '作业 11-1：按第 8 章 P73–85 画 DAG、写优化代码。再调度中间代码，用 R₀、R₁ 生成目标代码，检查出口活跃值是否写回。',
      '作业',
    ],
  ],
  hw6: [
    [
      1,
      1,
      '核心',
      '作业 6：按归约顺序填符号表，从 nxq=100 写四元式。对照第 7 章 P66、P140、P146 检查偏移量和跳转目标。',
      '作业',
    ],
  ],
}

// The first exercise is a separate document, not the array problem on Ch7 P208.
function translationHomework(d: Deck) {
  return (
    d.kind === 'homework' &&
    d.count === 1 &&
    d.tasks.some((t) => t.label === '作业6' && t.title === '翻译模式：符号表与中间代码')
  )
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
  if (!compilerEdition(book)) return ''
  if (book.decks.some((d) => d.id === id && translationHomework(d))) return 'hw6'
  const original = originals[code as keyof typeof originals]
  if (!Object.hasOwn(priorities, code) || !original) return ''
  const deck = book.decks.find((d) => d.id === 'compiler-' + code)
  return deck?.kind === 'lecture' && deck.count === original.pages ? code : ''
}

// The built-in reader opens the published copy. In a course package use its own
// document IDs, and don't offer a link if the exercise is missing.
export function exerciseTarget(code: '07' | '08', book?: Book) {
  if (code === '08') {
    if (reviewCode(book, '11') === '11') return { deck: 'compiler-11', n: 52 }
  } else {
    const deck = book ? book.decks.find(translationHomework)?.id : '7459e52e3d73412db9f4'
    if (deck && (!book || compilerEdition(book))) return { deck, n: 1 }
  }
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

// In these mixed lessons the worked exercise is shorter than the extension.
const compilerFocus: Record<string, number> = {
  e6b490b8386245de8f17: 66, // Reverse-order declarations before nested procedures
  a48be31566dd4bf4a1d3: 146, // while / if before for / continue
  '54e1b4d2251746758949': 75, // DAG reuse before leaf and array special cases
}

// A guide's anchor identifies its topic: the SLR guide starts with a recap of
// LR(0), for example. For in-depth lessons use the pages actually taught.
export function mainPriority(spans: Span[], lesson?: Lesson): Span | undefined {
  const anchor = lesson?.anchor ?? (lesson?.id && (mlFocus[lesson.id] ?? compilerFocus[lesson.id]))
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
    spans.find((s) => s[2] === '核心' && !s[4]) ??
    spans.find((s) => s[2] === '重点' && !s[4]) ??
    spans.find((s) => s[2] === '了解') ??
    spans[0]
  )
}
