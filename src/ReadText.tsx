import { useState, type ReactNode } from 'react'
import { FileCode2, Minus, Plus, ScanText, TextCursorInput } from 'lucide-react'
import { Marked, PlainTerms } from './Prose'
import { readingText, useRoom } from './model'
import { ExtractedText } from './PdfText'
import { preferences } from './preferences'

// Render plain React text nodes only. No HTML, imports, evaluation or language server.
const tokens =
  /(\/\/.*|#\s.*|\/\*.*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:class|struct|enum|if|else|for|while|do|return|break|case|switch|continue|default|try|catch|throw|namespace|void|int|float|double|bool|char|unsigned|long|const|public|private|static|auto|using|true|false|nullptr|typedef|def|from|in|import|let|var|function|fn|match|async|await)\b)/g
function SourceLine({ value }: { value: string }) {
  const { page } = useRoom()
  const nodes: ReactNode[] = []
  let end = 0
  for (const m of value.matchAll(tokens)) {
    const token = m[0],
      start = m.index!
    if (start > end) nodes.push(<PlainTerms key={end} text={value.slice(end, start)} only={page.terms} />)
    const kind = /^(?:\/|#)/.test(token) ? 'comment' : /^["']/.test(token) ? 'str' : 'key'
    nodes.push(
      <span key={start} className={'syntax-' + kind}>
        {kind === 'comment' ? <PlainTerms text={token} only={page.terms} /> : token}
      </span>,
    )
    end = start + token.length
  }
  if (end < value.length) nodes.push(<PlainTerms key={end} text={value.slice(end)} only={page.terms} />)
  return <>{nodes}</>
}

export function ReadText() {
  const { page, deck } = useRoom()
  const source = page.source
  const code = source?.code
  const heading =
    !source && deck.kind === 'textbook' ? deck.toc.find((t) => t.n === page.n)?.title : undefined
  const body = source?.text || readingText(page)
  const start = heading && body.startsWith(heading + '\n') ? heading.length + 1 : 0
  const [offset, scale] = useState(() => Number(preferences.get('ll:text-size')) || 0)
  const alter = (step: number) => {
    preferences.set('ll:text-size', String(offset + step))
    scale(offset + step)
  }
  return (
    <section className={'read-text' + (code ? ' source-preview' : '')}>
      <div className="text-tools">
        {code ? <FileCode2 size={17} /> : page.ocr ? <ScanText size={17} /> : <TextCursorInput size={17} />}
        <span>
          {source?.name ||
            (page.ocr
              ? '含图片识字，请对照原页'
              : page.mathBlocks?.some((r) => r[2])
                ? '文字阅读 · 点公式放大并查看释义'
                : '文字阅读 · 图表与公式请看原页')}
        </span>
        <button className="icon-btn" onClick={() => alter(-1)} disabled={offset <= -2} aria-label="缩小字号">
          <Minus size={15} />
        </button>
        <small>字号</small>
        <button className="icon-btn" onClick={() => alter(1)} disabled={offset >= 6} aria-label="放大字号">
          <Plus size={15} />
        </button>
      </div>
      <div className="text-body" style={{ fontSize: (code ? 14 : 17) + offset }}>
        {code && source ? (
          source.text.split('\n').map((s, i) => (
            <div key={i} className="source-line">
              <span aria-hidden>{source.start + i}</span>
              <code>
                <SourceLine value={s} />
              </code>
            </div>
          ))
        ) : (
          <>
            {heading && (start > 0 || !body.includes(heading)) && (
              <h2>
                <Marked text={heading} only={page.terms} />
              </h2>
            )}
            {source ? (
              <p>
                <Marked text={body.slice(start)} only={page.terms} />
              </p>
            ) : (
              <ExtractedText did={deck.id} page={page} skip={start} only={page.terms} />
            )}
            {!source && page.ocr && (
              <p>
                <Marked text={page.ocr} only={page.terms} />
              </p>
            )}
          </>
        )}
      </div>
    </section>
  )
}
