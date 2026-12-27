import { useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, RotateCcw } from 'lucide-react'
import { compareAnswer, postfix } from './expressionTrace'

export const exercises = [
  ['例 1.1', 'a*b+c*d', '根是加号。左右两棵乘法子树各自输出为 a b * 和 c d *，最后才写 +。'],
  ['例 1.2', '(a+b)*(c*d+e)', '括号把整个和作为左操作数。右子式先乘再加，最外层乘号最后写；括号不进入结果。'],
  [
    '例 1.3',
    '(a+b)^(c*d)^e',
    '把 a+b、c*d 分别记成 L、R。幂右结合，原式是 L^(R^e)。先写 L，再写 R e ^，最外层的 ^ 最后写。',
  ],
  [
    '例 1.4',
    'a ≤ b + c ∧ a > d ∨ a + b ≠ e',
    '先做两处加法，形成三个比较结果。用 ∧ 连接前两个比较，再和第三个结果做 ∨。',
  ],
  [
    '练习 1-2',
    'a ∨ b ≠ c + d ∧ a * b < f',
    '先算 c+d 与 a*b。分别组成 b ≠ (c+d) 和 (a*b) < f，两个比较结果做 ∧，再与最左边的 a 做 ∨。',
  ],
]
const trials = [
  ...exercises,
  ['连续减法', 'a-b-c', '同级减法左结合。遇到第二个减号时，先输出第一个减号，得到 a b -，再接上 c -。'],
  [
    '一元负号',
    'a=b*-c+b*-c',
    '一元负号写成 @，只取一个操作数。两处 c @ 分别与 b 相乘，两积相加，最后赋给 a。',
  ],
  [
    '条件式',
    'x = a ? b : c ? d : e',
    '条件运算右结合，外层的假分支是整个 c ? d : e。先按“条件、真分支、假分支、?:”写出内层，再写外层 ?:，最后赋值。',
  ],
]

