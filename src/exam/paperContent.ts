import { machineLearning } from './machineLearning.ts'
import type { PaperKey } from './paperIndex'

type Block = string | { figure: 'huber' } | { code: string } | { table: string[][] }
export type Question = {
  title: string
  prompt: string
  code?: string
  graph?: boolean
  table?: string[][]
  lecture?: [number, number] // Related lecture and page in the machine learning course.
  references?: [string, string][]
  example?: string
  missing?: string
  contextLabel?: string
  borrowed?: string
  page?: 1 | 2 | 3 | 4
  answer: Block[]
}
export type Group = { name: string; points?: number; questions: Question[] }

const pipeline: Question = {
  title: '编译过程',
  prompt: '画图表示编译过程的各阶段。',
  page: 1,
  answer: [
    '按课件的五阶段画法，语义分析与中间代码生成合在一个框里。把符号表管理和错误处理画在主线两侧，分别与各阶段双向连接。',
    {
      code: `源程序
  ↓ 词法分析器
单词符号
  ↓ 语法分析器
语法单位
  ↓ 语义分析与中间代码生成器
中间代码
  ↓ 中间代码优化器
优化后的中间代码
  ↓ 目标代码生成器
目标代码`,
    },
    '以整数赋值 x = a + 2 * 3 为例。先识别标识符、常数和运算符，再把乘法放到加法的右子树。核对声明和类型后生成 t = 2 * 3、x = a + t。常量折叠得 x = a + 6，最后生成装入、加 6、写回三步。',
  ],
}
const ambiguity: Question = {
  title: '证明二义性',
  prompt: '判断下列文法是否有二义性，并说明理由。',
  code: 'S → S + S | S − S | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9',
  page: 1,
  answer: [
    '有二义性。固定同一个终结符串 1−2−3，写出两种最左推导。',
    {
      code: `S ⇒ S−S ⇒ S−S−S ⇒ 1−S−S ⇒ 1−2−S ⇒ 1−2−3
S ⇒ S−S ⇒ 1−S ⇒ 1−S−S ⇒ 1−2−S ⇒ 1−2−3`,
    },
    '第一棵树对应 (1−2)−3，值为 −4。第二棵树对应 1−(2−3)，值为 2。括号只用来展示树的结构。两棵树的叶序列相同、根的左右子树不同，足以证明二义性。',
  ],
}
const phrase: Question = {
  title: '短语与句柄',
  prompt: '给定文法和一个句型，写出所有短语并指出句柄。',
  example: 'S → AB，A → aA | c，B → b。取句子 acb。',
  page: 1,
  answer: [
    '最右推导为 S ⇒ AB ⇒ Ab ⇒ aAb ⇒ acb。把推导倒过来，第一次归约用 A → c，把第 2 个字符 c 归约为 A，故句柄是 c。',
    '逐个读出非终结符子树的叶串。根 S 给出 acb，外层 A 给出 ac，内层 A 给出 c，B 给出 b。因此所有短语为 acb、ac、c、b。',
    '直接短语是 c 和 b，只有 c 是这一步的句柄。a 是产生式 A → aA 的一部分，不能单独归约。',
  ],
}
const postfix: Question = {
  title: '中缀转后缀',
  prompt: '把给出的中缀表达式写成逆波兰表达式。',
  example: 'a − b * (c + d) / e',
  page: 1,
  answer: [
    '结果为 a b c d + * e / −。',
    '括号内先写 c d +。乘法把 b 和这段结果合并为 b c d + *。乘、除同级且左结合，接着写 e /。最后才轮到最外层减法，左操作数 a 在最前，减号放末尾。',
    '验算时从左向右扫描，遇到二元运算符先弹右操作数，再弹左操作数。最后应只剩 a − ((b * (c + d)) / e)。',
  ],
}
const recursion: Question = {
  title: '消除左递归',
  prompt: '改写文法，消除左递归。',
  example: 'S → Aa | b，A → Sc | d。这里 S 与 A 之间存在间接左递归。',
  page: 1,
  answer: [
    '把 S 的右部代入 A → Sc，连同原有的 d，得到 A → Aac | bc | d。递归尾是整个 ac。',
    '保留不以 A 开头的两个候选式，把可以重复零次或多次的 ac 交给新非终结符 R。',
    {
      code: `S → Aa | b
A → bcR | dR
R → acR | ε`,
    },
    '检查零次和一次重复。A 能生成 bc、d，也能生成 bcac、dac。若漏掉 ε，就无法停止递归。',
  ],
}
const factor: Question = {
  title: '提取左公因子',
  prompt: '提取各候选式的公共前缀，保留原语言。',
  example: 'A → abc | abd | a | x',
  page: 1,
  answer: [
    '先把以 a 开头的三项写成 aB。第三项只有 a，因此 B 必须能取 ε。再从 bc 和 bd 提取 b。',
    { code: 'A → aB | x\nB → bC | ε\nC → c | d' },
    '从 A 重放可得 abc、abd、a、x 四个串。提取公因子后，如需判断 LL(1)，还要检查候选式的 SELECT 集是否相交。',
  ],
}
const graph: Question = {
  title: '从状态图写正规式',
  prompt: '根据状态转换图写出接受语言的正规式。0 为初态，3 为唯一终态。',
  graph: true,
  page: 1,
  answer: [
    '一个等价的正规式为 (ab|ba)(a|ab|ba)*。',
    '第一次到达 3 只有两条路。经 1 读 ab，经 2 读 ba。到达后可以直接停下，也可以读一个 a 留在 3，或者沿 ε 边回到 0，再读 ab 或 ba 回到 3。后面这三种选择可重复任意次。',
    '例如 ba、aba、abba 均接受，ε、a、abb 均拒绝。注意 ε 边方向从 3 到 0，不能跳过第一组字符。图上有 ε 边，按 ε-NFA 处理。',
  ],
}
const lexer: Question = {
  title: '词法分析与自动机',
  prompt: '由正规式构造 NFA 并单符化，再确定化、最小化。',
  example: '正规式 a(b|c)*，字母表为 {a,b,c}。',
  page: 1,
  answer: [
    '从 0 经 a 到 1。1 经 ε 可到终态 4，也可分别到 2、3。2 经 b 回 1，3 经 c 回 1。此时每条非空边只读一个字符，闭包可以执行零次。',
    'DFA 初态 A = ε-closure({0}) = {0}。读 a 后得到 B = ε-closure({1}) = {1,2,3,4}。B 含终态 4，因此接受。不能走的转移统一进入 D = ∅。',
    {
      table: [
        ['状态', 'a', 'b', 'c'],
        ['A（初态）', 'B', 'D', 'D'],
        ['B（终态）', 'D', 'B', 'B'],
        ['D（死状态）', 'D', 'D', 'D'],
      ],
    },
    '先划分 {B} 和 {A,D}。A 读 a 到终态组，D 读 a 仍在非终态组，必须拆开。三组均可达，表中三态即最小完备 DFA。a 和 acb 接受，空串和 aa 拒绝。',
  ],
}
const ll: Question = {
  title: 'LL(1) 预测分析',
  prompt: '求 FIRST、FOLLOW 集合，构造 LL(1) 分析表并识别输入串。',
  example: 'S → aA，A → b | ε。分析 ab，# 表示输入结束。',
  page: 2,
  answer: [
    'FIRST(S) = {a}，FIRST(A) = {b, ε}。S 是开始符号，A 在 S 的产生式末尾，所以 FOLLOW(S) = FOLLOW(A) = {#}。',
    '把非空候选式填在其 FIRST 对应列。A → ε 填入 FOLLOW(A) 的 # 列。每格最多一条产生式，空格表示出错。',
    {
      table: [
        ['非终结符', 'a', 'b', '#'],
        ['S', 'S → aA', '—', '—'],
        ['A', '—', 'A → b', 'A → ε'],
      ],
    },
    {
      table: [
        ['栈顶在左', '剩余输入', '动作'],
        ['S#', 'ab#', 'S → aA'],
        ['aA#', 'ab#', '匹配 a'],
        ['A#', 'b#', 'A → b'],
        ['b#', 'b#', '匹配 b'],
        ['#', '#', '接受'],
      ],
    },
    '若输入只有 a，匹配 a 后在 A 行查 # 列，用 ε 弹掉 A，无需读字符，也能接受。',
  ],
}
const lr: Question = {
  title: 'LR(1) 项目集与分析表',
  prompt: '拓广文法，构造 LR(1) 项目集规范族、自动机和分析表，识别句子。',
  example: '① S → Aa，② A → b。输入 ba，# 为结束符。',
  page: 3,
  answer: [
    '加入 ⓪ S′ → S。从 [S′ → ·S, #] 求闭包。S → ·Aa 的 A 后面是 a，因此给 A 的展望符是 FIRST(a#) = {a}。',
    {
      code: `I0   [S′ → ·S, #]   [S → ·Aa, #]   [A → ·b, a]
I1   [S′ → S·, #]
I2   [S → A·a, #]
I3   [A → b·, a]
I4   [S → Aa·, #]

I0 —S→ I1     I0 —A→ I2
I0 —b→ I3     I2 —a→ I4`,
    },
    '移进记 s，按产生式编号归约记 r。非终结符 S、A 为 GOTO 列，前三列 a、b、# 为 ACTION 列。完成项目只在自己的展望符列归约。',
    {
      table: [
        ['状态', 'a', 'b', '#', 'S', 'A'],
        ['0', '—', 's3', '—', '1', '2'],
        ['1', '—', '—', 'acc', '—', '—'],
        ['2', 's4', '—', '—', '—', '—'],
        ['3', 'r2', '—', '—', '—', '—'],
        ['4', '—', '—', 'r1', '—', '—'],
      ],
    },
    {
      table: [
        ['状态栈', '剩余输入', '动作'],
        ['0', 'ba#', '移进 b，进 3'],
        ['0 3', 'a#', '按②归约，转 2'],
        ['0 2', 'a#', '移进 a，进 4'],
        ['0 2 4', '#', '按①归约，转 1'],
        ['0 1', '#', '接受'],
      ],
    },
    '归约时先弹出与右部长度相同的状态，再用露出的栈顶和左部查 GOTO。归约不消耗输入。若改考 LR(0)，去掉展望符，普通完成项目在所有终结符列和 # 列归约。',
  ],
}
const translation: Question = {
  title: '按翻译模式生成中间代码',
  prompt: '给定翻译模式和高级语言程序，按语义动作的顺序完成翻译。',
  example:
    'int i; double x; … while (i < 3) { x = i + 0.5; i = i + 1; }。int 占 4 字节，double 占 8 字节，从偏移 0 起紧排。省略部分已为 i 赋初值。条件生成两条跳转，按三地址代码翻译。',
  page: 3,
  answer: [
    '声明时填符号表。i 的类型为 int、偏移为 0，x 的类型为 double、偏移为 4，下一空位是 12。生成表达式前先检查类型，把 i 提升为 double 再加 0.5。',
    {
      code: `100  if i < 3 goto 102
101  goto 108
102  t1 = intToDouble(i)
103  t2 = t1 + 0.5
104  x = t2
105  t3 = i + 1
106  i = t3
107  goto 100
108  （后继语句）`,
    },
    '记下测试入口 100。真链 {100} 回填循环体入口 102，假链 {101} 回填出口 108，循环尾回到 100。假设进入循环时 i = 2，执行一次后 x = 2.5、i = 3，再测试即退出。',
  ],
}
const dag: Question = {
  title: '基本块、DAG 与目标代码',
  prompt: '画 DAG，按目标代码生成的需要重排结点，写优化后的中间代码、各变量待用信息及目标代码。',
  example:
    't1 = a + b，t2 = a + b，t3 = c − d，x = t1 * t3，y = x + t2。假定无副作用，出口仅 y 活跃。a、b、c、d、y 的偏移依次为 0、4、8、12、16，有 R1、R2 两个寄存器。',
  page: 4,
  answer: [
    '把入口值 a、b、c、d 作为叶子。N1 = +(a,b) 同时标 t1、t2。N2 = −(c,d)，N3 = ×(N1,N2)，根 N4 = +(N3,N1)。N1 被两个父结点使用，只需计算一次。',
    '一种顺序是 N2、N1、N3、N4。先算差值，让乘积覆盖只用一次的差值，保留和供最后相加。中间代码如下。',
    { code: '1  u = c − d\n2  t = a + b\n3  x = t * u\n4  y = x + t' },
    '从出口逆推。表中列出每句执行前的活跃变量及其下次使用行号。先删定义，再加入本句读的变量，未列出的旧值已死。',
    {
      table: [
        ['位置', '变量 → 下次使用'],
        ['第 1 句前', 'a→2，b→2，c→1，d→1'],
        ['第 2 句前', 'u→3，a→2，b→2'],
        ['第 3 句前', 'u→3，t→3'],
        ['第 4 句前', 'x→4，t→4'],
        ['出口', 'y→块外'],
      ],
    },
    '用目的操作数在左的双地址伪指令。B 为数据区基址，乘法允许覆盖左操作数。只有 y 需要写回。',
    {
      code: `MOV R1, [B+8]
SUB R1, [B+12]
MOV R2, [B+0]
ADD R2, [B+4]
MUL R1, R2
ADD R1, R2
MOV [B+16], R1`,
    },
    '代入 a = 2、b = 3、c = 7、d = 4，得到 y = 5 × 3 + 5 = 20。若 x 在出口也活跃，最后一次加法前还要保存 x。',
  ],
}

