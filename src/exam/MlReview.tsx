import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ListChecks, ArrowUpRight } from 'lucide-react'
import { Modal } from '../common'
import { currentLesson, lessonPlace, pptPlace, useRoom, type Deck, type Place } from '../model'
import { levels, reviewCode, type Priority, type Span } from './priorities'
import { mlFocus, mlReview } from './mlPriorities'

const advice: Record<Priority, string> = {
  核心: '先闭卷练这几类题：两卷都考过的知识点、高分题和解题所需的关键步骤。',
  重点: '能独立推导、手算或举例。包括单卷考点、做题前提和本科课程常练的算法。',
  了解: '能解释概念、认出适用条件，能跟着例子走一遍。',
  可跳过: '首轮可略读的过渡页、重复步骤和扩展推导，时间充足再补。',
}

export function MlReviewEntry() {
  const [open, show] = useState(false)
  return (
    <>
      <button className="exam-trigger ml-review-entry" onClick={() => show(true)} aria-haspopup="dialog">
        <ListChecks size={16} />
        复习清单
      </button>
      {open && createPortal(<ReviewList close={() => show(false)} />, document.body)}
    </>
  )
}

// Only offer a lesson when it actually covers the selected range. Prefer a
// worked step over a background citation, including in overlapping exercises.
function practice(deck: Deck, [a, b]: Span) {
  for (const [i, unit] of (deck.lessons ?? []).entries()) {
    const page = mlFocus[unit.id]
    if (a <= page && page <= b && unit.steps.some((s) => s.page === page))
      return { title: unit.title, place: lessonPlace(deck, i + 1, page) }
  }
  for (let page = a; page <= b; page++) {
    const index = currentLesson(deck, page)
    const unit = deck.lessons?.[index - 1]
    if (unit?.steps.some((s) => s.page === page))
      return { title: unit.title, place: lessonPlace(deck, index, page) }
  }
}

function ReviewList({ close }: { close: () => void }) {
  const { book, go, place } = useRoom()
  const [level, select] = useState<Priority>('核心')
  const chapters = Object.entries(mlReview).flatMap(([id, chapter]) => {
    const deck = book.decks.find((d) => d.id === id)
    return deck && reviewCode(book, id) ? [{ ...chapter, deck }] : []
  })
  const rows = chapters.flatMap((chapter) => chapter.spans)
  const count = (value: Priority) =>
    rows.reduce((sum, [start, end, rank]) => sum + (rank === value ? end - start + 1 : 0), 0)
  function visit(target: Place) {
    close()
    go(target)
  }
  return (
    <Modal className="ml-review" title="机器学习 · 复习清单" close={close}>
      <div className="ml-ranks" role="group" aria-label="按重要程度筛选全课">
        {levels.map((value) => (
          <button key={value} aria-pressed={value === level} onClick={() => select(value)}>
            {value}
            <small>{count(value)} 页</small>
          </button>
        ))}
      </div>
      <div className="ml-list-body" key={level}>
        <p>{advice[level]}</p>
        <details>
          <summary>分级依据与课件外的考点</summary>
          <p>
            「两卷」指人工智能实验班 2020 年 1 月和 7
            月的期末回忆卷。整讲标签用来安排复习顺序，具体看小节和原页。回忆卷有缺题，「可跳过」只指首轮可略读。
          </p>
          <p>
            <button
              onClick={() => visit({ ...place, ppt: undefined, note: undefined, summary: 'papers-ml-jan' })}
            >
              1 月卷
            </button>
            重点补练 LDA 类内、类间散度；决策树和 GBDT 可用改编判断题自测。
            <button
              onClick={() => visit({ ...place, ppt: undefined, note: undefined, summary: 'papers-ml-jul' })}
            >
              7 月卷
            </button>
            重点练画 Huber 损失图像，再简述 Bagging。通宵复习概率题年份未注明，不计入重复考点。
          </p>
          <p>
            另外参考
            <a
              href="https://leheavengame.com/article/64984fec3f3d9e364c1ed4f8/sdu-cs-期末考回忆版合集"
              target="_blank"
              rel="noopener noreferrer"
            >
              山大 2021 计科回忆
            </a>
            和
            <a href="https://znxy.cqust.edu.cn/info/1155/5718.htm" target="_blank" rel="noopener noreferrer">
              重庆科技大学教学大纲
            </a>
            ，补入 EM 单调性、K 均值和反向传播等训练。
          </p>
        </details>
        {chapters.map(({ deck, number, title, spans }) => {
          const selected = spans.filter((row) => row[2] === level)
          if (!selected.length) return null
          return (
            <section key={deck.id}>
              <h3>
                <span>{number}</span>
                {title}
              </h3>
              {selected.map((span) => {
                const [a, b, , cue] = span
                const lesson = practice(deck, span)
                return (
                  <div className="ml-task" key={a}>
                    <button onClick={() => visit(pptPlace(deck.id, a))} title={'查看原页 · ' + title}>
                      P{a}
                      {a !== b && '–' + b}
                    </button>
                    <span>{cue}</span>
                    {lesson && (
                      <button
                        onClick={() => visit(lesson.place)}
                        title={lesson.title}
                        aria-label={'打开精讲：' + lesson.title}
                      >
                        精讲 <ArrowUpRight size={14} />
                      </button>
                    )}
                  </div>
                )
              })}
            </section>
          )
        })}
      </div>
    </Modal>
  )
}
