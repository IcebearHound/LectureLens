import { ModelSwitch } from './studio/Connection'
import { PageImage } from './lens/Media'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { BookOpen, Copy, RotateCcw, ScanText, Sparkles } from 'lucide-react'
import { Modal, Spinner } from './common'
import { type Region, imgUrl, refLabel, useRoom } from './model'
import { dragBox, readBox } from './sourceText'
import { copyText, useSourceText } from './useSourceText'

type Point = [number, number]
type Drag = { id: number; origin: Point; move?: Region; before?: Region }
export type RegionDraft = { q: string; region?: Region }

const limit = (v: number, max = 10000) => Math.max(0, Math.min(max, v))
const pointer = (e: PointerEvent<HTMLDivElement>): Point => {
  const r = e.currentTarget.getBoundingClientRect()
  return [
    limit(Math.round(((e.clientX - r.left) * 10000) / r.width)),
    limit(Math.round(((e.clientY - r.top) * 10000) / r.height)),
  ]
}

function shifted([x, y, r, b]: Region, dx: number, dy: number): Region {
  const left = limit(x + dx, 10000 - r + x)
  const top = limit(y + dy, 10000 - b + y)
  return [left, top, left + r - x, top + b - y]
}

function rectangle({ origin: [x, y], move }: Drag, [a, b]: Point): Region {
  return move ? shifted(move, a - x, b - y) : [Math.min(a, x), Math.min(b, y), Math.max(a, x), Math.max(b, y)]
}

// Keep only page-relative coordinates in chat. The preview uses the local slide,
// not the previous remote payload, so re-opening it never triggers a model call.
export function RegionPreview({ region }: { region: Region }) {
  const { deck, page } = useRoom()
  const [x, y, right, bottom] = region
  const w = right - x,
    h = bottom - y
  const ratio = (page.ratio * w) / h
  return (
    <span className="region-preview" style={{ width: Math.min(232, ratio * 122), aspectRatio: ratio }}>
      <PageImage
        alt="这次提问的选区"
        src={imgUrl(deck.id, page.n)}
        style={{
          width: 1000000 / w + '%',
          height: 1000000 / h + '%',
          left: (-x * 100) / w + '%',
          top: (-y * 100) / h + '%',
        }}
      />
    </span>
  )
}

export function RegionTrigger() {
  const [show, toggle] = useState(false)
  return (
    <>
      <button
        className="icon-btn region-trigger"
        title="框选原稿查阅或提问"
        aria-label="框选原稿"
        onClick={() => toggle(true)}
      >
        <ScanText size={18} />
      </button>
      {show && <RegionDialog close={() => toggle(false)} />}
    </>
  )
}

