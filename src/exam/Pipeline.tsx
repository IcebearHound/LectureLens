import { Fragment, useRef, useState } from 'react'
import { ArrowDown, ArrowLeftRight, Eye, PencilLine } from 'lucide-react'

const phases = [
  [
    '词法分析器',
    '按单词规则扫描字符，识别种别和属性。x 与 a 的种别都是标识符，属性却指向不同的名字。',
    'id(x)  =  id(a)  +  num(2)  *  num(3)  ;',
  ],
  [
    '语法分析器',
    '按文法把单词符号组成语法单位。乘法结合得更紧，是加法的右子树。若写成 a + ;，每个单词都合法，但加号右边缺了表达式。',
    '=(x, +(a, *(2, 3)))',
  ],
  [
    '语义分析与中间代码生成器',
    '查表核对声明、作用域、类型和赋值条件。假定 x 和 a 均为已声明的整数，先计算乘积，再做加法。若 a 未声明，错在语义，不是拼写。',
    't1 = 2 * 3  →  x = a + t1',
  ],
  [
    '中间代码优化器',
    '两个常数在编译时就已知。把乘法折叠成 6，少做一次运行时运算；前提是保持原程序语义。输出仍然是中间代码。',
    'x = a + 6',
  ],
  [
    '目标代码生成器',
    '根据目标机的指令和寄存器选择操作，分配存储位置。先装入 a，相加，再把寄存器里的值写给 x。',
    'MOV EAX, a  →  ADD EAX, 6  →  MOV x, EAX',
  ],
]
const edges = ['源程序', '单词符号', '语法单位', '中间代码', '中间代码（优化后）', '目标代码']

export function Pipeline() {
  const [at, focus] = useState(0)
  const explanation = useRef<HTMLDivElement>(null)
  const [recall, test] = useState(false)
  const [seen, reveal] = useState<number[]>([])
  const [label, body, result] = phases[at]
  const cell = (id: number, value: string, kind: string, name: string, phase?: number) => {
    const hidden = recall && !seen.includes(id)
    return (
      <button
        className={'phase-' + kind + (hidden ? ' covered' : '')}
        aria-label={hidden ? '揭开' + name : value}
        aria-pressed={phase == null ? undefined : !hidden && phase === at}
        disabled={!hidden && phase == null}
        onClick={() => {
          if (hidden) reveal([...seen, id])
          if (phase != null) {
            focus(phase)
            if (!recall)
              requestAnimationFrame(() => explanation.current?.scrollIntoView({ block: 'nearest' }))
          }
        }}
      >
        {kind === 'edge' && <ArrowDown size={14} />}
        {hidden ? name : value}
      </button>
    )
  }
  return (
    <section className="exam-pipeline">
      <p>
        先画中间五个框，把阶段之间传递的数据写在箭头旁，再画两侧的双向联系。用 <code>x = a + 2 * 3;</code>{' '}
        走一遍，就能解释每个框的职责。
      </p>
      <div className="exam-line">
        <b>{recall ? '已揭开 ' + seen.length + ' / 13 处' : '点任一阶段，看输入和输出'}</b>
        <button
          className="link-btn"
          onClick={() => {
            test(!recall)
            reveal([])
          }}
        >
          {recall ? (
            <>
              <Eye size={15} />
              看全图
            </>
          ) : (
            <>
              <PencilLine size={15} />
              默画自检
            </>
          )}
        </button>
      </div>
      <div className="phase-chart" role="group" aria-label="编译过程的五个阶段">
        {cell(11, '符号表管理', 'rail', '左侧')}
        <div>
          {phases.map(([title], i) => (
            <Fragment key={title}>
              {cell(i * 2, edges[i], 'edge', '数据 ' + (i + 1))}
              <div className="phase-row">
                <ArrowLeftRight aria-hidden="true" />
                {cell(i * 2 + 1, title, 'node', '阶段 ' + (i + 1), i)}
                <ArrowLeftRight aria-hidden="true" />
              </div>
            </Fragment>
          ))}
          {cell(10, edges[5], 'edge', '数据 6')}
        </div>
        {cell(12, '错误处理', 'rail', '右侧')}
      </div>
      {recall ? (
        <p>先在纸上画完，再逐格点开核对。检查五个框的顺序、六段数据流和两侧的十组双向联系。</p>
      ) : (
        <>
          <div ref={explanation} className="phase-detail" aria-live="polite">
            <small>
              第 {at + 1} 阶段 · {edges[at]} → {edges[at + 1]}
            </small>
            <h2>{label}</h2>
            <p>{body}</p>
            <code>{result}</code>
          </div>
          <p>
            <b>左侧查名字，右侧处理错误。</b>
            符号表管理记录和检索名字、类别、类型、作用域、宽度与位置。错误处理负责定位、报告并尽可能恢复。它们贯穿五个阶段，不是排在最后的两步。
          </p>
          <p className="exam-pitfall">
            <b>辨错题：</b>若语言不允许字符 §，扫描到它时属于词法错误；<code>a + ;</code>{' '}
            缺操作数属于语法错误；结构正确但 a 没有声明，属于语义错误。
          </p>
          <Symbols />
        </>
      )}
    </section>
  )
}

export function Symbols() {
  return (
    <section>
      <h2>把同一段程序填进符号表</h2>
      <p>对照 P113、116、118、120、122。先分清形参、局部量和临时量，再在各自的区域内按宽度累加偏移。</p>
      <pre>
        {
          'int Fun(int x, int y) {\n  int a, b, var;\n  a = x + y;\n  b = x + y;\n  var = a * b;\n  return var;\n}'
        }
      </pre>
      <table>
        <thead>
          <tr>
            <th>名字</th>
            <th>类别</th>
            <th>类型 / 字节</th>
            <th>偏移量</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>x, y</td>
            <td>形参</td>
            <td>sdword / 4</td>
            <td>0, 4</td>
          </tr>
          <tr>
            <td>a, b, var</td>
            <td>局部量</td>
            <td>sdword / 4</td>
            <td>0, 4, 8</td>
          </tr>
          <tr>
            <td>$1, $2, $3</td>
            <td>临时量</td>
            <td>sdword / 4</td>
            <td>−1, −1, −1</td>
          </tr>
        </tbody>
      </table>
      <p>
        形参和局部量分区计数。x 和 a 都从 0 开始，不是同一地址。临时量栏里的 −1
        是本例的标记，不能把它当成三个临时量共用的内存地址。
      </p>
      <ol>
        <li>
          翻译：先产生 <code>$1 = x+y</code> 并赋给 a，再产生 <code>$2 = x+y</code> 并赋给 b，最后令{' '}
          <code>$3 = a*b</code>，写给 var 并返回。
        </li>
        <li>
          优化：两次加法之间没有改写 x、y，可以让 a、b 复用同一个和。若中间多出 <code>x = x+1</code>
          ，就不能沿用旧和。
        </li>
        <li>
          验算：给 x=2、y=3，原来是 5 × 5，复用后仍返回 25。验证时既要检查结果，也要确认复用的条件成立。
        </li>
      </ol>
    </section>
  )
}
