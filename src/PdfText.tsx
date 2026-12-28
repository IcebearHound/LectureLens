import { Fragment, useState, useEffect, useMemo, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2 } from 'lucide-react'
import { PageImage } from './lens/Media'
import { Modal } from './common'
import { api, imgUrl, readingText, type Page, type MathBox, type MathRun } from './model'
import { formulaRegions, plainFormulas, type FormulaRegion, type GlyphLine } from './formulaDetection'
import { FormulaNotes, OriginalFormula } from './ReadingLookup'
import { Prose } from './Prose'
import { regions, inlineClips, visualLines } from './pdfRanges'
import './pdf-text.css'

type Source = { did: string; page: Page }
export function Clip({
  did,
  page,
  box,
  label,
  inline = false,
}: Source & { box: MathBox; label: string; inline?: boolean }) {
  const [zoom, open] = useState(false)
  const [failed, fail] = useState(false)
  const [x, y, r, b, em] = box,
    w = r - x,
    h = b - y
  const ratio = (w * page.ratio) / h
  const name = '第 ' + page.n + ' 页公式'
  function image(large: boolean) {
    return (
      <span
        className="formula-window"
        style={{
          width: large ? '100%' : Math.min(em * (inline ? 1 : 1.13), 65) + 'em',
          aspectRatio: String(ratio),
        }}
      >
        <PageImage
          alt={name}
          src={imgUrl(did, page.n)}
          loading={large ? 'eager' : 'lazy'}
          onError={() => fail(true)}
          style={{
            left: (-x * 100) / w + '%',
            top: (-y * 100) / h + '%',
            width: 1_000_000 / w + '%',
            height: 1_000_000 / h + '%',
          }}
        />
      </span>
    )
  }
  if (failed) return <span title="公式原图不可用，保留提取的字符">{label}</span>
  return (
    <>
      <button
        className={'pdf-clip ' + (inline ? 'inline-clip' : 'block-clip')}
        type="button"
        onClick={() => open(true)}
        aria-label={'放大' + name}
        title="放大公式 · 查看释义与提取文字"
      >
        {image(false)}
        {!inline && <Maximize2 size={13} />}
      </button>
      {zoom &&
        createPortal(
          <Modal title={name + ' · 原图'} className="formula-zoom" close={() => open(false)}>
            <div className="formula-zoom-body">
              <div className="formula-pan" tabIndex={0}>
                <div
                  style={{
                    width: 'min(100%, ' + Math.max(225, em * 35) + 'px)',
                    minWidth: Math.max(150, em * 22) + 'px',
                  }}
                >
                  {image(true)}
                </div>
              </div>
              <h3>公式释义</h3>
              <FormulaNotes source={label} context={readingText(page)} extracted close={() => open(false)} />
              <details>
                <summary>查看提取的字符（位置与符号可能失真）</summary>
                <pre>{label}</pre>
              </details>
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}

export function TextWithMath({
  did,
  page,
  text,
  runs,
  terms = true,
  choose,
  only,
  firstLine,
}: Source & {
  text: string
  runs?: MathRun[]
  terms?: boolean
  choose?: (term: string) => void
  only?: string[]
  firstLine?: number
}) {
  const parts: ReactNode[] = []
  let cursor = 0
  const prose = (value: string) => (
    <Prose
      text={firstLine === undefined ? value : value.replace(/([a-z]{3,})-\n([a-z])/g, '$1$2')}
      terms={terms}
      choose={choose}
      only={only}
    />
  )
  for (const { from, to, box } of inlineClips(text, runs, firstLine)) {
    parts.push(
      <Fragment key={from}>
        {prose(text.slice(cursor, from))}
        <Clip did={did} page={page} inline box={box} label={text.slice(from, to)} />
      </Fragment>,
    )
    cursor = to
  }
  return (
    <>
      {parts}
      {prose(text.slice(cursor))}
    </>
  )
}

function pageLines(page: Page) {
  return visualLines(
    (page.ligatures || []).reduce((text, [from, to]) => text.replaceAll(from, () => to), page.text),
    page.mathJoins,
  )
}

// Only use verified positions on the original page, never on an animation frame.
export function FormulaHits({ page, did }: Source) {
  const positioned = useMemo(() => {
    const lines = pageLines(page)
    const text = lines.join('\n')
    const hits: { box: MathBox; source: string }[] = []
    for (const { parts, box } of regions(lines, page.mathBlocks))
      if (box && parts.join('').trim()) hits.push({ box, source: parts.join(' ') })
    for (const { from, to, box } of inlineClips(text, page.mathRuns, 0))
      hits.push({ box, source: text.slice(from, to) })
    return hits
  }, [page])
  const [found, setFound] = useState<{ page: Page; hits: FormulaRegion[] }>()
  useEffect(() => {
    if (!page.formulas?.length && !plainFormulas(page.text).length) return
    let active = true
    api<GlyphLine[]>('files/' + did + '/' + page.n + '.lines.json')
      .then((lines) => {
        if (!active) return
        const hits = formulaRegions(lines, page.formulas).filter(
          ({ box: [x, y, r, b] }) =>
            !positioned.some(
              ({ box }) =>
                box[0] <= (x + r) / 2 &&
                box[2] >= (x + r) / 2 &&
                box[1] <= (y + b) / 2 &&
                box[3] >= (y + b) / 2,
            ),
        )
        setFound({ page, hits })
      })
      .catch(() => {
        // Older backends still provide positioned PDF runs and the formula list.
        if (active) setFound(undefined)
      })
    return () => {
      active = false
    }
  }, [page, did, positioned])
  const context = [...(page.formulas || []), page.text].join('\n')
  return (
    <>
      {[...positioned, ...(found?.page === page ? found.hits : [])].map(({ source, box }, i) => (
        <OriginalFormula key={page.n + ':' + i} box={box} source={source} context={context} />
      ))}
    </>
  )
}

// A raw-text switch keeps every original glyph, page number and footer available
// for copying. The positioned presentation never alters source/search offsets.
export function ExtractedText({
  did,
  page,
  choose,
  only,
  skip = 0,
}: Source & {
  choose?: (term: string) => void
  only?: string[]
  skip?: number
}) {
  const [raw, toggle] = useState(false)
  const body = readingText(page)
  if (
    !(page.mathBlocks?.length || page.mathRuns?.length || page.ligatures?.length || page.mathJoins?.length) ||
    body !== page.text
  )
    return (
      <p>
        <Prose text={body.slice(skip)} choose={choose} only={only} />
      </p>
    )
  const lines = pageLines(page)
  if (skip) lines[0] = ''
  let row = 0
  return (
    <div className="pdf-transcript">
      <button className="link-quiet raw-switch" type="button" onClick={() => toggle(!raw)} aria-pressed={raw}>
        {raw ? '按原图排版' : '查看纯文本'}
      </button>
      {raw ? (
        <pre>{page.text}</pre>
      ) : (
        regions(lines, page.mathBlocks).map(({ parts, box }, i) => {
          const first = row
          row += parts.length
          const text = parts.join('\n')
          if (box === null || !text.trim()) return null
          if (box) return <Clip key={i} did={did} page={page} label={text} box={box} />
          return (
            <p key={i}>
              <TextWithMath
                did={did}
                page={page}
                text={text}
                runs={page.mathRuns}
                firstLine={first}
                choose={choose}
                only={only}
              />
            </p>
          )
        })
      )}
    </div>
  )
}
