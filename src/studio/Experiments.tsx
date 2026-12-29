import { useRef, useState } from 'react'
import { ArrowRight, Check, ChevronRight, Link2, RotateCcw, Unlink2 } from 'lucide-react'
import { Inline, Prose } from '../Prose'
import type { Constraint } from './derive'
import { checkExperiment, symbol } from './scalar'
import type { Experiment } from './types'

const fmt = (n: number) => Number(n.toPrecision(6)).toString()
const math = (s: string) => '$' + s + '$'
function Reset({ onClick }: { onClick: () => void }) {
  return (
    <button className="reset-demo" onClick={onClick}>
      <RotateCcw size={14} />
      复原
    </button>
  )
}

export function Balance({ relation: r }: { relation: Constraint }) {
  const [linked, link] = useState(true)
  const [other, swap] = useState(false)
  const [delta, move] = useState(0)
  const [a, b] = r.values
  const k = other ? -b : b
  const same = a * k > 0
  // In contrast mode the example changes, not the equality during the drag.
  // Start a same-sign pair away from both endpoints so a sum can be conserved.
  const seed = other ? 0.5 : r.initial
  const target = other ? (a + k) * seed : r.constant
  const original = (target - k * seed) / a
  const span = other ? 0.5 : Math.max(1, Math.abs(seed), Math.abs((original * a) / k))
  const second = seed + delta * span
  const first = linked ? (target - k * second) / a : original
  const lhs = a * first + k * second
  const equal = linked || !delta
  const direction = -k / a
  function select(mode: boolean) {
    swap(mode)
    move(0)
  }
  const sign = (v: boolean) => (r.classes ? (v ? '同类样本' : '不同类样本') : v ? '系数同号' : '系数异号')
  const initialSame = a * b > 0
  const relation = r.binary ? (same ? '和不变' : '差不变') : '等式成立'
  return (
    <div className="diagram balance">
      <div className="diagram-title">
        <strong>
          <Prose text={r.lead} />
        </strong>
        <Reset
          onClick={() => {
            select(false)
            link(true)
          }}
        />
      </div>
      <div className="balance-explainer">
        <Prose text={r.reason} />
      </div>
      <div className="balance-modes">
        {r.binary && (
          <div className="graph-labels">
            {[true, false].map((v) => (
              <button key={String(v)} aria-pressed={v === same} onClick={() => select(v !== initialSame)}>
                {sign(v)}
              </button>
            ))}
          </div>
        )}
        <div className="graph-labels">
          <button aria-pressed={linked} onClick={() => link(true)}>
            <Link2 size={14} />
            一起调
          </button>
          <button aria-pressed={!linked} onClick={() => link(false)}>
            <Unlink2 size={14} />
            只调 <Inline text={math(r.second)} />
          </button>
        </div>
      </div>
      <div className="balance-test">
        <div className="balance-rule">
          <span>试一试{r.a ? '：' : ''}</span>
          {r.a && <Inline text={math(r.a + '=' + a + ',\\;' + r.b + '=' + k)} />}
          <span>
            固定 <Inline text={math(r.held + (Number.isNaN(Number(r.held)) ? '=' + fmt(target) : ''))} />
          </span>
        </div>
        <div className="balance-row" data-first>
          <Inline text={math(r.first)} />
          <div className="balance-axis">
            <i style={{ left: 50 + (linked ? Math.sign(direction) * delta * 50 : 0) + '%' }} />
          </div>
          <output>{fmt(first)}</output>
        </div>
        <div className="balance-row">
          <Inline text={math(r.second)} />
          <input
            type="range"
            aria-label={'改变' + r.second}
            min={-100}
            max={100}
            step={1}
            value={delta * 100}
            onChange={(e) => move(Number(e.target.value) / 100)}
          />
          <output>{fmt(second)}</output>
        </div>
        <div className="balance-check" aria-live="polite" data-ok={equal}>
          <span>
            左边 {fmt(lhs)} {equal ? '=' : '≠'} 右边 {fmt(target)}
          </span>
          <strong>
            {equal ? (
              <>
                <Check size={16} />
                {relation}
              </>
            ) : (
              <>
                等式不成立{' '}
                <button onClick={() => link(true)}>
                  一起调 <ArrowRight size={14} />
                </button>
              </>
            )}
          </strong>
        </div>
      </div>
      <small>
        拖动 <Inline text={math(r.second)} />
        ，看 <Inline text={math(r.first)} /> 怎么变。这里只检查等式，不限制取值范围。
      </small>
    </div>
  )
}

