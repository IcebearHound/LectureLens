import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Assembly, Triples } from './Machine'
import { Pipeline } from './Pipeline'
import { Postfix } from './Postfix'
import { chapterOne } from './topics'

// These are pointers into the published slides. The last exercise is kept
// separate from the indexer's model input; authoring never sends task text.
export const references = [
  [9, 10, 11, 127, 140],
  [12, 16, 17, 18, 19],
  [24, 29, 30, 33, 43, 44, 45, 48],
  [52, 60, 64, 65, 67, 69, 71, 77, 82, 84, 127],
  [96, 97, 103, 105],
  [44, 99, 100, 101, 127],
  [103, 105, 106, 107, 108, 109],
  [112, 113, 116, 118, 120, 122, 127],
  [125, 126, 127],
  [129, 130, 132, 133, 134, 136, 137, 138, 139],
]
const headings = [
  '第一章先练这三道题',
  'T 形图：谁编译了谁',
  '从语言规则到表达式分组',
  '用 32 位汇编把和写回内存',
  '同一表达式的三种中间表示',
  '中缀转后缀：先分组再输出',
  '三元式与四元式逐行对照',
  '默画编译过程与各阶段功能',
  '编译阶段、遍与前后端',
  '从逻辑条件到可达矩阵',
]
const basis = [
  'P127 · 课后练习',
  'P12–19 · 编译器的构造',
  'P21–50 · 概念辨析',
  '练习 1-3 · P65、P127',
  'P96–97 · 中间语言',
  '题型示例 · 例 1.1–1.4、练习 1-2',
  'P103–109 · 中间代码',
  '题型说明明确要求 · 练习 1-1',
  'P125–127 · 分类与综合练习',
  'P129–139 · 数学基础',
]
const priorities = [
  [8, '1-1', '画出编译过程并说明每个阶段的功能。'],
  [6, '1-2', '把 a ∨ b ≠ c + d ∧ a * b < f 改写为后缀式。'],
  [4, '1-3', '声明 32 位量 a=10、b=20 和未初始化的 c，用汇编将 a+b 写入 c。'],
] as const

export function TaskAnswer({ topic }: { topic: number }) {
  return topic === 8 ? <Pipeline /> : topic === 6 ? <Postfix initial={4} /> : <Assembly />
}

function Basics({ jump }: { jump: (n: number) => void }) {
  const [active, set] = useState(0)
  return (
    <>
      <p>
        题型说明明确要求默画编译过程，还列出了后缀式和符号表问题。先用 P127
        的三道题检查能否独立写出答案，再按错误回到对应知识点。
      </p>
      <div className="exam-index">
        {priorities.map(([n, id, task]) => (
          <div key={id}>
            <button aria-expanded={active === n} onClick={() => set(active === n ? 0 : n)}>
              <b>{id}</b>
              <span>{task}</span>
              <ArrowRight size={17} />
            </button>
            {active === n && <TaskAnswer topic={n} />}
          </div>
        ))}
      </div>
      <h2>先分清翻译和执行</h2>
      <p>
        自然语言允许依赖语境的多种解释。程序设计语言用形式规则约束符号和结构，还要说明程序的意义。机器语言可由对应处理器执行；汇编语言用助记符表示指令；高级语言更接近问题本身。
      </p>
      <table>
        <thead>
          <tr>
            <th>处理工具</th>
            <th>读入</th>
            <th>交付</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>编译器</td>
            <td>高级语言源程序</td>
            <td>语义等价的目标程序</td>
          </tr>
          <tr>
            <td>解释器</td>
            <td>程序和运行数据</td>
            <td>此次执行的结果</td>
          </tr>
          <tr>
            <td>汇编器</td>
            <td>汇编语言程序</td>
            <td>机器代码</td>
          </tr>
          <tr>
            <td>反编译器</td>
            <td>低级表示</td>
            <td>重建的高级表示</td>
          </tr>
        </tbody>
      </table>
      <p className="exam-pitfall">
        给定 <code>c = a+b</code>，编译得到的可能是装入、相加、写回三条指令。只有运行时 a=10、b=20，才得到
        c=30。不能把 30 当作编译器交付的目标程序。
      </p>
      <h2>接着练配套知识</h2>
      <div className="exam-index secondary">
        {[7, 2, 5, 9, 3, 10].map((n) => (
          <button key={n} onClick={() => jump(n)}>
            <b>{chapterOne[n - 1].label}</b>
            <span>{chapterOne[n - 1].cue}</span>
            <ArrowRight size={15} />
          </button>
        ))}
      </div>
    </>
  )
}

