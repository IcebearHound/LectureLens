import { PageImage } from '../lens/Media'
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import { Marked } from '../common'
import { imgUrl } from '../model'
import type { AtlasPage, RuleCue } from './model'

export function Algorithm({
  deck,
  method,
  cues,
  boxes,
  step,
  choose,
  lookup,
}: {
  deck: string
  method: AtlasPage
  cues: RuleCue[]
  boxes: boolean
  step: number
  choose: (index: number) => void
  lookup: (name: string) => void
}) {
  const [expanded, expand] = useState(false)
  const figure = useRef<HTMLDivElement>(null)
  const rules = cues.filter((r) => r.method === method.n)
  const active = rules.find((r) => r.step <= step && step <= r.end)
  const before = rules.filter((r) => r.end < step).at(-1)
  const after = rules.find((r) => r.step > step)
  const tip = active?.note || method.note
  useEffect(() => {
    const parent = figure.current
    if (!parent || !expanded || !active || !boxes) return
    const band = parent.querySelector<HTMLElement>('.method-band')
    if (!band) return
    const resize = new ResizeObserver(() => {
      const top = band.offsetTop + band.offsetHeight / 2
      parent.scrollTop = top - parent.clientHeight / 2
    })
    resize.observe(band)
    return () => resize.disconnect()
  }, [expanded, active, boxes])
  return (
    <div className="method-pair">
      <div className="spread">
        <b>{method.label || '算法原图'}</b>
        <button
          className="icon-btn"
          title={expanded ? '适合窗口' : '放大算法原图'}
          aria-label={expanded ? '缩小算法原图' : '放大算法原图'}
          onClick={() => expand(!expanded)}
        >
          {expanded ? <ZoomOut size={17} /> : <ZoomIn size={17} />}
        </button>
      </div>
      <div
        className={'method-figure' + (expanded ? ' large' : '')}
        ref={figure}
        tabIndex={0}
        onPointerDown={(e) => {
          if (expanded && e.pointerType === 'mouse' && e.button === 0)
            e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (expanded && e.pointerType === 'mouse' && e.currentTarget.hasPointerCapture(e.pointerId))
            e.currentTarget.scrollBy(-e.movementX, -e.movementY)
        }}
      >
        <div className="method-sheet">
          <PageImage draggable={false} src={imgUrl(deck, method.n)} alt={'同节算法原图 P' + method.n} />
          {boxes && active && (
            <i
              aria-hidden
              className="method-band"
              style={{ top: active.top / 10 + '%', height: (active.bottom - active.top) / 10 + '%' }}
            />
          )}
        </div>
      </div>
      {rules.length > 0 && (
        <div className="rule-nav">
          <strong aria-live="polite">{active?.title || '算法对照'}</strong>
          <div>
            <button
              className="icon-btn"
              aria-label="上一处算法对照"
              title={before ? '跳到第 ' + before.step + ' 步' : '已到开头'}
              disabled={!before}
              onClick={() => before && choose(before.step - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <span>
              {active
                ? '第 ' + active.step + (active.step === active.end ? '' : '–' + active.end) + ' 步'
                : after
                  ? '从第 ' + after.step + ' 步开始'
                  : '已过最后一处'}
            </span>
            <button
              className="icon-btn"
              aria-label="下一处算法对照"
              title={after ? '跳到第 ' + after.step + ' 步' : '已到结尾'}
              disabled={!after}
              onClick={() => after && choose(after.step - 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}
      {tip && (
        <p key={tip}>
          <Marked text={tip} choose={lookup} />
        </p>
      )}
    </div>
  )
}
