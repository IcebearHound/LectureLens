import { DownloadLink } from '../src/lens/Download'
import { useContext, useId, useRef } from 'react'
import { RoomContext } from '../src/model'
import { SourceLink } from '../src/lens/Media'
import { visit } from './visit'
import { pptPlace } from '../src/model'
import { ChevronDown, Download, ExternalLink, FileText, Presentation } from 'lucide-react'
import { hosted } from '../src/service'
import type { Item } from './catalog'
import originals from './compiler-originals.json'

const sourceBase =
  (hosted ? import.meta.env.BASE_URL : 'https://icebearhound.github.io/LectureLens/') + 'compiler-originals/'

export function ExamAttachment() {
  const room = useContext(RoomContext)
  const deck = room?.book.decks.find((d) => d.id === 'compiler-exam')
  const file = originals.exam.file
  const label = (
    <>
      <Download size={15} />
      {file}
    </>
  )
  return deck ? (
    <SourceLink deck={deck} className="link-btn">
      {label}
    </SourceLink>
  ) : (
    <DownloadLink className="link-btn" href={sourceBase + encodeURIComponent(file)} download={file}>
      {label}
    </DownloadLink>
  )
}

export function originalPdf(code: string) {
  const original = originals[code as keyof typeof originals]
  return sourceBase + encodeURIComponent(original.file.replace(/\.pptx$/, '.pdf'))
}

export function OriginalLinks({ current: { chapter, guide } }: { current: Item }) {
  const room = useContext(RoomContext)
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const original = originals[chapter.code as keyof typeof originals]
  if (!original) return null
  const label = original.file.endsWith('.pptx') ? '原始 PPTX' : '原始 PDF'
  const range = guide.start === guide.end ? guide.start : `${guide.start}–${guide.end}`
  const reference = (
    <>
      {room ? <FileText size={17} /> : <ExternalLink size={17} />}
      原稿对照 <small>第 {range} 页</small>
    </>
  )
  const download = (
    <>
      <Download size={17} />
      下载{label}
    </>
  )
  return (
    <div
      className="courseware"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          e.currentTarget.querySelector('nav')?.hidePopover()
      }}
    >
      <button ref={trigger} className="courseware-toggle" popoverTarget={id} aria-controls={id}>
        <Presentation size={17} />
        课件
        <ChevronDown size={14} />
      </button>
      <nav
        id={id}
        popover="auto"
        className="web-originals"
        aria-label="本讲原课件"
        onBeforeToggle={(e) => {
          if (e.newState !== 'open') return
          // Fallback for browsers with popovers but without CSS anchor positioning.
          const anchor = trigger.current!.getBoundingClientRect()
          e.currentTarget.style.setProperty('--bottom', anchor.bottom + 'px')
          e.currentTarget.style.setProperty('--right', anchor.right + 'px')
        }}
        onToggle={(e) => {
          if (e.newState === 'open') e.currentTarget.querySelector('button')?.focus()
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:enabled, a'))
          const i = items.indexOf(document.activeElement as HTMLElement)
          items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
        }}
      >
        <button
          onClick={() =>
            visit(room, { stage: 'study', place: pptPlace('compiler-' + chapter.code, guide.anchor) })
          }
        >
          <Presentation size={17} />
          PPT 模式
        </button>
        {room ? (
          <button onClick={() => room.go({ deck: room.deck.id, mode: 'page', n: guide.anchor })}>
            {reference}
          </button>
        ) : (
          <a
            href={`${originalPdf(chapter.code)}#page=${guide.anchor}`}
            target="_blank"
            rel="noopener"
            onClick={(e) => e.currentTarget.closest('nav')?.hidePopover()}
          >
            {reference}
          </a>
        )}
        {room ? (
          <SourceLink deck={room.deck} aria-label={label}>
            {download}
          </SourceLink>
        ) : (
          <DownloadLink
            href={sourceBase + encodeURIComponent(original.file)}
            download={original.file}
            title={original.file}
            aria-label={label}
          >
            {download}
          </DownloadLink>
        )}
      </nav>
    </div>
  )
}