const comprehensive = [lexer, ll, lr, translation, dag]
const detailed: Group[] = [
  { name: '简答与计算', questions: [pipeline, ambiguity, phrase, postfix, recursion, factor, graph] },
  { name: '综合题', questions: comprehensive },
]
const june: Group[] = [
  {
    name: '简答',
    points: 35,
    questions: [
      {
        ...pipeline,
        title: '首题（题干未记录）',
        prompt: '原文仅记作“祖传题”，没有具体题干。',
        borrowed: '参照另一份回忆的第一题练习编译流程图，首题是否相同无法确认。',
      },
      { ...ambiguity, prompt: '证明文法的二义性。', borrowed: '文法取自《编译原理与技术》回忆版。' },
      phrase,
      postfix,
      { ...recursion, title: '消除隐式左递归', prompt: '消除文法中的隐式左递归。' },
      {
        page: 1,
        title: '由 DFA 写正规式',
        prompt: '根据给出的 DFA 写出正规式。',
        graph: false,
        example:
          '初态 0 在 a 上自环，读 b 到唯一终态 1。状态 1 在 b 上自环，读 a 到死状态，死状态在 a、b 上自环。',
        answer: [
          '正规式为 a*bb*。到达 1 前能读任意多个 a，必须读一次 b 进入 1，之后只能继续读 b。空串不接受，b、aabb 接受，aba 拒绝。',
          '一般做法是增加新起点和唯一新终点，用 ε 边连接原初态、终态。消去状态 k 时，用 Rij ∪ Rik(Rkk)*Rkj 更新保留状态间的边，直至只剩起点和终点。',
        ],
      },
    ],
  },
  {
    name: '综合题',
    points: 65,
    questions: [
      {
        ...lexer,
        prompt: '给定 NFA，完成确定化和最小化。',
        example: '初态为 0，唯一终态为 4。0 读 a 到 1，1 经 ε 分别到 2、3、4，2 读 b 回 1，3 读 c 回 1。',
      },
      {
        ...ll,
        prompt: '先提取左公因子，再构造 LL(1) 分析表并分析语句。',
        example: 'S → ab | a。分析 ab。',
        answer: ['两项的公共前缀是 a。提取后得到 S → aA，A → b | ε。', ...ll.answer],
      },
      lr,
      translation,
      { ...dag, prompt: '用 DAG 优化基本块。后续待用信息和目标代码按题型说明第 4 页拓展。' },
    ],
  },
]

