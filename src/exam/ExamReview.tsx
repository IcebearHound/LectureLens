import { ArrowUpRight, BookOpen, Target } from 'lucide-react'
import { originalPdf } from '../../site/OriginalLinks'
import { lessonPlace, pptPlace, useTeaching, type Place } from '../model'
import { CheckList } from './CheckList'
import { ChapterOne, references } from './ChapterOne'
import { useExam } from './ExamLink'
import { chapterFocus, chapterOne, goalInRange, goals } from './topics'
import type { Anchor } from './goals'

type Go = (place: Place) => void

function Sources({ anchors, sheet }: { anchors: Anchor[]; sheet?: number }) {
  const { room, code } = useExam()
  const refs = sheet ? [{ code: 'exam', page: sheet }, ...anchors] : anchors
  return (
    <div className="exam-sources">
      <BookOpen size={15} />
      对照课件
      {refs.map((r) => {
        const key = r.code + ':' + r.page
        const label =
          (r.code === 'exam' ? '题型 ' : r.code !== code ? '第 ' + Number(r.code) + ' 章 ' : '') +
          'P' +
          r.page
        return room ? (
          <button key={key} onClick={() => room.go(pptPlace('compiler-' + r.code, r.page))}>
            {label}
          </button>
        ) : (
          <a key={key} href={originalPdf(r.code) + '#page=' + r.page} target="_blank" rel="noopener">
            {label}
            <ArrowUpRight size={12} />
          </a>
        )
      })}
    </div>
  )
}

function Goals({ code, n, go }: { code: string; n: number; go: Go }) {
  const { guide } = useTeaching()
  const all = code === 'exam'
  const list = goals.filter((g) => all || g.anchors.some((s) => s.code === code))
  const first = all ? list.find((g) => g.sheet === n) : goalInRange(code, guide.start, guide.end)
  const ordered = first ? [first, ...list.filter((g) => g !== first)] : list
  return (
    <>
      <h1>
        {all ? '综合复习' : '第 ' + Number(code) + ' 章'} · {list.length} 项题型训练
      </h1>
      <p>按题型说明整理。先独立作答，再对照推导、易错点和对应课件。示例用来练方法，实际题目可能换条件。</p>
      {ordered.map(({ title, sheet, goal, question, steps, mistake, anchors, guide: target }, i) => (
        <details className="exam-goal" key={title} open={!i}>
          <summary>{title}</summary>
          <p>
            <b>做到这一步：</b>
            {goal}
          </p>
          <div className="exam-prompt">{question}</div>
          <ol>
            {steps.map((s, j) => (
              <li key={j}>{s}</li>
            ))}
          </ol>
          <p className="exam-pitfall">
            <b>易错</b> {mistake}
          </p>
          {target && (
            <button
              className="link-btn"
              onClick={() => go({ deck: 'compiler-01', mode: 'guide', n: target, summary: 'exam' })}
            >
              进入第一章推演 <ArrowUpRight size={14} />
            </button>
          )}
          <Sources anchors={anchors} sheet={sheet} />
        </details>
      ))}
    </>
  )
}

export function ExamReview({ place, go }: { place: Place; go: Go }) {
  const { room, code, compiler, lessons } = useExam()
  const n = place.mode === 'guide' ? place.n : chapterFocus(room?.page.n || 1) || 1
  const jump = (i: number) => go({ deck: place.deck, mode: 'guide', n: i, summary: 'exam' })
  const current =
    lessons.find((a) => a.id === place.article) ||
    lessons.find((a) => a.checks?.some((c) => a.steps[c.step - 1].page === room?.page.n))
  const ordered = current ? [current, ...lessons.filter((a) => a !== current)] : lessons
  return (
    <article className="exam-sheet">
      <div className="exam-line exam-head">
        <span>
          <Target size={16} />
          {code === '01' && '第一章 · '}考点精讲
        </span>
        {code === '01' && (
          <select value={n} onChange={(e) => jump(Number(e.target.value))} aria-label="切换第一章考点">
            {chapterOne.map(({ label }, i) => (
              <option key={i} value={i + 1}>
                {i + 1}. {label}
              </option>
            ))}
          </select>
        )}
      </div>
      {code === '01' ? (
        <>
          <ChapterOne n={n} jump={jump} />
          <Sources
            anchors={references[n - 1].map((page) => ({ code, page }))}
            sheet={[1, 6, 8].includes(n) ? 1 : undefined}
          />
        </>
      ) : compiler ? (
        <Goals code={code} n={place.mode === 'guide' ? n : room?.page.n || 1} go={go} />
      ) : (
        <h1>{room?.deck.title}</h1>
      )}
      {compiler && code !== 'exam' && (
        <button
          className="link-btn exam-all"
          onClick={() => go({ deck: 'compiler-exam', mode: 'guide', n: 1, summary: 'exam' })}
        >
          综合复习 · 全部 {goals.length} 项训练 <ArrowUpRight size={15} />
        </button>
      )}
      {room && ordered.length > 0 && (
        <section className="exam-generated">
          <h2>精讲自查 · {ordered.reduce((sum, a) => sum + a.checks!.length, 0)} 题</h2>
          {ordered.map((a, i) => (
            <CheckList
              key={a.id}
              unit={a}
              current={place.article === a.id ? place.step || 1 : undefined}
              expanded={!i}
              jump={(at) =>
                room.go({ ...lessonPlace(room.deck, room.deck.lessons!.indexOf(a) + 1), step: at + 1 })
              }
            />
          ))}
        </section>
      )}
      {!compiler && !ordered.length && (
        <p>本章还没有精讲自查题。可回到正文查看例题，或在精讲工坊选择需要补讲的页面。</p>
      )}
    </article>
  )
}
