import { useEffect, useMemo, useRef, useState, type HTMLAttributes, type PointerEvent } from 'react'
import { BookOpenText, Highlighter, Image, MessageSquare, Sparkles, Square } from 'lucide-react'
import { Floating, type Position } from './Floating'
import { api, useRoom, type Answer, type ReadingRequest, type Region, type Room } from './model'
import { reader } from './lens/portable'
import { needsLink } from './service'
import { modelLabel } from './studio/Connection'
import type { Ink, Pin, Stroke } from './slideInk'
import { dragBox, limit, readBox, textAt, textRows, textSweep, type Point } from './sourceText'
import { useSlideText, type SlideSource } from './SlideText'
import { useSourceText } from './useSourceText'
import { translatedLines, type TranslationPage } from './translatedPage'
import { CopyTextAction } from './CopyTextAction'
import { copyImage, sourceCanvas, type usePptCopy } from './PptCopy'
import { PageImage } from './lens/Media'

export type SlideTools = {
  tool: string
  translation?: TranslationPage
  copy: ReturnType<typeof usePptCopy>['actions']
  saveText: (pin: Pin) => void
  add: (mark: Ink | Stroke[], explain?: boolean) => void
}
type Area = { box: Region; flow?: ReturnType<typeof readBox> }
type Selected = Area & { at: Position; image: HTMLImageElement }
type Drag = { id: number; start: Point; x: number; y: number }
function point(el: HTMLElement, x: number, y: number): Point {
  const r = el.getBoundingClientRect()
  return [limit(((x - r.left) * 10000) / r.width), limit(((y - r.top) * 10000) / r.height)]
}
function position([x, y, r, b]: Region) {
  return { left: x / 100 + '%', top: y / 100 + '%', width: (r - x) / 100 + '%', height: (b - y) / 100 + '%' }
}

export function regionAssistance(room: Room, region: Region, image: HTMLImageElement | null) {
  const { config, course, deck, page } = room
  if ((reader && needsLink()) || !config.enabled || config.provider === 'mcp') return
  return {
    label: modelLabel(config),
    request: (question: string, { chatQuestion }: ReadingRequest = {}) =>
      room.readingAnswer(
        chatQuestion,
        async () => {
          const model = { ...config, image: true }
          if (reader) {
            if (!image?.naturalWidth) throw Error('原图未加载，请稍后重试。')
            const png = sourceCanvas(image, region, 1920).toDataURL('image/png').split(',')[1]
            const answer = await api<Answer>('lens/region', { model, question, png })
            return { ...answer, refs: [{ deck: deck.id, page: page.n, title: deck.title }] }
          }
          return api<Answer>('course/' + course.id + '/ask', {
            deck: deck.id,
            page: page.n,
            region,
            question,
            model,
          })
        },
        region,
      ),
  }
}

