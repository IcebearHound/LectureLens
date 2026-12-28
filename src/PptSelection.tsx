import { useRef, useState, type HTMLAttributes, type PointerEvent } from 'react'
import { BookOpenText, Copy, Highlighter, MessageSquare, Sparkles, Square } from 'lucide-react'
import { Floating, type Position } from './Floating'
import { api, errorText, useRoom, type Answer, type Region, type Room } from './model'
import { reader } from './lens/portable'
import { hosted } from './service'
import { modelLabel } from './studio/Connection'
import type { Ink, Pin } from './slideInk'

export type SlideEvents = HTMLAttributes<HTMLDivElement>
type Selected = { box: Region; at: Position; image: HTMLImageElement }
type Drag = { id: number; x: number; y: number; moved: boolean }
const limit = (n: number) => Math.round(Math.min(10000, Math.max(0, n)))
function point(el: HTMLElement, x: number, y: number) {
  const r = el.getBoundingClientRect()
  return [limit(((x - r.left) * 10000) / r.width), limit(((y - r.top) * 10000) / r.height)]
}
const valid = ([x, y, r, b]: Region) => r - x >= 60 && b - y >= 60

// Draw only source pixels (never overlays, annotations or the surrounding page).
function crop(image: HTMLImageElement, [l, t, r, b]: Region) {
  const scaleX = image.naturalWidth / 10000,
    scaleY = image.naturalHeight / 10000
  const x = Math.ceil(l * scaleX),
    y = Math.ceil(t * scaleY)
  const w = Math.floor(r * scaleX) - x,
    h = Math.floor(b * scaleY) - y
  if (w < 1 || h < 1) throw Error('选区太小，请重新框选。')
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 1920 / Math.max(w, h))
  canvas.width = Math.max(1, Math.floor(w * scale))
  canvas.height = Math.max(1, Math.floor(h * scale))
  canvas.getContext('2d')!.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height)
  return canvas
}

export function regionAssistance(room: Room, region: Region, image: HTMLImageElement | null) {
  const { config, course, deck, page } = room
  if ((reader && hosted) || !config.enabled || config.provider === 'mcp') return
  return {
    label: modelLabel(config),
    request: async (question: string) => {
      const model = { ...config, image: true }
      if (reader) {
        if (!image?.naturalWidth) throw Error('原图未加载，请稍后重试。')
        const png = crop(image, region).toDataURL('image/png').split(',')[1]
        const answer = await api<Answer>('lens/region', { model, question, png })
        return answer.text
      }
      const answer = await api<Answer>('course/' + course.id + '/ask', {
        deck: deck.id,
        page: page.n,
        region,
        question,
        model,
      })
      return answer.text
    },
  }
}

