import { useTermClick } from './ReadingLookup'
import { useId, useMemo, useState } from 'react'
import { ArrowRight, Check, ChevronLeft, ChevronRight, RotateCcw, X } from 'lucide-react'
import { useTeaching } from './model'
import { automate, machines, lex, predict, shiftReduce } from './sim'
import { Marked } from './common'
import CompilerScene from './CompilerScene'

function Walk({
  index,
  total,
  set,
  done,
}: {
  index: number
  total: number
  set: (n: number) => void
  done?: boolean
}) {
  return (
    <div className="walk-controls">
      <button className="icon-btn" onClick={() => set(0)} title="重置演示" aria-label="重置演示">
        <RotateCcw size={15} />
      </button>
      <button className="icon-btn" onClick={() => set(index - 1)} disabled={!index} aria-label="上一步">
        <ChevronLeft size={17} />
      </button>
      <small>
        {index + 1} / {total}
      </small>
      <button
        className="step-next"
        disabled={total < 2}
        onClick={() => set(index === total - 1 ? 0 : index + 1)}
      >
        {index === total - 1 ? (done ? '再试一次' : '从头演示') : '下一步'}
        <ChevronRight size={15} />
      </button>
    </div>
  )
}

function Trace() {
  const { guide, selectTerm, terms } = useTeaching()
  const lookup = useTermClick(selectTerm)
  const [index, set] = useState(0)
  const [name, code, why] = guide.steps[index]
  const pipeline = guide.kind === 'pipeline'
  return (
    <div className={'walkthrough' + (pipeline ? ' pipeline' : '')}>
      <div className="trace-steps">
        {guide.steps.map(([label], i) => (
          <button key={i} onClick={() => set(i)} aria-pressed={index === i}>
            <span>{i < index ? <Check size={13} /> : i + 1}</span>
            <b>{label}</b>
          </button>
        ))}
      </div>
      <div className="trace-output">
        <div className="demo-code">
          <code>{code}</code>
        </div>
        <p>
          <Marked text={why} />
        </p>
      </div>
      <div className="spread">
        {terms.has(name) ? (
          <button className="link-btn" onClick={(e) => lookup(name, e.currentTarget)}>
            查看「{name}」<ArrowRight size={14} />
          </button>
        ) : (
          <span />
        )}
        <Walk index={index} set={set} total={guide.steps.length} />
      </div>
    </div>
  )
}

function Compare() {
  const { guide } = useTeaching()
  return (
    <div className="compare-grid">
      {guide.steps.map(([label, code, body], i) => (
        <div key={label}>
          <span className="step-number">{'0' + (i + 1)}</span>
          <div>
            <h4>{label}</h4>
            <p>
              <Marked text={body} />
            </p>
          </div>
          <code>{code}</code>
        </div>
      ))}
    </div>
  )
}

function Lexer() {
  const { guide, selectTerm } = useTeaching()
  const lookup = useTermClick(selectTerm)
  const sample = guide.start > 100 ? 'if (ifx >= 10) x++;' : 'int count = 42;'
  const [input, setInput] = useState(sample)
  const tokens = useMemo(() => lex(input), [input])
  return (
    <div className="lab lexer">
      <div className="lab-fields">
        <label htmlFor="code-lex">输入代码</label>
        <input
          id="code-lex"
          autoComplete="off"
          spellCheck={false}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button className="icon-btn" onClick={() => setInput(sample)} aria-label="恢复示例">
          <RotateCcw size={16} />
        </button>
      </div>
      <div className="token-flow">
        {tokens.map(({ value, kind }, i) => (
          <button
            key={i}
            disabled={kind === '未识别'}
            data-kind={kind}
            onClick={(e) => lookup(kind, e.currentTarget)}
          >
            <code>{value}</code>
            <small>{kind === '预处理' ? '注释 · 忽略' : kind}</small>
          </button>
        ))}
      </div>
      <div className="lab-caption">
        C 风格词法演示 · {tokens.filter((t) => !['预处理', '未识别'].includes(t.kind)).length} 个单词符号
        {tokens.some((t) => t.kind === '未识别') ? ' · 部分符号不在演示范围内' : ''}
      </div>
    </div>
  )
}

