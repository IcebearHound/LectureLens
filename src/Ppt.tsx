import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent,
  type ReactNode,
} from 'react'
import {
  ArrowRight,
  BookOpenText,
  Eraser,
  Eye,
  EyeOff,
  Highlighter,
  MessageSquareText,
  MousePointer2,
  PenLine,
  Pencil,
  Redo2,
  Square,
  Scan,
  Undo2,
  Trash2,
  X,
} from 'lucide-react'
import { useRoom, lessonPlace, type Page } from './model'
import { usePdfView, type PdfView } from './PdfView'
import { ExamLink } from './exam/ExamLink'
import { Markdown, Prose } from './Prose'
import { ExtractedText } from './PdfText'
import { SourceLink } from './lens/Media'
import { near, type Position } from './Floating'
import { DefinitionText } from './DefinitionText'
import { DefinitionCard } from './ReadingLookup'
import { RegionPreview } from './Region'
import { regionAssistance, type SlideTools } from './PptSelection'
import { CopyButton, type usePptCopy } from './PptCopy'
import { FormulaShelf } from './atlas/Formulas'
import { SelectionEditor } from './SelectionTools'
import { inkKey, inkLabels, palette, slideInk, type Ink, type Pin, type Stroke } from './slideInk'
import './ppt.css'

const tools = [
  ['pointer', '浏览', MousePointer2],
  ['select', '框选', Scan],
  ['pen', '画笔', PenLine],
  ['highlight', '荧光笔', Highlighter],
  ['box', '方框', Square],
  ['definition', '释义', BookOpenText],
  ['comment', '评论', MessageSquareText],
  ['erase', '橡皮擦', Eraser],
] as const
type Tool = (typeof tools)[number][0]
const hints = {
  select: '拖动框选，按 Ctrl+C 复制文字，或在菜单中选择操作',
  pen: '在原页上书写',
  highlight: '拖过要高亮的内容',
  box: '拖动框出重点',
  definition: '点一下要解释的位置',
  comment: '点一下要评论的位置',
  erase: '点一下要删除的标记',
}
type Assist = Pick<ComponentProps<typeof SelectionEditor>, 'ai' | 'unavailable' | 'connect' | 'definition'>
type Props = {
  copy: ReturnType<typeof usePptCopy>
  assist: Assist
  children: (layer: ReactNode, tools: SlideTools, pdf?: PdfView) => ReactNode
}
type Options = { tool: Tool; color: number; hidden: boolean }
const initial: Options = { tool: 'pointer', color: 0, hidden: false }

// The tool follows the reader; the gesture, editor and undo history belong to one page.
export function PptSurface(props: Props) {
  const { deck, page } = useRoom()
  const [options, set] = useState(initial)
  const pdf = usePdfView()
  return <Sheet key={inkKey(deck.id, page.n)} {...props} pdf={pdf} options={options} set={set} />
}

