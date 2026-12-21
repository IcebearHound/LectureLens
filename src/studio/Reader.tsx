import { PageImage } from '../lens/Media'
import { reader } from '../lens/portable'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  Check,
  CircleAlert,
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Languages,
  List,
  LucideLightbulb,
  Maximize2,
  MessagesSquare,
  RotateCcw,
  Search,
  Sparkles,
  Telescope,
} from 'lucide-react'
import { api, errorText, imgUrl, lessonPlace, pad, useRoom, placeKey } from '../model'
import { Marked, Modal, Spinner } from '../common'
import { origin, span, type Article, type Citation, type Translation } from './types'
import { Prose } from '../Prose'
export { Prose }

function Cite({ entry }: { entry: Citation }) {
  const { go, deck } = useRoom()
  return (
    <div className="inline-cite">
      <button title="打开出处" onClick={() => go({ deck: deck.id, n: entry.page, mode: 'page' })}>
        P{entry.page} ·{' '}
        {entry.source === 'figure' ? '附图解读' : entry.source === 'ocr' ? '识字待核' : '原文'}{' '}
        <ArrowRight size={12} />
      </button>
      {entry.quote && <q>{entry.quote}</q>}
    </div>
  )
}

function SourceImage({ n, caption }: { n: number; caption?: string }) {
  const { deck, go } = useRoom()
  const [zoom, open] = useState(false)
  return (
    <figure className="article-source">
      <button onClick={() => open(true)} title="放大查看原稿" aria-label={'放大第 ' + n + ' 页'}>
        <PageImage
          src={imgUrl(deck.id, n)}
          alt={'第 ' + n + ' 页原稿'}
          style={{ aspectRatio: deck.pages[n - 1].ratio }}
        />
        <i>
          <Maximize2 size={13} /> P{n}
        </i>
      </button>
      {caption && (
        <figcaption>
          <ImageIcon size={15} />
          <span>
            <Prose text={caption} />
          </span>
        </figcaption>
      )}
      {zoom && (
        <Modal
          title={deck.title + ' · 第 ' + n + ' 页'}
          close={() => open(false)}
          className="article-zoom"
          actions={
            <button className="link-btn" onClick={() => go({ deck: deck.id, mode: 'page', n })}>
              打开原稿 <ArrowRight size={14} />
            </button>
          }
        >
          <PageImage src={imgUrl(deck.id, n)} alt={'原稿 ' + n} />
        </Modal>
      )}
    </figure>
  )
}