export function RegionDialog({
  initial,
  close,
  submitted,
}: {
  initial?: RegionDraft
  close: () => void
  submitted?: (remote: boolean) => void
}) {
  const { deck, page, chat, config, ask, notice } = useRoom()
  const { lines, hint } = useSourceText(imgUrl(deck.id, page.n))
  const vision = config.enabled && config.provider !== 'mcp'
  const [box, set] = useState<Region | undefined>(initial?.region)
  const [ready, loaded] = useState(false)
  const [error, showError] = useState(false)
  const [query, edit] = useState(initial?.q || '')
  const drag = useRef<Drag | null>(null)
  const valid = box && box[2] - box[0] >= 60 && box[3] - box[1] >= 60
  const text = valid && box ? readBox(lines, box).text : ''
  const pending = chat.some((c) => c.pending)
  const disabled = !valid || !ready || pending
  const begin = (e: PointerEvent<HTMLDivElement>) => {
    if (!ready || !e.isPrimary || e.button !== 0 || drag.current) return
    const start = pointer(e)
    const corner = (e.target as HTMLElement).dataset.corner
    const next: Drag = { id: e.pointerId, origin: start, before: box }
    if (box && corner) {
      next.origin = [corner.includes('w') ? box[2] : box[0], corner.includes('n') ? box[3] : box[1]]
    } else if (box && start[0] >= box[0] && start[0] <= box[2] && start[1] >= box[1] && start[1] <= box[3]) {
      next.move = box
    } else set(undefined)
    drag.current = next
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus({ preventScroll: true })
  }
  const update = (e: PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || e.pointerId !== current.id) return
    const end = pointer(e)
    const [x, y] = current.origin
    const area =
      !current.move &&
      Math.hypot(end[0] - x, end[1] - y) > 60 &&
      (Math.abs(end[0] - x) < 60 || Math.abs(end[1] - y) < 60)
        ? dragBox(current.origin, end, lines)
        : rectangle(current, end)
    if (e.type === 'pointerup') {
      drag.current = null
      if (area[2] - area[0] < 60 || area[3] - area[1] < 60) {
        set(current.before)
        return
      }
    }
    set(area)
  }
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!ready || !e.key.startsWith('Arrow')) return
    e.preventDefault()
    const dx = e.key === 'ArrowRight' ? 100 : e.key === 'ArrowLeft' ? -100 : 0
    const dy = e.key === 'ArrowDown' ? 100 : e.key === 'ArrowUp' ? -100 : 0
    const old: Region = box || [1600, 3000, 8400, 6000]
    const [x, y, r, b] = old
    set(
      e.shiftKey
        ? [x, y, Math.max(x + 60, limit(r + dx)), Math.max(y + 60, limit(b + dy))]
        : shifted(old, dx, dy),
    )
  }
  const send = (remote: boolean) => {
    if (disabled || !box) return
    void ask(query.trim() || '请解释框选的部分。', { image: remote, localOnly: !remote, region: box })
    submitted?.(remote)
    close()
  }
  const names = new Set(
    box && valid
      ? page.hits
          .filter(
            ([, x, y, w, h]) =>
              x + w / 2 >= box[0] && x + w / 2 < box[2] && y + h / 2 >= box[1] && y + h / 2 < box[3],
          )
          .map(([t]) => t)
      : [],
  )
  return (
    <Modal
      title="框选原稿"
      className="region-modal"
      subtitle={refLabel(deck, page.n) + ' · 拖动选取内容，再拖动边角调整范围。'}
      close={close}
    >
      <div className="region-stage">
        <div
          className="region-paper"
          role="group"
          tabIndex={0}
          aria-label="选择原稿区域，方向键移动，Shift 加方向键调整大小"
          title="拖动框选，方向键移动，Shift + 方向键缩放"
          style={{
            width: 'min(100%, ' + page.ratio * 53 + 'dvh, ' + page.ratio * 582 + 'px)',
            aspectRatio: page.ratio,
          }}
          onPointerDown={begin}
          onPointerMove={update}
          onPointerUp={update}
          onPointerCancel={() => {
            set(drag.current?.before)
            drag.current = null
          }}
          onKeyDown={key}
          onCopy={(event) => {
            if (!text) return
            event.clipboardData.setData('text/plain', text)
            event.preventDefault()
          }}
        >
          {error ? (
            <p>无法加载原稿，请关闭后重试。</p>
          ) : (
            <PageImage
              alt={page.title}
              draggable={false}
              src={imgUrl(deck.id, page.n)}
              onLoad={() => loaded(true)}
              onError={() => showError(true)}
            />
          )}
          {!ready && !error && <Spinner>正在加载原稿…</Spinner>}
          {box && (
            <div
              className="region-rectangle"
              style={{
                left: box[0] / 100 + '%',
                top: box[1] / 100 + '%',
                width: (box[2] - box[0]) / 100 + '%',
                height: (box[3] - box[1]) / 100 + '%',
              }}
            >
              {['nw', 'ne', 'sw', 'se'].map((c) => (
                <i key={c} data-corner={c} />
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="region-footer">
        <div className="spread">
          <div className="region-info">
            <ScanText size={15} />
            <span>
              {valid && box
                ? '已选原页 ' +
                  (((box[2] - box[0]) * (box[3] - box[1])) / 100000000).toLocaleString('zh-CN', {
                    style: 'percent',
                    maximumFractionDigits: 2,
                  }) +
                  (names.size ? ' · ' + [...names].join('、') : '')
                : '框选一段文字、公式或图表'}
            </span>
          </div>
          <button
            className="link-quiet"
            disabled={!text}
            title={text ? '复制文字 (Ctrl+C)' : hint}
            onClick={() => void copyText(text, notice)}
          >
            <Copy size={13} />
            复制文字
          </button>
          <button className="link-quiet" disabled={!box} onClick={() => set(undefined)}>
            <RotateCcw size={13} />
            重选
          </button>
        </div>
        <input
          value={query}
          onChange={(e) => edit(e.target.value)}
          aria-label="选区问题"
          placeholder="请解释框选的部分。"
        />
        <ModelSwitch disabled={!!pending} />
        <div className="region-submit spread">
          <small>
            {pending ? (
              <Spinner>正在回答当前问题…</Spinner>
            ) : vision ? (
              '模型仅收到选区图片和问题，不附原文或历史。'
            ) : (
              '在本机提取文字和术语，不调用 AI。'
            )}
          </small>
          <div className="row">
            <button
              disabled={disabled}
              className={vision ? 'outline-btn' : 'primary-btn'}
              onClick={() => send(false)}
            >
              <BookOpen size={16} />
              查阅选区
            </button>
            {vision && (
              <button
                className="primary-btn"
                disabled={disabled}
                onClick={() => send(true)}
                title={config.name}
              >
                <Sparkles size={16} />
                发选区给 AI
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
