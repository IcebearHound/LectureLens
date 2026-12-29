import { useId, useMemo, useState } from 'react'
import { ArrowRight, ChevronRight, CornerDownLeft, Hand, MoveHorizontal } from 'lucide-react'
import { Inline, Prose } from '../Prose'
import { pad } from '../model'
import type { Article, Board, Plot } from './types'
import { graph, stepBoard, validBoard, validPlot } from './visuals'
import { Simulator, Hotspots } from './Interactions'
import { Balance, Curve, evaluated } from './Experiments'
import { constraint, experiment, fromStep, lessonNumbers } from './derive'
import './blackboard.css'

function Diagram({ board, jump }: { board: Board; jump?: (step: number) => void }) {
  const [index, select] = useState(board.focus - 1)
  const { nodes, kind } = board
  const split = kind === 'split',
    sequence = kind !== 'compare' && !split
  const Root = split ? nodes[0] : undefined
  return (
    <div className={'diagram diagram-' + kind}>
      <div className="diagram-title">
        <strong>
          <Inline text={board.title} />
        </strong>
        <span>
          <Hand size={14} />
          点选看解释
        </span>
      </div>
      {Root && (
        <button className="branch-root" aria-pressed={index === 0} onClick={() => select(0)}>
          <Inline text={Root.label} />{' '}
          <span>
            <Inline text={Root.value} />
          </span>
        </button>
      )}
      <div className={'diagram-track' + (nodes.length - (split ? 1 : 0) > 3 ? ' many' : '')}>
        {nodes.map((n, i) =>
          split && i === 0 ? null : (
            <div className="diagram-stop" key={i}>
              <button
                type="button"
                onClick={() => select(i)}
                aria-pressed={index === i}
                className="diagram-card"
              >
                <span className="diagram-tag">
                  {kind === 'compare' && i < 26 ? String.fromCharCode(65 + i) : pad(i + (split ? 0 : 1))}
                </span>
                <span className="diagram-value">
                  <Inline text={n.value} />
                </span>
                {n.label && (
                  <strong>
                    <Inline text={n.label} />
                  </strong>
                )}
              </button>
              {sequence && i < nodes.length - 1 && <ArrowRight size={21} className="diagram-arrow" />}
            </div>
          ),
        )}
      </div>
      {kind === 'cycle' && (
        <button className="diagram-return" onClick={() => select(0)}>
          <CornerDownLeft size={15} />
          回到起点
        </button>
      )}
      {/* The current step's explanation already follows the automatic diagram. */}
      {(!jump || index !== board.focus - 1) && (
        <div className="diagram-info" aria-live="polite" key={index}>
          <ChevronRight size={17} />
          <div>
            <Prose text={nodes[index].detail} />
            {jump && (
              <button className="link-btn diagram-go" onClick={() => jump(board.step - board.focus + index)}>
                看第 {board.step - board.focus + index + 1} 步 <ArrowRight size={15} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

const fmt = (n: number) => Number(n.toPrecision(5)).toString()
function Chart({ plot, data }: { plot: Plot; data: NonNullable<ReturnType<typeof graph>> }) {
  const { points, kind } = plot
  const { x, y, value, samples } = data
  const [selected, select] = useState(kind === 'quadratic' ? 1 : 0)
  const [drag, move] = useState<number>()
  const line = kind !== 'scatter'
  const at = drag !== undefined ? { x: drag, y: value(drag) } : points[selected]
  const X = (n: number) => x.scale(n) * 100
  const Y = (n: number) => (1 - y.scale(n)) * 100
  const shade = useId().replace(/[^a-z0-9]/gi, '')
  const path = samples.map((p) => X(p.x) + ',' + Y(p.y)).join(' ')
  const choose = (i: number) => {
    move(undefined)
    select(i)
  }
  return (
    <div className="diagram chart">
      <div className="diagram-title">
        <strong>
          <Inline text={plot.title} />
        </strong>
        <span>
          <MoveHorizontal size={15} />
          {line ? '拖动看变化' : '点击数据点'}
        </span>
      </div>
      <div className="graph-frame">
        <div className="graph-y">
          <Inline text={plot.yAxis} />
        </div>
        <div className="graph-x">
          <Inline text={plot.xAxis} />
        </div>
        <div className="graph-plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <defs>
              <linearGradient id={shade} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".2" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
              </linearGradient>
            </defs>
            {y.min < 0 && y.max > 0 && <line x1={0} x2={100} y1={Y(0)} y2={Y(0)} stroke="#9897bb" />}
            {x.min < 0 && x.max > 0 && <line y1={0} y2={100} x1={X(0)} x2={X(0)} stroke="#9897bb" />}
            {line && (
              <>
                <polygon points={'0,100 ' + path + ' 100,100'} fill={'url(#' + shade + ')'} />
                <polyline
                  points={path}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={3}
                  strokeLinejoin="round"
                />
              </>
            )}
            <path
              d={'M0 ' + Y(at.y) + ' H' + X(at.x) + ' V100'}
              fill="none"
              stroke="var(--mint)"
              strokeDasharray="5 3"
              strokeWidth={1.4}
            />
          </svg>
          <small className="graph-t">{fmt(y.max)}</small>
          <small className="graph-b">{fmt(y.min)}</small>
          <small className="graph-l">{fmt(x.min)}</small>
          <small className="graph-r">{fmt(x.max)}</small>
          {points.map((p, i) => (
            <button
              key={i}
              className="chart-point"
              aria-pressed={drag === undefined && selected === i}
              title={p.label + ' · ' + fmt(p.x) + ', ' + fmt(p.y)}
              aria-label={p.label + ' ' + fmt(p.x) + ', ' + fmt(p.y)}
              onClick={() => choose(i)}
              style={{ left: X(p.x) + '%', top: Y(p.y) + '%' }}
            />
          ))}
          <i className="chart-cursor" style={{ left: X(at.x) + '%', top: Y(at.y) + '%' }} />
        </div>
      </div>
      <div className="graph-control">
        <output>
          <Inline text={plot.xAxis} /> = {fmt(at.x)}
        </output>
        {line ? (
          <input
            type="range"
            aria-label={'改变' + plot.xAxis}
            min="0"
            max="1000"
            step="1"
            value={Math.round(X(at.x) * 10)}
            onChange={(e) => move(x.min + ((x.max - x.min) * Number(e.target.value)) / 1000)}
          />
        ) : (
          <ArrowRight size={16} />
        )}
        <output>
          <Inline text={plot.yAxis} /> = {fmt(at.y)}
        </output>
      </div>
      <div className="graph-labels">
        {points.map((p, i) => (
          <button aria-pressed={drag === undefined && selected === i} onClick={() => choose(i)} key={i}>
            <Inline text={p.label} />
          </button>
        ))}
      </div>
      <div className="diagram-info">
        <ChevronRight size={17} />
        <div>
          <Prose text={plot.insight} />
        </div>
      </div>
    </div>
  )
}

export function Blackboard({
  unit,
  at,
  jump,
}: {
  unit: Article
  at: number
  jump?: (index: number) => void
}) {
  const facts = useMemo(() => lessonNumbers(unit), [unit])
  const plot = unit.plots?.find((p) => p?.step === at + 1 && validPlot(p))
  const data = useMemo(() => plot && graph(plot), [plot])
  const board = unit.boards?.find((b) => b?.step === at + 1 && validBoard(b))
  const lab = unit.labs?.find((s) => s.step === at + 1)
  const spot = unit.hotspots?.find((s) => s.step === at + 1)
  const authored = unit.experiments?.find((s) => s.step === at + 1)
  const custom = authored && evaluated(authored)
  if (authored && custom) return <Curve key={at} experiment={authored} initial={custom} />
  if (lab) return <Simulator key={at} lab={lab} />
  if (spot) return <Hotspots key={at} spot={spot} />
  if (plot && data) return <Chart key={at} plot={plot} data={data} />
  if (board) return <Diagram key={at} board={board} />
  const pair = constraint(unit, at, facts)
  if (pair) return <Balance key={at} relation={pair} />
  const eq = experiment(unit, at, facts)
  const initial = eq && evaluated(eq)
  if (eq && initial) return <Curve key={at} experiment={eq} initial={initial} auto={eq} />
  const inferred = fromStep(unit, at)
  return <Diagram key={at} board={inferred || stepBoard(unit, at)} jump={inferred ? undefined : jump} />
}
