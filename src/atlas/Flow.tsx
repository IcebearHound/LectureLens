import { PageImage } from '../lens/Media'
import { useState } from 'react'
import { ArrowLeft, ArrowRight, GitMerge, Repeat2 } from 'lucide-react'
import { Modal } from '../common'
import { imgUrl, useRoom } from '../model'
import { pathTo } from './model'
import './flow.css'

type Chain = { n: number; v: string; links: number[]; original?: string; match?: boolean }
type Change = {
  block: number
  field: string
  col: number
  printed: string
  derived: string
  substitution?: string
  table: number
}
type Pair = [string, string]
type Check = {
  name: string
  mode: 'live' | 'uninit' | 'rd' | 'use' | 'ae' | 'vb'
  must: boolean
  backward: boolean
  params: boolean
  boundary: string
  universe: string
  order: number[]
  neighbours: number[][]
  effects: Pair[]
  rounds: Pair[][]
  compared: number
  equations?: number
  differences: Change[]
  iteration?: number
}
export type Flow = {
  origin: number
  blocks: { id: string; name: string; code: { n: number; body: string }[] }[]
  edges: { start: number; end: number; reason: string; bound: boolean }[]
  checks: Check[]
  ud?: Chain[]
  du?: Chain[]
}
type Props = { trace: Flow; did: string; n: number }
type Tab = 'grid' | 'ud' | 'du'
const modes = { grid: '推导表格', ud: 'UD · 引用找定值', du: 'DU · 定值找引用' }
const desc = {
  live: '以后有一路会先读这个值，它就活跃。遇到赋值，先删掉左侧旧值，再加入右侧读取的变量。',
  uninit: '有一路还没定值，就不能保证已初始化。此例把 def 视为入口给定的值，每次定值都会消去对应风险。',
  rd: '从入口带入定值编号。同名变量被重新赋值时，划掉旧编号，保留最后一次定值。',
  use: '元素是（行号, 变量）。倒序先删去被新定值截断的使用，再加入当前行对旧值的读取。',
  ae: '每条来路都算过，且操作数未改写，表达式才可用。给操作数赋值会使旧结果失效。',
  vb: '每条去路都在操作数改写前计算它，表达式才非常忙。反向扫描时先处理改写，再处理右侧计算。',
}
function Round({
  flow,
  job,
  index,
  select,
}: {
  flow: Flow
  job: Check
  index: number
  select: (i: number) => void
}) {
  const c = job
  const [turn, sweep] = useState((c.iteration ?? c.rounds.length) - 1)
  const [compare, replace] = useState<number>()
  const value = c.rounds[turn],
    { backward: back, order } = c
  const side = back ? 1 : 0,
    other = 1 - side,
    keys = ['in', 'out']
  const row = value[index]
  const [g, k] = c.effects[index]
  const block = flow.blocks[index].name
  const place = order.indexOf(index)
  const at = turn * order.length + place
  const end = order.length * c.rounds.length - 1
  const step = (delta: number) => {
    const pos = at + delta
    sweep(Math.floor(pos / order.length))
    select(order[pos % order.length])
  }
  const score = c.compared + (c.equations || 0)
  const diff = c.differences.find((d) => d.block === index)
  const substitution = diff?.substitution && turn === (c.iteration ?? c.rounds.length) - 1
  const showPrinted = compare === index && substitution
  const incoming = c.neighbours[index]
  function source(i: number) {
    const earlier = order.indexOf(i) < place
    const r = earlier ? turn : turn - 1
    const val = r < 0 ? (c.must ? c.universe : '∅') : c.rounds[r][i][other]
    return { val, label: r < 0 ? '初值' : earlier ? '本轮' : '上轮' }
  }
  return (
    <>
      <div className="fl-between">
        <span className="fl-mode">
          {back ? '反向' : '前向'} · {c.must ? '全路径取交' : '任意路径取并'}
        </span>
        <span className="fl-count" data-alert={!!c.differences.length || undefined}>
          原稿吻合 {score - c.differences.length} / {score} 项
        </span>
      </div>
      {c.differences.map((d) => (
        <button
          key={d.table + ':' + d.block + ':' + d.field}
          className="fl-caution"
          onClick={() => {
            select(d.block)
            sweep((c.iteration ?? c.rounds.length) - 1)
          }}
        >
          <b>
            {d.field}({flow.blocks[d.block].name})
          </b>{' '}
          原稿 {d.printed} <ArrowRight size={14} /> 复算 {d.derived}
        </button>
      ))}
      <div className="fl-between fl-nav">
        <div className="fg-sources">
          {c.rounds.map((_, i) => (
            <button key={i} aria-pressed={i === turn} onClick={() => sweep(i)}>
              第 {i + 1} 轮
            </button>
          ))}
        </div>
        <div className="fl-step">
          <button className="link-btn" onClick={() => step(-1)} disabled={!at}>
            <ArrowLeft size={15} />
            上一步
          </button>
          <span>
            {at + 1} / {end + 1}
          </span>
          <button className="link-btn" onClick={() => step(1)} disabled={at === end}>
            下一步
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
      <div className="fl-matrix" aria-label="本轮计算结果">
        <div className="fl-row">
          <span>块</span>
          <span>in · 入口</span>
          <span>out · 出口</span>
        </div>
        {value.map((pair, i) => (
          <button key={i} className="fl-row" aria-pressed={i === index} onClick={() => select(i)}>
            <b>{flow.blocks[i].name}</b>
            {pair.map((v, j) => (
              <span key={j} data-change={(turn > 0 && v !== c.rounds[turn - 1][i][j]) || undefined}>
                {v.split(/,(?![^()]*\))/).map((item, k) => (
                  <span key={k}>
                    {k > 0 && (
                      <>
                        ,<wbr />
                      </>
                    )}
                    {item}
                  </span>
                ))}
              </span>
            ))}
          </button>
        ))}
      </div>
      {turn > 0 && (
        <div className="fl-legend">
          {value.some((r, i) => r.some((v, j) => v !== c.rounds[turn - 1][i][j]))
            ? '绿色集合与上轮不同'
            : '本轮与上一轮一致，已稳定'}
        </div>
      )}
      <div className="fl-proof" aria-live="polite">
        <div className="fl-between">
          <strong>
            {block} ·{' '}
            {incoming.length ? (back ? '看后继入口' : '看前驱出口') : back ? '固定出口' : '固定入口'}
          </strong>
          {substitution && (
            <button className="link-btn" onClick={() => replace(showPrinted ? undefined : index)}>
              <Repeat2 size={15} />
              {showPrinted ? '恢复复算值' : '代入原表这一格'}
            </button>
          )}
        </div>
        {incoming.length > 0 && (
          <div className="fl-inputs">
            {incoming.map((i, j) => {
              const { val, label } = source(i)
              return (
                <div key={i}>
                  {j > 0 && <b>{c.must ? '∩' : '∪'}</b>}
                  <span>
                    <small>{label}</small>
                    {keys[other]}({flow.blocks[i].name}) = {val}
                  </span>
                </div>
              )
            })}
          </div>
        )}
        <div className="fl-eq">
          {keys[side]}({block}) = {row[side]}
        </div>
        <div className="fl-calc">
          gen ={' '}
          <b data-alert={(showPrinted && diff!.col === 0) || undefined}>
            {showPrinted && diff!.col === 0 ? diff!.printed : g}
          </b>
          　killed ={' '}
          <b data-alert={(showPrinted && diff!.col === 1) || undefined}>
            {showPrinted && diff!.col === 1 ? diff!.printed : k}
          </b>
        </div>
        <div className="fl-eq" data-alert={showPrinted || undefined}>
          {keys[other]}({block}) = gen ∪ ({keys[side]} − killed) ={' '}
          {showPrinted ? diff!.substitution : row[other]}
        </div>
        {showPrinted && (
          <p className="fl-bad">
            {diff!.substitution === row[other]
              ? '这一项虽然不同，但本轮结果不变。'
              : '只换回原表这一项，结果就不再是 ' + row[other] + '。'}
            {c.mode === 'uninit' ? '对照定值指令，检查哪些变量已有初值。' : ''}
          </p>
        )}
      </div>
      <p className="fl-help">
        {flow.checks.length > 1 && c.mode === 'live'
          ? '切换两张原表，观察出口条件的变化如何影响其他块。'
          : ''}
        {c.iteration === 2 ? '本页上方是第一轮的 in / out 表，下方等式才是第二轮。' : ''}
        {desc[c.mode]}
        {c.params && ' 形参 def 视作入口标记，入口取在形参给定之后。'}
      </p>
      <details className="fl-info">
        <summary>这轮怎么算，和原稿怎样比？</summary>
        <p>
          按 {order.map((i) => flow.blocks[i].name).join(' → ')}{' '}
          更新。已更新的块用本轮值，未轮到的用上轮值。首轮尚未更新的{back ? '入口' : '出口'}从
          {c.must ? '全集 ' + c.universe : '空集'}开始。表格列整轮结果；下方按实际计算时刻取值。
        </p>
        <p>
          核对 {c.compared} 个表格值{c.equations ? '和 ' + c.equations + ' 个等式的结果' : ''}
          ，按出现位置统计，空白不作空集。
          {c.mode === 'live' && !c.iteration ? '出口按原表给定，不计入核对数。' : ''}不计元素顺序。
          {c.params ? '若把 def 当普通改写，需另算形式参数给定前的入口。' : ''}
        </p>
        <p>
          程序按指令号分块，条件跳转同时保留跳转和顺序后继。
          {flow.edges.filter((e) => !e.bound).length
            ? '原生箭头缺少完整端点，另由指令得到：' +
              flow.edges
                .filter((e) => !e.bound)
                .map(
                  (e) => e.reason + '（' + flow.blocks[e.start].name + ' → ' + flow.blocks[e.end].name + '）',
                )
                .join('；') +
              '。'
            : '指令推得的边与原生箭头逐一吻合。'}
        </p>
      </details>
    </>
  )
}

