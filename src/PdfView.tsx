import { useEffect, useId, useState } from 'react'
import { Languages, Maximize2, MoveHorizontal } from 'lucide-react'
import { useRoom } from './model'
import { mlCourseId } from './exam/paperIndex'
import type { TranslationPage } from './translatedPage'

// Coordinates belong to this edition only. Load one chapter on demand, including
// when the same course is opened from a local .lens file without a network.
type Chapter = TranslationPage[]
const chapters = import.meta.glob<Chapter>('./ml/*.json', { import: 'default' })

export function usePdfView() {
  const { deck, course, page, notice } = useRoom()
  const pdf = /\.pdf$/i.test(deck.filename)
  const load =
    pdf && course.id === mlCourseId && course.revision === 4
      ? chapters['./ml/' + deck.id + '.json']
      : undefined
  const [translated, translate] = useState(true)
  const [chapter, set] = useState<{ id: string; pages: Chapter }>()
  const [view, change] = useState({ wide: true, zoom: 1 })
  const id = deck.id
  const count = deck.count
  const ready = chapter?.id === id
  useEffect(() => {
    if (!load || ready || !translated) return
    let active = true
    load()
      .then((pages) => {
        if (pages.length !== count) throw Error()
        if (active) set({ id, pages })
      })
      .catch(() => {
        if (active) {
          translate(false)
          notice('暂时无法读取原地译文，已显示原文。点击「中文」可重试。')
        }
      })
    return () => {
      active = false
    }
  }, [id, count, load, ready, translated, notice])
  if (!pdf) return
  return {
    ...view,
    change,
    translation: load && translated && ready ? chapter.pages[page.n - 1] : undefined,
    language: load && (
      <button
        className="pdf-option language"
        title={translated ? '显示本页英文原文' : '在原页位置显示中文译文'}
        onClick={() => translate(!translated)}
      >
        <Languages size={15} />
        {translated ? '原文' : '中文'}
      </button>
    ),
  }
}

export type PdfView = NonNullable<ReturnType<typeof usePdfView>>

export function PdfFit({ view, fit }: { view: PdfView; fit: (wide: boolean) => void }) {
  return (
    <>
      {view.language}
      <button
        className="pdf-option"
        aria-label="适应宽度"
        title="适应宽度"
        aria-pressed={view.wide && view.zoom === 1}
        onClick={() => fit(true)}
      >
        <MoveHorizontal size={16} />
        <span>适应宽度</span>
      </button>
      <button
        className="pdf-option"
        aria-label="适应整页"
        title="适应整页"
        aria-pressed={!view.wide && view.zoom === 1}
        onClick={() => fit(false)}
      >
        <Maximize2 size={15} />
        <span>整页</span>
      </button>
    </>
  )
}

export function InPlaceTranslation({ lines }: { lines: TranslationPage }) {
  const gradient = useId()
  return (
    <svg
      className="ppt-translation"
      viewBox="0 0 10000 10000"
      preserveAspectRatio="none"
      lang="zh-CN"
      aria-label="原地翻译"
    >
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="1333">
          <stop stopColor="#cccced" />
          <stop offset="1" stopColor="#ffffff" />
        </linearGradient>
      </defs>
      {lines.map(([x, y, w, h, , , , , bg], i) => (
        <rect
          key={i}
          x={x}
          y={y}
          width={w}
          height={h}
          fill={bg === 'gradient' ? 'url(#' + gradient + ')' : bg}
        />
      ))}
      {lines.map(([, y, , h, left, width, text, color], i) => (
        <text
          key={i}
          x={left}
          y={y + h * 0.805}
          fill={color}
          fontSize={h * 0.84}
          textLength={width}
          lengthAdjust="spacingAndGlyphs"
        >
          {text}
        </text>
      ))}
    </svg>
  )
}
