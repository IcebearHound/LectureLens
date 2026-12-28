import { useEffect, useRef, useState, type HTMLAttributes, type PointerEvent } from 'react'
import { BookOpenText, Copy, Highlighter, Image, MessageSquare, Sparkles, Square } from 'lucide-react'
import { Floating, type Position } from './Floating'
import { api, errorText, useRoom, type Answer, type Region, type Room } from './model'
import { reader } from './lens/portable'
import { hosted } from './service'
import { modelLabel } from './studio/Connection'
import type { Ink, Pin } from './slideInk'
import { dragBox, limit, readBox, type Point } from './sourceText'
import { copyText, useSourceText } from './useSourceText'
import { PageImage } from './lens/Media'

export type SlideTools = { tool: string; add: (mark: Ink, explain?: boolean) => void }
type Selected = { box: Region; at: Position; image: HTMLImageElement }
type Drag = { id: number; start: Point; x: number; y: number }
function point(el: HTMLElement, x: number, y: number): Point {
  const r = el.getBoundingClientRect()
  return [limit(((x - r.left) * 10000) / r.width), limit(((y - r.top) * 10000) / r.height)]
}
function position([x, y, r, b]: Region) {
  return { left: x / 100 + '%', top: y / 100 + '%', width: (r - x) / 100 + '%', height: (b - y) / 100 + '%' }
}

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

export function usePageSelection(src: string, tool: string, add?: SlideTools['add']) {
  const { page, notice } = useRoom()
  const { lines, hint } = useSourceText(src)
  const drag = useRef<Drag | null>(null)
  const moved = useRef(false)
  const plain = useRef<HTMLSpanElement>(null)
  const [draft, preview] = useState<Region>()
  const [selection, show] = useState<Selected>()
  const select = tool === 'select'
  const active = select || tool === 'pointer'
  useEffect(() => {
    show(undefined)
    cancel()
  }, [src, tool])
  const cancel = () => {
    drag.current = null
    preview(undefined)
  }
  function finish(el: HTMLDivElement, box: Region, x: number) {
    const image = el.querySelector('img')
    if (!image?.naturalWidth || box[0] >= box[2] || box[1] >= box[3]) return
    const r = el.getBoundingClientRect()
    const top = r.top + (r.height * box[1]) / 10000
    const bottom = r.top + (r.height * box[3]) / 10000
    show({ box, at: { x, y: bottom + 6, above: top - 6, trigger: el }, image })
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const origin = drag.current
    if (!origin || origin.id !== e.pointerId) return
    if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 3) {
      if (e.type === 'pointerup') cancel()
      return
    }
    moved.current = true
    const end = point(e.currentTarget, e.clientX, e.clientY)
    const box = dragBox(origin.start, end, lines)
    if (e.type === 'pointerup') {
      cancel()
      finish(e.currentTarget, box, e.clientX)
    } else preview(box)
  }
  const events: HTMLAttributes<HTMLDivElement> = active
    ? {
        onPointerDown(e) {
          moved.current = false
          if (!e.isPrimary || e.button !== 0 || e.altKey || (!select && e.pointerType === 'touch')) return
          e.stopPropagation()
          const start = point(e.currentTarget, e.clientX, e.clientY)
          drag.current = { id: e.pointerId, start, x: e.clientX, y: e.clientY }
          // Capture at press (even if the next sample is outside the page).
          // Keep the original hit button as the target for an ordinary click.
          const target = (e.target as Element).closest('button') || e.currentTarget
          target.setPointerCapture(e.pointerId)
        },
        onClickCapture(e) {
          if (!moved.current || !e.detail) return
          e.stopPropagation()
          e.preventDefault()
        },
        onDragStart: (e) => e.preventDefault(),
        onCopy(e) {
          if (!selection || !text || !plain.current?.contains(window.getSelection()?.anchorNode ?? null))
            return
          e.preventDefault()
          e.clipboardData.setData('text/plain', text)
        },
        onPointerMove: move,
        onPointerUp: move,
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
          cursor: select || !lines.length ? 'crosshair' : 'text',
          userSelect: 'none',
        },
      }
    : {}
  const box = draft || selection?.box
  const { text, highlights } = box ? readBox(lines, box) : { text: '', highlights: [] }
  useEffect(() => {
    const node = plain.current
    if (!selection || !node || !text) return
    // Use a real browser selection so Ctrl/Cmd+C and system Copy work even
    // without granting a web page clipboard-write permission.
    const range = document.createRange()
    range.selectNodeContents(node)
    const selected = window.getSelection()
    selected?.removeAllRanges()
    selected?.addRange(range)
    return () => {
      if (selected?.anchorNode && node.contains(selected.anchorNode)) selected.removeAllRanges()
    }
  }, [selection, text])
  const overlay = box && (
    <>
      {highlights.map((rect, i) => (
        <i key={i} className="source-highlight" style={position(rect)} />
      ))}
      <div className="ppt-selection" style={position(box)}>
        {selection && text && (
          <span className="source-copy" ref={plain}>
            {text}
          </span>
        )}
      </div>
    </>
  )
  const mark = (kind: 'highlight' | 'box' | 'comment' | 'definition' | 'ai') => {
    if (!selection || !add) return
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
      quote: kind === 'comment' ? '' : (text || [...new Set(names)].join('、')).slice(0, 2000),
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
    <Floating at={selection.at} title={add ? 'PPT 选区' : '原稿选区'} menu close={() => show(undefined)}>
      <button
        role="menuitem"
        type="button"
        tabIndex={-1}
        disabled={!text}
        className="selection-action selection-text"
        aria-label="复制文字"
        onMouseDown={(e) => e.preventDefault()}
        onClick={async () => {
          if (await copyText(text, notice)) show(undefined)
        }}
      >
        <Copy size={16} />
        复制文字
        {text && <kbd aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘C' : 'Ctrl+C'}</kbd>}
      </button>
      {!text && <small className="source-empty">{hint}</small>}
      {add &&
        (
          [
            ['highlight', '高亮', Highlighter],
            ['box', '方框标记', Square],
            ['comment', '写评论', MessageSquare],
            ['definition', '生成释义', BookOpenText],
            ['ai', 'AI 讲解', Sparkles],
          ] as const
        ).map(([action, label, Icon]) => (
          <button
            key={action}
            role="menuitem"
            type="button"
            tabIndex={-1}
            className={'selection-action selection-' + action}
            onClick={() => mark(action)}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
      <button
        role="menuitem"
        type="button"
        tabIndex={-1}
        className="selection-action selection-copy"
        onClick={copy}
      >
        <Image size={16} />
        复制选区图片
      </button>
    </Floating>
  )
  return { events, overlay, menu }
}

export function SelectableImage({ src, alt }: { src: string; alt: string }) {
  const selection = usePageSelection(src, 'pointer')
  return (
    <>
      <div className="source-enlarged" {...selection.events}>
        <PageImage src={src} alt={alt} draggable={false} />
        {selection.overlay}
      </div>
      {selection.menu}
    </>
  )
}