function Reasoning({ unit }: { unit: Article }) {
  const { go, place } = useRoom()
  const at = (place.step || 1) - 1
  const [all, read] = useState(false)
  const rail = useRef<HTMLDivElement>(null)
  const { steps, kind, figure } = unit
  const step = steps[at]
  const focus = (i: number) => {
    read(false)
    if (i !== at) go({ ...place, step: i ? i + 1 : undefined }, undefined, true)
  }
  useEffect(() => {
    const p = rail.current?.children[at] as HTMLElement | undefined
    if (rail.current && p)
      rail.current.scrollTo({
        left: p.offsetLeft - rail.current.clientWidth / 2 + p.clientWidth / 2,
        behavior: 'smooth',
      })
  }, [at])
  return (
    <>
      <section className={'reasoning is-' + kind}>
        <div className="spread">
          <h2>
            {
              {
                flow: '把过程连起来',
                cycle: '一轮怎样接到下一轮',
                compare: '放在一起看差别',
                trace: '跟着状态走一遍',
              }[kind]
            }
          </h2>
          <button className="link-quiet" aria-pressed={all} onClick={() => read(!all)}>
            <List size={15} />
            {all ? '分步看' : '连起来读'}
          </button>
        </div>
        <div className="logic-nodes" ref={rail}>
          {steps.map((s, i) => (
            <div className="logic-link" key={i}>
              <button onClick={() => focus(i)} aria-pressed={at === i && !all}>
                <b>
                  <i>{pad(i + 1)}</i>
                  <span>
                    <Prose text={s.title} terms={false} />
                  </span>
                </b>
                <span>
                  <Prose text={s.mark} terms={false} />
                </span>
              </button>
              {i < steps.length - 1 ? (
                kind === 'compare' ? (
                  <ArrowRightLeft size={17} />
                ) : (
                  <ArrowRight size={18} />
                )
              ) : kind === 'cycle' ? (
                <RotateCcw size={20} />
              ) : null}
            </div>
          ))}
        </div>
        {all ? (
          <ol className="read-all">
            {steps.map((s, i) => (
              <li key={i}>
                <h3>
                  {pad(i + 1)} · <Prose text={s.title} terms={false} />
                </h3>
                <p>
                  <Prose text={s.body} />
                </p>
                <p className="explain-why">
                  <Prose text={s.why} />
                </p>
                <Cite entry={s} />
              </li>
            ))}
          </ol>
        ) : (
          <div className="logic-detail" key={at}>
            <div className="logic-prose">
              <h3>
                <i>{at + 1}</i>
                <span>
                  <Prose text={step.title} terms={false} />
                </span>
              </h3>
              <p>
                <Prose text={step.body} />
              </p>
              <div className="explain-why">
                <LucideLightbulb size={17} />
                <p>
                  <Prose text={step.why} />
                </p>
              </div>
              <Cite entry={step} />
            </div>
            <SourceImage n={step.page} caption={step.page === figure.page ? figure.caption : undefined} />
          </div>
        )}
        {!all && (
          <div className="logic-move">
            <button className="link-quiet" disabled={at === 0} onClick={() => focus(at - 1)}>
              <ChevronLeft size={15} />
              上一步
            </button>
            <span>
              {at + 1} / {steps.length}
            </span>
            {at === steps.length - 1 ? (
              <button className="link-btn" onClick={() => focus(0)}>
                <RotateCcw size={14} />
                再走一遍
              </button>
            ) : (
              <button className="link-btn" onClick={() => focus(at + 1)}>
                下一步
                <ChevronRight size={15} />
              </button>
            )}
          </div>
        )}
        {unit.tables?.map((table, k) => (
          <section className="lesson-table" key={k}>
            <h3>
              <Prose text={table.title} terms={false} />
            </h3>
            <div tabIndex={0} role="region" aria-label={table.title}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">步骤</th>
                    {table.columns.map((c, i) => (
                      <th key={i} scope="col">
                        <Prose text={c} terms={false} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map(({ step: idx, cells }, i) => (
                    <tr key={i} className={!all && idx === at + 1 ? 'selected' : ''}>
                      <th scope="row">
                        <button
                          title={'回看：' + steps[idx - 1].title}
                          aria-label={'回看第 ' + idx + ' 步 · ' + cells[0]}
                          onClick={() => {
                            focus(idx - 1)
                            rail.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                          }}
                        >
                          {pad(idx)}
                        </button>
                      </th>
                      {cells.map((s, j) => (
                        <td key={j}>
                          <Prose text={s} terms={false} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </section>
      {(all || step.page !== figure.page) && (
        <div className="figure-note">
          <SourceImage n={figure.page} caption={figure.caption} />
        </div>
      )}
    </>
  )
}

export function StudioLesson({ unit }: { unit: Article }) {
  const { deck, go, selectTerm, ask, config, terms } = useRoom()
  const uncited = unit.pages.filter((p) => !unit.cited.includes(p))
  return (
    <article className="studio-lesson" aria-label={'精讲：' + unit.title}>
      <div className="spread slide-kicker">
        <span>
          <i />
          {origin(unit.provider)}
        </span>
        <button className="slide-source" onClick={() => go({ deck: deck.id, mode: 'page', n: unit.start })}>
          <FileText size={14} />
          原稿 {span(unit.start, unit.end)}
        </button>
      </div>
      <h1>
        <Prose text={unit.title} terms={false} />
      </h1>
      <p className="opening-question">
        <Prose text={unit.question} />
      </p>
      <p className="opening-bridge">
        <Prose text={unit.bridge} />
      </p>
      <div className="lesson-chips">
        {unit.terms.map((t) => (
          <button key={t.name} title={t.meaning} onClick={() => selectTerm(t.name)}>
            {t.name}
            {t.basis === 'inferred' && <small>补充</small>}
          </button>
        ))}
      </div>
      <Reasoning unit={unit} />
      <section className="worked-story">
        <h2>
          <Telescope size={20} /> 换个例子，自己走一遍
        </h2>
        <p>
          <Prose text={unit.example.given} />
        </p>
        <ol>
          {unit.example.work.map((s, i) => (
            <li key={i}>
              <i>{pad(i + 1)}</i>
              <p>
                <Prose text={s} />
              </p>
            </li>
          ))}
        </ol>
        <div className="work-result">
          <Check size={17} />
          <p>
            <Prose text={unit.example.result} />
          </p>
        </div>
      </section>
      <section className="lesson-moral">
        <h2>现在应该记住什么？</h2>
        <p>
          <Prose text={unit.takeaway} />
        </p>
        <p className="avoid">
          <CircleAlert size={17} />
          <span>
            <Prose text={unit.trap} />
          </span>
        </p>
      </section>
      <details className="words-in-context">
        <summary>
          本讲词表 · {unit.terms.length} 个概念 <ArrowDown size={14} />
        </summary>
        {unit.terms.map((t) => (
          <div key={t.name}>
            <button className="link-btn" onClick={() => selectTerm(t.name)}>
              {t.name} {t.en} <ChevronRight size={15} />
            </button>
            <small>
              {t.basis === 'named' ? '原页有名称' : '根据上下文补充'}
              {terms.get(t.name)?.lesson ? '' : ' · 可对照课程词条'}
            </small>
            <p>
              <Prose text={t.meaning} />
            </p>
            <p>
              例如：
              <Prose text={t.example} />
            </p>
            <Cite entry={t} />
          </div>
        ))}
      </details>
      <details className="coverage-detail" open={!!unit.doubts.length}>
        <summary>
          对照原稿 · {unit.cited.length} 页有直接引证
          {uncited.length ? '，' + uncited.length + ' 页可回看' : ''}
        </summary>
        <p>
          引证标明出处，图解和补充例子是对材料的解释。{uncited.length ? '未直接引证的页不等于已经讲过。' : ''}
        </p>
        {unit.doubts.map((q, i) => (
          <p className="warn" key={i}>
            P{q.page} · {q.reason}
          </p>
        ))}
        <div>
          {unit.pages.map((n) => (
            <button
              key={n}
              className={unit.cited.includes(n) ? 'cited' : ''}
              onClick={() => go({ deck: deck.id, n, mode: 'page' })}
            >
              P{n}
            </button>
          ))}
        </div>
      </details>
      {!reader && (
        <button
          className="link-btn ask-article"
          onClick={() =>
            ask(
              (config.enabled ? '请换一个具体例子，从已知条件讲到结论：' : '回顾这一讲的推理与例子：') +
                unit.question,
            )
          }
        >
          <MessagesSquare size={16} />
          {config.enabled ? '请助教换个例子讲' : '回顾这一讲的推理与例子'}
        </button>
      )}
    </article>
  )
}

export function NearbyLessons() {
  const { deck, guide, page, guided, go, state, open } = useRoom()
  const inScope = (n: number) => (guided ? n >= guide.start && n <= guide.end : n === page.n)
  const links = (deck.lessons || [])
    .flatMap((g, i) => {
      const step = g.steps.find((s) => inScope(s.page))
      const cited = g.cited.some(inScope)
      return cited || (g.provider !== 'editor' && g.pages.some(inScope)) ? [{ g, i, step, cited }] : []
    })
    .sort((a, b) => Number(!!b.step) - Number(!!a.step) || Number(b.cited) - Number(a.cited))
  if (!links.length)
    return !reader && !deck.code && guided ? (
      <button className="new-lesson-link" onClick={() => open('studio')}>
        <Sparkles size={17} />
        <span>把原页串成精讲</span>
        <small>分步图解、例题与自测</small>
        <ChevronRight size={15} />
      </button>
    ) : null
  return (
    <section className="nearby-lectures">
      <h3>
        <Sparkles size={16} />
        {deck.code ? '把这一节讲透' : '继续看精讲'}
      </h3>
      {links.map(({ g, i, step, cited }) => {
        const place = lessonPlace(deck, i + 1, guided ? undefined : step?.page)
        return (
          <button key={g.id} onClick={() => go(place)}>
            <small>
              {!guided && step
                ? 'P' + step.page + ' · 第 ' + (g.steps.indexOf(step) + 1) + ' 步'
                : cited
                  ? span(g.start, g.end)
                  : '同组导读'}
            </small>
            <span>
              <Prose text={g.title} terms={false} />
            </span>
            {!!state['done:' + placeKey(place)] && <Check size={14} />}
            <ChevronRight size={15} />
          </button>
        )
      })}
    </section>
  )
}

type Segment = Translation['pages'][number]['parts'][number]
const scopes = [
  ['all', '全部待核'],
  ['translation', '核对译文'],
  ['source', '核对原稿'],
] as const
type Scope = (typeof scopes)[number][0]

function includesText(p: Segment, lower: string) {
  return !lower || p.en.toLowerCase().includes(lower) || !!p.zh?.toLowerCase().includes(lower)
}

function needsSource(p: Segment) {
  return p.broken || p.ocr
}

function reviewText(p: Segment) {
  const language = !p.flag
    ? ''
    : p.flag === 'original'
      ? '保留原文'
      : p.flag === 'split'
        ? '分段机译，核对语序'
        : '译文待核'
  return [language, p.broken && '原文缺字', p.ocr && '图片识字'].filter(Boolean).join(' · ')
}

function retained(p: Segment) {
  return p.type === 'keep' || p.method === 'keep'
}

// A matrix can become a dozen separate text blocks. Collapse such runs
// only while the original is visible; never fold warnings or search hits.
function groupSegments(parts: Segment[], fold: boolean): (Segment | Segment[])[] {
  if (!fold) return parts
  const groups: (Segment | Segment[])[] = []
  let pending: Segment[] = []
  function flush() {
    if (pending.length >= 4) groups.push(pending)
    else groups.push(...pending)
    pending = []
  }
  for (const p of parts) {
    if (retained(p) && !p.flag && !needsSource(p) && !p.fromPage && !p.continues) pending.push(p)
    else {
      flush()
      groups.push(p)
    }
  }
  flush()
  return groups
}

export function ParallelView() {
  const { course, deck, page, go, open } = useRoom()
  const [data, set] = useState<Translation>()
  const [err, error] = useState('')
  const [both, toggle] = useState(true)
  const [source, picture] = useState(true)
  const [query, search] = useState('')
  const [scope, chooseScope] = useState<Scope | null>(null)
  const content = useRef<HTMLElement>(null)
  const requested = useRef<number | null>(null)
  const root = 'course/' + course.id + '/translations/' + deck.id
  useEffect(() => {
    let valid = true
    api<Translation>(root)
      .then((res) => {
        if (valid) set(res)
      })
      .catch((e) => {
        if (valid) error(errorText(e))
      })
    return () => {
      valid = false
    }
  }, [root, deck.translation])
  const row = data?.pages.find((r) => r.n === page.n)
  const lower = query.trim().toLowerCase()
  const results = useMemo(() => {
    const groups: Record<Scope | 'pages', number[]> = { pages: [], all: [], translation: [], source: [] }
    for (const p of data?.pages || []) {
      const parts = lower ? p.parts.filter((s) => includesText(s, lower)) : p.parts
      if (lower && !parts.length) continue
      groups.pages.push(p.n)
      const translation = parts.some((s) => s.flag)
      const source = p.noText || parts.some(needsSource)
      if (source || translation) groups.all.push(p.n)
      if (translation) groups.translation.push(p.n)
      if (source) groups.source.push(p.n)
    }
    return groups
  }, [data, lower])
  const hits = results[scope ?? 'pages']
  function reveal() {
    content.current?.querySelector('.match')?.scrollIntoView({ block: 'nearest' })
  }
  useEffect(() => {
    if (requested.current !== page.n) return
    const frame = requestAnimationFrame(() => {
      requested.current = null
      reveal()
    })
    return () => cancelAnimationFrame(frame)
  }, [page.n])
  function openHit(n: number) {
    if (n === page.n) return reveal()
    requested.current = n
    go({ deck: deck.id, mode: 'parallel', n })
  }
  if (err) return <p className="form-error">{err}</p>
  if (!data)
    return (
      <div className="studio-empty">
        <Spinner>读取译文…</Spinner>
      </div>
    )
  return (
    <article className="parallel-reader">
      <div className="parallel-tools">
        <label>
          <Search size={15} />
          <input value={query} placeholder="搜全文中英文" onChange={(e) => search(e.target.value)} />
        </label>
        <button aria-pressed={both} onClick={() => toggle(!both)}>
          <Languages size={15} />
          {both ? '双语' : '中文'}
        </button>
        <button aria-pressed={source} onClick={() => picture(!source)}>
          <ImageIcon size={15} />
          原图
        </button>
        <button aria-pressed={!!scope} onClick={() => chooseScope(scope ? null : 'all')}>
          <Eye size={15} />
          待核
        </button>
        {!reader && deck.translation?.total === deck.count && (
          <a title="下载双语 PDF" aria-label="下载双语 PDF" download href={'/api/' + root + '/parallel.pdf'}>
            <Download size={16} /> PDF
          </a>
        )}
      </div>
      {scope && (
        <div className="parallel-scopes" role="group" aria-label="按待核原因筛选">
          {scopes.map(([id, label]) => (
            <button key={id} aria-pressed={scope === id} onClick={() => chooseScope(id)}>
              {label}
              <span>{results[id].length}</span>
            </button>
          ))}
        </div>
      )}
      {(scope || lower) && (
        <div className="parallel-hits">
          <span role="status">
            {hits.length ? hits.length + ' 页' : lower ? '没有符合条件的句段' : '没有这类待核页'}
          </span>
          {hits.map((n) => (
            <button key={n} aria-pressed={n === page.n} onClick={() => openHit(n)}>
              P{n}
            </button>
          ))}
        </div>
      )}
      <div className={'parallel-content' + (source ? '' : ' solo')}>
        {source && <SourceImage n={page.n} />}
        <section ref={content}>
          <div className="spread">
            <strong>
              第 {page.n} 页 ·{' '}
              {row?.mixed ? '局部重译' : row?.provider === 'offline' ? '离线机译' : '对照译文'}
            </strong>
            {!reader && (
              <button className="link-quiet" onClick={() => open('translate')}>
                翻译设置
              </button>
            )}
          </div>
          {!row ? (
            <p className="warn">这页还没有译文。{!reader && '可在工坊查看进度或续译。'}</p>
          ) : (
            <>
              {row.noText && <p className="warn">这页没有生成可用的中文。请对照原图核读识字、公式或图表。</p>}
              {groupSegments(row.parts, source && both && !lower && !row.noText).map((p, i) => {
                if (Array.isArray(p)) {
                  return (
                    <details key={page.n + ':' + i} className="parallel-originals">
                      <summary>原稿中的公式与标记 · {p.length} 段</summary>
                      {p.map((item, j) => (
                        <p key={j} lang="en">
                          {item.en}
                        </p>
                      ))}
                    </details>
                  )
                }
                const keep = retained(p)
                const flag = reviewText(p)
                const relevant =
                  !scope ||
                  (scope === 'translation'
                    ? p.flag
                    : scope === 'source'
                      ? needsSource(p) || row.noText
                      : flag || row.noText)
                const match = (scope || lower) && relevant && includesText(p, lower)
                if (keep && !flag && source && !both && !match) return null
                return (
                  <div
                    className={'parallel-part' + (keep ? ' retained' : '') + (match ? ' match' : '')}
                    key={i}
                  >
                    {p.fromPage && (
                      <button
                        className="link-quiet"
                        onClick={() => go({ deck: deck.id, mode: 'parallel', n: p.fromPage! })}
                      >
                        接上页 P{p.fromPage}
                      </button>
                    )}
                    {flag && <small>{flag}</small>}
                    {(both || !p.zh || keep || flag || (lower && match)) && <p lang="en">{p.en}</p>}
                    {!!p.zh && !keep && (
                      <p>
                        <Marked text={p.zh} />
                      </p>
                    )}
                    {p.continues && (
                      <button
                        className="link-btn"
                        onClick={() => go({ deck: deck.id, mode: 'parallel', n: p.continues! })}
                      >
                        本句可能未完 · 续看 P{p.continues} <ChevronRight size={13} />
                      </button>
                    )}
                  </div>
                )
              })}
            </>
          )}
        </section>
      </div>
      <div className="parallel-foot">
        全文 {data.pages.length} / {data.count} 页 · 数字、公式和图表以原页为准。
        {!!row?.issues && <span>本页有待核内容</span>}
        {!row && hits.length > 0 && (
          <button className="link-btn" onClick={() => go({ deck: deck.id, mode: 'parallel', n: hits[0] })}>
            阅读已译页 <ArrowRight size={14} />
          </button>
        )}
      </div>
    </article>
  )
}
