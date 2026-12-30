import { useContext, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Scan } from 'lucide-react'
import { RoomContext, TeachingContext, useTeaching } from './model'
import { ReadingLookup } from './ReadingLookup'
import { useSelectionTools } from './SelectionTools'
import { controls, definitionRanges, rectangle, type Box } from './definitionRanges'
import { readingAssistance } from './readingAssistance'
import { termMeaning } from './termTokens'

type Props = { label: string; children: ReactNode }
type Drag = { id: number; x: number; y: number }

// Definitions can also appear in a read-only preview, before a course is open.
export function DefinitionText(props: Props) {
  const room = useContext(RoomContext)
  const teaching = useContext(TeachingContext)
  if (!room && !teaching) return <>{props.children}</>
  return <Selectable key={props.label} {...props} />
}

function Selectable({ label, children }: Props) {
  const lookup = useContext(ReadingLookup)
  const room = useContext(RoomContext)
  const { state, save, notice, terms } = useTeaching()
  const [touchBox, toggle] = useState(false)
  const content = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const moved = useRef(false)
  const [draft, preview] = useState<Box>()
  const tools = useSelectionTools({
    location: 'lookup:' + label,
    inDefinition: true,
    context: lookup?.context || label,
    terms,
    content,
    state,
    save,
    notice,
    definition: (quote) => termMeaning(terms, quote),
    unavailable: '请在本机版连接模型后使用 AI 讲解。',
    ...(lookup || (room && readingAssistance(room))),
  })
  const cancel = () => {
    drag.current = null
    preview(undefined)
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (!start || e.pointerId !== start.id) return
    const end = e.type === 'pointerup'
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) {
      if (end) cancel()
      return
    }
    moved.current = true
    const box = rectangle(start.x, start.y, e.clientX, e.clientY)
    if (!end) return preview(box)
    cancel()
    const ranges = definitionRanges(e.currentTarget, box)
    if (ranges.length && box.height < 12) {
      const line = ranges[0].getBoundingClientRect()
      box.top = line.top
      box.height = line.height
    }
    tools.selectDefinition(ranges, { x: e.clientX, y: box.top + box.height + 6, above: box.top - 6 }, box)
    if (ranges.length) toggle(false)
  }
  const box = draft || tools.box
  return (
    <>
      <div
        className="definition-text"
        data-box={touchBox || undefined}
        ref={content}
        onPointerDown={(e) => {
          moved.current = false
          const target = e.target as Element
          if (
            !e.isPrimary ||
            e.button !== 0 ||
            (e.pointerType === 'touch' && !touchBox) ||
            e.altKey ||
            !e.currentTarget.contains(target) ||
            target.closest(controls)
          )
            return
          e.preventDefault()
          e.stopPropagation()
          window.getSelection()?.removeAllRanges()
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
          target.setPointerCapture(e.pointerId)
        }}
        onPointerMove={move}
        onPointerUp={move}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onClickCapture={(e) => {
          if (!e.currentTarget.contains(e.target as Node)) return
          if (moved.current && e.detail) {
            e.preventDefault()
            e.stopPropagation()
          } else tools.area.onClickCapture(e)
        }}
        onContextMenu={tools.area.onContextMenu}
      >
        {children}
      </div>
      {box && <i className="definition-box" aria-hidden="true" style={box} />}
      <button
        type="button"
        className="link-quiet definition-touch"
        aria-pressed={touchBox}
        onClick={() => toggle(!touchBox)}
      >
        <Scan size={15} />
        {touchBox ? '退出框选' : '框选释义'}
      </button>
      {tools.button}
      {tools.layers}
    </>
  )
}