function Sheet({
  assist,
  children,
  options,
  set,
  copy,
  pdf,
}: Props & { pdf?: PdfView; options: Options; set: (o: Options) => void }) {
  const room = useRoom()
  const { deck, page, state, save, immersive, go } = room
  const { sheet } = copy
  const [card, show] = useState<{ id: string; at: Position }>()
  const [explain, lecture] = useState(false)
  const { tool, color, hidden } = options
  const key = inkKey(deck.id, page.n)
  const raw = state[key]
  const marks = useMemo(() => slideInk(raw), [raw])
  const [editor, edit] = useState<Pin>()
  const pins = marks.filter((m): m is Pin => 'body' in m)
  const identity = (pin: Pin) => deck.title + ' · 第 ' + page.n + ' 页 · ' + pin.id
  const whole = pins.find((m) => m.kind === 'definition' && !m.quote && !m.region)
  const selected = card && pins.find((p) => p.id === card.id)
  const [history, remember] = useState<{ current: unknown; back: Ink[][]; forward: Ink[][] }>()
  // A sync from another reader invalidates this page's local undo stack.
  const { back, forward } = history && history.current === raw ? history : { back: [], forward: [] }
  const apply = (next: Ink[], undo = [...back.slice(-29), marks], redo: Ink[][] = []) => {
    const current = next.length ? next : null
    remember({ current, back: undo, forward: redo })
    save({ [key]: current })
  }
  const undo = () => back.length && apply(back.at(-1)!, back.slice(0, -1), [...forward, marks])
  const redo = () => forward.length && apply(forward.at(-1)!, [...back, marks], forward.slice(0, -1))
  const browse = () => set({ ...options, tool: 'pointer' })
  const remove = (id: string) => apply(marks.filter((m) => m.id !== id))
  const pick = (next: Tool) => {
    const tool = options.tool === next ? 'pointer' : next
    const color = tool === 'highlight' ? 3 : options.tool === 'highlight' ? 0 : options.color
    set({ tool, color, hidden: false })
  }
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector('dialog[open], :popover-open') ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input, textarea, select, [contenteditable=true]'))
      )
        return
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'c' &&
        !(e.target instanceof Element && e.target.closest('.thumb')) &&
        window.getSelection()?.isCollapsed
      ) {
        e.preventDefault()
        if (!e.repeat) void copy.copyPage()
      }
      if (e.key === 'Escape' && tool !== 'pointer') {
        e.preventDefault()
        browse()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !hidden) {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      }
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  })
  const add = (mark: Ink | Stroke[], ai = false) => {
    lecture(ai)
    if ('body' in mark) {
      set({ ...options, hidden: false, tool: 'pointer' })
      edit(mark)
    } else {
      if (hidden || tool === 'select') set({ ...options, hidden: false, tool: 'pointer' })
      apply(marks.concat(mark))
    }
  }
  const imageRegion = editor?.region && !editor.textOnly ? editor.region : undefined
  const regionAI =
    imageRegion &&
    regionAssistance(room, imageRegion, sheet.current?.querySelector('.image-inner > img') || null)
  return (
    <>
      <div ref={sheet} className="slide-card raw-card ppt-card">
        <div className="ppt-tools" role="group" aria-label="PPT 标记工具">
          {tools.map(([id, label, Icon]) => (
            <button
              key={id}
              aria-pressed={id === tool}
              title={
                id === 'pointer' ? '从文字上拖选可跨行复制，从空白处拖动可框选，按住 Alt 拖动可平移' : label
              }
              aria-label={label}
              onClick={() => pick(id)}
            >
              <Icon size={17} />
              <span>{label}</span>
            </button>
          ))}
          <CopyButton copy={copy} />
          <i />
          <button aria-label="撤销" title="撤销 (Ctrl+Z)" disabled={hidden || !back.length} onClick={undo}>
            <Undo2 size={17} />
          </button>
          <button
            aria-label="重做"
            title="重做 (Ctrl+Shift+Z)"
            disabled={hidden || !forward.length}
            onClick={redo}
          >
            <Redo2 size={17} />
          </button>
          <button
            title={hidden ? '显示批注' : '隐藏批注'}
            aria-label={hidden ? '显示批注' : '隐藏批注'}
            onClick={() => set({ ...options, tool: 'pointer', hidden: !hidden })}
          >
            {hidden ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
        {tool !== 'pointer' && (
          <div className="ppt-hint">
            {(tool === 'pen' || tool === 'highlight' || tool === 'box') && (
              <div className="ppt-colors">
                {palette.map((hex, i) => (
                  <button
                    key={hex}
                    aria-label={['红色', '蓝色', '绿色', '黄色'][i]}
                    aria-pressed={color === i}
                    onClick={() => set({ ...options, color: i })}
                  >
                    <i style={{ background: hex }} />
                  </button>
                ))}
              </div>
            )}
            <span role="status">{hints[tool]}</span>
            <button className="link-quiet" onClick={browse}>
              <X size={14} />
              完成
            </button>
          </div>
        )}
        {children(
          <>
            {!hidden && (
              <Layer
                marks={marks}
                options={options}
                add={add}
                remove={remove}
                edit={(p, trigger) =>
                  p.kind === 'definition' ? show({ id: p.id, at: near(trigger) }) : edit(p)
                }
              />
            )}
          </>,
          {
            tool,
            translation: pdf?.translation,
            add,
            copy: copy.actions,
            saveText: (pin) => {
              set({ ...options, hidden: false, tool: 'pointer' })
              apply([...marks, pin])
            },
          },
          pdf,
        )}
      </div>
      {!immersive && (
        <div className="ppt-below">
          <div className="spread ppt-meta">
            <b>
              第 {page.n} 页{marks.length ? ' · ' + marks.length + ' 处批注' : ''}
            </b>
            <button
              className="link-btn"
              onClick={() => {
                set(initial)
                edit(
                  whole || {
                    id: crypto.randomUUID(),
                    kind: 'definition',
                    color: 2,
                    points: [9500, 700],
                    quote: '',
                    body: '',
                  },
                )
              }}
            >
              <BookOpenText size={15} />
              {whole ? '编辑本页释义' : '讲解本页'}
            </button>
            <SourceLink className="link-quiet ppt-download" deck={deck}>
              下载原文件
            </SourceLink>
            <button className="link-quiet" onClick={() => go({ deck: deck.id, mode: 'page', n: page.n })}>
              原页详情 <ArrowRight size={14} />
            </button>
          </div>
          {!hidden &&
            pins.map((pin, i) => (
              <section className="ppt-note" key={pin.id}>
                <button className="spread" onClick={() => edit(pin)}>
                  <strong data-kind={pin.kind}>
                    {i + 1} · {inkLabels[pin.kind]}
                    {pin.quote && ' · ' + pin.quote}
                  </strong>
                  <Pencil size={15} />
                </button>
                {pin.kind === 'definition' ? (
                  <DefinitionText label={'个人释义 · ' + identity(pin)}>
                    <Markdown detectMath text={pin.body} />
                  </DefinitionText>
                ) : (
                  <Markdown text={pin.body} />
                )}
              </section>
            ))}
          <FormulaShelf did={deck.id} page={page} />
          <SlideReading page={page} />
          {!hidden && marks.length > 0 && (
            <button
              className="link-quiet ppt-clear"
              onClick={() => {
                if (confirm('清除第 ' + page.n + ' 页的画笔、方框、高亮、释义和评论？')) apply([])
              }}
            >
              <Trash2 size={14} />
              清除本页批注
            </button>
          )}
        </div>
      )}
      {card && selected && !hidden && (
        <DefinitionCard
          at={card.at}
          identity={identity(selected)}
          quote={selected.quote || (selected.region ? '选区释义' : '本页释义')}
          body={selected.body}
          close={() => show(undefined)}
          edit={() => {
            show(undefined)
            edit(selected)
          }}
        >
          {selected.region && !selected.textOnly && <RegionPreview region={selected.region} />}
        </DefinitionCard>
      )}
      {editor && (
        <SelectionEditor
          slide={editor.textOnly ? undefined : page.n}
          {...assist}
          preview={imageRegion && <RegionPreview region={imageRegion} />}
          lecture={explain}
          ai={imageRegion ? regionAI : assist.ai}
          unavailable={imageRegion ? '选区讲解需要在本机连接支持图片的模型。' : assist.unavailable}
          editor={{ action: editor.kind, quote: editor.quote }}
          existing={pins.find((p) => p.id === editor.id)}
          close={() => {
            edit(undefined)
            lecture(false)
          }}
          persist={(value) => {
            if (value) {
              const updated = { ...editor, quote: value.quote.trim(), body: value.body }
              if (!pins.some((m) => m.id === editor.id)) apply([...marks, updated])
              else apply(marks.map((m) => (m.id === editor.id ? updated : m)))
            } else remove(editor.id)
            lecture(false)
            edit(undefined)
          }}
        />
      )}
    </>
  )
}

