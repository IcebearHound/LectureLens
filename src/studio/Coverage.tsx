import { Inline } from '../Prose'
import { useMemo, useState } from 'react'
import { ArrowRight, BookOpenCheck, ChevronDown, FileText, Search, Sparkles } from 'lucide-react'
import { Spinner } from '../common'
import { useAtlas } from '../atlas/model'
import { lessonPlace, useRoom } from '../model'
import { review, totals, type ReviewRow } from './review'

const filters = {
  focus: ['优先核对', (r: ReviewRow) => r.focus],
  raw: ['仅有原文', (r: ReviewRow) => r.raw],
  basic: ['只有基础讲解', (r: ReviewRow) => r.body && r.baseline && !r.direct.length],
  steps: ['逐步引证', (r: ReviewRow) => r.body && r.step],
  source: ['全部正文', (r: ReviewRow) => r.body],
  other: ['非正文', (r: ReviewRow) => !r.body],
} as const
export type PageTarget = { deck: string; n: number }
export function Coverage({ prepare }: { prepare: (t: PageTarget) => void }) {
  const { book, go, navigate } = useRoom()
  const { data, error, retry } = useAtlas()
  const [did, limit] = useState('')
  const [which, choose] = useState<keyof typeof filters>('focus')
  const [count, more] = useState(18)
  const [query, search] = useState('')
  const all = useMemo(() => (data ? review(book, data) : []), [book, data])
  const rows = useMemo(() => all.filter((r) => !did || r.did === did), [all, did])
  const s = useMemo(() => totals(rows), [rows])
  const q = query.trim().toLowerCase()
  const matches = rows.filter(
    (r) =>
      filters[which][1](r) &&
      (!q ||
        [r.deck, r.title, r.role, ...r.tasks, ...r.cards, ...r.lessons, ...r.reasons, ...r.signal]
          .join(' ')
          .toLowerCase()
          .includes(q) ||
        'p' + r.n === q ||
        String(r.n) === q),
  )
  if (which === 'focus' || which === 'raw') matches.sort((a, b) => b.priority - a.priority)
  const docs = book.decks.filter((d) => d.kind === 'lecture' && !d.sourceCode)
  const byId = new Map(docs.map((d) => [d.id, d]))
  if (!docs.length)
    return <p className="studio-description">请先导入课程课件。作业、实验和教材不计入课件覆盖。</p>
  if (error)
    return (
      <div className="form-error">
        {error}{' '}
        <button className="link-btn" onClick={retry}>
          重试
        </button>
      </div>
    )
  if (!data) return <Spinner>在本机核对原页…</Spinner>
  return (
    <section className="lecture-audit">
      <div className="spread audit-heading">
        <h3>哪些内容还要对照原稿？</h3>
        <label>
          <select
            aria-label="映射范围"
            value={did}
            onChange={(e) => {
              limit(e.target.value)
              more(18)
            }}
          >
            <option value="">全部课件 · {docs.length} 份</option>
            {docs.map((d) => (
              <option value={d.id} key={d.id}>
                <Inline text={d.title} />
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
      </div>
      <div className="audit-counts">
        {(
          [
            ['source', s.body, '正文页'],
            ['raw', s.raw, '仅有原文'],
            ['steps', s.steps, '逐步引证'],
            ['focus', s.focus, '优先核对'],
          ] as const
        ).map(([k, n, label]) => (
          <button
            key={k}
            aria-pressed={which === k}
            onClick={() => {
              choose(k)
              more(18)
            }}
          >
            <strong>{n}</strong>
            {label}
          </button>
        ))}
      </div>
      <p className="studio-description">
        共 {s.total} 页。正文里，{s.baseline} 页有主线或补讲，{s.cited}{' '}
        页在深度讲解中有直接引证。两者可能重叠，不能相加。
      </p>
      <details className="audit-how">
        <summary>这些数字怎么读？</summary>
        <p>
          「逐步引证」只算推导步骤直接标明出处的不同正文页，不计只被词表引用、旁边的页或分组范围。引证能让你回查依据，不表示整页每个条件都已解释。
        </p>
        <p>
          「仅有原文」没有主线、补讲、核读说明或直接引证，摘录和译文不算讲解。「优先核对」会同时关注图页、长演示、原稿疑点，以及缺少推演的关键算法和任务关联页。
        </p>
        <p>目录、教务、过渡、任务、小结和拓展单列。若分类不对，可在知识地图改正。</p>
      </details>
      <div className="audit-search">
        <label>
          <Search size={16} />
          <input
            aria-label="查找核对项"
            value={query}
            placeholder="页号、知识点或作业"
            onChange={(e) => {
              search(e.target.value)
              more(18)
            }}
          />
        </label>
        <label>
          <select
            value={which}
            aria-label="核对类别"
            onChange={(e) => {
              choose(e.target.value as keyof typeof filters)
              more(18)
            }}
          >
            {Object.entries(filters).map(([k, [name, match]]) => (
              <option value={k} key={k}>
                <Inline text={name} /> · {rows.filter(match).length}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
      </div>
      {matches.slice(0, count).map((r) => {
        const d = byId.get(r.did)!
        const note = [...r.reasons, ...r.signal].join('；')
        const state = !r.body
          ? r.role
          : r.step
            ? '有步骤引证'
            : r.term
              ? '仅词表引证'
              : r.raw
                ? '仅有原文'
                : '有基础讲解'
        return (
          <div className="audit-result" key={r.did + '/' + r.n}>
            <small>
              {r.deck} · P{r.n} {r.body ? ' · ' + r.role : ''}{' '}
              {r.tasks.length ? ' · ' + r.tasks.join(' / ') : ''}
            </small>
            <strong>
              <Inline text={r.title} />
            </strong>
            <p>
              {state}
              {note ? ' · ' + note : ''}
            </p>
            {!!r.lessons.length &&
              r.lessons.map((name, j) => (
                <button
                  className="audit-jump link-btn"
                  key={j}
                  onClick={() => go(lessonPlace(d, r.direct[j], r.n))}
                >
                  <BookOpenCheck size={14} />
                  <Inline text={name} />
                  <ArrowRight size={13} />
                </button>
              ))}
            {r.cards.length > 0 && <small>补讲 · {r.cards.join(' / ')}</small>}
            <div className="audit-links">
              <button onClick={() => go({ deck: r.did, n: r.n, mode: 'page' })}>
                <FileText size={14} />
                原稿 P{r.n}
              </button>
              {!!r.guide && (
                <button onClick={() => go({ deck: r.did, n: r.guide, mode: 'guide' })}>读主线</button>
              )}
              <button onClick={() => navigate('map', r.did + '/' + r.n)}>地图</button>
              {r.body && !r.protected && (
                <button onClick={() => prepare({ deck: r.did, n: r.n })}>
                  <Sparkles size={14} />
                  选此处细讲
                </button>
              )}
            </div>
          </div>
        )
      })}
      {matches.length > count && (
        <button className="link-btn audit-more" onClick={() => more(count + 30)}>
          继续查看 · 还剩 {matches.length - count} 页 <ChevronDown size={14} />
        </button>
      )}
      {!matches.length && (
        <div className="studio-empty">
          当前没有符合条件的页。
          <button
            className="link-btn"
            onClick={() => {
              choose('source')
              search('')
              more(18)
            }}
          >
            查看全部正文
          </button>
        </div>
      )}
    </section>
  )
}