function Bootstrap() {
  return (
    <>
      <p>
        横梁从左到右表示“能翻译什么”，竖脚是“编译器本身用什么写”。当竖脚是机器代码时，它也告诉你这个编译器能在哪台机器运行。
      </p>
      <div className="exam-t" aria-label="T 形图：左上源语言，右上目标语言，下方实现语言">
        <b>源语言 S</b>
        <b>目标语言 T</b>
        <b>实现语言 I</b>
      </div>
      <p>
        记作 <code>(S → T，I)</code>
        。若用现成的编译器编译另一个编译器，先把后者当成普通程序：看实现语言能否被前者读入，翻译后只替换竖脚。
      </p>
      <h2>P18：在新机器 B 上得到 X 编译器</h2>
      <table>
        <thead>
          <tr>
            <th>图号</th>
            <th>横梁</th>
            <th>竖脚</th>
            <th>作用</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td>
            <td>C → A</td>
            <td>A</td>
            <td>能在 A 上运行的现有工具</td>
          </tr>
          <tr>
            <td>2</td>
            <td>X → B</td>
            <td>C</td>
            <td>用 C 写的新工具源码</td>
          </tr>
          <tr>
            <td>3</td>
            <td>X → B</td>
            <td>A</td>
            <td>用 1 编译 2 的结果</td>
          </tr>
          <tr>
            <td>4</td>
            <td>X → B</td>
            <td>X</td>
            <td>用 X 写的同功能工具源码</td>
          </tr>
          <tr>
            <td>5</td>
            <td>X → B</td>
            <td>B</td>
            <td>用 3 编译 4 的结果</td>
          </tr>
        </tbody>
      </table>
      <ol>
        <li>
          图 2 的竖脚 C 与图 1 的左端 C 对上。图 1 的输出为 A，所以图 3 能在 A 上运行，产物却给 B
          使用。这是交叉编译。
        </li>
        <li>
          图 4 的竖脚 X 与图 3 的左端 X 对上。图 3 产出 B 机器代码，得到图 5。图 5 的竖脚和右端都是 B，已经是
          B 上的本机编译器。
        </li>
      </ol>
      <p>
        <b>自举解决第一版从哪里来。</b>
        先为语言的核心子集实现一个小编译器。用已支持的子集编写能处理更多语言成分的版本，用上一版编译它，逐次扩大到整门语言。
      </p>
      <p className="exam-pitfall">
        若第二版一开始就使用第一版还不认识的新语法，第一版无法编译它。检查竖脚时，不能只看新工具最终要翻译什么。
      </p>
    </>
  )
}

function Language() {
  return (
    <>
      <p>
        命令式说明如何更新状态，声明式说明目标要满足什么关系。循环逐项累加说明步骤，SQL
        聚合和正规式描述所求结果或匹配规则。
      </p>
      <h2>用一条规则判断标识符</h2>
      <pre>[A-Za-z_][A-Za-z0-9_]*</pre>
      <p>
        要求整个字符串匹配。第一组必须出现一次，第二组可重复零次或多次，所以 <code>_</code>、<code>_9</code>{' '}
        和 <code>sum2</code> 合法，<code>9_</code> 非法。关键字能匹配这个外形，仍须另查关键字表。
      </p>
      <p>
        不要把这条示例规则套到所有语言。P67 的汇编标识符还允许 @、?、$
        等字符，且按该页规则不区分大小写。源语言若区分大小写，生成汇编时要避免同名冲突。
      </p>
      <h2>表达式的结构与赋值条件</h2>
      <ol>
        <li>
          常量、变量是表达式。对已有表达式施加单目或双目运算，或者给它加括号，会得到新表达式。有限次应用这些规则就能画出运算树。
        </li>
        <li>
          先看括号和优先级，再处理同级结合性。<code>a-b-c</code> 的根是后一个减号，而 <code>a^b^c</code>{' '}
          的根是前一个幂。关系运算按本章表格不能直接连写成 <code>a&lt;b&lt;c</code>。
        </li>
        <li>
          按本课模型，赋值左侧要能定位到可写存储单元，右侧提供值。<code>x = x + 1</code>{' '}
          左边取位置，右边读旧值；<code>3 = x</code> 无法给常量指定写入位置。
        </li>
      </ol>
      <details className="exam-more">
        <summary>补充辨析：作用域、数据类型和语句</summary>
        <p>
          作用域决定某处能用哪个声明。内层声明同名变量可遮蔽外层变量，退出内层后外层声明恢复可见。嵌套过程可向外层寻找声明；对象方法还要区分接收者的成员和局部变量。
        </p>
        <p>
          基本类型决定可用操作与宽度，数组按下标和元素宽度定位，结构体按字段偏移定位。声明建立名字和属性；赋值改变值；if
          与 switch 选择路径；循环需要区分入口判断、循环体、更新和退出。
        </p>
      </details>
    </>
  )
}

function Intermediate() {
  return (
    <>
      <p>
        若 m 种源语言分别直接对接 n 台机器，可能需要 m×n 条独立翻译路线。统一中间表示后，理想情况下只需 m
        个前端和 n 个后端。3 种语言对 4 台机器，从 12 条路线变成 7 个模块；再加一台机器只增一个后端。
      </p>
      <h2>把 x = a+b*c 换三种写法</h2>
      <ol>
        <li>
          <b>后缀式：</b>右侧是 <code>a b c * +</code>
          。两个连续运算符不表示缺了数，乘积刚好充当加号的第二个操作数。
        </li>
        <li>
          <b>图表示：</b>抽象语法树中加法的左孩子是 a，右孩子是乘法子树。若改成 <code>b*c+b*c</code>
          ，树要画两棵乘法子树；在值未改变且无副作用时，DAG 用两条依赖边指向同一个乘积。
        </li>
        <li>
          <b>三地址代码：</b>先 <code>t1 = b*c</code>，再 <code>x = a+t1</code>
          。它可用四元式、三元式或间接三元式记录。第一条的四元式是 <code>(*, b, c, t1)</code>。
        </li>
      </ol>
      <p className="exam-pitfall">
        m+n 比较的是理想化的模块数，不是运行时间，也不是只存在 m+n
        种语言到机器的组合。公共表示还使同一套机器无关优化能够被复用。
      </p>
    </>
  )
}