export function evaluated(e: Experiment) {
  try {
    return checkExperiment(e)
  } catch {
    return
  }
}
type Values = NonNullable<ReturnType<typeof evaluated>>
function Parameter({
  control,
  value,
  change,
  axis,
  binary,
}: {
  control: Experiment['controls'][number]
  value: number
  change: (n: number) => void
  axis: boolean
  binary: boolean
}) {
  const { symbol: key, min, max, label } = control
  const [draft, edit] = useState<string>()
  const saved = useRef(value)
  const invalid = draft !== undefined && (draft === '' || !(Number(draft) >= min && Number(draft) <= max))
  if (binary)
    return (
      <div className="curve-param curve-sign">
        <Inline text={label} />
        <div className="graph-labels" role="group" aria-label={key + ' 的值'}>
          {[-1, 1].map((v) => (
            <button type="button" key={v} aria-pressed={value === v} onClick={() => change(v)}>
              {v}
            </button>
          ))}
        </div>
      </div>
    )
  return (
    <div className="curve-param" data-axis={axis}>
      <label>
        <Inline text={label} />
        <input
          type="number"
          step="any"
          min={min}
          max={max}
          aria-label={key + ' 的值'}
          value={draft ?? fmt(value)}
          aria-invalid={invalid}
          onFocus={() => {
            saved.current = value
          }}
          onChange={(ev) => {
            const v = ev.target.valueAsNumber
            edit(ev.target.value)
            if (v >= min && v <= max) change(v)
          }}
          onBlur={() => edit(undefined)}
          onKeyDown={(ev) => {
            if (ev.key === 'Escape' || ev.key === 'Enter') {
              ev.stopPropagation()
              ev.preventDefault()
              if (ev.key === 'Escape') change(saved.current)
              ev.currentTarget.blur()
            }
          }}
        />
      </label>
      {invalid && (
        <small role="status">
          请输入 {fmt(min)} 到 {fmt(max)} 之间的数
        </small>
      )}
      <input
        type="range"
        aria-label={'改变' + key}
        min={min}
        max={max}
        step={(max - min) / 400 || 'any'}
        value={value}
        onChange={(ev) => change(Number(ev.target.value))}
      />
    </div>
  )
}

