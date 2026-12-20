import { useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleAlert,
  FlaskConical,
  ListChecks,
  Route,
  X,
} from 'lucide-react'
import { Modal } from '../common'
import { chapter, placeKey, useRoom, type Activity, type Book, type Place, type Study } from '../model'
import { forPage, fromItems } from './courseExamples'
import { useAtlas } from '../atlas/model'

type Path = { name: string; lab: Activity; title: string; chapters: [string, number[]][] }
export const paths: Path[] = [
  {
    name: '简答与自动机',
    lab: 'regex',
    title: '正规式与自动机',
    chapters: [
      ['01', [8, 6]],
      ['02', [5, 6, 7]],
      ['03', [3, 4, 5, 6, 7, 8]],
    ],
  },
  { name: '预测分析', lab: 'll', title: 'LL(1) 预测分析', chapters: [['04', [2, 3, 4, 5, 6, 7, 8]]] },
  {
    name: 'LR 与翻译',
    lab: 'lr',
    title: 'LR 项目集与分析表',
    chapters: [
      ['04', [12, 13, 14, 15, 16, 18]],
      ['07', [4, 6, 8, 10, 11, 13, 14]],
    ],
  },
  {
    name: '基本块与代码生成',
    lab: 'block',
    title: 'DAG 与寄存器分配',
    chapters: [
      ['08', [1, 4, 6, 7, 8]],
      ['11', [2, 3, 4, 5, 7]],
    ],
  },
]
function stops(book: Book, path: Path, state: Study) {
  const index = paths.indexOf(path)
  const chapters: [string, number[]][] = [['exam', [index + 1]], ...path.chapters]
  return chapters.flatMap(([code, nums]) => {
    const deck = book.decks.find((d) => d.code === code)
    if (!deck) return []
    return nums.flatMap((n) => {
      const lesson = deck.guides[n - 1]
      if (!lesson) return []
      const place: Place = { deck: deck.id, n, mode: 'guide' }
      const key = placeKey(place)
      return [
        {
          place,
          title: lesson.title,
          source:
            chapter(deck) +
            ' · ' +
            lesson.start +
            (lesson.start !== lesson.end ? '–' + lesson.end : '') +
            ' 页',
          wrong: !!state['wrong:' + key],
          done: !!state['done:' + key],
        },
      ]
    })
  })
}

export function PathEntry() {
  const { book, open, state } = useRoom()
  if (!book.decks.some((d) => d.code)) return null
  return (
    <button className="path-entry" onClick={() => open('paths')}>
      <Route size={14} />
      {state.trail ? '继续串讲' : '考前串讲'}
    </button>
  )
}