export function Postfix({ initial = 2 }: { initial?: number }) {
  const [example, choose] = useState(initial)
  const [source, change] = useState(trials[initial][1])
  const [custom, type] = useState('')
  const [closed, hide] = useState(false)
  const [guess, enter] = useState('')
  const [message, mark] = useState('')
  const [pos, set] = useState(0)
  const result = useMemo(() => {
    try {
      return postfix(source)
    } catch (e) {
      return e instanceof Error ? e.message : '请检查表达式。'
    }
  }, [source])
  const select = (i: number) => {
    choose(i)
    change(i === -1 ? custom.trim() : trials[i][1])
    set(0)
    enter('')
    mark('')
  }
  const frame = typeof result === 'string' ? null : result.frames[pos]
  return (
    <section className="postfix-lab">
      <div className="exercise-choices" role="group" aria-label="选择后缀式例题">
        {trials.map(([label, expr], i) => (
          <button key={label} aria-pressed={example === i} title={expr} onClick={() => select(i)}>
            {label}
          </button>
        ))}
      </div>
      <form
        className="exam-input"
        onSubmit={(e) => {
          e.preventDefault()
          select(-1)
        }}
      >
        <input
          aria-label="自拟中缀表达式"
          maxLength={180}
          value={custom}
          onChange={(e) => type(e.target.value)}
          placeholder="自己出题，例如 a/(b-c)"
        />
        <button disabled={!custom.trim()}>试算</button>
      </form>
      <div className="exam-prompt">
        <div className="exam-line">
          <b>{example < 0 ? '自拟题' : trials[example][0]}</b>
          <button className="link-btn" aria-pressed={closed} onClick={() => hide(!closed)}>
            {closed ? '展开推导' : '遮住答案，自己做'}
          </button>
        </div>
        <code>{source}</code>
      </div>
      {typeof result === 'string' || !frame ? (
        <p role="alert">{typeof result === 'string' && result}</p>
      ) : closed ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            mark(compareAnswer(guess, result.answer))
          }}
        >
          <div className="exam-input">
            <input
              aria-label="我的后缀式"
              value={guess}
              autoComplete="off"
              placeholder="用空格分隔每个符号"
              onChange={(e) => {
                enter(e.target.value)
                mark('')
              }}
            />
            <button disabled={!guess.trim()}>
              <Check size={15} />
              核对
            </button>
          </div>
          <p role="status" className={message === '正确。' ? 'exam-ok' : ''}>
            {message}
          </p>
        </form>
      ) : (
        <>
          <p>
            {trials[example]?.[2] || '按照优先级和结合性还原分组。从最内层开始，先左、后右、最后写运算符。'}
          </p>
          <div className="exam-result">
            <small>完整分组</small>
            <code>{result.grouping}</code>
            <small>后缀式</small>
            <code>{result.answer}</code>
          </div>
          {example === 2 && (
            <p className="exam-pitfall">
              <b>为什么连续写两个 ^？</b>
              <code>a b + c d * ^ e ^</code> 算的是 (L^R)^e。取 L=2、R=3、e=2，错解为 8²=64；原式先算
              3²=9，再算 2⁹=512。
            </p>
          )}
          <h2>逐步检查运算符栈</h2>
          <p>
            遇到操作数直接输出。新运算符入栈前，先弹出优先级更高的栈顶；同级时左结合要弹，右结合保留。右括号只清到配对的左括号。
          </p>
          <div className="exam-stack">
            <div className="stack-tape" role="group" aria-label="选择读入步骤">
              {result.frames.map((f, i) => (
                <button
                  key={i}
                  aria-pressed={pos === i}
                  onClick={() => set(i)}
                  aria-label={'第 ' + (i + 1) + ' 步：' + f.read}
                >
                  {f.read}
                </button>
              ))}
            </div>
            <div aria-live="polite">
              <div className="exam-result">
                <small>栈底 → 栈顶</small>
                <code>{frame.stack.join('  ') || '空'}</code>
                <small>已输出</small>
                <code>{frame.output.join(' ') || '空'}</code>
              </div>
              <p>{frame.reason}</p>
            </div>
            <div className="exam-line">
              <button className="link-quiet" disabled={!pos} onClick={() => set(pos - 1)}>
                <ArrowLeft size={15} />
                上一步
              </button>
              <small>
                {pos + 1} / {result.frames.length}
              </small>
              {pos === result.frames.length - 1 ? (
                <button className="link-btn" onClick={() => set(0)}>
                  <RotateCcw size={15} />
                  重演
                </button>
              ) : (
                <button className="link-btn" onClick={() => set(pos + 1)}>
                  下一步
                  <ArrowRight size={15} />
                </button>
              )}
            </div>
          </div>
          <p>
            <b>倒推检查：</b>这里有 {result.operands}{' '}
            个操作数。遇到二元运算，先弹右、再弹左，把组合结果压回；单目运算只弹一个。
            {result.answer.includes('?:') && '遇到 ?:，依次弹出假分支、真分支和条件，组合成一棵子树。'}
            任何一步都不应缺操作数，最后恰好剩一个结果。
          </p>
        </>
      )}
      <details className="exam-more">
        <summary>优先级和符号约定</summary>
        <p>
          按本章表格，从高到低：按位取反 → 幂和负号 → 乘除取余 → 加减 → 移位 → 大小比较 → 相等比较 →
          按位与、异或、或 → 逻辑非、与、或 → 条件 → 赋值。
        </p>
        <p>
          按 P44 的顺序分组。幂用 ^ 或 **，按位异或用 ⊕，一元负号输出
          @。幂、条件和赋值向右结合，减除向左结合，同级比较不可连写。逻辑非、与、或也可写成 not、and、or。
          不要照搬 C 语言的优先级或 ^ 的含义。
        </p>
        <p>三目条件式记作「条件 真分支 假分支 ?:」。这里只表示语法结构；真正执行时，按条件只选一个分支。</p>
      </details>
    </section>
  )
}