export function Curve({
  experiment: e,
  initial,
  auto,
}: {
  experiment: Experiment
  initial: Values
  auto?: { binary: string[] }
}) {
  const { fn } = initial
  const [values, set] = useState(initial.values)
  const [axis, choose] = useState(initial.axis)
  const inputs = e.controls.map((c) => ({ ...c, symbol: symbol(c.symbol)! }))
  const axes = inputs.filter((c) => !auto?.binary.includes(c.symbol))
  const { min, max } = inputs.find((c) => c.symbol === axis)!
  const x = values.get(axis)!,
    y = fn.evaluate(values)
  function change(key: string, n: number) {
    set(new Map(values).set(key, n))
  }
  const xy = new Map(values)
  const point = (u: number) => fn.evaluate(xy.set(axis, u))
  const samples = Array.from({ length: 161 }, (_, i) => point(min + ((max - min) * i) / 160))
  const finite = [...samples, y].filter(Number.isFinite)
  const low = Math.min(...finite),
    high = Math.max(...finite)
  const spread = high - low
  const pad = spread ? spread * 0.06 : Math.max(1, Math.abs(low) * 0.05)
  const top = high + pad,
    bottom = low - pad
  const chart = finite.length && Number.isFinite(top - bottom) && top > bottom
  const X = (n: number) => 100 * ((n - min) / (max - min))
  const Y = (n: number) => 100 * ((top - n) / (top - bottom))
  const path = chart
    ? samples
        .map((v, i) => {
          if (!Number.isFinite(v)) return ''
          const prev = samples[i - 1]
          // Never draw a segment through a pole or a missing interval.
          let line = Number.isFinite(prev)
          if (line) {
            const mid = point(min + ((max - min) * (i - 0.5)) / 160)
            line = Number.isFinite(mid) && Math.abs(mid - (prev / 2 + v / 2)) <= (top - bottom) * 0.08
          }
          return (line ? 'L' : 'M') + (100 * i) / 160 + ' ' + Y(v)
        })
        .join(' ')
    : ''
  const valid = Number.isFinite(y)
  // Compare the two actual function values, with all OTHER inputs held
  // at their current settings. No trend claim based on interpolated samples.
  const x0 = initial.values.get(axis)!
  const y0 = point(x0)
  const title = auto && axis !== initial.axis ? math(fn.output) + ' 随 ' + math(axis) + ' 的变化' : e.title
  const changeText =
    auto && valid && Number.isFinite(y0) && fmt(x0) !== fmt(x)
      ? '把 ' +
        math(axis) +
        ' 从 ' +
        fmt(x0) +
        ' 改成 ' +
        fmt(x) +
        '，' +
        math(fn.output) +
        (fmt(y0) === fmt(y) ? ' 仍约为 ' + fmt(y) + '。' : ' 就从 ' + fmt(y0) + ' 变成了 ' + fmt(y) + '。')
      : ''
  return (
    <div className="diagram curve">
      <div className="diagram-title">
        <strong>
          <Prose text={title} />
        </strong>
        <Reset
          onClick={() => {
            choose(initial.axis)
            set(initial.values)
          }}
        />
      </div>
      <div className="curve-rule">
        <Inline
          text={math(e.equation)}
          formulaContext={[title, ...e.controls.map((c) => c.symbol + '：' + c.label)].join('\n')}
        />
      </div>
      <div className="curve-workbench">
        <div>
          {chart ? (
            <div className="graph-frame">
              <div className="graph-y">
                <Inline text={math(fn.output)} />
              </div>
              <div className="graph-x">
                <Inline text={math(axis)} />
              </div>
              <div
                className="graph-plot"
                onPointerDown={(ev) => {
                  ev.currentTarget.setPointerCapture(ev.pointerId)
                  const rect = ev.currentTarget.getBoundingClientRect()
                  change(
                    axis,
                    min + (max - min) * Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
                  )
                }}
                onPointerMove={(ev) => {
                  if (!ev.currentTarget.hasPointerCapture(ev.pointerId)) return
                  const rect = ev.currentTarget.getBoundingClientRect()
                  change(
                    axis,
                    min + (max - min) * Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
                  )
                }}
              >
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
                  {bottom < 0 && top > 0 && <line x1={0} x2={100} y1={Y(0)} y2={Y(0)} stroke="#8886aa" />}
                  {min < 0 && max > 0 && <line y1={0} y2={100} x1={X(0)} x2={X(0)} stroke="#8886aa" />}
                  <path d={path} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinejoin="round" />
                  {valid && (
                    <path
                      d={'M0 ' + Y(y) + ' H' + X(x) + ' V100'}
                      fill="none"
                      stroke="var(--mint)"
                      strokeDasharray="5 3"
                      strokeWidth={1.4}
                    />
                  )}
                </svg>
                <small className="graph-t">{fmt(top)}</small>
                <small className="graph-b">{fmt(bottom)}</small>
                <small className="graph-l">{fmt(min)}</small>
                <small className="graph-r">{fmt(max)}</small>
                {valid && <i className="chart-cursor" style={{ left: X(x) + '%', top: Y(y) + '%' }} />}
              </div>
            </div>
          ) : (
            <div className="warn">这组值画不出实数曲线，换个值试试。</div>
          )}
          <div className="graph-control" aria-live="polite">
            <output>
              <Inline text={math(axis)} /> = {fmt(x)}
            </output>
            <ArrowRight size={16} />
            <output>
              <Inline text={math(fn.output)} /> {valid ? '= ' + fmt(y) : '没有有限实数值'}
            </output>
          </div>
        </div>
        <section className="curve-params">
          {axes.length > 1 && (
            <div className="graph-labels">
              横轴{' '}
              {axes.map((c) => (
                <button key={c.symbol} onClick={() => choose(c.symbol)} aria-pressed={c.symbol === axis}>
                  <Inline text={math(c.symbol)} />
                </button>
              ))}
            </div>
          )}
          {inputs.map((c) => (
            <Parameter
              key={c.symbol}
              control={c}
              value={values.get(c.symbol)!}
              change={(n) => change(c.symbol, n)}
              binary={!!auto?.binary.includes(c.symbol)}
              axis={c.symbol === axis}
            />
          ))}
        </section>
      </div>
      <div className="diagram-info">
        <ChevronRight size={17} />
        <div>
          <Prose text={changeText + e.insight + (auto ? ' 图上只算这个式子，不检查其他约束。' : '')} />
        </div>
      </div>
    </div>
  )
}