const choice: Question[] = [
  {
    title: '目标文件与可执行文件',
    prompt: '把机器语言目标文件组合成可执行文件的是哪种实用程序？',
    answer: [
      '链接程序（Linker）。它合并目标模块、解析外部符号并处理地址重定位。汇编程序负责把汇编源文件变成目标文件，装入程序负责把可执行文件装到内存。',
    ],
  },
  {
    title: '远过程返回',
    prompt: '设 SP 初值为 1000H，执行不带立即数的 RETF 后，SP 是多少？',
    answer: [
      '1004H。8086 先从栈中弹出返回偏移 IP，再弹出段值 CS。每次弹出一个字，SP 各加 2。RETF 不弹出 FLAGS。',
    ],
  },
  {
    title: '寄存器分类',
    prompt: 'AX、BP、SP、IP 中，哪个不属于 8086 通用寄存器？',
    answer: [
      'IP。它是指令指针，与 CS 一起定位指令。AX 是累加器，BP、SP 分别是基址指针和栈指针，均在八个通用寄存器之内。',
    ],
  },
  {
    title: '溢出标志与进位标志',
    prompt: 'OF 置位能否推出 CF 置位？反向推断是否成立？两者是否总同时置位？',
    answer: [
      '没有必然联系。OF 判断有符号溢出，CF 反映无符号加法进位或减法借位。8 位加法中，7FH + 01H = 80H，OF = 1、CF = 0。FFH + 01H = 00H，OF = 0、CF = 1。',
    ],
  },
  {
    title: '判断错误指令',
    prompt: '从四条指令中找出错误的一条。',
    missing: '四个选项未记录，无法指定选项。',
    answer: [
      '逐条检查操作数宽度、允许的寻址方式和指令格式。例如 MOV AX, BL 宽度不符，MOV [SI], [DI] 在普通 MOV 中使用了两个内存操作数，均不合法。可用 MOV AL, BL 或借通用寄存器中转。',
    ],
  },
  {
    title: '8086 指令集',
    prompt: '从四条给定指令中选出原始 8086 不支持的一条。',
    missing: '原指令未记录。',
    answer: [
      '先排除后续处理器才引入的形式。例如 PUSH 1、PUSHA、SHL AX, 4 均不能作为单条原始 8086 指令编码。多位移位可改用 MOV CL, 4 后执行 SHL AX, CL。',
    ],
  },
  {
    title: '基址变址寻址',
    prompt:
      'BX = 2000H，BP = 1234H。执行 MOV AX, [BX + BP + 2] 时，目的操作数在 AX、CS:3234H、SS:3236H，还是汇编失败？',
    answer: [
      '选“汇编失败”。8086 的双寄存器有效地址要用 BX 或 BP 搭配 SI 或 DI。BX 和 BP 都是基址寄存器，不能相加作为这里的地址。虽然左边写了 AX，但整条指令无法编码。',
    ],
  },
  {
    title: '小端字节序',
    prompt: '10FF0H、10FF1H、10FF2H 三个物理地址依次存 10H、20H、30H。从 10FF1H 取一个字，结果是多少？',
    answer: ['3020H。低地址处的 20H 是低字节，下一地址的 30H 是高字节，合起来是 30H × 100H + 20H。'],
  },
  {
    title: '为 C 表达式选择寻址方式',
    prompt: '阅读 C 语言片段，选择适合的寻址方式。',
    missing: '缺少 C 代码，需按对象的实际位置选择。',
    answer: [
      '常量通常用立即寻址，固定地址的全局变量可用直接寻址。若 BX 保存数组首偏移、SI 已换算成字节下标，可用 [BX+SI] 访问元素。栈帧内固定位置的参数可用 [BP+位移]。8086 不直接支持按比例乘下标。',
    ],
  },
  {
    title: '键盘编码',
    prompt: '按键的扫描码和 ASCII 码是否一定存在，是否相同？',
    answer: [
      '按常规 PC 键盘语境，选“ASCII 码可以不存在”。扫描码标识按键，ASCII 表示字符。例如功能键 F1 有扫描码，却没有对应的普通 ASCII 字符。',
    ],
  },
]
const blanks: Question[] = [
  {
    title: '中断向量表',
    prompt: '给定中断类型号 n，求对应向量中 CS 字段所在的物理地址。',
    missing: '未记下类型号，以下给出通式。',
    answer: [
      'CS 字段的起始物理地址是 4n + 2。向量表从物理地址 0 开始，每项 4 字节，前两字节存 IP，后两字节存 CS。例如 n = 21H 时，CS 两字节在 00086H、00087H。这里求的是存放段值的位置。',
    ],
  },
  {
    title: '物理地址的多种表示',
    prompt: '给定一个物理地址 P，有多少组段值 S 和偏移 D 能表示它？',
    missing: '原地址和回绕约定未记录。',
    answer: [
      '不考虑回绕时，P = 16S + D。S、D 都在 0 到 65535 之间。先求 S 的下界 L = max(0, ⌈(P − 65535)/16⌉) 和上界 U = min(65535, ⌊P/16⌋)。组数为 max(0, U − L + 1)。',
      '例如 P = 12345H，则 S 从 0235H 到 1234H，共 1000H 即 4096 组。若按 8086 的 20 位总线允许 1 MiB 回绕，则对每个 P 都有 4096 组，因为 D 的低四位固定，其余 12 位任取，每个 D 唯一确定一个 S。',
    ],
  },
  {
    title: '九进制转五进制',
    prompt: '把给定九进制数转换为五进制数。',
    example: '将 (128)₉ 转成五进制。',
    answer: [
      '(128)₉ = 1 × 9² + 2 × 9 + 8 = 107。依次除以 5，商为 21、4、0，余数为 2、1、4。逆序读余数，得到 (412)₅。回代 4 × 25 + 1 × 5 + 2 = 107。',
    ],
  },
  {
    title: '求补码',
    prompt: '求指定整数在给定位宽下的补码。',
    example: '用 8 位补码表示 −18。',
    answer: [
      '−18 的 8 位补码是 1110 1110，即 EEH。18 写作 0001 0010，逐位取反再加 1 即得。一般先检查是否落在 n 位有符号数范围内，负数 −x 编码为 2ⁿ − x，非负数直接补零至 n 位。',
    ],
  },
  {
    title: '默认段寄存器',
    prompt: '8086 一般内存寻址中，哪个寄存器的默认段不同？它默认用哪个段，其他寄存器通常用哪个段？',
    answer: [
      'BP、SS、DS。普通有效地址含 BP 时默认用 SS，单用 BX、SI、DI 或以 BX 为基址时通常用 DS。段超越前缀和串指令的隐含地址另论。',
    ],
  },
  {
    title: '外设编址',
    prompt: '外设有哪两种编址方式？8086 采用哪一种？',
    answer: [
      '统一编址（存储器映射 I/O）和独立编址（端口映射 I/O）。8086 设有独立的 I/O 端口空间，用 IN、OUT 访问，按此题口径填独立编址。',
    ],
  },
  {
    title: '多分支结构',
    prompt: '多于两个分支时，常用的两种实现是什么？数据满足什么限制时哪一种更高效？',
    answer: [
      '常见实现为逐项比较并条件转移，以及用地址表间接转移。分支值是范围小且连续或稠密的整数时，可先检查上下界，减去最小值，再按表项宽度计算下标查表，避免逐项比较。稀疏取值需要考虑表的空间开销。',
    ],
  },
  {
    title: '子过程传参',
    prompt: '子过程最简单的传参方式是什么？另列两种。',
    answer: [
      '少量参数可用约定寄存器传递，最直接。另两种是通过内存参数区和通过堆栈传递。栈传参要约定入栈次序、返回地址宽度及由哪一方清栈。',
    ],
  },
  {
    title: '初始化 DS',
    prompt: '程序开始时，为什么常经 AX 来设置 DS？',
    answer: [
      '8086 没有把立即数直接送入段寄存器的 MOV 编码。先把数据段值送到一个 16 位通用寄存器，再送入 DS。AX 只是常用选择。ASSUME 本身不会改变 DS。',
      { code: 'MOV AX, DSEG\nMOV DS, AX' },
    ],
  },
  {
    title: 'DOS 缓冲输入',
    prompt: '用 INT 21H 的 0AH 功能读字符串，最大长度为 12H，问 DX 的值。',
    missing: '未给缓冲区的起始地址。',
    answer: [
      'DX = OFFSET BUF。DS:DX 指向缓冲区首字节，长度无法决定偏移地址。若要容纳 12H 个正文字符并另存回车，首字节设为 13H。第二字节返回实际正文长度，从偏移 2 起存正文和回车。',
      { code: 'BUF DB 13H, 0, 13H DUP (?)\n; DS 已正确初始化\nMOV DX, OFFSET BUF\nMOV AH, 0AH\nINT 21H' },
    ],
  },
]
const shortAnswers: Question[] = [
  {
    title: '汇编语言',
    prompt: '什么是汇编语言？',
    answer: [
      '汇编语言是用助记符、操作数和符号地址描述特定处理器操作的低级程序设计语言。汇编器将其转换为目标代码。例如 MOV AX, BX 表示把 BX 的内容复制到 AX。',
    ],
  },
  {
    title: '指令分类',
    prompt: '8086 指令可分成哪几类？',
    answer: [
      '按回忆版的六类划分，数据传送（MOV）、算术运算（ADD）、位操作（AND、SHL）、串操作（MOVSB）、控制转移（JMP、CALL）和处理机控制（CLC、HLT）。',
    ],
  },
  {
    title: '外设数据传送',
    prompt: 'CPU 与外设之间有哪些数据传送方式？接口通常有哪些寄存器？',
    answer: [
      '直接交换、查询（轮询）、中断、成组传送（如 DMA）。常见接口含数据寄存器、命令或控制寄存器、状态寄存器，分别用于传送数据、下达控制命令、判断就绪或出错。',
    ],
  },
  {
    title: '画循环流程图',
    prompt: '画出“直到条件不成立”型循环的流程图。',
    answer: [
      '先执行一次循环体，再判断条件。条件仍成立就返回循环体，不成立时退出。',
      {
        code: `        入口
         ↓
    ┌→ 循环体
    │    ↓
    │  条件成立？
    └─ 是  │
          否
           ↓
          出口`,
      },
      '例如计数初值为正数时，循环体末尾 DEC CX，再执行 JNZ BODY。初值也可能为 0 时，应先明确题目是否允许执行零次。',
    ],
  },
]