export function StudyPaths({ close }: { close: () => void }) {
  const { book, state, open, deck, gid, save, go } = useRoom()
  const tracks = paths.map((path) => stops(book, path, state))
  const wrong = tracks.findIndex((t) => t.some((v) => v.wrong))
  const [idx, set] = useState(() => {
    const requested = Number(state.trail) - 1
    if (tracks[requested]?.length) return requested
    if (deck.code === 'exam') return gid - 1
    if (wrong >= 0) return wrong
    return Math.max(
      0,
      tracks.findIndex((t) => t.some((v) => !v.done)),
    )
  })
  const list = tracks[idx],
    path = paths[idx]
  const start = list.find((s) => s.wrong) || list.find((s) => !s.done) || list[0]
  const visit = (p: Place) => {
    save({ trail: idx + 1 })
    go(p)
  }
  return (
    <Modal
      title="考前串讲"
      subtitle="按《题型》串联跨章精讲。先补错题，再看没学完的内容。"
      close={close}
      className="paths-modal"
    >
      <div className="paths-grid">
        <div className="path-options">
          {paths.map((p, i) => {
            const steps = tracks[i]
            return (
              <button key={p.lab} onClick={() => set(i)} aria-pressed={idx === i}>
                <span>0{i + 1}</span>
                <div>
                  <b>{p.name}</b>
                  <small>
                    {steps.length
                      ? steps.filter((s) => s.done).length + ' / ' + steps.length + ' 讲'
                      : '推演练习'}
                    {steps.some((s) => s.wrong) ? ' · 有错题' : ''}
                  </small>
                </div>
              </button>
            )
          })}
        </div>
        <div className="path-main">
          <button className="path-lab" onClick={() => open(path.lab)}>
            <span>
              <FlaskConical size={21} />
            </span>
            <div>
              <strong>{path.title}</strong>
              <small>改写例题，在本机逐步验算</small>
            </div>
            <ChevronRight size={18} />
          </button>
          {list.length > 0 && (
            <>
              <div className="spread path-list-top">
                <h3>串讲顺序</h3>
                <button className="primary-btn" onClick={() => visit(start.place)}>
                  {start.wrong
                    ? '先补错题'
                    : start.done
                      ? '重新串讲'
                      : list[0] === start
                        ? '开始串讲'
                        : '接着学习'}
                  <ArrowRight size={15} />
                </button>
              </div>
              <div className="path-list">
                {list.map(({ place, title, source, wrong, done }, i) => (
                  <button onClick={() => visit(place)} key={placeKey(place)}>
                    {wrong ? (
                      <CircleAlert size={16} className="no" />
                    ) : done ? (
                      <CheckCircle2 size={16} className="ok" />
                    ) : (
                      <Circle size={16} />
                    )}
                    <div>
                      <strong>{title}</strong>
                      <small>
                        {source}
                        {wrong ? ' · 待巩固' : done ? ' · 已学完' : ''}
                      </small>
                    </div>
                    {start.place === place && !start.done ? <span>推荐</span> : <small>{i + 1}</small>}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function PathBar() {
  const { book, open, state, save, go, deck, gid } = useRoom()
  const path = paths[Number(state.trail) - 1]
  if (!path) return null
  const list = stops(book, path, state)
  const at = list.findIndex((s) => s.place.deck === deck.id && s.place.n === gid)
  if (at < 0) return null
  return (
    <div className="path-bar">
      <button className="link-btn" onClick={() => open('paths')} title={path.name}>
        <ListChecks size={17} />
        串讲 {at + 1} / {list.length}
      </button>
      <div className="row">
        <button
          className="icon-btn"
          aria-label="串讲上一站"
          onClick={() => go(list[at - 1].place)}
          disabled={!at}
        >
          <ChevronLeft size={15} />
        </button>
        {at === list.length - 1 ? (
          <button className="link-btn" onClick={() => open(path.lab)}>
            动手练习 <FlaskConical size={15} />
          </button>
        ) : (
          <button className="link-btn" onClick={() => go(list[at + 1].place)} title={list[at + 1].title}>
            下一站
            <ChevronRight size={15} />
          </button>
        )}
        <button
          className="icon-btn"
          aria-label="退出串讲"
          title="退出串讲"
          onClick={() => save({ trail: null })}
        >
          <X size={15} />
        </button>
      </div>
    </div>
  )
}

export function SourceExercise({ did, n, compact = false }: { did: string; n: number; compact?: boolean }) {
  const { book, rehearse } = useRoom()
  const deck = book.decks.find((x) => x.id === did)
  const { data } = useAtlas()
  const trace = data?.decks.find((d) => d.id === did)?.pages[n - 1]?.itemTrace
  const exercise = deck && (forPage(deck, n) || fromItems(deck, n, trace))
  if (!exercise) return null
  return (
    <button
      className={compact ? 'link-btn' : 'practice-link course-rehearse'}
      onClick={() => rehearse(exercise, n)}
      title={exercise.label}
    >
      <FlaskConical size={16} /> 用本页例题推演
      {!compact && (
        <>
          <span>{exercise.label}</span>
          <ArrowRight size={15} />
        </>
      )}
    </button>
  )
}

export function PracticeLink() {
  const { deck, gid, open, guided, page } = useRoom()
  const { data } = useAtlas()
  if (
    !guided &&
    (forPage(deck, page.n) || data?.decks.find((d) => d.id === deck.id)?.pages[page.n - 1]?.itemTrace)
  )
    return <SourceExercise did={deck.id} n={page.n} />
  const path =
    deck.code === 'exam'
      ? paths[gid - 1]
      : paths.find((p) =>
          p.chapters.some(
            ([code, ns]) =>
              code === deck.code &&
              ns.includes(gid) &&
              code !== '01' &&
              code !== '07' &&
              (code !== '02' || gid === 7),
          ),
        )
  if (!path) return null
  return (
    <button className="practice-link" onClick={() => open(path.lab)}>
      <FlaskConical size={16} />
      {path.title} · 动手推演
      <ArrowRight size={15} />
    </button>
  )
}
