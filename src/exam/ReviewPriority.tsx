import { useContext } from 'react'
import { ArrowRight, ChevronDown } from 'lucide-react'
import { visit } from '../../site/visit'
import { RoomContext, useTeaching, type Page } from '../model'
import { mlReview } from './mlPriorities'
import { MlReviewEntry } from './MlReview'
import {
  exerciseTarget,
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
    <strong className="review-tag" data-priority={span[2]} title={'期末复习建议 · ' + span[3]}>
      {span[2]}
    </strong>
  )
}

export function ChapterTag({ chapter }: { chapter: (typeof mlReview)[string] }) {
  return (
    <strong className="review-tag" data-priority={chapter.level} title={chapter.title + ' · 整讲复习建议'}>
      {chapter.level}
    </strong>
  )
}

export function LessonTag({ code, lesson }: { code: string; lesson: Lesson }) {
  if (code && lesson.section?.includes('（不讲）')) return <b className="review-tag">不讲</b>
  return <ReviewTag span={mainPriority(lessonPriorities(code, lesson), lesson)} />
}

export function ExerciseLink({ code, inline = false }: { code: '07' | '08'; inline?: boolean }) {
  const room = useContext(RoomContext)
  const target = exerciseTarget(code, room?.book)
  const title = code === '07' ? '作业 6' : '作业 11-1'
  if (!target) return inline ? title : null
  return (
    <button
      className="review-exercise"
      onClick={() => visit(room, { stage: 'study', place: { ...target, mode: 'page' } })}
    >
      {title}
      {!inline && (
        <>
          {' '}
          原题 <ArrowRight size={14} />
        </>
      )}
    </button>
  )
}

export function ReviewHint({ page, lesson }: { page?: Page; lesson?: Lesson }) {
  const room = useContext(RoomContext)
  const { place, guide } = useTeaching()
  const code = reviewCode(room?.book, place.deck)
  const unit: Lesson = lesson ?? guide
  const spans = page ? [] : lessonPriorities(code, unit)
  const primary = page ? pagePriority(code, page) : mainPriority(spans, unit)
  if (!primary) return null

  const line = (span: Span) => {
    const [a, b, , cue] = span
    const from = Math.max(a, unit.start)
    const to = Math.min(b, unit.end)
    const cited = unit.pages?.filter((n) => a <= n && n <= b)
    const range =
      cited?.length && cited.length < to - from + 1 ? cited.join('、') : from + (from < to ? '–' + to : '')
    return (
      <div className="review-line" key={a}>
        <ReviewTag span={span} />
        <span>
          <strong>{page ? '复习建议' : 'P' + range} · </strong>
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
      {(code === '07' || code === '08') && <ExerciseLink code={code} />}
      {place.ppt && mlReview[code] && <MlReviewEntry />}
    </aside>
  )
}