const identity = (item: Chain) => item.n + ',' + item.v
function Chains({
  trace,
  tab,
  chosen,
  pick,
}: {
  trace: Flow
  tab: 'ud' | 'du'
  chosen: Chain
  pick: (mode: 'ud' | 'du', entry: Chain) => void
}) {
  const list = trace[tab]!
  const first = tab === 'ud',
    target = first ? 'du' : 'ud'
  const actual = list.filter((v) => v.original)
  const match = actual.filter((v) => v.match)
  const code = trace.blocks.flatMap((b) => b.code)
  const current = code.find((c) => c.n === chosen.n)!
  return (
    <div className="fl-chains">
      <div className="fl-between">
        <b>{first ? '点一次读取，查谁写了这个值' : '点一次写入，查谁读取这个值'}</b>
        {!!actual.length && (
          <span className="fl-count" data-alert={match.length !== actual.length || undefined}>
            原式吻合 {match.length} / {actual.length}
          </span>
        )}
      </div>
      <div className="fl-chips">
        {list.map((c) => (
          <button key={identity(c)} aria-pressed={chosen === c} onClick={() => pick(tab, c)}>
            {c.n} · {c.v}
          </button>
        ))}
      </div>
      <article className="fl-proof" aria-live="polite">
        <span className="fl-mode">
          {first ? '读取' : '定值'} {chosen.v}
        </span>
        <div className="fl-eq">
          {current.n}. {current.body}
        </div>
        <strong>
          {tab}({chosen.n}, {chosen.v}) = {chosen.links.length ? '{' + chosen.links.join(', ') + '}' : '∅'}
        </strong>
        {chosen.original && chosen.match === false && (
          <p className="fl-bad">此处原式为 {chosen.original}，请对照程序核实。</p>
        )}
        {chosen.links.map((n) => {
          const other = trace[target]!.find((c) => c.n === n && c.v === chosen.v)!
          return (
            <button key={n} className="fl-peer" onClick={() => pick(target, other)}>
              <span>
                {n}. {code.find((c) => c.n === n)!.body}
              </span>
              反查 {target.toUpperCase()}
              <ArrowRight size={14} />
            </button>
          )
        })}
        {chosen.links.includes(chosen.n) && (
          <p>这条指令先读旧值、再写新值。沿回边到下一轮，自己写出的值又可能被自己读到。</p>
        )}
        {!chosen.links.length && (
          <p>
            {first
              ? '图内未找到能到达这里的定值，需要检查外部输入和未初始化路径。'
              : '本程序内没有可达的读取。删除前还要检查出口是否需要这个值，以及计算是否有副作用。'}
          </p>
        )}
      </article>
      <p className="fl-help">
        先从前驱合并可能到达的定值，再在块内逐句更新。同名新定义会截断旧定义。点「反查」沿同一条依赖换个方向看。
      </p>
    </div>
  )
}

