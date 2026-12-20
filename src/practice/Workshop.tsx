import { useState, useEffect, useRef, useContext, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  Play,
  RotateCcw,
} from 'lucide-react'
import { Modal, Spinner } from '../common'
import { useTeaching, RoomContext, type Activity } from '../model'
import { paths } from './Paths'
import { courseExamples, forPage, type CourseExercise } from './courseExamples'
import { printLine, type Block } from './block'
import {
  actionName,
  formatItem,
  initialStack,
  move,
  ruleText,
  type ParseMode,
  type Row,
  type Stack,
  type Table,
} from './grammar'
import { traceDfa, type Dfa, type MachineResult } from './regex'
import type { Exercise, Solution } from './solver.worker'

const samples: Record<Activity, [string, string, string, ParseMode?][]> = {
  regex: [
    ['后缀匹配', '(a|b)*abb', 'aabb'],
    ['可空分支', '(a|ε)b', 'b'],
    ['奇数个 1', '0*1(0*10*1)*0*', '10101'],
    ['数字串', '(0|1)(0|1)*', '11010'],
  ],
  ll: [
    ['含空候选式', 'S → Ab\nA → aA | ε', 'aab'],
    ['可空后缀', 'S → AB\nA → a | ε\nB → b | ε', 'b'],
    ['表达式', 'E → TE′\nE′ → +TE′ | ε\nT → FT′\nT′ → *FT′ | ε\nF → (E) | i', 'i+i*i'],
    ['预测冲突', 'S → a | ab', 'ab'],
  ],
  lr: [
    ['移进与归约', 'S → aA\nA → b', 'ab', 'LR(0)'],
    ['展望符传播', 'S → CC\nC → cC | d', 'ccdd', 'LR(1)'],
    ['SLR 与 LR(1)', 'S → L=R | R\nL → *R | i\nR → L', '*i=i', 'LR(1)'],
    ['表达式', 'E → E+T | T\nT → T*F | F\nF → (E) | i', 'i+i*i', 'SLR(1)'],
    ['移进归约冲突', 'E → E+E | E*E | i', 'i+i*i', 'LR(1)'],
    ['同心集的合并', 'S → aAd | bBd | bAe | aBe\nA → c\nB → c', 'acd', 'LALR(1)'],
  ],
  block: [
    ['重复计算与死代码', 'x = a + b\ny = a + b\nt = a - b\nz = x * y', 'z'],
    ['变量重新赋值', 'x = a + b\na = a + 1\ny = a + b\nz = x - y', 'a, z'],
    ['寄存器紧张', 't = a + b\nu = c - d\nv = t * u\nx = t + u\ny = x - v', 'x, y'],
    ['交换两个变量', 't = a\na = b\nb = t', 'a, b'],
  ],
}
const help: Record<Activity, string> = {
  regex:
    '每个字符是一个符号。用 | 表示选择，* 表示零次或多次，+ 表示一次或多次，? 表示可选。连接可省略，ε 为空串，∅ 为空集。',
  ll: '每行一条规则，首行左部是开始符号。大写字母表示非终结符，可带撇号。终结符逐字符读入，空串用 ε，选择用 |。',
  lr: '第一条规则的左部是开始符号，系统自动拓广。大写字母表示非终结符，可带撇号。用 | 分隔候选式，ε 表示空串。',
  block:
    '每行一条赋值，支持复制、加减乘与非负整数常量。按无副作用、无溢出的整数计算处理，出口未列出的值可以丢弃。',
}
function example(kind: Activity, i: number): Exercise {
  const [, source, target, mode] = samples[kind][i]
  return {
    kind,
    source,
    mode: mode || 'LL(1)',
    registers: 2,
    word: kind === 'block' ? '' : target,
    outputs: kind === 'block' ? target : '',
  }
}
const setOf = (items: Iterable<string | number>) => {
  const a = [...items]
  return a.length ? '{' + a.join(', ') + '}' : '∅'
}
const numbered = (items: Iterable<number>, prefix = 'D') => setOf([...items].map((i) => prefix + i))