function SlideReading({ page }: { page: Page }) {
  const { deck, go } = useRoom()
  const steps = deck.lessons?.flatMap((article, index) =>
    article.steps.flatMap((s, i) =>
      s.page !== page.n ? [] : [{ ...s, place: { ...lessonPlace(deck, index + 1), step: i + 1 } }],
    ),
  )
  return (
    <>
      <ExamLink go={go} page={page.n} />
      {!!steps?.length && (
        <details className="ppt-reading">
          <summary>本页讲解 · {steps.length} 步</summary>
          {steps.map(({ title, body, why, place }, i) => (
            <section key={i}>
              <button className="link-btn" onClick={() => go(place)}>
                第 {place.step} 步 · {title}
                <ArrowRight size={14} />
              </button>
              <p>
                <Prose text={body} />
              </p>
              {why && (
                <p>
                  <Prose text={why} />
                </p>
              )}
            </section>
          ))}
        </details>
      )}
      {(page.text || page.ocr) && (
        <details className="ppt-reading">
          <summary>本页文字 · 选中后右键查释义或写评论</summary>
          {page.text && <ExtractedText page={page} did={deck.id} />}
          {page.ocr && <p>图片识字：{page.ocr}</p>}
        </details>
      )}
    </>
  )
}

type Gesture = { id: number; stroke: Stroke }
function Layer({
  marks,
  options: { tool, color },
  add,
  remove,
  edit,
}: {
  marks: Ink[]
  options: Options
  add: (m: Ink) => void
  remove: (id: string) => void
  edit: (m: Pin, trigger: HTMLElement) => void
}) {
  const { page } = useRoom()
  const active = useRef<Gesture | null>(null)
  const [draft, preview] = useState<Stroke>()
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const scaled = (f: number) => Math.min(10000, Math.max(0, Math.round(f * 10000)))
    return [scaled((e.clientX - r.left) / r.width), scaled((e.clientY - r.top) / r.height)]
  }
  const start = (e: PointerEvent<SVGSVGElement>) => {
    if (!e.isPrimary || e.button !== 0 || tool === 'pointer' || tool === 'select' || tool === 'erase') return
    e.stopPropagation()
    const points = point(e)
    const id = crypto.randomUUID()
    if (tool === 'comment' || tool === 'definition') {
      const [x, y] = points
      const hit = page.hits.find(([, l, t, w, h]) => x >= l && y >= t && x <= l + w && y <= t + h)
      add({ id, kind: tool, points, color, quote: tool === 'definition' && hit ? hit[0] : '', body: '' })
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    const stroke = { id, kind: tool, color, points: tool === 'pen' ? points : points.concat(points) }
    active.current = { id: e.pointerId, stroke }
    preview(stroke)
  }
  const move = (e: PointerEvent<SVGSVGElement>, done = false) => {
    const gesture = active.current
    if (!gesture || gesture.id !== e.pointerId) return
    const { stroke } = gesture
    const p = stroke.points
    const [x, y] = point(e)
    if (stroke.kind === 'pen') {
      if (Math.hypot(x - p.at(-2)!, y - p.at(-1)!) >= 12) {
        // Downsample exceptionally long continuous lines rather than truncating them.
        if (p.length >= 8192) stroke.points = p.filter((_, i) => i % 4 < 2)
        stroke.points.push(x, y)
      }
    } else stroke.points = [p[0], p[1], x, y]
    if (!done) preview({ ...stroke })
    else {
      active.current = null
      preview(undefined)
      if (
        stroke.kind === 'pen' ||
        (Math.abs(x - p[0]) > 15 && (stroke.kind === 'highlight' || Math.abs(y - p[1]) > 15))
      )
        add(stroke)
    }
  }
  const erasing = tool === 'erase'
  const pins = marks.filter((m): m is Pin => 'body' in m)
  return (
    <>
      <svg
        className="ppt-ink"
        viewBox="0 0 10000 10000"
        preserveAspectRatio="none"
        data-tool={tool}
        aria-hidden="true"
        onPointerDown={start}
        onPointerMove={(e) => move(e)}
        onPointerUp={(e) => move(e, true)}
        onLostPointerCapture={() => {
          active.current = null
          preview(undefined)
        }}
      >
        {marks.map((m) =>
          'body' in m ? (
            m.region && (
              <rect
                key={m.id}
                className="pin-area"
                data-kind={m.kind}
                x={m.region[0]}
                y={m.region[1]}
                width={m.region[2] - m.region[0]}
                height={m.region[3] - m.region[1]}
              />
            )
          ) : (
            <Shape key={m.id} stroke={m} erase={erasing ? () => remove(m.id) : undefined} />
          ),
        )}
        {draft && <Shape stroke={draft} />}
      </svg>
      {tool === 'pointer' &&
        pins.map((pin, i) => {
          if (!pin.region || pin.kind !== 'definition') return null
          const [l, t, r, b] = pin.region
          return (
            <button
              type="button"
              className="ppt-definition-area"
              data-source-text={pin.textOnly ? pin.quote : undefined}
              key={pin.id}
              style={{
                left: l / 100 + '%',
                top: t / 100 + '%',
                width: (r - l) / 100 + '%',
                height: (b - t) / 100 + '%',
              }}
              aria-label={'查看选区释义 ' + (i + 1)}
              onClick={(e) => edit(pin, e.currentTarget)}
            />
          )
        })}
      {(tool === 'pointer' || erasing) &&
        pins.map((pin, i) => (
          <button
            key={pin.id}
            className="ppt-pin"
            data-kind={pin.kind}
            title={pin.quote || pin.body.slice(0, 100)}
            style={{ left: pin.points[0] / 100 + '%', top: pin.points[1] / 100 + '%' }}
            aria-label={(erasing ? '删除' : '查看') + inkLabels[pin.kind] + ' ' + (i + 1)}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => (erasing ? remove(pin.id) : edit(pin, e.currentTarget))}
          >
            {i + 1}
          </button>
        ))}
    </>
  )
}

function Shape({ stroke: { kind, color, points }, erase }: { stroke: Stroke; erase?: () => void }) {
  const [x, y, x2, y2] = points
  const pen = palette[color]
  const high = kind === 'highlight'
  // Treat a straight sweep as a marker stroke, a diagonal one as a filled area.
  const line = high && Math.abs(y - y2) < 180
  return (
    <g data-ink={kind} onClick={erase}>
      {kind === 'pen' ? (
        <polyline
          points={points.length === 2 ? [x, y, x + 1, y].join(' ') : points.join(' ')}
          fill="none"
          stroke={pen}
          strokeWidth="38"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <rect
          x={Math.min(x, x2)}
          y={line ? Math.max(0, Math.min(9700, y - 150)) : Math.min(y, y2)}
          width={Math.abs(x - x2)}
          height={line ? 300 : Math.abs(y - y2)}
          fill={high ? pen : 'none'}
          fillOpacity={high && color === 3 ? 0.44 : 0.25}
          stroke={high ? 'none' : pen}
          strokeWidth="36"
        />
      )}
    </g>
  )
}