function Inspector({ trace, did, n }: Props) {
  const printed = (side: 'ud' | 'du') => trace[side]?.some((r) => r.original)
  const start: Tab = printed('du') ? 'du' : printed('ud') ? 'ud' : 'grid'
  const [tab, setTab] = useState<Tab>(start)
  const [table, choose] = useState(0)
  const job = trace.checks[table]
  const [index, focus] = useState(job.differences[0]?.block ?? job.order[0])
  const [id, identify] = useState('')
  const [pic, show] = useState(0)
  const list = tab === 'grid' ? [] : trace[tab]!
  const chosen =
    list.find((c) => identity(c) === id) ||
    list.find((c) => c.links.includes(c.n)) ||
    list.find((c) => c.original) ||
    list[0]
  function pick(key: 'du' | 'ud', entry: Chain) {
    identify(identity(entry))
    setTab(key)
  }
  function move(k: Tab) {
    identify('')
    setTab(k)
  }
  const flagged = job.differences.length > 0
  return (
    <>
      <div className="fl-title">
        {trace.ud?.length && trace.du?.length ? (
          <div className="fg-sources">
            {(['grid', 'ud', 'du'] as const).map((k) => (
              <button key={k} aria-pressed={k === tab} onClick={() => move(k)}>
                {modes[k]}
              </button>
            ))}
          </div>
        ) : null}
        {trace.checks.length > 1 && (
          <div className="fg-sources">
            {trace.checks.map((c, i) => (
              <button key={i} aria-pressed={i === table} onClick={() => choose(i)}>
                表 {i + 1} · 出口 {c.boundary}
              </button>
            ))}
          </div>
        )}
        <div className="net-tabs">
          <button aria-pressed={pic === 0} onClick={() => show(0)}>
            指令
          </button>
          {[...new Set([trace.origin, n])].map((i) => (
            <button key={i} aria-pressed={pic === i} onClick={() => show(i)}>
              原稿 P{i}
            </button>
          ))}
        </div>
      </div>
      {pic ? (
        <div className="fl-figure">
          <PageImage src={imgUrl(did, pic)} alt={'原稿第 ' + pic + ' 页'} />
        </div>
      ) : (
        <div className="fl-grid">
          <div className="fl-code">
            <div className="fl-between">
              <strong>四元式 · P{trace.origin}</strong>
              <span>{trace.blocks.length} 个基本块</span>
            </div>
            {trace.blocks.map((b, i) => (
              <button
                key={b.id}
                aria-pressed={tab === 'grid' ? index === i : b.code.some((c) => c.n === chosen.n)}
                onClick={() => {
                  focus(i)
                  setTab('grid')
                }}
              >
                <b>{b.name}</b>
                <span>
                  {b.code.map((c) => (
                    <span
                      key={c.n}
                      data-focus={
                        chosen &&
                        (c.n === chosen.n ? 'exact' : chosen.links.includes(c.n) ? 'link' : undefined)
                      }
                    >
                      {c.n}. {c.body}
                    </span>
                  ))}
                </span>
              </button>
            ))}
            {tab === 'grid' && (
              <div className="fl-jumps">
                {trace.edges
                  .filter((e) => e.start === index)
                  .map((e) => (
                    <button key={e.end} onClick={() => focus(e.end)}>
                      {e.reason} <ArrowRight size={14} />
                      {trace.blocks[e.end].name}
                    </button>
                  ))}
              </div>
            )}
          </div>
          <div className="fl-main">
            {tab === 'grid' ? (
              <Round key={table} flow={trace} job={job} index={index} select={focus} />
            ) : (
              <Chains trace={trace} tab={tab} chosen={chosen} pick={pick} />
            )}
            {flagged && tab === 'grid' && (
              <button className="link-quiet" onClick={() => show(n)}>
                对照原表 P{n} <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>
      )}
    </>
  )
}
export function FlowButton({ trace, did, n }: Props) {
  const { route, navigate } = useRoom()
  const [open, set] = useState(false)
  const link = pathTo(did, n)
  const deep = route.stage === 'map' && route.term === link + '/flow'
  const bad = trace.checks.some((c) => c.differences.length)
  const chains = trace.ud?.some((c) => c.original) || trace.du?.some((c) => c.original)
  return (
    <div className="table-launch net-launch">
      <button
        className="outline-btn"
        onClick={() => (route.stage === 'map' ? navigate('map', link + '/flow') : set(true))}
      >
        <GitMerge size={16} />
        复算数据流
        <span data-bad={bad || undefined}>
          {bad ? '对照差异' : chains ? 'UD / DU 互查' : trace.checks[0].name}
        </span>
      </button>
      {(deep || open) && (
        <Modal
          title={trace.checks[0].name}
          subtitle={'P' + n + ' · 从四元式复算 · ' + trace.edges.length + ' 条控制流边'}
          close={() => {
            set(false)
            if (deep) navigate('map', link)
          }}
          className="net-modal fl-dialog"
        >
          <div className="modal-content">
            <Inspector trace={trace} did={did} n={n} />
          </div>
        </Modal>
      )}
    </div>
  )
}