export default function Workshop({
  kind,
  close,
  original,
  reference,
}: {
  kind: Activity
  close: () => void
  original?: CourseExercise
  reference?: number
}) {
  const { save, state } = useTeaching()
  const room = useContext(RoomContext)
  const decks = room?.book.decks ?? []
  const key = 'practice:' + kind
  const path = paths.find((p) => p.lab === kind)!
  const prior = state[key] as Exercise | undefined
  const available = courseExamples.filter(
    (x) => x.task.kind === kind && decks.some((d) => d.code === x.code && forPage(d, x.pages[0]) === x),
  )
  if (
    original?.fromDeck &&
    original.task.kind === kind &&
    decks.some((d) => d.id === original.fromDeck && d.kind === 'lecture')
  )
    available.unshift(original)
  const initial = original && available.includes(original) ? original : undefined
  const base = samples[kind].length
  const [draft, edit] = useState<Exercise>(() => initial?.task || prior || example(kind, 0))
  const [submitted, submit] = useState(draft)
  const [trial, choose] = useState(initial ? base + available.indexOf(initial) : prior ? -2 : 0)
  const [expanded, showSetup] = useState(!initial)
  const selected = available[trial - base]
  const sourcePage = selected === original && reference ? reference : selected?.pages[0]
  const [solution, finish] = useState<Solution>()
  const [round, reset] = useState(0)
  const worker = useRef<Worker | null>(null)
  const result = useRef<HTMLDivElement>(null)
  const dirty = submitted !== draft
  const [word, change] = useState(draft.word)
  const patch = (v: Partial<Exercise>) => {
    edit({ ...draft, ...v })
    if (v.source !== undefined || !selected) choose(-1)
  }
  const launch = (task: Exercise) => {
    edit(task)
    submit(task)
    reset((n) => n + 1)
    change(task.word)
    finish(undefined)
    if (result.current) result.current.scrollTop = 0
  }
  useEffect(() => {
    const thread = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' })
    worker.current = thread
    thread.onmessage = (e: MessageEvent<Solution>) => {
      finish(e.data)
      thread.terminate()
    }
    thread.onerror = () => {
      finish({ error: '计算中断。请检查输入，或拆成较小的例子重新推演。' })
      thread.terminate()
    }
    thread.postMessage(submitted)
    return () => thread.terminate()
  }, [round, submitted])
  const stored = prior && JSON.stringify(prior) === JSON.stringify({ ...submitted, word })
  const cancelled = () => {
    worker.current?.terminate()
    finish({ error: '已停止本次计算。调整输入后可以继续。' })
  }
  return (
    <Modal title={path.title} close={close} className="workshop-modal">
      <div className="work-space">
        {initial && (
          <button
            type="button"
            className="work-setup"
            aria-expanded={expanded}
            onClick={() => showSetup(!expanded)}
          >
            <span>
              {selected
                ? 'P' + sourcePage + ' · ' + selected.label
                : trial === -2
                  ? '上次保存的练习'
                  : samples[kind][trial]?.[0] || '自定义练习'}
              {kind === 'lr' && ' · ' + submitted.mode}
            </span>
            <b>{expanded ? '收起' : '调整题目'}</b>
          </button>
        )}
        <form
          className={'work-input' + (initial && !expanded ? ' folded' : '')}
          onSubmit={(e) => {
            e.preventDefault()
            launch({ ...draft, word })
            if (initial) showSetup(false)
            if (innerWidth <= 760) result.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }}
        >
          {room && decks.some((d) => d.code && d.id === 'compiler-' + d.code) && (
            <button type="button" className="link-quiet" onClick={() => room.open('paths')}>
              <ArrowLeft size={15} />
              考前串讲
            </button>
          )}
          <label>
            切换例题
            <select
              value={trial}
              onChange={(e) => {
                const n = Number(e.target.value)
                choose(n)
                launch(n === -2 && prior ? prior : n >= base ? available[n - base].task : example(kind, n))
              }}
            >
              {trial === -1 && (
                <option disabled value={-1}>
                  自定义练习
                </option>
              )}
              {prior && <option value={-2}>上次保存的练习</option>}
              {samples[kind].map(([label], i) => (
                <option key={label} value={i}>
                  {label}
                </option>
              ))}
              {available.length > 0 && (
                <optgroup label="当前课程 · 课件例题">
                  {available.map((s, i) => (
                    <option key={s.label} value={base + i}>
                      P{s.pages[0]} · {s.label}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {kind === 'lr' && (
            <label>
              分析方法
              <select value={draft.mode} onChange={(e) => patch({ mode: e.target.value as ParseMode })}>
                {['LR(0)', 'SLR(1)', 'LR(1)', 'LALR(1)'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            {kind === 'block' ? '基本块代码' : kind === 'regex' ? '正规式' : '文法'}
            <textarea
              spellCheck={false}
              autoComplete="off"
              rows={kind === 'regex' ? 2 : kind === 'block' ? 6 : 5}
              value={draft.source}
              onChange={(e) => patch({ source: e.target.value })}
            />
          </label>
          {kind === 'block' && (
            <div className="block-inputs">
              <label>
                出口活跃变量
                <input
                  autoComplete="off"
                  placeholder="为空则都不活跃"
                  value={draft.outputs}
                  onChange={(e) => patch({ outputs: e.target.value })}
                />
              </label>
              <label>
                寄存器
                <select
                  value={draft.registers}
                  onChange={(e) => patch({ registers: Number(e.target.value) })}
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n} 个
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <button className="primary-btn">
            <Play size={15} />
            {dirty ? '更新推演' : '重新推演'}
          </button>
          {selected ? (
            <div className="course-note">
              <button
                className="link-btn"
                type="button"
                onClick={() => {
                  close()
                  room?.go({
                    deck: selected.fromDeck || 'compiler-' + selected.code,
                    mode: 'page',
                    n: sourcePage,
                  })
                }}
              >
                <BookMarked size={15} />
                {selected.code ? '第 ' + Number(selected.code) + ' 章 · ' : ''}原稿 P{sourcePage}
              </button>
              <p className="work-help">{selected.note}</p>
              <details>
                <summary>输入约定</summary>
                <p className="work-help">{help[kind]}</p>
              </details>
            </div>
          ) : (
            <p className="work-help">{help[kind]}</p>
          )}
          <button
            type="button"
            className="link-btn"
            disabled={dirty || !solution || 'error' in solution || stored}
            onClick={() => save({ [key]: { ...submitted, word } })}
          >
            {stored ? <Check size={15} /> : <BookMarked size={15} />}
            {stored ? '本题已保存' : '记住这道题'}
          </button>
        </form>
        <div className="work-results" key={round} ref={result}>
          {dirty && (
            <div className="lab-warning">
              <CircleAlert size={16} />
              输入已改变。点击「更新推演」重新计算。
            </div>
          )}
          {!solution ? (
            <div className="work-empty">
              <Spinner>正在本机计算…</Spinner>
              <button onClick={cancelled} className="outline-btn">
                停止计算
              </button>
            </div>
          ) : 'error' in solution ? (
            <div className="work-empty" role="alert">
              <CircleAlert size={26} />
              <p>{solution.error}</p>
            </div>
          ) : 'block' in solution ? (
            <BlockResult block={solution.block} />
          ) : 'machine' in solution ? (
            <RegexResult machine={solution.machine} word={word} change={change} />
          ) : (
            <GrammarResult table={solution.table} word={word} change={change} />
          )}
        </div>
      </div>
    </Modal>
  )
}

function Tabs({ labels, children }: { labels: string[]; children: ReactNode[] }) {
  const [i, set] = useState(0)
  return (
    <>
      <div className="work-tabs">
        {labels.map((s, n) => (
          <button key={n} onClick={() => set(n)} aria-pressed={n === i}>
            {s}
          </button>
        ))}
      </div>
      {children.map((child, n) => (
        <div key={n} className="work-body" hidden={n !== i}>
          {child}
        </div>
      ))}
      <div className="spread work-foot">
        <span>
          <FlaskConical size={15} />
          本地推演 · 不调用 AI
        </span>
        {i < labels.length - 1 && (
          <button className="link-btn" onClick={() => set(i + 1)}>
            继续：{labels[i + 1]}
            <ArrowRight size={15} />
          </button>
        )}
      </div>
    </>
  )
}

function Grid({
  headers,
  rows,
  caption,
  active = -1,
}: {
  headers: string[]
  rows: ReactNode[][]
  caption: string
  active?: number
}) {
  return (
    <div className="work-table">
      <table aria-label={caption}>
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, n) => (
            <tr key={n} className={n === active ? 'active' : ''}>
              {row.map((v, k) => (
                <td key={k}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
function Hint({ children }: { children: ReactNode }) {
  return <div className="work-hint">{children}</div>
}
function StepBar({
  index,
  last,
  set,
  label,
}: {
  index: number
  last: boolean
  set: (x: number) => void
  label: string
}) {
  return (
    <div className="step-bar">
      <button className="icon-btn" title="重置步骤" aria-label="重置步骤" onClick={() => set(0)}>
        <RotateCcw size={15} />
      </button>
      <button
        className="icon-btn"
        aria-label="退回一步"
        disabled={index === 0}
        onClick={() => set(index - 1)}
      >
        <ChevronLeft size={17} />
      </button>
      <span>{label}</span>
      <button className="step-next" disabled={last} onClick={() => set(index + 1)}>
        下一步
        <ChevronRight size={14} />
      </button>
    </div>
  )
}
type TapeProps = { word: string; change: (s: string) => void }
function Word({ word, change }: { word: string; change: (s: string) => void }) {
  return (
    <label className="work-word">
      待识别的串
      <input
        spellCheck={false}
        placeholder="留空表示空串，不用写 #"
        value={word}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}

function dfaName(machine: Dfa, n: number, prefix: string) {
  return (n === machine.start ? '→ ' : '') + prefix + n + (machine.final.has(n) ? ' ✓' : '')
}

function RegexResult({ machine, word, change }: TapeProps & { machine: MachineResult }) {
  const { nfa, dfa, minimal, subsets, rounds } = machine
  const sigma = ['ε', ...nfa.letters]
  const buckets = Array.from({ length: nfa.count }, () => new Map<string, number[]>())
  for (const { from, label, to } of nfa.edges) {
    const row = buckets[from]
    if (!row.has(label)) row.set(label, [])
    row.get(label)!.push(to)
  }
  const tape = word.replace(/\s/g, '')
  const raw = traceDfa(dfa, tape),
    tiny = traceDfa(minimal, tape)
  const [at, go] = useState(0)
  const last = at === raw.path.length - 1
  const marked = Array.from(tape)
  const cause = !last
    ? '下一字符是 ' + marked[at] + '。同时观察两台 DFA 的转移。'
    : raw.bad
      ? '拒绝：字符 ' + raw.bad + ' 不在字母表中。'
      : raw.accept
        ? '接受：输入读完，两台 DFA 都处于终态。'
        : '拒绝：输入读完，两台 DFA 都不在终态。'
  return (
    <Tabs labels={['构造 NFA', '确定化', '最小化', '验串']}>
      <>
        <h3>Thompson 构造 · {nfa.count} 个状态</h3>
        <p>
          初态 {nfa.start}，终态 {nfa.end}。每个单元格是从该行状态读入列符号后能直接到达的状态集。
        </p>
        <Grid
          caption="NFA 转移"
          headers={['状态', ...sigma]}
          rows={buckets.map((row, i) => [
            (i === nfa.start ? '→ ' : '') + i + (i === nfa.end ? ' ✓' : ''),
            ...sigma.map((s) => setOf(row.get(s) || [])),
          ])}
        />
        <Hint>ε 边不消耗输入。连接用 ε 串起两部分，选择用 ε 分支，星号闭包再加一条回路和一条跳过路径。</Hint>
      </>
      <>
        <h3>子集构造 · {subsets.length} 个可达状态</h3>
        <p>从 ε-closure({nfa.start}) 出发。每读一个字符，先沿对应边走一步，再把 ε 闭包补全。</p>
        <Grid
          caption="确定化对应表"
          headers={['DFA', '对应 NFA 状态集', ...nfa.letters]}
          rows={dfa.rows.map((row, i) => [
            dfaName(dfa, i, 'D'),
            setOf(subsets[i]),
            ...nfa.letters.map((s) => 'D' + row.get(s)),
          ])}
        />
        <Hint>→ 为初态。凡包含原终态 {nfa.end} 的集合都标 ✓。若出现 ∅，它就是不能再回到终态的空集状态。</Hint>
      </>
      <>
        <h3>
          分割法 · {dfa.rows.length} → {minimal.rows.length} 个状态
        </h3>
        <p>先按是否接受分组。如果同一组的两个状态读入相同字符后到达不同组，就把它们分开。</p>
        <div className="work-lines">
          {rounds.map((partition, i) => (
            <div key={i}>
              <small>{i ? '第 ' + i + ' 轮' : '初分'}</small>
              <code>{partition.map((p) => numbered(p)).join('  /  ')}</code>
            </div>
          ))}
        </div>
        <h4>稳定划分对应的最小 DFA</h4>
        <Grid
          caption="最小化转移表"
          headers={['状态', '原 DFA 状态', ...nfa.letters]}
          rows={minimal.rows.map((row, i) => [
            dfaName(minimal, i, 'M'),
            numbered(rounds.at(-1)![i]),
            ...nfa.letters.map((s) => 'M' + row.get(s)),
          ])}
        />
      </>
      <>
        <h3>同一个输入，检查两条路径</h3>
        <Word
          word={word}
          change={(v) => {
            go(0)
            change(v)
          }}
        />
        <Grid
          caption="状态轨迹"
          active={at}
          headers={['已读入', '确定化', '最小化']}
          rows={raw.path
            .slice(0, at + 1)
            .map((n, i) => [
              i ? marked[i - 1] : '初态',
              dfaName(dfa, n, 'D'),
              dfaName(minimal, tiny.path[i], 'M'),
            ])}
        />
        <Hint>{cause}</Hint>
        <StepBar index={at} set={go} last={last} label={'已读 ' + at + ' / ' + marked.length} />
      </>
    </Tabs>
  )
}

function matrixCells(row: Row, t: Table, mark?: string) {
  return t.columns.map((col) => {
    const actions = row.get(col) || []
    return (
      <span className={(actions.length > 1 ? 'conflict ' : '') + (mark === col ? 'current-cell' : '')}>
        {actions.length ? actions.map((a) => actionName(a, t.grammar)).join(' / ') : '—'}
      </span>
    )
  })
}
function Matrix({ table: t, row, look }: { table: Table; row?: string; look?: string }) {
  return (
    <Grid
      caption={t.mode + ' 分析表'}
      headers={[t.mode === 'LL(1)' ? '左部' : '状态', ...t.columns]}
      rows={[...t.rows].map(([label, entries]) => [
        label,
        ...matrixCells(entries, t, label === row ? look : undefined),
      ])}
    />
  )
}

function ParseTrace({ table: t, word, change }: TapeProps & { table: Table }) {
  const [history, set] = useState<Stack[]>([initialStack(t)])
  const frame = history.at(-1)!,
    action = move(t, frame, word)
  const next = (choice?: string) => {
    const dest = move(t, frame, word, choice).next
    if (dest) set([...history, dest])
  }
  const ll = t.mode === 'LL(1)'
  const symbols = ll
    ? frame.symbols.join(' ')
    : frame.states.map((v, i) => (i ? frame.symbols[i - 1] + ' ' + v : v)).join(' ')
  const rest = Array.from(word.replace(/\s+/gu, '')).slice(frame.cursor).join('') + '#'
  return (
    <>
      <h3>逐步验句</h3>
      <Word
        word={word}
        change={(s) => {
          change(s)
          set([initialStack(t)])
        }}
      />
      <div className="parse-columns">
        <div>
          <small>{ll ? '分析栈' : '符号与状态'} · 栈顶在右</small>
          <code>{symbols}</code>
        </div>
        <div>
          <small>剩余输入</small>
          <code>{rest}</code>
        </div>
      </div>
      <Hint>
        <span
          role="status"
          className={action.status === 'error' ? 'no' : action.status === 'accept' ? 'ok' : ''}
        >
          {action.note}
        </span>
      </Hint>
      {action.choices && (
        <div className="conflict-choices">
          {action.choices.map((c) => (
            <button className="outline-btn" key={c} onClick={() => next(c)}>
              {actionName(c, t.grammar)}
              {c.startsWith('r') ? ' · ' + ruleText(t.grammar.rules[Number(c.slice(1))]) : ''}
            </button>
          ))}
        </div>
      )}
      <StepBar
        index={history.length - 1}
        last={action.status !== 'step'}
        set={(i) => (i >= history.length ? next() : set(history.slice(0, i + 1)))}
        label={'第 ' + history.length + ' 步'}
      />
      {t.rows.has(action.row) && (
        <>
          <h4>
            本次查表 [{action.row}, {action.look}]
          </h4>
          <Grid
            caption="当前行"
            headers={['行', ...t.columns]}
            rows={[[action.row, ...matrixCells(t.rows.get(action.row)!, t, action.look)]]}
          />
        </>
      )}
    </>
  )
}

function GrammarResult({ table: t, word, change }: TapeProps & { table: Table }) {
  const [at, go] = useState(() => Math.max(0, t.origins?.findIndex((x) => x.newConflicts.length > 0) ?? -1))
  const origin = t.origins?.[at]
  const merged = t.origins?.filter((x) => x.from.length > 1)
  const ids = (ns: number[]) => ns.map((n) => 'I' + n).join('、')
  const g = t.grammar,
    ll = t.mode === 'LL(1)'
  const edges = ll
    ? []
    : [...t.rows.get(String(at))!].flatMap(([s, actions]) =>
        actions.filter((a) => /^s?\d+$/.test(a)).map((a) => [s, Number(a.replace('s', ''))] as const),
      )
  return (
    <Tabs labels={ll ? ['FIRST / FOLLOW', '预测分析表', '验句'] : ['项目集', 'ACTION / GOTO', '验句']}>
      {ll ? (
        <>
          <h3>FIRST 和 FOLLOW 集</h3>
          <p>先求 FIRST，再从开始符号 {g.start} 的 FOLLOW 中加入 #，反复传递到集合不再变化。</p>
          <Grid
            headers={['非终结符', 'FIRST', 'FOLLOW']}
            caption="首符与后继符集合"
            rows={g.variables.map((v) => [v, setOf(g.first.get(v)!), setOf(g.follow.get(v)!)])}
          />
          <h4>选用每条规则的向前看符号</h4>
          <Grid
            caption="SELECT 集合"
            headers={['产生式', 'SELECT']}
            rows={g.rules.slice(1).map((r, i) => [ruleText(r), setOf(g.select[i + 1])])}
          />
          <Hint>若右部可空，把左部的 FOLLOW 并入 SELECT。ε 自身不占分析表的一列。</Hint>
        </>
      ) : (
        <>
          <h3>
            {t.mode} 项目集规范族 · {t.states.length} 个状态
          </h3>
          {t.origins && merged ? (
            <p>
              从 LR(1) 的 {t.origins.reduce((a, x) => a + x.from.length, 0)} 个状态出发，
              {merged.length ? (
                <>合并 {merged.length} 组同心集，重新编号。带 ◆ 的是合并后的状态。</>
              ) : (
                '没有可合并的同心集。'
              )}
            </p>
          ) : (
            <p>
              拓广：{ruleText(g.rules[0])}。点击状态编号查看项目；沿下方转移查看圆点移动、再求闭包的结果。
            </p>
          )}
          <div className="state-chips">
            {t.states.map((_, i) => (
              <button
                key={i}
                aria-pressed={at === i}
                onClick={() => go(i)}
                title={t.origins && '来自 LR(1) 的 ' + ids(t.origins[i].from)}
              >
                {(t.origins?.[i].from.length || 0) > 1 && <span aria-hidden="true">◆</span>}I{i}
              </button>
            ))}
          </div>
          <div className="item-box">
            <b>
              I{at}
              {origin && '  ←  LR(1) 的 ' + ids(origin.from)}
            </b>
            {t.states[at].map((item, i) => (
              <code key={i}>
                {formatItem(item, g)}
                {origin && origin.from.length > 1 && <small>来自 {ids(origin.byItem[i])}</small>}
              </code>
            ))}
          </div>
          {!!origin?.newConflicts.length && (
            <div className="lab-warning merge-alert">
              <CircleAlert size={16} />
              <span>
                合并后新增 {origin.newConflicts.length} 个冲突格：
                {origin.newConflicts
                  .map((c) => c + ' 列有 ' + t.rows.get(String(at))!.get(c)!.join(' / '))
                  .join('；')}
                。对照上面的来源，看看哪些归约原先在不同的状态。
              </span>
            </div>
          )}
          <div className="state-chips outgoing">
            {edges.length ? (
              edges.map(([s, n]) => (
                <button key={s} onClick={() => go(n)}>
                  {s}
                  <ArrowRight size={14} />I{n}
                </button>
              ))
            ) : (
              <small>没有可继续移动的圆点。</small>
            )}
          </div>
          <Hint>
            {origin
              ? '忽略展望符后，产生式和圆点位置全部相同才可合并。逐个项目合并展望符，移进和 GOTO 必须指向新的状态编号。'
              : t.mode === 'LR(1)'
                ? '[A → α·Bβ, a] 为 B 的每个候选式引入展望符 FIRST(βa)。'
                : '若圆点后是非终结符 B，把 B 的所有候选式以圆点在最左端的形式加入，重复直到不再新增。'}
          </Hint>
        </>
      )}
      <>
        <h3>
          {t.mode} 分析表 · {t.conflicts.length ? t.conflicts.length + ' 个冲突格' : '无冲突'}
        </h3>
        <p>
          {ll
            ? '按候选式的 SELECT 填入对应列。'
            : 's 表示移进，r 表示按编号归约，acc 表示接受。# 右侧为 GOTO 列。'}
        </p>
        {!ll && (
          <div className="rule-ids">
            {g.rules.slice(1).map((r, i) => (
              <code key={i}>
                r{i + 1}: {ruleText(r)}
              </code>
            ))}
          </div>
        )}
        <Matrix table={t} />
        {t.conflicts.length > 0 ? (
          <div className="lab-warning">
            <CircleAlert size={16} />
            冲突格 {t.conflicts.map(([r, c]) => '[' + r + ', ' + c + ']').join('、')}
            。验句时会暂停，等你指定动作。
          </div>
        ) : (
          <Hint>
            {ll
              ? '同一行不同候选式的 SELECT 不相交，查表时不需要回溯。'
              : t.mode === 'LR(0)'
                ? '普通完成项目在全部终结符列和 # 列填入归约。'
                : t.mode === 'SLR(1)'
                  ? '普通完成项目仅在其左部的 FOLLOW 列填入归约。'
                  : '普通完成项目仅在自身展望符列填入归约。'}
          </Hint>
        )}
      </>
      <ParseTrace table={t} word={word} change={change} />
    </Tabs>
  )
}

function BlockResult({ block: b }: { block: Block }) {
  const [i, step] = useState(0)
  const frame = b.compiled[i]
  const name = (n: number) => 'v' + n
  const original = b.original.filter((r) => r.op).length
  const optimized = b.code.filter((r) => r.op).length
  return (
    <Tabs labels={['构造 DAG', '活跃与优化', '目标指令']}>
      <>
        <h3>建立值结点 · {b.values.length} 个结点</h3>
        <p>同一算符和同一组值可以复用。重新赋值时，变量名从旧结点迁到新结点。</p>
        <Grid
          caption="构图过程"
          headers={['语句', '结果', '处理']}
          rows={b.original.map((r, i) => {
            const e = b.events[i]
            return [
              printLine(r),
              name(e.value),
              (e.shared ? '复用已有计算' : r.op ? '新建计算' : '复制名字') +
                (e.old !== undefined && e.old !== e.value ? '，移出 ' + name(e.old) : ''),
            ]
          })}
        />
        <h4>最终 DAG · 边指向操作数</h4>
        <Grid
          caption="值编号 DAG"
          headers={['结点', '值或依赖', '附加名字', '出口需要']}
          rows={b.values.map((v) => [
            name(v.id),
            v.leaf
              ? v.leaf + (/^\d+$/.test(v.leaf) ? '' : '₀')
              : name(v.left) + ' ' + v.op + ' ' + name(v.right),
            v.names.join(', ') || '—',
            b.live.has(v.id) ? <span className="ok">保留</span> : '可略去',
          ])}
        />
      </>
      <>
        <h3>
          算术运算 · {original} → {optimized} 次
        </h3>
        <p>
          从出口活跃集 {setOf(b.outputs)} 逆推。数字表示原代码中的下一次引用位置，“出口”表示该值需传出本块。
        </p>
        <Grid
          caption="待用信息"
          headers={['行', '原代码', '执行后：活跃变量及下次引用']}
          rows={b.original.map((r, j) => [
            j + 1,
            printLine(r),
            [...b.after[j]].map(([s, n]) => s + ':' + (n === Infinity ? '出口' : n)).join('  ') || '∅',
          ])}
        />
        <h4>按依赖重新排出的中间代码</h4>
        <div className="work-lines">
          {b.code.length
            ? b.code.map((r, k) => (
                <div key={k}>
                  <small>{k + 1}</small>
                  <code>{printLine(r)}</code>
                </div>
              ))
            : '无需生成新的赋值。'}
        </div>
        <Hint>
          先保留出口所需的值和它们依赖的结点。独立子树优先求寄存器需求较高的一边，最后再把结果交给出口变量。
        </Hint>
      </>
      <>
        <h3>双地址指令 · {b.compiled.reduce((n, r) => n + r.assembly.length, 0)} 条</h3>
        <p>
          用双地址教学指令，左操作数是目标；MUL 也按这个约定，不使用 x86
          的隐式寄存器。需要腾位置时先找死值，再看下次引用距离。
        </p>
        {frame ? (
          <>
            <Grid
              caption="目标代码"
              active={i}
              headers={['中间代码', '本步生成的指令']}
              rows={b.code.map((r, k) => [
                printLine(r),
                <code>{b.compiled[k].assembly.join('\n') || '—'}</code>,
              ])}
            />
            <h4>执行第 {i + 1} 步后的寄存器</h4>
            <div className="rule-ids">
              {frame.registers.map((v, k) => (
                <code key={k}>
                  R{k} = {v || '空'}
                </code>
              ))}
            </div>
            <Hint>{frame.why}</Hint>
            <StepBar
              index={i}
              set={step}
              last={i === b.compiled.length - 1}
              label={i + 1 + ' / ' + b.compiled.length}
            />
          </>
        ) : (
          <Hint>出口不需要新的计算结果，本块无需生成指令。</Hint>
        )}
      </>
    </Tabs>
  )
}