export function usePptSelection(tool: string, add: (mark: Ink, explain?: boolean) => void) {
  const { page, notice } = useRoom()
  const drag = useRef<Drag | null>(null)
  const [draft, preview] = useState<Region>()
  const [selection, show] = useState<Selected>()
  const select = tool === 'select'
  const active = select || tool === 'pointer'
  const cancel = () => {
    drag.current = null
    preview(undefined)
  }
  function finish(el: HTMLDivElement, box: Region, x: number) {
    const image = el.querySelector('img')
    if (!image?.naturalWidth || !valid(box)) return
    const r = el.getBoundingClientRect()
    const top = r.top + (r.height * box[1]) / 10000
    const bottom = r.top + (r.height * box[3]) / 10000
    show({ box, at: { x, y: bottom + 6, above: top - 6, trigger: el }, image })
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const origin = drag.current
    if (!origin || origin.id !== e.pointerId) return
    const [x, y] = point(e.currentTarget, e.clientX, e.clientY)
    const box: Region = [
      Math.min(origin.x, x),
      Math.min(origin.y, y),
      Math.max(origin.x, x),
      Math.max(origin.y, y),
    ]
    if (e.type === 'pointerup') {
      cancel()
      if (valid(box)) finish(e.currentTarget, box, e.clientX)
    } else if (valid(box) || origin.moved) {
      if (!origin.moved) e.currentTarget.setPointerCapture(e.pointerId)
      origin.moved = true
      preview(box)
    }
  }
  const events: SlideEvents = active
    ? {
        onPointerDown(e) {
          if (!e.isPrimary || e.button !== 0 || e.altKey || (!select && e.pointerType === 'touch')) return
          e.stopPropagation()
          const [x, y] = point(e.currentTarget, e.clientX, e.clientY)
          drag.current = { id: e.pointerId, x, y, moved: false }
          if (select) e.currentTarget.setPointerCapture(e.pointerId)
        },
        onPointerMove: move,
        onPointerUp: move,
        onPointerLeave(e) {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) cancel()
        },
        onPointerCancel: cancel,
        onLostPointerCapture: cancel,
        onContextMenu(e) {
          e.preventDefault()
          e.stopPropagation()
          cancel()
          const [x, y] = point(e.currentTarget, e.clientX, e.clientY)
          const previous = selection?.box
          if (previous && previous[0] <= x && x <= previous[2] && previous[1] <= y && y <= previous[3]) {
            finish(e.currentTarget, previous, e.clientX)
            return
          }
          const hit = (e.target as Element).closest('.hit, .ppt-definition-area')
          const box: Region = [limit(x - 1100), limit(y - 650), limit(x + 1100), limit(y + 650)]
          if (hit) {
            const r = hit.getBoundingClientRect()
            const [l, t] = point(e.currentTarget, r.left, r.top)
            const [right, bottom] = point(e.currentTarget, r.right, r.bottom)
            finish(e.currentTarget, [l, t, right, bottom], e.clientX)
            return
          }
          finish(e.currentTarget, box, e.clientX)
        },
        style: {
          touchAction: select ? 'none' : undefined,
          cursor: select ? 'crosshair' : undefined,
          userSelect: 'none',
        },
      }
    : {}
  const box = draft || selection?.box
  const overlay = box && (
    <div
      className="ppt-selection"
      style={{
        left: box[0] / 100 + '%',
        top: box[1] / 100 + '%',
        width: (box[2] - box[0]) / 100 + '%',
        height: (box[3] - box[1]) / 100 + '%',
      }}
    />
  )
  const mark = (kind: 'highlight' | 'box' | 'comment' | 'definition' | 'ai') => {
    if (!selection) return
    const region = selection.box
    const [x, y, r, b] = region
    const id = crypto.randomUUID()
    show(undefined)
    if (kind === 'box' || kind === 'highlight') {
      add({ id, kind, points: region, color: kind === 'box' ? 0 : 3 })
      return
    }
    const names = page.hits
      .filter(([, l, t, w, h]) => l + w / 2 >= x && l + w / 2 < r && t + h / 2 >= y && t + h / 2 < b)
      .map(([name]) => name)
    const pin: Pin = {
      id,
      kind: kind === 'comment' ? 'comment' : 'definition',
      color: 2,
      points: [r, y],
      region,
      quote: kind === 'comment' ? '' : [...new Set(names)].join('、').slice(0, 2000),
      body: '',
    }
    add(pin, kind === 'ai')
  }
  const copy = async () => {
    if (!selection) return
    show(undefined)
    try {
      const canvas = crop(selection.image, selection.box)
      const png = new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('无法读取选区。')))),
      )
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      notice('已复制选区图片')
    } catch (e) {
      notice('未能复制选区图片：' + errorText(e))
    }
  }
  const menu = selection && (
    <Floating at={selection.at} title="PPT 选区" menu close={() => show(undefined)}>
      {(
        [
          ['highlight', '高亮', Highlighter],
          ['box', '方框标记', Square],
          ['comment', '写评论', MessageSquare],
          ['definition', '生成释义', BookOpenText],
          ['ai', 'AI 讲解', Sparkles],
          ['copy', '复制选区图片', Copy],
        ] as const
      ).map(([action, label, Icon]) => (
        <button
          key={action}
          role="menuitem"
          type="button"
          tabIndex={-1}
          className={'selection-action selection-' + action}
          onClick={() => (action === 'copy' ? void copy() : mark(action))}
        >
          <Icon size={16} />
          {label}
        </button>
      ))}
    </Floating>
  )
  return { events, overlay, menu }
}