function Machine({
  subset,
  active,
  from,
  symbol,
}: {
  subset: boolean
  active: string
  from?: string
  symbol?: string
}) {
  const id = useId()
  const { initial, end, transitions } = machines[subset ? 'subsets' : 'parity']
  const positions: Record<string, number> = subset ? { A: 77, B: 222, C: 367 } : { E: 77, O: 222 }
  const labels: Record<string, string> = { A: '{0}', B: '{0,1}', C: '{0,2}', E: '偶数', O: '奇数' }
  const edges = Object.entries<Record<string, string>>(transitions).flatMap(([source, row]) =>
    Object.entries(row).map(([input, dest]) => {
      const x = positions[source],
        y = positions[dest],
        mid = (x + y) / 2
      const on = from === source && input === symbol
      let path: string,
        tx = mid,
        ty: number
      if (x === y) {
        path = 'M' + (x - 17) + ' 61 c-35 -49 69 -49 34 0'
        ty = 16
      } else if (x - y > 200) {
        path = 'M345 111 C290 169 154 169 99 111'
        ty = 171
      } else if (source === 'A') {
        path = 'M109 88 H189'
        ty = 77
      } else if (x < y) {
        path = 'M' + (x + 26) + ' 69 Q' + mid + ' 35 ' + (y - 26) + ' 69'
        ty = 42
      } else {
        path = 'M' + (x - 26) + ' 107 Q' + mid + ' 141 ' + (y + 26) + ' 107'
        ty = 143
      }
      return (
        <g key={source + input} className={'fa-edge' + (on ? ' used' : '')}>
          <path d={path} markerEnd={'url(#' + id + (on ? 'on' : 'off') + ')'} />
          <text x={tx} y={ty}>
            {input}
          </text>
        </g>
      )
    }),
  )
  return (
    <svg
      className="machine"
      viewBox={subset ? '0 0 437 179' : '0 0 292 151'}
      role="img"
      aria-label={'初态 ' + initial + '，终态 ' + end + '。当前状态 ' + active + '。'}
    >
      <defs>
        {['on', 'off'].map((flag) => (
          <marker
            key={flag}
            id={id + flag}
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
          >
            <path d="M0 0 L7 3.5 L0 7 Z" fill={flag === 'on' ? 'var(--accent)' : '#a5a7c5'} />
          </marker>
        ))}
      </defs>
      <g className="fa-edge">
        <path d="M4 88 H44" markerEnd={'url(#' + id + 'off)'} />
      </g>
      {edges}
      {Object.entries(positions).map(([q, x]) => (
        <g
          key={q}
          transform={'translate(' + x + ' 88)'}
          className={'fa-node' + (active === q ? ' current' : '')}
        >
          <circle r="30" />
          {q === end && <circle r="25.5" />}
          <text y="-1">{q}</text>
          <text className="fa-label" y="15">
            {labels[q]}
          </text>
        </g>
      ))}
    </svg>
  )
}

function Automaton({ subset }: { subset: boolean }) {
  const [input, edit] = useState(subset ? 'aab' : '1010')
  const [i, step] = useState(0)
  const valid = !(subset ? /[^ab]/ : /[^01]/).test(input)
  const sequence = useMemo(() => automate(valid ? input : '', subset), [input, subset, valid])
  const end = machines[subset ? 'subsets' : 'parity'].end
  const active = sequence[i],
    done = i === sequence.length - 1
  const movement = i
    ? '读入 ' + input[i - 1] + '，' + sequence[i - 1] + ' → ' + active + '。'
    : '从初态 ' + active + ' 开始。'
  return (
    <div className="lab automaton">
      <div className="lab-fields">
        <label htmlFor="fa-input">输入串</label>
        <input
          id="fa-input"
          autoComplete="off"
          placeholder={subset ? '使用 a、b' : '使用 0、1'}
          value={input}
          onChange={(e) => {
            edit(e.target.value)
            step(0)
          }}
        />
        <Walk index={i} set={step} total={sequence.length} done />
      </div>
      <Machine subset={subset} active={active} from={sequence[i - 1]} symbol={input[i - 1]} />
      <div className="read-tape" aria-label="读入过程">
        <code>{input.slice(0, i)}</code>
        <b>{input[i] || '▏'}</b>
        {input.slice(i + 1)}
      </div>
      <div className="lab-caption" aria-live="polite">
        {!valid ? (
          '请输入指定字母表内的字符。'
        ) : done ? (
          <>
            {movement}
            <span className={active === end ? 'ok' : 'no'}>
              {active === end ? '接受' : '拒绝'} · 输入已读完，当前{active === end ? '是' : '不是'}终态
            </span>
          </>
        ) : (
          movement + (subset ? '识别以 ab 结尾的串，双圈集合含终态 2。' : '读 0 保持原态，读 1 翻转奇偶。')
        )}
      </div>
      {subset && (
        <details className="lab-rules">
          <summary>查看原 NFA 与转移规则</summary>
          <p>
            初态 0，终态 2。0 读 a 可到 0 或 1，读 b 回到 0；1 读 b 到 2，其余转移为空。A、B、C
            分别代表上面的三个集合。
          </p>
        </details>
      )}
    </div>
  )
}

