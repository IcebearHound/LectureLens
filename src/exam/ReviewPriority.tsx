import { useContext } from 'react'
import { ChevronDown } from 'lucide-react'
import { RoomContext, useTeaching, type Page } from '../model'
import {
  lessonPriorities,
  mainPriority,
  pagePriority,
  reviewCode,
  type Lesson,
  type Span,
} from './priorities'
import './priorities.css'

export function ReviewTag({ span }: { span?: Span }) {
  if (!span) return null
  return (
    <b className="review-tag" data-priority={span[2]} title={'期末复习建议 · ' + span[3]}>
      {span[2]}
    </b>
  )
}

export function LessonTag({ code, lesson }: { code: string; lesson: Lesson }) {
  if (code && lesson.section?.includes('（不讲）')) return <b className="review-tag">不讲</b>
  return <ReviewTag span={mainPriority(lessonPriorities(code, lesson), lesson)} />
}

export function ReviewHint({ page, lesson }: { page?: Page; lesson?: Lesson }) {
  const room = useContext(RoomContext)
  const { place, guide } = useTeaching()
  const code = reviewCode(room?.book, place.deck.replace(/^compiler-/, ''))
  const unit = lesson ?? guide
  const spans = page ? [] : lessonPriorities(code, unit)
  const primary = page ? pagePriority(code, page) : mainPriority(spans, unit)
  if (!primary) return null

  const line = (span: Span) => {
    const [a, b, , cue] = span
    const from = Math.max(a, unit.start)
    const to = Math.min(b, unit.end)
    return (
      <div className="review-line" key={a}>
        <ReviewTag span={span} />
        <span>
          <strong>{page ? '复习建议' : 'P' + from + (from < to ? '–' + to : '')} · </strong>
          {cue}
        </span>
      </div>
    )
  }
  return (
    <aside className="review-hint" aria-label="期末复习建议">
      {spans.length > 1 ? (
        <details key={code + ':' + unit.start + ':' + unit.end}>
          <summary>
            {line(primary)}
            <span>
              另 {spans.length - 1} 段 <ChevronDown size={14} />
            </span>
          </summary>
          {spans.filter((s) => s !== primary).map(line)}
        </details>
      ) : (
        line(primary)
      )}
    </aside>
  )
}
