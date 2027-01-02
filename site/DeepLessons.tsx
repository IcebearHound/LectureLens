import { useContext, useEffect, useState } from 'react'
import { ChevronRight, CheckCircle2 } from 'lucide-react'
import { Modal, Spinner } from '../src/common'
import { LessonTag } from '../src/exam/ReviewPriority'
import { reviewCode } from '../src/exam/priorities'
import { Inline } from '../src/Prose'
import { RoomContext, lessonPlace, placeKey, type Book } from '../src/model'
import { withOutlineTitles } from '../src/outlineTitles'
import published from './published-courses.json'
import { publicBase, visit } from './visit'
import { chapterLabel, type Item } from './catalog'

// The standalone homepage needs no package until the learner opens this list.
async function loadBook() {
  const { openPublished } = await import('../src/lens/archive')
  const item = published.courses.find((c) => c.slug === 'compiler')!
  const pack = await openPublished(publicBase + 'courses/' + published.release + '/compiler', item.size)
  if (pack.summary.createdAt !== item.createdAt || pack.summary.personal) throw Error()
  const source = await pack.connect()
  return withOutlineTitles((await source.request('course/compiler')) as Book)
}

export default function DeepLessons({ current, close }: { current: Item; close: () => void }) {
  const room = useContext(RoomContext)
  const [book, show] = useState(room?.book)
  const [failed, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const [code, choose] = useState(current.chapter.code)
  useEffect(() => {
    if (book) return
    let cancelled = false
    loadBook().then(
      (b) => {
        if (!cancelled) show(b)
      },
      () => {
        if (!cancelled) fail(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [attempt, book])
  const { guide, chapter } = current
  const count = book?.decks.reduce((total, d) => total + (d.lessons?.length || 0), 0)
  const deck = book?.decks.find((d) => d.code === code)
  const review = deck && reviewCode(book, deck.id)
  const last = room?.state.lastDeep
  const resume =
    last?.mode === 'lesson' &&
    book?.decks.find((d) => d.id === last.deck)?.lessons?.find((l) => l.id === last.article)
  const rows = (deck?.lessons || []).map((lesson, i) => ({
    lesson,
    place: lessonPlace(deck!, i + 1),
    related: code === chapter.code && lesson.pages.some((n) => n >= guide.start && n <= guide.end),
  }))
  return (
    <Modal
      title="深入讲"
      subtitle={count ? '全课 ' + count + ' 篇 · 按原课件页码关联' : '编译原理'}
      close={close}
      className="web-deep-dialog"
    >
      {!book ? (
        <div className="modal-content">
          {failed ? (
            <p role="alert">
              深入讲目录暂时无法读取。{' '}
              <button
                className="link-btn"
                onClick={() => {
                  fail(false)
                  retry(attempt + 1)
                }}
              >
                重试
              </button>
            </p>
          ) : (
            <Spinner>正在读取深入讲目录…</Spinner>
          )}
        </div>
      ) : (
        <>
          <label className="web-deep-select">
            选择章节
            <select value={code} onChange={(e) => choose(e.target.value)}>
              {book.decks
                .filter((d) => d.lessons?.length && d.code)
                .map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.code === 'exam' ? '综合复习' : chapterLabel(d) + ' · ' + d.title}（{d.lessons!.length}
                    ）
                  </option>
                ))}
            </select>
          </label>
          <div className="modal-content" key={code}>
            {last && resume && (
              <button
                className="link-btn web-resume"
                onClick={() => visit(room, { stage: 'study', place: last })}
              >
                继续学习：
                <Inline text={resume.title} />
                {last.step ? ' · 第 ' + last.step + ' 步' : ''}
              </button>
            )}
            {[true, false].map((related) => {
              const list = rows.filter((row) => row.related === related)
              if (!list.length) return null
              return (
                <section key={String(related)}>
                  <h3>
                    {related ? '本讲相关' : rows.some((r) => r.related) ? '本章其他深入讲' : '本章深入讲'}
                  </h3>
                  {list.map(({ lesson, place }) => (
                    <button key={lesson.id} onClick={() => visit(room, { stage: 'study', place })}>
                      <span>
                        <Inline text={lesson.title} />
                      </span>
                      {(review === '07' || review === '08') && <LessonTag code={review} lesson={lesson} />}
                      {!!room?.state['done:' + placeKey(place)] && <CheckCircle2 size={15} className="ok" />}
                      <small>
                        第 {lesson.start}
                        {lesson.end !== lesson.start && '–' + lesson.end} 页
                      </small>
                      <ChevronRight size={16} />
                    </button>
                  ))}
                </section>
              )
            })}
          </div>
        </>
      )}
    </Modal>
  )
}
