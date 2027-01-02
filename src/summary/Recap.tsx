import { useTermClick } from '../ReadingLookup'
import { useMemo } from 'react'
import PastPapers from '../exam/PastPapers'
import { isPaper, mlEdition, mlPapers } from '../exam/paperIndex'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCheck,
  ChevronRight,
  Files,
  Layers3,
  ListTree,
  Target,
} from 'lucide-react'
import { pad, useTeaching, useRoom, type Guide, type Place, type SummaryLevel } from '../model'
import { Inline, Prose } from '../Prose'
import {
  chapterTitle,
  highlights,
  linkGuide,
  linkPage,
  outline,
  overview,
  words,
  type Link,
  type Section,
} from './outline'
import { matchingLine } from './story'
import { useExam } from '../exam/ExamLink'
import { ExamReview } from '../exam/ExamReview'
import { MlReviewEntry } from '../exam/MlReview'
import { mlReview } from '../exam/mlPriorities'
import { reviewCode } from '../exam/priorities'
import { conclusion } from '../studio/derive'
import type { Article } from '../studio/types'
import './recap.css'

type Go = (p: Place) => void
export function RecapBar({ place, go, withLesson = false }: { place: Place; go: Go; withLesson?: boolean }) {
  const { available, compiler, room } = useExam()
  const firstPaper = compiler ? 'papers' : room && mlEdition(room.book) ? mlPapers[0].key : undefined
  const chapter = (
    <button aria-pressed={place.summary === 'chapter'} onClick={() => go({ ...place, summary: 'chapter' })}>
      <Layers3 size={15} />
      本章总结
    </button>
  )
  return (
    <nav className={withLesson ? 'lesson-views' : 'recap-bar'} aria-label="学习脉络">
      {withLesson ? (
        <button
          aria-label={place.summary ? '回到正文' : '正文'}
          aria-pressed={!place.summary}
          onClick={() => go({ ...place, summary: undefined })}
        >
          <BookOpen size={16} />
          正文
        </button>
      ) : (
        chapter
      )}
      <button aria-pressed={place.summary === 'section'} onClick={() => go({ ...place, summary: 'section' })}>
        <ListTree size={15} />
        本节总结
      </button>
      {withLesson && chapter}
      {available && (
        <button
          className="exam-trigger"
          aria-pressed={place.summary === 'exam'}
          onClick={() => go({ ...place, summary: 'exam' })}
        >
          <Target size={15} />
          考点精讲
        </button>
      )}
      {room && mlReview[reviewCode(room.book, place.deck)] && <MlReviewEntry />}
      {firstPaper && (
        <button
          className="exam-trigger"
          aria-pressed={isPaper(place.summary)}
          onClick={() => go({ ...place, note: undefined, summary: firstPaper })}
        >
          <Files size={15} />
          往年原题
        </button>
      )}
      {!withLesson && place.summary && (
        <button className="back-to-lesson" onClick={() => go({ ...place, summary: undefined })}>
          <ArrowLeft size={14} />
          回到正文
        </button>
      )}
    </nav>
  )
}

// Clicking the sentence follows its own source. Clicking a term in that
// sentence opens its meaning without changing the current reading position.
function Passage({
  item,
  go,
  summary,
  number,
  label,
}: {
  item: Link
  go: Go
  summary?: SummaryLevel
  number?: number
  label?: string
}) {
  const p = item.target
  const hint =
    label ||
    (p.mode === 'lesson'
      ? '第 ' + (p.step || 1) + ' 步'
      : p.mode === 'page'
        ? 'P' + p.n
        : '第 ' + p.n + ' 讲')
  return (
    <div className="recap-passage">
      {number !== undefined && <span className="recap-number">{pad(number)}</span>}
      <div>
        {item.title && (
          <h3>
            <Prose text={item.title} force />
          </h3>
        )}
        <div className="recap-text">
          <Prose text={item.text} force />
        </div>
        {item.note && item.note !== item.text && (
          <p>
            <Prose text={item.note} force />
          </p>
        )}
      </div>
      <div className="recap-targets">
        <button
          className="recap-source"
          onClick={() => go(summary ? { ...p, summary } : p)}
          aria-label={hint + '：' + (item.title || item.text)}
        >
          {hint}
          <ArrowUpRight size={14} />
        </button>
        {item.page && (
          <button
            className="recap-slide"
            onClick={() => go({ deck: p.deck, mode: 'page', n: item.page! })}
            title="对照原课件"
          >
            P{item.page}
            <BookOpen size={13} />
          </button>
        )}
      </div>
    </div>
  )
}
function Glossary({ sections }: { sections: Section[] }) {
  const { terms, selectTerm } = useTeaching()
  const lookup = useTermClick(selectTerm)
  const list = sections.flatMap((s) => s.terms)
  const names = words(list).filter((w) => terms.has(w))
  const freq = new Map<string, number>()
  for (const w of list) freq.set(w, (freq.get(w) || 0) + 1)
  names.sort((a, b) => (freq.get(b) || 0) - (freq.get(a) || 0))
  if (!names.length) return null
  const chips = (rows: string[]) => (
    <div className="recap-terms">
      {rows.map((w) => (
        <button onClick={(e) => lookup(w, e.currentTarget)} key={w} title={terms.get(w)?.meaning}>
          <Inline text={w} />
        </button>
      ))}
    </div>
  )
  return (
    <div className="recap-words">
      <h2>
        <BookOpen size={18} />
        关键词
      </h2>
      {chips(names.slice(0, 10))}
      {names.length > 10 && (
        <details>
          <summary>其他 {names.length - 10} 个术语</summary>
          {chips(names.slice(10))}
        </details>
      )}
    </div>
  )
}