function Passes() {
  const [at, set] = useState(0)
  return (
    <>
      <p>
        <b>阶段按职责分，遍按扫描次数分。</b>
        一次从头到尾读取源程序或某一中间结果并加工，是一遍。语法分析器按需调用词法分析器，两阶段可共用一遍；优化也可以多遍扫描中间代码，直到没有可做的改变。
      </p>
      <table>
        <thead>
          <tr>
            <th>判断条件</th>
            <th>归属</th>
            <th>例子</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>依赖源语言规则，不依赖具体目标机</td>
            <td>前端</td>
            <td>分词、语法、语义及生成中间表示</td>
          </tr>
          <tr>
            <td>可在公共中间表示上完成</td>
            <td>机器无关优化，按本章归入前端</td>
            <td>把 2×3 折叠成 6</td>
          </tr>
          <tr>
            <td>依赖寄存器、指令代价或寻址方式</td>
            <td>后端</td>
            <td>机器相关优化、目标代码生成</td>
          </tr>
        </tbody>
      </table>
      <p className="exam-pitfall">
        看到“五阶段”不能推断扫描五次。问优化属于前端还是后端，必须先判断它是否依赖目标机。
      </p>
      <h2>P127 · 三题逐项核对</h2>
      <div className="exercise-choices">
        {priorities.map(([n, id], i) => (
          <button key={id} aria-pressed={at === i} onClick={() => set(i)}>
            {id} {chapterOne[n - 1].label}
          </button>
        ))}
      </div>
      <h3>{priorities[at][2]}</h3>
      <TaskAnswer topic={priorities[at][0]} />
    </>
  )
}

function Mathematics() {
  return (
    <>
      <p>
        全称量词 ∀ 要检查所有对象，一个反例即可推翻。存在量词 ∃ 只需给一个满足条件的对象。命题 P → Q 只在 P
        真且 Q 假时为假；双向蕴含还要检查 Q → P。
      </p>
      <p>
        取全集 Ω = {'{1,2,3,4}'}，A = {'{1,2}'}，B = {'{2,3}'}。交集是 {'{2}'}，并集是 {'{1,2,3}'}，差集 A−B
        为 {'{1}'}。因为 B 的补集为 {'{1,4}'}，A 与它相交也得到 {'{1}'}。
      </p>
      <h2>复算 P136–139 的图</h2>
      <p>
        行是起点，列是终点。矩阵 A 只记录直达边；普通矩阵乘法得到的 A²
        记录恰好走两步的通路数。把第一行与各列分别做内积：
      </p>
      <pre>{'    1  2  3  4\n1   1  1  0  0\n2   1  0  1  0\n3   0  1  0  0\n4   1  0  1  0'}</pre>
      <ol>
        <li>
          从 1 可先走到 1 或 2。把第 1 行与第 2 行相加，得到 A² 的第 1 行 <code>(2, 1, 1, 0)</code>，第三格的
          1 对应 1 → 2 → 3。
        </li>
        <li>
          按正长度通路定义可达。把长度为 1 至 4 的通路存在性取“或”，有一条就写 1。四个点都能到
          1、2、3，没有边进入 4，所以 R 的四行都是 <code>(1, 1, 1, 0)</code>。
        </li>
        <li>
          3 → 2 → 3 是长度为 2 的回路，因此 R 的第 3 行第 3 列是 1。若允许零长度通路，4
          也能到自身，此时最后一个对角元才改成 1。
        </li>
      </ol>
      <p className="exam-pitfall">
        课件 P138 的 A² 第一行第三格和 P139 的 R 第三行第三格都印成
        0。上面的两条具体路径可以直接核对这两处差异，别照抄矩阵。
      </p>
    </>
  )
}

export function ChapterOne({ n, jump }: { n: number; jump: (n: number) => void }) {
  const Body = [
    Basics,
    Bootstrap,
    Language,
    Assembly,
    Intermediate,
    Postfix,
    Triples,
    Pipeline,
    Passes,
    Mathematics,
  ][n - 1]
  return (
    <>
      <nav className="exam-quick" aria-label="第一章重点">
        {[1, 8, 6, 4].map((i) => (
          <button key={i} aria-pressed={n === i} onClick={() => jump(i)}>
            {i === 1 ? '全章清单' : chapterOne[i - 1].label}
          </button>
        ))}
      </nav>
      <div className="exam-topic">
        <small>{basis[n - 1]}</small>
        <h1>{headings[n - 1]}</h1>
      </div>
      <Body jump={jump} />
    </>
  )
}
