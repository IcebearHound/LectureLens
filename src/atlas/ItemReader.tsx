import { useState } from 'react'
import { ArrowRight, CircleAlert, GitMerge, ListChecks, PlayCircle } from 'lucide-react'
import { Modal } from '../common'
import { useRoom } from '../model'
import { pathTo, type AtlasDeck } from './model'
import './items.css'

type Move = {
  start: number
  end: number
  basis: 'Go' | '连线' | '同组'
  symbol: string
  printed: string
  step: number
  pairs: [string, string][]
}
type State = {
  step: number
  items: string[]
  edges: Record<string, number>
  accept: boolean
  reductions: Record<string, string[]>
  conflicts: Record<string, string[]>
}
type Merge = {
  states: number[]
  added: { letter: string; rules: { rule: string; states: number[] }[] }[]
}
export type ItemTrace = {
  mode: 'SLR(1)' | 'LR(0)' | 'LR(1)'
  grammar: string
  word: string
  total: number
  states: State[]
  merges: Merge[]
  moves: Move[]
}

const ids = (ns: number[]) => ns.map((i) => 'I' + i).join('、')
const off = (m: Move) => m.symbol !== m.printed
const disputed = (s: State) => Object.keys(s.conflicts).length > 0
const signature = (s: State) =>
  s.items
    .map((x) => x.replace(/^\[/, '').split(',')[0])
    .sort()
    .join(';')

// Only switch states with the very same LR(0) items, never by index alone.
function peers(d: AtlasDeck, n: number, t: ItemTrace) {
  const found = new Map<string, { n: number; t: ItemTrace }>()
  for (const p of d.pages) {
    const x = p.itemTrace
    if (!x || x.grammar !== t.grammar) continue
    const old = found.get(x.mode)
    if (!old || Math.abs(p.n - n) < Math.abs(old.n - n)) found.set(x.mode, { n: p.n, t: x })
  }
  return [...found.values()].sort((a, b) => a.n - b.n)
}
function initial(t: ItemTrace, others: ReturnType<typeof peers>) {
  const suspect = t.moves.find(off)
  if (suspect) return suspect.end
  const conflicts = others.flatMap((v) => v.t.states.filter(disputed).map(signature))
  const state = t.states.findIndex((s) => conflicts.includes(signature(s)))
  if (state >= 0) return state
  return t.merges[0]?.states[0] ?? t.moves[0].end
}
function Formula({ item }: { item: string }) {
  const [before, after] = item.split('·')
  return (
    <code>
      {before}
      <b>·</b>
      {after}
    </code>
  )
}
function MergeCheck({ group, pick }: { group: Merge; pick: (n: number) => void }) {
  return (
    <section className="lr-merge">
      <div className="lr-line">
        <GitMerge size={16} />
        <strong>同心集合并</strong>
        {group.states.map((i) => (
          <button key={i} onClick={() => pick(i)}>
            I{i}
          </button>
        ))}
        <span>
          {group.added.length ? '新增 ' + group.added.length + ' 个归约冲突格' : '未新增归约 / 归约冲突'}
        </span>
      </div>
      {group.added.map(({ letter, rules }) => (
        <p key={letter}>
          读到 <code>{letter}</code>：
          {rules.map(({ rule, states }) => ids(states) + ' 按 ' + rule + ' 归约').join('；')}。
        </p>
      ))}
      {!group.added.length && <p>圆点位置和产生式相同。逐项合并展望符，不把其他项目的展望符一并带入。</p>}
    </section>
  )
}

type Props = { deck: AtlasDeck; n: number; trace: ItemTrace }
function Inspector({ deck, n, trace: t, requested, from }: Props & { requested: number; from: number }) {
  const { navigate } = useRoom()
  const others = peers(deck, n, t)
  const [position, select] = useState(() => ({
    at: t.states[requested] ? requested : initial(t, others),
    via: t.moves.some((m) => m.start === from && m.end === requested) ? from : -1,
  }))
  const { at, via } = position
  const pick = (at: number, via = -1) => select({ at, via })
  const state = t.states[at]
  const diff = t.moves.filter(off)
  const paths = t.states.flatMap((s, i) =>
    Object.entries(s.edges)
      .filter(([, dest]) => dest === at)
      .map(([letter]) => ({ i, letter })),
  )
  const incoming = t.moves.filter((m) => m.end === at)
  const start = via >= 0 ? via : ((incoming.find(off) ?? incoming[0])?.start ?? paths[0]?.i)
  const move = incoming.find((m) => m.start === start)
  const origin = paths.find((p) => p.i === start)
  const launch = (step: number) => navigate('map', pathTo(deck.id, n) + '/' + step)
  const group = t.merges.find((g) => g.states.includes(at)) || t.merges.find((g) => g.added.length)
  return (
    <div className="modal-content lr-inspector">
      <div className="net-head">
        <div className="fg-sources" aria-label="同一文法对照">
          {others.length === 1 ? (
            <strong>
              {t.merges.length ? '合并前 · ' : ''}按 {t.mode} 复算
            </strong>
          ) : (
            others.map(({ n: peer, t: target }) => {
              const same = target.states.flatMap((s, i) => (signature(s) === signature(state) ? [i] : []))
              return (
                <button
                  key={peer}
                  aria-pressed={peer === n}
                  disabled={peer === n}
                  title={peer === n ? '当前原页' : '比较同一文法，按项目内容定位'}
                  onClick={() =>
                    navigate('map', pathTo(deck.id, peer) + '/lr' + (same.length === 1 ? '/' + same[0] : ''))
                  }
                >
                  P{peer} · {target.mode}
                </button>
              )
            })
          )}
        </div>
        <strong className="net-score" data-wrong={diff.length > 0 || undefined}>
          原稿标记　{t.moves.length - diff.length} / {t.moves.length} 符合
        </strong>
      </div>
      <div className="lr-family">
        <div className="lr-grammar">
          {t.grammar.split('\n').map((s) => (
            <code key={s}>{s}</code>
          ))}
        </div>
        <div className="lr-states" role="group" aria-label="原稿项目集">
          {t.states.map((s, i) => {
            const wrong = diff.some((m) => m.end === i)
            return (
              <button
                key={i}
                onClick={() => pick(i)}
                aria-pressed={i === at}
                data-alert={wrong || disputed(s) || undefined}
                title={wrong ? '转移标记有差异' : disputed(s) ? '本状态有冲突格' : '查看原稿项目'}
              >
                I{i}
                {(wrong || disputed(s)) && <CircleAlert size={13} />}
              </button>
            )
          })}
        </div>
      </div>
      <div className="lr-detail" aria-live="polite">
        <section className="lr-transition">
          <div className="lr-between">
            <strong>{origin ? '圆点怎样走到 I' + at + '？' : '从拓广文法开始'}</strong>
            <button className="link-btn" onClick={() => launch(move?.step ?? state.step)}>
              <PlayCircle size={15} /> {origin && !move ? '查看项目 · ' : '回看'}第 {move?.step ?? state.step}{' '}
              步
            </button>
          </div>
          {origin ? (
            <>
              <div className="lr-jump">
                <button onClick={() => pick(start)}>I{start}</button>
                <span>
                  <code>{origin.letter}</code>
                  <ArrowRight size={21} />
                </span>
                <b>I{at}</b>
              </div>
              {move ? (
                <div className="lr-pairs">
                  {move.pairs.map(([a, b]) => (
                    <div key={a}>
                      <Formula item={a} />
                      <ArrowRight size={15} />
                      <Formula item={b} />
                    </div>
                  ))}
                </div>
              ) : null}
              {move && off(move) ? (
                <p className="lr-alert">
                  <b>原稿标作 {move.printed}。</b> 对照两端项目，圆点实际跨过的是 <b>{move.symbol}</b>。
                </p>
              ) : (
                <p>
                  {move
                    ? '原稿' + (move.basis === 'Go' ? ' Go 公式' : move.basis + '标记') + '与移点相符。'
                    : '这是按项目推导的转移，未单独确认原图标记。'}
                  {state.items.length > (move?.pairs.length ?? state.items.length)
                    ? '其余项目由闭包补入。'
                    : ''}
                </p>
              )}
              {paths.length > 1 && (
                <div className="lr-line">
                  从哪一组来？
                  {paths.map((v) => (
                    <button key={v.i} aria-pressed={v.i === start} onClick={() => pick(at, v.i)}>
                      I{v.i}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <p>把圆点放在新产生式的最左端，再为圆点后的非终结符补入候选式，直至不再增加。</p>
          )}
        </section>
        <section className="lr-focus">
          <strong>I{at} · 原稿项目</strong>
          <div className="lr-lines">
            {state.items.map((item) => (
              <Formula key={item} item={item} />
            ))}
          </div>
          {!!Object.keys(state.edges).length && (
            <div className="lr-line">
              继续移点
              {Object.entries(state.edges).map(([x, end]) => (
                <button key={x} onClick={() => pick(end, at)}>
                  {x}
                  <ArrowRight size={13} /> I{end}
                </button>
              ))}
            </div>
          )}
          {Object.entries(state.reductions).map(([r, cells]) => (
            <p key={r}>
              <code>{r}</code>：
              {t.mode === 'LR(0)'
                ? '所有终结符和 # 均可归约'
                : '读到' +
                  (t.mode === 'LR(1)' ? '展望符 ' : ' FOLLOW(' + r[0] + ') 中的 ') +
                  cells.join('、') +
                  ' 时归约'}
            </p>
          ))}
          {state.accept && (
            <p>
              拓广产生式已经完成。读到 <code>#</code> 时接受。
              {Object.keys(state.edges).length > 0 && '若还有输入，要看下一符号，不能提前接受。'}
            </p>
          )}
          {Object.entries(state.conflicts).map(([symbol, actions]) => (
            <p key={symbol} className="lr-alert">
              <b>{symbol} 列冲突：</b>
              {actions.join(' / ')}
            </p>
          ))}
          {others.length > 1 && !!Object.keys(state.reductions).length && !disputed(state) && (
            <p className="lr-clear">这个状态没有冲突格。</p>
          )}
        </section>
      </div>
      {group && <MergeCheck group={group} pick={pick} />}
      <p className="lr-help">
        按本页完整项目集复算，保留原状态号。共推得 {t.total} 条转移
        {t.total > t.moves.length ? '，其中 ' + (t.total - t.moves.length) + ' 条未定位到独立标记' : ''}。
        {others.length > 1 ? '切换上方页码，对照同一文法的归约条件。' : ''}
      </p>
    </div>
  )
}

export function ItemButton({ deck, n, trace }: Props) {
  const { route, navigate } = useRoom()
  const link = pathTo(deck.id, n)
  const suffix = route.term?.split('/') || []
  const deep = route.stage === 'map' && suffix[2] === 'lr' && suffix[0] === deck.id && Number(suffix[1]) === n
  const bad = trace.moves.some(off)
  return (
    <div className="table-launch net-launch">
      <button className="outline-btn" onClick={() => navigate('map', link + '/lr')}>
        <ListChecks size={16} />
        LR 项目核对
        <span data-bad={bad || undefined}>
          {bad ? '转移标记有差异' : trace.mode + ' · ' + trace.states.length + ' 个状态'}
        </span>
      </button>
      {deep && (
        <Modal
          title="LR 项目核对"
          subtitle={'原稿 P' + n + ' · ' + trace.states.length + ' 个状态'}
          className="net-modal lr-dialog"
          close={() => navigate('map', link)}
        >
          <Inspector
            key={route.term}
            deck={deck}
            n={n}
            trace={trace}
            requested={Number(suffix[3])}
            from={Number(suffix[4])}
          />
        </Modal>
      )}
    </div>
  )
}
