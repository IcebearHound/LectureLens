import { DownloadLink } from '../src/lens/Download'
import { useContext } from 'react'
import { RoomContext } from '../src/model'
import { SourceLink } from '../src/lens/Media'
import { visit } from './visit'
import { pptPlace } from '../src/model'
import { Download, ExternalLink, Presentation } from 'lucide-react'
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
  const original = originals[chapter.code as keyof typeof originals]
  if (!original) return null
  const isPpt = original.file.endsWith('.pptx')
  const pdf = originalPdf(chapter.code)
  const range = guide.start === guide.end ? guide.start : `${guide.start}–${guide.end}`
  const slides = (
    <button
      className="link-btn"
      onClick={() =>
        visit(room, { stage: 'study', place: pptPlace('compiler-' + chapter.code, guide.anchor) })
      }
    >
      <Presentation size={15} />
      PPT 模式
    </button>
  )
  if (room)
    return (
      <nav className="web-originals" aria-label="本讲原课件">
        {slides}
        <button
          className="link-quiet"
          onClick={() => room.go({ deck: room.deck.id, mode: 'page', n: guide.anchor })}
        >
          <ExternalLink size={15} />
          原稿对照 <span>第 {range} 页</span>
        </button>
        <SourceLink className="link-quiet" deck={room.deck} aria-label={isPpt ? '原始 PPTX' : '原始 PDF'}>
          <Download size={15} />
          {isPpt ? '原始 PPTX' : '原始 PDF'}
        </SourceLink>
      </nav>
    )

  return (
    <nav className="web-originals" aria-label="本讲原课件">
      {slides}
      <a className="link-quiet" href={`${pdf}#page=${guide.anchor}`} target="_blank" rel="noopener">
        <ExternalLink size={15} aria-hidden="true" />
        原稿对照 <span>第 {range} 页</span>
      </a>
      <DownloadLink
        className="link-quiet"
        href={sourceBase + encodeURIComponent(original.file)}
        download={original.file}
        title={original.file}
      >
        <Download size={15} aria-hidden="true" />
        {isPpt ? '原始 PPTX' : '原始 PDF'}
      </DownloadLink>
    </nav>
  )
}
