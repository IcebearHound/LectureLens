import { PageImage } from '../lens/Media'
import { useId, useState } from 'react'
import { ArrowRight, ArrowUpRight, GitFork, Search, MoveRight, MoveLeft, ZoomIn, ZoomOut } from 'lucide-react'
import { Modal } from '../common'
import { imgUrl, useRoom, type Arrow, type Drawing, type Page } from '../model'
import { pathTo } from './model'
import './diagram.css'

type OpenPage = (step: number) => void
type Source = { net: Drawing; page: Page; did: string; jump: OpenPage }
type Proof = NonNullable<Drawing['proof']>

function near(edges: Arrow[], id: string, incoming: boolean) {
  return edges.filter((e) => (incoming ? e.end : e.start) === id)
}
const other = (e: Arrow, incoming: boolean) => (incoming ? e.start : e.end)
function Direct({ back, set }: { back: boolean; set: (v: boolean) => void }) {
  return (
    <div className="fg-sources net-direction" aria-label="追踪方向">
      <button aria-pressed={!back} onClick={() => set(false)}>
        从这里出发 <MoveRight size={15} />
      </button>
      <button aria-pressed={back} onClick={() => set(true)}>
        <MoveLeft size={15} /> 指向这里
      </button>
    </div>
  )
}

function DrawingReader({ net, page, did, jump }: Source) {
  const { nodes, edges } = net
  const [id, focus] = useState(edges[0].start)
  const [incoming, reverse] = useState(false)
  const [zoom, setZoom] = useState(false)
  const chosen = nodes.find((n) => n.id === id)!
  const active = near(edges, id, incoming)
  const adjacent = new Set(active.map((e) => other(e, incoming)))
  const named = (key: string) => nodes.find((n) => n.id === key)!.label
  const select = (key: string) => {
    if (!near(edges, key, incoming).length) reverse(!incoming)
    focus(key)
  }
  return (
    <>
      <div className="net-head">
        <Direct back={incoming} set={reverse} />
        <button className="link-quiet" onClick={() => setZoom(!zoom)}>
          {zoom ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
          {zoom ? '整页' : '放大'}
        </button>
      </div>
      <div className="drawing-reader">
        <div className="drawing-scroll">
          <div className="drawing-page" style={{ width: zoom ? '185%' : '100%', aspectRatio: page.ratio }}>
            <PageImage src={imgUrl(did, page.n)} alt={'原稿第 ' + page.n + ' 页'} />
            {nodes.map((node, i) => {
              const [l, t, r, b] = node.box
              return (
                <button
                  type="button"
                  key={node.id}
                  className="node-hit"
                  title={node.label}
                  aria-label={'结点 ' + (i + 1) + '：' + node.label}
                  aria-pressed={id === node.id}
                  data-near={adjacent.has(node.id) || undefined}
                  onClick={() => select(node.id)}
                  style={{
                    left: l / 100 + '%',
                    top: t / 100 + '%',
                    width: (r - l) / 100 + '%',
                    height: (b - t) / 100 + '%',
                  }}
                />
              )
            })}
          </div>
        </div>
        <div className="net-focus" aria-live="polite">
          <div className="net-path-title">已选结点</div>
          <div className="net-current">{chosen.label}</div>
          <div className="net-path-title">
            {incoming ? '从这里连入' : '可直接到达'} · {active.length} 条
          </div>
          {active.length === 0 && <p className="fg-guide">这个方向没有可确认的连线。可以切换方向查看。</p>}
          {[...adjacent].map((key) => {
            const group = active.filter((e) => other(e, incoming) === key)
            return (
              <div className="net-next" key={key}>
                {key === id ? (
                  <span>自环</span>
                ) : (
                  <button onClick={() => select(key)}>
                    {named(key)}
                    <ArrowRight size={15} />
                  </button>
                )}
                {group.length > 1 && <small> · {group.length} 条</small>}
                {[...new Set(group.map((e) => e.step).filter(Boolean))].map((i) => (
                  <button className="link-btn" key={i} onClick={() => jump(i!)}>
                    回看第 {i} 步<ArrowUpRight size={14} />
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      </div>
      <p className="fg-guide">
        点图中带框的结点，查看橙框标出的相邻结点。只追踪两端已绑定且有文字的单向箭头，弧上的符号请对照原图。
        {page.connectors && page.connectors > edges.length
          ? '另有 ' + (page.connectors - edges.length) + ' 个连接对象无法确定方向或端点。'
          : ''}
      </p>
    </>
  )
}

function show(proof: Proof, key: string) {
  const [a, x] = proof.terms[key]
  return a + (x === '(' || x === ')' ? '「' + x + '」' : '(' + x + ')')
}
const same = (a: Arrow, b: Arrow) => a.start === b.start && a.end === b.end
const line = (proof: Proof, e: Arrow) => show(proof, e.start) + ' → ' + show(proof, e.end)

// Only associate a replacement with an animation when the transposed
// terminal pair exists in the missing set. The table is the authority.
function swapped(proof: Proof, actual: Arrow) {
  const t = proof.terms
  const a = t[actual.start],
    b = t[actual.end]
  return proof.missing.find(
    (e) => t[e.start][0] === a[0] && t[e.end][0] === b[0] && t[e.start][1] === b[1] && t[e.end][1] === a[1],
  )
}

function CompareArrows({ net, page, jump }: Source) {
  const proof = net.proof!
  const uid = useId().replace(/[^a-z0-9]/gi, '')
  const [derived, rebuild] = useState(false)
  const [where, set] = useState(0)
  const [focus, pick] = useState('')
  const [incoming, reverse] = useState(false)
  const conflict = proof.extra[where]
  const replace = conflict && swapped(proof, conflict)
  const target = derived ? replace || proof.missing[where] : conflict
  const current = derived ? proof.derived : proof.drawn
  const edges = derived ? proof.expected : net.edges
  const selected = focus || (target?.start ?? edges[0].start)
  const visible = near(edges, selected, incoming)
  const neighbours = new Set(visible.map((e) => other(e, incoming)))
  const differs = derived ? proof.missing : proof.extra
  const invalid = proof.extra.length > 0 || proof.missing.length > 0
  const symbols = page.tables![proof.table - 1][0].slice(1)
  const positions = new Map(
    net.nodes.map((node) => {
      const [side, s] = proof.terms[node.id]
      return [node.id, [symbols.indexOf(s) * 108 + 54, side === 'f' ? 51 : 227]]
    }),
  )
  const width = symbols.length * 108
  const count = Math.max(proof.extra.length, proof.missing.length)
  const select = (v: string) => {
    pick(v)
    if (!near(edges, v, incoming).length) reverse(!incoming)
  }
  const affected = conflict || proof.missing[where]
  const related = affected && proof.terms[affected.start]
  const correction = replace || (!conflict ? proof.missing[where] : undefined)
  const focusSteps = conflict?.step
  return (
    <>
      <div className="net-head">
        <div className="fg-sources">
          <button aria-pressed={!derived} onClick={() => rebuild(false)}>
            原图连线
          </button>
          <button aria-pressed={derived} onClick={() => rebuild(true)}>
            按表重建
          </button>
        </div>
        <strong className="net-score" data-wrong={current.satisfied !== proof.defined || undefined}>
          可达数回验　{current.satisfied} / {proof.defined} 格符合
        </strong>
      </div>
      {invalid && (
        <section className="net-diff">
          <div className="net-head">
            <b>逐条对照</b>
            <div className="net-tabs">
              {Array.from({ length: count }, (_, i) => (
                <button
                  key={i}
                  aria-pressed={i === where && !focus}
                  onClick={() => {
                    set(i)
                    pick('')
                    reverse(false)
                  }}
                >
                  {proof.extra[i]?.step ? '第 ' + proof.extra[i].step + ' 步' : '差异 ' + (i + 1)}
                </button>
              ))}
            </div>
          </div>
          <div className="net-head" aria-live="polite">
            <div className="net-delta">
              {conflict && <span data-wrong>原图　{line(proof, conflict)}</span>}
              {correction && <span>按表　{line(proof, correction)}</span>}
            </div>
            {focusSteps && (
              <button className="link-btn" onClick={() => jump(focusSteps)}>
                回看第 {focusSteps} 步 <ArrowUpRight size={15} />
              </button>
            )}
          </div>
          {related && replace && (
            <p>
              {related[0] === 'g'
                ? related[1] +
                  ' ⋖ ' +
                  proof.terms[replace.start][1] +
                  '：输入符号优先，从输入的 g 连向栈内的 f。'
                : proof.terms[replace.start][1] +
                  ' ⋗ ' +
                  related[1] +
                  '：栈内符号优先，从栈内的 f 连向输入的 g。'}
            </p>
          )}
        </section>
      )}
      <div className="net-head">
        <Direct
          back={incoming}
          set={(v) => {
            pick(selected)
            reverse(v)
          }}
        />
        <span className="net-tally">
          {show(proof, selected)} · {visible.length} 条{incoming ? '入' : '出'}边 · 含自身可达{' '}
          {current.counts[selected]} 个结点
        </span>
      </div>
      <div className="net-scroll">
        <div
          className="net-projection"
          style={{ aspectRatio: width + '/278', minWidth: symbols.length * 40 }}
        >
          <svg aria-hidden viewBox={'0 0 ' + width + ' 278'}>
            <defs>
              {['good', 'bad'].map((t) => (
                <marker
                  id={uid + t}
                  key={t}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="5.8"
                  markerHeight="5.8"
                  orient="auto-start-reverse"
                >
                  <path
                    d="M 0 0 L 10 5 L 0 10 z"
                    fill={t === 'bad' ? 'var(--orange)' : 'var(--accent-ink)'}
                  />
                </marker>
              ))}
            </defs>
            {visible.map((e) => {
              const [x, y] = positions.get(e.start)!,
                [x2, y2] = positions.get(e.end)!
              const dx = Math.max(-17, Math.min(17, (x2 - x) / 24))
              const dy = Math.sign(y2 - y) * Math.sqrt(37 ** 2 - dx ** 2)
              const middle = (y + y2) / 2
              const bad = !derived && differs.some((arrow) => same(arrow, e))
              const accented = !focus && !!target && same(target, e)
              return (
                <path
                  key={e.start + '-' + e.end}
                  d={[
                    'M',
                    x + dx,
                    y + dy,
                    'C',
                    x + dx * 3,
                    middle,
                    x2 - dx * 3,
                    middle,
                    x2 - dx,
                    y2 - dy,
                  ].join(' ')}
                  fill="none"
                  stroke={bad ? 'var(--orange)' : 'var(--accent-ink)'}
                  strokeWidth={accented ? 4 : 2.1}
                  strokeDasharray={bad && !accented ? '5 4' : undefined}
                  opacity={accented ? 1 : 0.74}
                  markerEnd={'url(#' + uid + (bad ? 'bad' : 'good') + ')'}
                />
              )
            })}
          </svg>
          {net.nodes.map((node) => {
            const [x, y] = positions.get(node.id)!,
              [side, s] = proof.terms[node.id]
            const wrong =
              !derived &&
              visible.some((e) => other(e, incoming) === node.id && differs.some((u) => same(e, u)))
            return (
              <button
                key={node.id}
                style={{
                  left: (x / width) * 100 + '%',
                  top: (y / 278) * 100 + '%',
                  width: (68 / width) * 100 + '%',
                }}
                title={show(proof, node.id) + ' 可达 ' + current.counts[node.id] + ' 个结点'}
                aria-label={'选择 ' + show(proof, node.id)}
                aria-pressed={selected === node.id}
                data-near={neighbours.has(node.id) || undefined}
                data-wrong={wrong || undefined}
                onClick={() => select(node.id)}
              >
                <span>
                  {side}
                  <sub>{s}</sub>
                </span>
                <small>{current.counts[node.id]}</small>
              </button>
            )
          })}
        </div>
      </div>
      <p className="fg-guide">
        点击任意结点，只看它的入边或出边。圆内数字是沿箭头能到达的不同结点数，含自身。
        {invalid && !derived && '橙色箭头与关系表不符。选择「按表重建」看应如何连边。'}
      </p>
      <details className="net-counts">
        <summary>对照全部可达数</summary>
        <div className="grid-scroll">
          <table className="native-grid">
            <thead>
              <tr>
                <th>可达数</th>
                {symbols.map((s) => (
                  <th key={s}>{s}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {['f', 'g'].flatMap((side) =>
                (['drawn', 'derived'] as const).map((source) => (
                  <tr key={side + source}>
                    <th>
                      {side} · {source === 'drawn' ? '原图' : '按表'}
                    </th>
                    {symbols.map((s) => {
                      const id = Object.keys(proof.terms).find(
                        (k) => proof.terms[k][0] === side && proof.terms[k][1] === s,
                      )!
                      return (
                        <td
                          key={s}
                          data-wrong={
                            (source === 'drawn' && proof.drawn.counts[id] !== proof.derived.counts[id]) ||
                            undefined
                          }
                        >
                          {proof[source].counts[id]}
                        </td>
                      )
                    })}
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
        {invalid && !replace && (
          <p className="fg-guide">按表缺少：{proof.missing.map((e) => line(proof, e)).join('、') || '无'}</p>
        )}
      </details>
    </>
  )
}

export function DiagramButton({ page, did }: { page: Page; did: string }) {
  const { route, navigate } = useRoom()
  const [open, set] = useState(false)
  const net = page.diagram
  if (!net) return null
  const link = pathTo(did, page.n)
  const deep = route.stage === 'map' && route.term === link + '/graph'
  const proof = net.proof
  const bad = !!(proof?.extra.length || proof?.missing.length)
  const close = () => {
    set(false)
    if (deep) navigate('map', link)
  }
  const jump = (step: number) => {
    set(false)
    navigate('map', link + '/' + step)
  }
  const props = { net, page, did, jump }
  return (
    <div className="table-launch net-launch">
      <button
        className="outline-btn"
        onClick={() => (route.stage === 'map' ? navigate('map', link + '/graph') : set(true))}
      >
        {proof ? <GitFork size={16} /> : <Search size={16} />}
        {proof ? '对照连线与关系表' : '沿箭头读图'}
        <span data-bad={bad || undefined}>
          {proof && bad
            ? '吻合 ' + (net.edges.length - proof.extra.length) + ' / ' + proof.expected.length
            : '可追踪 ' + net.edges.length + ' 条'}
        </span>
      </button>
      {(deep || open) && (
        <Modal
          title={proof ? '连线与可达性' : '沿箭头读图'}
          subtitle={
            'P' + page.n + ' · ' + net.nodes.length + ' 个结点 · ' + net.edges.length + ' 条可定位箭头'
          }
          className={'net-modal' + (proof ? ' proof-reader' : '')}
          close={close}
        >
          <div className="modal-content">
            {proof ? <CompareArrows {...props} /> : <DrawingReader {...props} />}
          </div>
        </Modal>
      )}
    </div>
  )
}