const reading: Question[] = [
  {
    title: '找错与补行',
    prompt: 'ARRAY 有 10 个字节，开头为 75H、70H、0AAH、0C3H。阅读下面的循环，指出两处问题，改正后补上空行。',
    code: `        MOV AX, DSEG
        MOV DS, AX
        MOV CX, 9
OUTER:  XOR SI, SI
INNER:  MOV AX, ARRAY[SI]
        MOV BX, ARRAY[SI+1]
        CMP AX, BX
        JL  SKIP
        XCHG AX, BX
        MOV ARRAY[SI], AX
        MOV ARRAY[SI+1], BX
SKIP:   __________
        CMP SI, 9
        JNZ INNER
        LOOP OUTER`,
    answer: [
      '填 INC SI。第一处是宽度不匹配。ARRAY 用 DB 定义，取数、比较、交换和写回都应使用字节寄存器 AL、BL。强行按字读取会重叠，最后一次还会越界。',
      '第二处与数据解释有关。若按无符号升序，应把有符号比较 JL 改为 JB，或用 JBE 避免交换相等元素。若按有符号升序，JL 本身可用，写成 JLE 可跳过相等的情形。回忆没有明确符号约定，以下按无符号处理。',
      {
        code: `        MOV CX, 9
OUTER:  XOR SI, SI
INNER:  MOV AL, ARRAY[SI]
        MOV BL, ARRAY[SI+1]
        CMP AL, BL
        JBE SKIP
        XCHG AL, BL
        MOV ARRAY[SI], AL
        MOV ARRAY[SI+1], BL
SKIP:   INC SI
        CMP SI, 9
        JNZ INNER
        LOOP OUTER`,
      },
      '每趟 SI 从 0 取到 8，最后一对下标为 8 和 9。若写完整 DOS 程序，还要在循环后加退出代码。',
    ],
  },
  {
    title: '识别算法与排序结果',
    prompt: '上述程序最可能实现什么算法？改正后 ARRAY 的结果是什么？',
    missing: '其余 6 个字节未记录，不能写出完整数组。',
    answer: [
      '相邻元素逆序就交换，这是冒泡排序。每趟把未排部分的最大值送到右端，9 趟后得到升序序列。',
      '已知的四项若按无符号数比较，相对次序为 70H、75H、AAH、C3H。按有符号字节比较则为 AAH、C3H、70H、75H，因为前两项分别表示 −86、−61。其余六项可能插在任意位置。',
    ],
  },
  {
    title: '减少比较次数',
    prompt: '排序效率还能提高吗？说明原因并修改循环。',
    answer: [
      '每趟都有一个最大值就位，已排好的尾部不用重复扫描。CX 恰好从 9 减到 1，因此用 CMP SI, CX 代替 CMP SI, 9，保留 JNZ INNER 和 LOOP OUTER 即可。',
      '比较总数由 9 × 9 = 81 次降到 9 + 8 + … + 1 = 45 次。还可在每趟开始清零交换标志，发生交换时置位，整趟未交换就提前结束。',
    ],
  },
]