type Source = {
  id: string
  title: string
  guides: Guide[]
  lessons?: Article[]
  pages?: Parameters<typeof outline>[0]['pages']
}
type RecapProps = { source: Source; place: Place; go: Go }
export function Recap(props: RecapProps) {
  const { place, go } = props
  if (isPaper(place.summary))
    return <PastPapers key={place.summary} selected={place.summary} place={place} go={go} />
  if (place.summary === 'exam')
    return <ExamReview key={place.deck + place.mode + place.n} place={place} go={go} />
  return <LessonRecap {...props} />
}

function LessonRecap({ source, place, go }: RecapProps) {
  const { terms } = useTeaching()
  const chapter = place.summary === 'chapter'
  const plan = useMemo(() => outline(source, place, terms), [source, place, terms])
  const { sections, focus, index } = plan
  if (!focus) return null
  const visible = chapter ? sections : [focus]
  const goals = chapter ? highlights(visible, 3, source.title) : focus.goals
  const next = sections[index + 1]
  const intro = chapter ? overview(visible, source.title) : [focus.lead]
  const name = chapterTitle(source.title, source.guides)
  const lead = chapter ? name : focus.heading
  return (
    <article className="recap">
      <div className="recap-head">
        <span>
          {chapter ? '本章总结' : '本节总结'}
          <i />
          {chapter ? visible.length + ' 个小节' : <Inline text={name} />}
        </span>
        <h1>
          <Inline text={lead} />
        </h1>
        {intro.map((item, i) => (
          <Passage key={i} go={go} item={item} label={chapter ? (i ? '接着看' : '从这里读') : '回到正文'} />
        ))}
      </div>
      {!!goals.length && (
        <div className="recap-goals">
          <h2>
            <Target size={19} />
            学习目标
          </h2>
          {goals.map((item, i) => (
            <Passage key={i} item={item} go={go} number={i + 1} />
          ))}
        </div>
      )}
      <Glossary sections={visible} />
      <div className="recap-focus">
        <h2>
          <ListTree size={20} />
          {chapter ? '章节脉络' : focus.raw ? '对照原页' : '推导过程'}
        </h2>
        {chapter ? (
          sections.map((s, i) => (
            <section key={i}>
              <Passage
                item={{ ...s.lead, title: s.heading }}
                go={go}
                number={i + 1}
                summary="section"
                label="小节总结"
              />
              {!!s.extra.length && (
                <details className="recap-extra">
                  <summary>一起读 · {s.extra.length} 讲</summary>
                  {s.extra.map((l, j) => (
                    <Passage key={j} item={l} go={go} label="去看这一讲" />
                  ))}
                </details>
              )}
            </section>
          ))
        ) : (
          <>
            {focus.points.map((l, i) => (
              <Passage key={i} item={l} go={go} number={i + 1} />
            ))}
            {focus.extra.map((l, i) => (
              <Passage key={i} item={l} go={go} label="一起读" />
            ))}
          </>
        )}
      </div>
      <footer className="recap-footer">
        <button className="outline-btn" onClick={() => go({ ...place, summary: undefined })}>
          <ArrowLeft size={15} />
          回到正文
        </button>
        {chapter ? (
          <button className="primary-btn" onClick={() => go(visible[0].lead.target)}>
            从头读 <ArrowRight size={16} />
          </button>
        ) : next ? (
          <button className="link-btn" onClick={() => go({ ...next.lead.target, summary: 'section' })}>
            下一节 · <Inline text={next.heading} />
            <ArrowRight size={15} />
          </button>
        ) : (
          <button className="link-btn" onClick={() => go({ ...place, summary: 'chapter' })}>
            回顾整章 <CheckCheck size={16} />
          </button>
        )}
      </footer>
    </article>
  )
}

export function Handoff({
  left,
  right,
  go,
  label = '下一讲',
}: {
  left?: string
  right: string
  go: () => void
  label?: string
}) {
  return (
    <div className="handoff">
      {left && left !== right && (
        <div>
          <Prose text={left} />
        </div>
      )}
      <button onClick={go}>
        <span>
          {label}
          <ChevronRight size={16} />
        </span>
        <strong>
          <Inline text={right} />
        </strong>
      </button>
    </div>
  )
}

export function StudyHandoff() {
  const { place, guide, page, deck, article, terms, turn, go } = useRoom()
  const n = place.n
  if (article) {
    const next = deck.lessons?.[n]
    if (next)
      return (
        <Handoff
          left={matchingLine(conclusion(article), next.question + ' ' + next.title)}
          right={next.question}
          go={() => turn(1)}
        />
      )
  } else if (place.mode === 'guide' && deck.guides[n]) {
    const to = deck.guides[n]
    const pair =
      guide.kind === 'extract' && deck.pages[to.anchor - 1]
        ? linkPage(page, deck.pages[to.anchor - 1], deck.id, terms)
        : linkGuide(guide, to)
    return <Handoff {...pair} go={() => turn(1)} />
  } else if ((place.mode === 'page' || place.mode === 'parallel') && deck.pages[n]) {
    return <Handoff {...linkPage(page, deck.pages[n], deck.id, terms)} label="下一页" go={() => turn(1)} />
  }
  return (
    <Handoff
      label="本章总结"
      right={'回顾「' + chapterTitle(deck.title, deck.guides) + '」的重点。'}
      go={() => go({ ...place, summary: 'chapter' })}
    />
  )
}
