import type { ReactNode } from 'react'
import { Check, Circle, CircleCheck, Lightbulb, RotateCcw, Target, X } from 'lucide-react'
import { useTeaching, placeKey, schedule, type Grade, type Place } from './model'
import { ExamLink } from './exam/ExamLink'
import { ReviewHint } from './exam/ReviewPriority'
import { Marked } from './common'
import { Prose, Inline } from './Prose'
import { LessonBody } from './Labs'

export function LessonSurface({ children, go }: { children?: ReactNode; go: (p: Place) => void }) {
  const { guide } = useTeaching()
  const primary = guide.kind === 'hero'
  const interactive = !['compare', 'trace', 'hero'].includes(guide.kind)
  return (
    <article className={'lesson kind-' + guide.kind} aria-label={'精讲：' + guide.title}>
      <div className="spread slide-kicker">
        <span>
          <i />
          <Inline text={guide.section} />
        </span>
        {children}
      </div>
      <h1>
        <Inline text={guide.title} />
      </h1>
      <ReviewHint />
      <p className="slide-summary">
        <Marked text={guide.summary} only={guide.terms} />
      </p>
      <LessonBody />
      <div className="takeaway">
        <Lightbulb size={18} />
        <p>
          {primary || interactive ? (
            <Marked text={guide.tip} only={guide.terms} />
          ) : (
            <Marked text={guide.tip} />
          )}
        </p>
      </div>
      <ExamLink go={go} />
    </article>
  )
}

export function Checkpoint({ children }: { children?: ReactNode }) {
  const { guide, state, save, place, notice } = useTeaching()
  const quiz = guide.quiz
  const id = placeKey(place),
    k = 'quiz:' + id
  const grade = state[k] as Grade | undefined
  const done = !!state['done:' + id]
  const toggle = () => {
    save({ ['done:' + id]: done ? null : Date.now() })
    notice(done ? '已取消学完标记' : '已记入学习进度')
  }
  const choose = (choice: number) => {
    const ok = choice === quiz!.answer,
      at = Date.now()
    const due = 'due:q:' + id
    save({
      [k]: { choice, ok, at },
      [due]: ok ? state[due] || schedule(undefined, 1) : schedule(undefined, 0),
      ...(ok ? { ['done:' + id]: at, ['wrong:' + id]: null } : { ['wrong:' + id]: at }),
    })
  }
  return (
    <div className="checkpoint">
      <div className="spread section-top">
        <h3>
          <span>
            <Target size={18} />
          </span>
          {quiz ? '随堂自测' : '课后回想'}
        </h3>
        <div className="row">
          {grade && (
            <button className="link-quiet" onClick={() => save({ [k]: null })}>
              <RotateCcw size={14} />
              再答一次
            </button>
          )}
          <button className={'link-quiet' + (done ? ' ok' : '')} aria-pressed={done} onClick={toggle}>
            {done ? <CircleCheck size={16} /> : <Circle size={16} />} {done ? '已学完' : '标记学完'}
          </button>
        </div>
      </div>
      {quiz ? (
        <>
          <p className="question">
            <Prose text={quiz.q} terms={false} />
          </p>
          <div className="quiz-choices">
            {quiz.options.map((option, i) => {
              const status = !grade
                ? ''
                : i === quiz.answer
                  ? ' correct'
                  : i === grade.choice
                    ? ' incorrect'
                    : ''
              return (
                <button className={'choice' + status} key={i} disabled={!!grade} onClick={() => choose(i)}>
                  <span>
                    {status === ' correct' ? (
                      <Check size={15} />
                    ) : status === ' incorrect' ? (
                      <X size={15} />
                    ) : (
                      String.fromCharCode(65 + i)
                    )}
                  </span>
                  <Prose text={option} terms={false} />
                </button>
              )
            })}
          </div>
          {grade && (
            <div role="status" className={'quiz-result' + (grade.ok ? ' pass' : '')}>
              <strong>{grade.ok ? '答对了。' : '已加入错题。'}</strong>
              <Prose text={quiz.why} />
            </div>
          )}
        </>
      ) : null}
      {children}
    </div>
  )
}