const rbit: Question = {
  title: '实现 32 位 RBIT',
  prompt:
    '用 8086 近过程或宏将 DX:AX 的 32 位整体按位反转，结果仍放在 DX:AX。DX 为高字，AX 为低字。保持其余通用寄存器及 FLAGS，讨论原子性。题中用 16 位示意，1100 0010 0001 1110 反转为 0111 1000 0100 0011。',
  missing: '回忆只提到另有时钟周期要求，没有保留具体限制。',
  answer: [
    '用 SHR 把最低位送进 CF，紧接着用 RCL 将它移入结果的最低位。连续执行 16 次即可反转一个字。反转低字得到新高字，反转高字得到新低字。',
    {
      code: `RBIT PROC NEAR
        PUSHF
        CLI
        PUSH BX
        PUSH SI
        PUSH CX
        XOR  BX, BX
        XOR  SI, SI
        MOV  CX, 16
REVBIT: SHR  AX, 1
        RCL  BX, 1
        SHR  DX, 1
        RCL  SI, 1
        LOOP REVBIT
        MOV  DX, BX
        MOV  AX, SI
        POP  CX
        POP  SI
        POP  BX
        POPF
        RET
RBIT ENDP`,
    },
    '验算 0000:0001 → 8000:0000，1234:5678 → 1E6A:2C48。再执行一次应恢复输入。两组移位之间没有按位值选择的分支，循环次数固定，无法据此断言满足缺失的周期上限。',
    '先 PUSHF 再 CLI，最后 POPF 恢复调用前的标志和 IF。无条件执行 STI 会改变原来 IF = 0 的状态。假定单 CPU 实模式且栈可用，这只能使核心操作不受可屏蔽中断打断，不能屏蔽 NMI，也不能保证严格的硬件原子性。',
  ],
}

export const content: Record<PaperKey, Group[]> = {
  ...machineLearning,
  papers: detailed,
  'papers-june': june,
  'papers-8086': [
    { name: '选择', questions: choice },
    { name: '填空', questions: blanks },
    { name: '问答', questions: shortAnswers },
    { name: '程序阅读', questions: reading },
    { name: '编程', questions: [rbit] },
  ],
}
