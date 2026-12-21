import { useState } from 'react'
import { ArrowRight, RotateCcw, Undo2 } from 'lucide-react'
import { Inline, Prose } from '../Prose'
import { PageImage } from '../lens/Media'
import { imgUrl, useRoom } from '../model'
import type { Hotspot, Lab } from './types'

export function Simulator({ lab }: { lab: Lab }) {
  const [path, move] = useState([lab.start])
  const find = (id: string | undefined) => lab.states.find((s) => s.id === id)
  const current = find(path.at(-1))!,
    prev = find(path.at(-2))
  return (
    <section className="diagram simulator">
      <div className="diagram-title">
        <strong>
          <Inline text={lab.title} />
        </strong>
        <span>第 {path.length} 帧</span>
      </div>
      <div aria-live="polite">
        <div className="lab-state">
          <Inline text={current.label} />
        </div>
        <dl className="lab-cells">
          {current.cells.map(({ name, value }, i) => {
            const old = prev?.cells.find((c) => c.name === name)?.value
            return (
              <div key={i} className={prev && old !== value ? 'changed' : ''}>
                <dt>
                  <Inline text={name} />
                </dt>
                <dd>
                  {old !== undefined && old !== value && (
                    <>
                      <small>
                        <Inline text={old} />
                      </small>{' '}
                      <ArrowRight size={14} />
                    </>
                  )}
                  <strong>
                    <Inline text={value} />
                  </strong>
                </dd>
              </div>
            )
          })}
        </dl>
        <div className="lab-note">
          <Prose text={current.note} />
        </div>
      </div>
      <div className="lab-controls">
        {current.actions.map(({ label, to }, i) => (
          <button className="next-step" key={i} onClick={() => move([...path, to])}>
            <Inline text={label} />
            <ArrowRight size={14} />
          </button>
        ))}
        <button className="link-quiet" disabled={!prev} onClick={() => move(path.slice(0, -1))}>
          <Undo2 size={14} />
          撤回一步
        </button>
        <button className="link-quiet" disabled={!prev} onClick={() => move([lab.start])}>
          <RotateCcw size={14} />
          重置
        </button>
      </div>
    </section>
  )
}

export function Hotspots({ spot }: { spot: Hotspot }) {
  const { deck } = useRoom()
  const [at, select] = useState(0)
  return (
    <section className="diagram">
      <div className="diagram-title">
        <strong>
          <Inline text={spot.title} />
        </strong>
        <span>P{spot.page} · 点选标记</span>
      </div>
      <div className="hotspot-figure" style={{ aspectRatio: deck.pages[spot.page - 1].ratio }}>
        <PageImage src={imgUrl(deck.id, spot.page)} alt={'原稿第 ' + spot.page + ' 页'} />
        {spot.marks.map(({ label, box: [x, y, x1, y1] }, i) => (
          <button
            key={i}
            title={label}
            aria-pressed={at === i}
            aria-label={'标记 ' + (i + 1) + ' · ' + label}
            onClick={() => select(i)}
            style={{
              left: x / 100 + '%',
              top: y / 100 + '%',
              width: (x1 - x) / 100 + '%',
              height: (y1 - y) / 100 + '%',
            }}
          >
            <b>{i + 1}</b>
          </button>
        ))}
      </div>
      <div className="graph-labels">
        {spot.marks.map(({ label }, i) => (
          <button key={i} onClick={() => select(i)} aria-pressed={at === i}>
            {i + 1} · <Inline text={label} />
          </button>
        ))}
      </div>
      <div className="diagram-info" aria-live="polite">
        <div>
          <Prose text={spot.marks[at].reason} />
        </div>
      </div>
    </section>
  )
}