export function usePageSelection(src: string, tool: string, tools?: SlideTools, source?: SlideSource) {
  const slideText = useSlideText(source, tools?.saveText)
  const add = tools?.add
  const { page, notice } = useRoom()
  const { lines: original, hint } = useSourceText(src)
  const translation = tools?.translation
  const lines = useMemo(
    () => (translation ? translatedLines(original, translation) : original),
    [original, translation],
  )
  const drag = useRef<Drag | null>(null)
  const moved = useRef(false)
  const rows = useMemo(() => textRows(lines), [lines])
  const [draft, preview] = useState<Area>()
  const [selection, show] = useState<Selected>()
  const select = tool === 'select'
  const active = select || tool === 'pointer'
  useEffect(() => {
    show(undefined)
    cancel()
  }, [src, tool, translation])
  const cancel = () => {
    drag.current = null
    preview(undefined)
  }
  function finish(el: HTMLDivElement, { box, flow }: Area, x: number) {
    const image = el.querySelector('img')
    if (!image?.naturalWidth || box[0] >= box[2] || box[1] >= box[3]) return
    const r = el.getBoundingClientRect()
    const top = r.top + (r.height * box[1]) / 10000
    const bottom = r.top + (r.height * box[3]) / 10000
    show({ box, flow, at: { x, y: bottom + 6, above: top - 6, trigger: el }, image })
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
    const flow = select ? undefined : textSweep(rows, origin.start, end)
    const area = { box: flow?.box ?? dragBox(origin.start, end, lines), flow }
    if (e.type === 'pointerup') {
      cancel()
      finish(e.currentTarget, area, e.clientX)
    } else preview(area)
  }
  const events: HTMLAttributes<HTMLDivElement> = active
    ? {
        onPointerDownCapture() {
          moved.current = false
        },
        onPointerDown(e) {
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
        onPointerMove: move,
        onPointerUp: move,
        onPointerCancel: cancel,
        onLostPointerCapture: cancel,
        style: {
          touchAction: select ? 'none' : undefined,
          cursor: select || !lines.length ? 'crosshair' : 'text',
          userSelect: 'none',
        },
      }
    : {}
  events.onContextMenu = (e) => {
    e.preventDefault()
    e.stopPropagation()
    cancel()
    const [x, y] = point(e.currentTarget, e.clientX, e.clientY)
    if (
      selection &&
      (selection.flow?.highlights || [selection.box]).some(
        ([l, t, r, b]) => l <= x && x <= r && t <= y && y <= b,
      )
    ) {
      finish(e.currentTarget, selection, e.clientX)
      return
    }
    const hit = (e.target as Element).closest<HTMLElement>('.hit, .ppt-definition-area')
    const box: Region = [limit(x - 1100), limit(y - 650), limit(x + 1100), limit(y + 650)]
    if (hit) {
      const r = hit.getBoundingClientRect()
      const [l, t] = point(e.currentTarget, r.left, r.top)
      const [right, bottom] = point(e.currentTarget, r.right, r.bottom)
      const box: Region = [l, t, right, bottom]
      const visible = translation && hit.matches('.hit') ? readBox(lines, box).text : ''
      const text = visible || hit.dataset.sourceText
      finish(e.currentTarget, { box, flow: text ? { text, highlights: [box] } : undefined }, e.clientX)
      return
    }
    const row = textAt(rows, [x, y])
    finish(e.currentTarget, row ? { box: row.box, flow: row } : { box }, e.clientX)
  }
  const area = draft || selection
  const { text, highlights } = area?.flow || (area ? readBox(lines, area.box) : { text: '', highlights: [] })
  const overlay = area && (
    <>
      {highlights.map((rect, i) => (
        <i key={i} className="source-highlight" style={position(rect)} />
      ))}
      <div className="ppt-selection" data-flow={!!area.flow} style={position(area.box)} />
    </>
  )
  const mark = (kind: 'highlight' | 'box' | 'comment' | 'definition' | 'ai') => {
    if (!selection || !add) return
    const region = selection.box
    const [x, y, r, b] = region
    const id = crypto.randomUUID()
    show(undefined)
    if (kind === 'highlight' && selection.flow) {
      add(highlights.map((points) => ({ id: crypto.randomUUID(), kind, points, color: 3 })))
      return
    }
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
  const close = () => show(undefined)
  const copy = () => {
    if (!selection) return
    close()
    void copyImage(notice, selection.image, selection.box)
  }
  useEffect(() => {
    // A text selection already has native Ctrl+C. Only intercept image-only selections.
    if (!selection || text) return
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.shiftKey ||
        !(e.ctrlKey || e.metaKey) ||
        e.key.toLowerCase() !== 'c' ||
        !(e.target instanceof Element && e.target.closest('.selection-menu')) ||
        !window.getSelection()?.isCollapsed
      )
        return
      e.preventDefault()
      if (!e.repeat) copy()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [selection, text])
  const menu = selection && (
    <Floating at={selection.at} title={add ? 'PPT 选区' : '原稿选区'} menu copy={text} close={close}>
      <CopyTextAction text={text} notice={notice} close={close} />
      {text && slideText.actions(text, selection.box, close)}
      {!text && <small className="source-empty">{hint}</small>}
      {add &&
        (
          [
            ['highlight', '高亮', Highlighter],
            ['box', '方框标记', Square],
            ['comment', '写评论', MessageSquare],
            ['definition', '生成释义', BookOpenText],
            ['ai', text ? '讲解选区图片' : 'AI 讲解', Sparkles],
          ] as const
        )
          .filter(([action]) => !text || (action !== 'definition' && (action !== 'ai' || !selection.flow)))
          .map(([action, label, Icon]) => (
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
      {tools?.copy(close)}
    </Floating>
  )
  return {
    events,
    overlay: (
      <>
        {overlay}
        {slideText.overlay}
      </>
    ),
    menu: (
      <>
        {menu}
        {slideText.dialogs}
      </>
    ),
  }
}

export function SelectableImage({ src, alt, did, n }: { src: string; alt: string } & SlideSource) {
  const selection = usePageSelection(src, 'pointer', undefined, { did, n })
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