function ParseLab({ lr }: { lr: boolean }) {
  const [input, edit] = useState(lr ? 'ab' : 'aab')
  const [i, step] = useState(0)
  const frames = useMemo(() => (lr ? shiftReduce(input) : predict(input)), [lr, input])
  const f = frames[i]
  return (
    <div className="lab parse-lab">
      <div className="lab-fields">
        <label htmlFor="parse-string">输入串</label>
        <input
          id="parse-string"
          autoComplete="off"
          placeholder="使用 a、b"
          value={input}
          onChange={(e) => {
            edit(e.target.value)
            step(0)
          }}
        />
        <Walk index={i} set={step} total={frames.length} done />
      </div>
      <div className="parse-columns">
        <div>
          <small>{lr ? '符号与状态' : '分析栈'} · 栈顶在右</small>
          <code>{f.stack}</code>
        </div>
        <div>
          <small>剩余输入</small>
          <code>{f.rest}</code>
        </div>
        <div>
          <small>当前动作</small>
          <code className={f.ok === undefined ? '' : f.ok ? 'ok' : 'no'}>
            {f.ok ? <Check size={17} /> : f.ok === false ? <X size={17} /> : null}
            {f.action}
          </code>
        </div>
      </div>
      <p aria-live="polite">{f.note}</p>
      <details className="lab-rules">
        <summary>查看本例分析表</summary>
        {lr ? (
          <table>
            <thead>
              <tr>
                <th>状态</th>
                <th>a</th>
                <th>b</th>
                <th>#</th>
                <th>S</th>
                <th>A</th>
              </tr>
            </thead>
            <tbody>
              {[
                ['s1', '', '', '2', ''],
                ['', 's3', '', '', '4'],
                ['', '', 'acc', '', ''],
                ['r2', 'r2', 'r2', '', ''],
                ['r1', 'r1', 'r1', '', ''],
              ].map((row, j) => (
                <tr key={j}>
                  <td>{j}</td>
                  {row.map((cell, k) => (
                    <td key={k}>{cell || '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table>
            <thead>
              <tr>
                <th>符号</th>
                <th>a</th>
                <th>b</th>
                <th>#</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>S</td>
                <td>S → Ab</td>
                <td>S → Ab</td>
                <td>—</td>
              </tr>
              <tr>
                <td>A</td>
                <td>A → aA</td>
                <td>A → ε</td>
                <td>—</td>
              </tr>
            </tbody>
          </table>
        )}
      </details>
    </div>
  )
}

function Dag() {
  const [merged, set] = useState(false)
  const node = (x: number, y: number, text: string, sub?: string) => (
    <g>
      <circle cx={x} cy={y} r="18" stroke="currentColor" fill="var(--surface)" strokeWidth="2" />
      <text x={x} y={y + 5} fill="currentColor" textAnchor="middle" fontSize="18" fontWeight="bold">
        {text}
      </text>
      {sub && (
        <text x={x + 23} y={y + 5} fill="currentColor" fontSize="15">
          {sub}
        </text>
      )}
    </g>
  )
  return (
    <div className="lab dag-lab">
      <div>
        <code>
          x = a + b<br />y = a + b<br />z = x * y
        </code>
        <button className="outline-btn" onClick={() => set(!merged)}>
          {merged ? '还原两次加法' : '合并公共子表达式'}
        </button>
        <small>算术运算：{merged ? '2' : '3'} 次</small>
      </div>
      <svg
        viewBox="0 0 290 200"
        role="img"
        aria-label={merged ? 'x 和 y 共用一次加法' : 'x 和 y 分别进行一次加法'}
      >
        <path
          d={
            merged
              ? 'M65 172L139 100L214 172M139 100Q72 60 139 28Q205 60 139 100'
              : 'M36 172L72 100L106 172M169 172L205 100L240 172M72 100L139 28L205 100'
          }
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
        {node(139, 28, '×', 'z')}
        {merged ? (
          <>
            {node(139, 100, '+', 'x, y')}
            {node(65, 172, 'a')}
            {node(214, 172, 'b')}
          </>
        ) : (
          <>
            {node(72, 100, '+', 'x')}
            {node(205, 100, '+', 'y')}
            {node(36, 172, 'a')}
            {node(106, 172, 'b')}
            {node(169, 172, 'a')}
            {node(240, 172, 'b')}
          </>
        )}
      </svg>
    </div>
  )
}

export function LessonBody() {
  const { guide } = useTeaching()
  switch (guide.kind) {
    case 'hero':
      return <CompilerScene />
    case 'compare':
      return <Compare />
    case 'lexer':
      return <Lexer />
    case 'dfa':
    case 'subset':
      return <Automaton subset={guide.kind === 'subset'} />
    case 'll':
    case 'lr':
      return <ParseLab lr={guide.kind === 'lr'} />
    case 'dag':
      return <Dag />
    default:
      return <Trace />
  }
}
