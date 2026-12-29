import { useTermClick } from '../ReadingLookup'
import { ReviewHint } from '../exam/ReviewPriority'
import { ServiceDownload } from '../lens/Media'
import { Clip, TextWithMath } from '../PdfText'
import { regions } from '../pdfRanges'
import { PageImage } from '../lens/Media'
import { SelectableImage } from '../PptSelection'
import { reader } from '../lens/portable'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  Presentation,
  BookOpen,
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
import { Modal, Spinner } from '../common'
import { origin, span, type Article, type Citation, type Translation } from './types'
import { Prose, Inline } from '../Prose'
import { Blackboard } from './Blackboard'
import { boardText } from './visuals'
import { joinStep } from '../summary/story'
import { conclusion, constraint, lessonNumbers } from './derive'
import { ModelSwitch } from './Connection'
import { ExamLink } from '../exam/ExamLink'
import { CheckList } from '../exam/CheckList'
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
      {entry.quote && (
        <q>
          <Inline text={entry.quote} />
        </q>
      )}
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
          src={imgUrl(deck.id, n, reader?.online)}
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
          <SelectableImage did={deck.id} n={n} src={imgUrl(deck.id, n)} alt={'原稿 ' + n} />
        </Modal>
      )}
    </figure>
  )
}

function Example({ unit }: { unit: Article }) {
  const example = unit.example
  const [count, reveal] = useState(0)
  const [all, toggle] = useState(false)
  const done = count === example.work.length
  return (
    <section className="worked-story">
      <h2>
        <Telescope size={20} /> 自己算一遍
      </h2>
      <Prose text={example.given} />
      <div className="work-walk">
        <button className="link-quiet" disabled={all || !count} onClick={() => reveal(count - 1)}>
          <ChevronLeft size={14} />
          退一步
        </button>
        <span>
          {all ? example.work.length : count} / {example.work.length}
        </span>
        <button className="link-btn" aria-pressed={all} onClick={() => toggle(!all)}>
          {all ? '分步演算' : '展开全部'}
        </button>
        {!all && (
          <button className="primary-btn" onClick={() => reveal(done ? 0 : count + 1)}>
            {done ? '从头算' : count ? '揭晓下一步' : '揭晓第一步'}
            {done ? <RotateCcw size={15} /> : <ChevronRight size={15} />}
          </button>
        )}
      </div>
      <ol>
        {example.work.map((s, i) => (
          <li key={i} hidden={!all && i !== count - 1}>
            <i>{pad(i + 1)}</i>
            <div>
              <Prose text={boardText(s)} />
            </div>
          </li>
        ))}
      </ol>
      {(done || all) && (
        <div className="work-result">
          <Check size={17} />
          <div>
            <Prose text={example.result} />
          </div>
        </div>
      )}
    </section>
  )
}

function Reasoning({ unit }: { unit: Article }) {
  const { go, place } = useRoom()
  const at = (place.step || 1) - 1
  const [view, read] = useState<'steps' | 'example' | 'all'>('steps')
  const all = view === 'all'
  const [menu, show] = useState(false)
  const [basics, prepare] = useState(false)
  const rail = useRef<HTMLDivElement>(null)
  const { steps, figure } = unit,
    step = steps[at]
  const screen = unit.screens?.find((s) => s.step === at + 1)
  const cue = screen?.cue || joinStep(unit, at)
  const facts = useMemo(() => lessonNumbers(unit), [unit])
  const focus = (i: number) => {
    show(false)
    read('steps')
    if (i !== at) go({ ...place, step: i ? i + 1 : undefined }, undefined, true)
    if (rail.current && rail.current.getBoundingClientRect().top < 0)
      rail.current.scrollIntoView({ block: 'start' })
  }
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        view !== 'steps' ||
        document.querySelector('dialog[open]') ||
        !(e.target instanceof HTMLElement) ||
        e.target.closest('input,select,textarea,[contenteditable=true],.drawer') ||
        !['ArrowRight', 'ArrowLeft'].includes(e.key)
      )
        return
      e.preventDefault()
      const next = at + (e.key === 'ArrowRight' ? 1 : -1)
      if (next >= 0 && next < steps.length) focus(next)
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  })
  return (
    <section className="reasoning">
      {unit.checks?.length ? (
        <CheckList unit={unit} current={at + 1} jump={focus} />
      ) : (
        <ExamLink go={go} page={step.page} />
      )}
      <div className="play-tabs">
        <button aria-pressed={view === 'steps'} onClick={() => read('steps')}>
          <Presentation size={16} />
          分步演示
        </button>
        <button aria-pressed={view === 'example'} onClick={() => read('example')}>
          <Telescope size={16} />
          跟做例题
        </button>
        <button aria-pressed={all} onClick={() => read(all ? 'steps' : 'all')}>
          <List size={16} />
          连起来读
        </button>
        <button className="prior-switch" aria-expanded={basics} onClick={() => prepare(!basics)}>
          <BookOpen size={16} />
          预备知识
        </button>
      </div>
      {(basics || all) && (
        <div className="opening-bridge">
          <Prose text={unit.bridge} />
        </div>
      )}
      {view !== 'example' && (
        <>
          {all ? (
            <ol className="read-all">
              {steps.map((s, i) => {
                const bridge = unit.thread?.joins.find((j) => j.step === i + 1)?.text
                const pair = !unit.thread && constraint(unit, i, facts)
                return (
                  <li key={i}>
                    <h3>
                      {pad(i + 1)} · <Prose text={s.title} terms={false} />
                    </h3>
                    {bridge && (
                      <div className="screen-cue">
                        <Prose text={bridge} />
                      </div>
                    )}
                    {pair && (
                      <div className="screen-cue">
                        <Prose text={pair.lead + pair.reason} />
                      </div>
                    )}
                    <p>
                      <Prose text={boardText(s.body)} />
                    </p>
                    <p className="explain-why">
                      <Prose text={s.why} />
                    </p>
                    <Cite entry={s} />
                    <button className="link-btn" onClick={() => focus(i)}>
                      演示这一步 <ArrowRight size={15} />
                    </button>
                  </li>
                )
              })}
            </ol>
          ) : (
            <div className="lesson-stage" ref={rail}>
              <div className="step-toolbar">
                <button
                  className="step-index"
                  onClick={() => show(!menu)}
                  aria-expanded={menu}
                  title="选择推导步骤"
                  aria-label={'步骤目录，当前第 ' + (at + 1) + ' 步'}
                >
                  <List size={15} /> {pad(at + 1)} <span>/ {pad(steps.length)}</span>
                </button>
                <h2 aria-live="polite">
                  <Prose text={step.title} terms={false} />
                </h2>
                <div className="step-buttons">
                  <button
                    className="icon-btn"
                    aria-label="上一步"
                    title="上一步（←）"
                    disabled={at === 0}
                    onClick={() => focus(at - 1)}
                  >
                    <ChevronLeft size={17} />
                  </button>
                  {at === steps.length - 1 ? (
                    <button className="next-step" onClick={() => focus(0)}>
                      <RotateCcw size={15} />
                      再走一遍
                    </button>
                  ) : (
                    <button className="next-step" onClick={() => focus(at + 1)} title="下一步（→）">
                      下一步 <ChevronRight size={16} />
                    </button>
                  )}
                </div>
              </div>
              <div className="step-track">
                {steps.map((s, i) => (
                  <button
                    key={i}
                    aria-label={'第 ' + (i + 1) + ' 步：' + s.title}
                    title={pad(i + 1) + ' · ' + s.title}
                    aria-current={at === i ? 'step' : undefined}
                    className={i < at ? 'played' : ''}
                    onClick={() => focus(i)}
                  />
                ))}
              </div>
              {menu && (
                <div className="board-index">
                  {steps.map((s, i) => (
                    <button key={i} onClick={() => focus(i)} aria-pressed={i === at}>
                      <b>{pad(i + 1)}</b>
                      <span>
                        <Prose text={s.title} terms={false} />
                      </span>
                      <small>P{s.page}</small>
                    </button>
                  ))}
                </div>
              )}
              {cue && (
                <div className="screen-cue">
                  <Prose text={cue} />
                </div>
              )}
              <div className="screen-content" data-layout={screen?.layout} data-tone={screen?.tone}>
                <Blackboard at={at} unit={unit} jump={focus} />
                <div className="logic-detail" key={at}>
                  <div className="logic-prose">
                    <div className="key-state">
                      <LucideLightbulb size={17} />
                      <strong>
                        <Prose text={step.mark} />
                      </strong>
                    </div>
                    <div className="step-body">
                      <Prose text={boardText(step.body)} />
                    </div>
                    <div className="explain-why">
                      <div>
                        <Prose text={step.why} />
                      </div>
                    </div>
                    <Cite entry={step} />
                  </div>
                  <SourceImage
                    n={step.page}
                    caption={step.page === figure.page ? figure.caption : undefined}
                  />
                </div>
              </div>
              <div className="board-continue">
                {at > 0 && (
                  <button className="link-quiet" onClick={() => focus(at - 1)}>
                    <ChevronLeft size={15} />
                    回看上一步
                  </button>
                )}
                {at + 1 < steps.length ? (
                  <button className="link-btn" onClick={() => focus(at + 1)}>
                    <Prose text={steps[at + 1].title} terms={false} /> <ArrowRight size={15} />
                  </button>
                ) : (
                  <button
                    className="link-btn"
                    onClick={() => {
                      read('example')
                      rail.current?.closest('.reasoning')?.scrollIntoView({ block: 'start' })
                    }}
                  >
                    试一遍完整例题 <ArrowRight size={15} />
                  </button>
                )}
              </div>
            </div>
          )}
          {unit.tables
            ?.filter((t) => all || t.rows.some((r) => r.step === at + 1))
            .map((table, k) => (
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
                              onClick={(e) => {
                                focus(idx - 1)
                                e.currentTarget.closest('.reasoning')?.scrollIntoView({ block: 'start' })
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
          {all && (
            <div className="figure-note">
              <SourceImage n={figure.page} caption={figure.caption} />
            </div>
          )}
        </>
      )}
      <div hidden={view === 'steps'}>
        <Example unit={unit} />
      </div>
    </section>
  )
}

const lessonKindNames = {
  trace: '状态推演',
  compare: '对比辨析',
  flow: '流程解析',
  cycle: '循环推演',
} satisfies Record<Article['kind'], string>

export function StudioLesson({ unit, preview = false }: { unit: Article; preview?: boolean }) {
  const { deck, go, selectTerm, ask, config, terms } = useRoom()
  const lookup = useTermClick(selectTerm)
  const explained = new Set(unit.steps.map((s) => s.page))
  const uncited = unit.pages.filter((p) => !explained.has(p))
  return (
    <article className="studio-lesson" aria-label={'精讲：' + unit.title}>
      <div className="spread slide-kicker">
        <span>
          <i />
          {lessonKindNames[unit.kind]}
        </span>
        <button className="slide-source" onClick={() => go({ deck: deck.id, mode: 'page', n: unit.start })}>
          <FileText size={14} />
          原稿 {span(unit.start, unit.end)}
        </button>
      </div>
      <h1>
        <Prose text={unit.title} terms={false} />
      </h1>
      {!preview && <ReviewHint lesson={unit} />}
      <p className="opening-question">
        <Prose text={unit.question} />
      </p>
      <Reasoning unit={unit} />
      <div className="lesson-chips">
        {unit.terms.map((t) => (
          <button key={t.name} title={t.meaning} onClick={(e) => lookup(t.name, e.currentTarget)}>
            <Inline text={t.name} />
            {t.basis === 'inferred' && <small>补充</small>}
          </button>
        ))}
      </div>
      <section className="lesson-moral">
        <h2>本讲结论</h2>
        <p>
          <Prose text={conclusion(unit)} />
        </p>
        <p className="avoid">
          <CircleAlert size={17} />
          <span>
            <Prose text={unit.trap} />
          </span>
        </p>
      </section>
      {!!unit.reviewPrompts?.length && (
        <details className="words-in-context">
          <summary>
            原讲义思考题 · {unit.reviewPrompts.length} 题 <ArrowDown size={14} />
          </summary>
          {unit.reviewPrompts.map((text) => (
            <div key={text}>
              <Prose text={text} />
            </div>
          ))}
        </details>
      )}
      <details className="words-in-context">
        <summary>
          本讲词表 · {unit.terms.length} 个概念 <ArrowDown size={14} />
        </summary>
        {unit.terms.map((t) => (
          <div key={t.name}>
            <button className="link-btn" onClick={(e) => lookup(t.name, e.currentTarget)}>
              <Inline text={t.name} /> <Inline text={t.en} /> <ChevronRight size={15} />
            </button>
            <small>
              {t.basis === 'named' ? '原页有名称' : '根据上下文补充'}
              {terms.get(t.name)?.lesson ? '' : ' · 可对照课程词条'}
            </small>
            <p>
              <Prose detectMath text={t.meaning} />
            </p>
            <p>
              例如：
              <Prose detectMath text={t.example} />
            </p>
            <Cite entry={t} />
          </div>
        ))}
      </details>
      <details className="coverage-detail">
        <summary>
          对照原稿 · {explained.size} 页有逐步讲解
          {unit.doubts.length ? ' · ' + unit.doubts.length + ' 处待核' : ''}
          {uncited.length ? '，' + uncited.length + ' 页可回看' : ''}
        </summary>
        <p>高亮的是推导中直接引证的页面。{uncited.length ? '只列术语或待核项的页面不计入已讲。' : ''}</p>
        {unit.doubts.map((q, i) => (
          <p className="warn" key={i}>
            P{q.page} · <Prose text={q.reason} />
          </p>
        ))}
        <div>
          {unit.pages.map((n) => (
            <button
              key={n}
              className={explained.has(n) ? 'cited' : ''}
              onClick={() => go({ deck: deck.id, n, mode: 'page' })}
            >
              P{n}
            </button>
          ))}
        </div>
      </details>
      {(!reader || config.enabled) && !preview && (
        <div className="model-action">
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
          {config.enabled && <ModelSwitch />}
        </div>
      )}
      <footer className="lesson-origin">讲解来源：{origin(unit.provider)}</footer>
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
  if (p.unclearScan) return '图中文字没认清，请对照原图'
  if (p.substitutionRisk) return p.substitutionHint ? '代入关系待核' : '代入关系待核：原句是把前者代入后者'
  const language = !p.flag
    ? ''
    : p.flag === 'original'
      ? '保留原文'
      : p.flag === 'split'
        ? '分段机译，核对语序'
        : '译文待核'
  return [
    p.mathMissing
      ? '译文的公式与原稿对不上，以原句为准'
      : p.reflow
        ? '已拼回跨行公式，旧译待核'
        : p.repaired
          ? '英文连字已修正，旧译待核'
          : language,
    !p.repaired && p.broken && '原文缺字',
    p.ocr && '图片识字',
  ]
    .filter(Boolean)
    .join(' · ')
}

function retained(p: Segment) {
  return p.type === 'keep' || p.method === 'keep'
}

// Keep uncertain diagram labels together with a single warning. Never
// hide a search hit, or collapse a formula while its source is hidden.
function groupSegments(parts: Segment[], fold: boolean, reviewing: boolean): (Segment | Segment[])[] {
  if (!fold) return parts
  const groups: (Segment | Segment[])[] = []
  let pending: Segment[] = []
  function flush() {
    if (pending.length >= 4) groups.push(pending)
    else groups.push(...pending)
    pending = []
  }
  for (const p of parts) {
    if (
      (!reviewing && p.unclearScan) ||
      (retained(p) && !p.flag && !needsSource(p) && !p.fromPage && !p.continues)
    ) {
      if (pending.length && !!pending[0].unclearScan !== !!p.unclearScan) flush()
      pending.push(p)
    } else {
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
          <ServiceDownload
            title="下载双语 PDF"
            aria-label="下载双语 PDF"
            download={deck.title + ' · 中英对照.pdf'}
            href={'/api/' + root + '/parallel.pdf'}
          >
            <Download size={16} /> PDF
          </ServiceDownload>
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
              {regions(row.parts, row.mathBlocks).map(({ parts, box }, group) => {
                if (box !== undefined) {
                  const label = parts.map((s) => s.en).join('\n')
                  const hit =
                    (!!lower || !!scope) &&
                    parts.some(
                      (s) =>
                        includesText(s, lower) &&
                        (!scope ||
                          (scope === 'translation' && s.flag) ||
                          (scope === 'source' && (needsSource(s) || row.noText)) ||
                          (scope === 'all' && (s.flag || needsSource(s) || row.noText))),
                    )
                  if (!box && !hit)
                    return (
                      <details key={group} className="parallel-originals">
                        <summary>页脚与页码</summary>
                        <p>{label}</p>
                      </details>
                    )
                  return (
                    <div key={group} className={'parallel-part parallel-equation' + (hit ? ' match' : '')}>
                      {box && <Clip did={deck.id} page={page} label={label} box={box} />}
                      {hit && (
                        <details className="parallel-originals" open>
                          <summary>查看匹配的原始句段</summary>
                          {parts.map((s, j) => (
                            <p key={j}>
                              {s.en}
                              {s.zh && s.zh !== s.en ? ' · ' + s.zh : ''}
                            </p>
                          ))}
                        </details>
                      )}
                    </div>
                  )
                }
                return groupSegments(parts, source && both && !lower && !row.noText, !!scope).map((p, i) => {
                  if (Array.isArray(p)) {
                    return (
                      <details key={page.n + ':' + i} className="parallel-originals">
                        <summary>
                          {p[0].unclearScan ? '图中文字没认清，请对照原图' : '原稿中的公式与标记'} ·{' '}
                          {p.length} 段
                        </summary>
                        {p.map((item, j) => (
                          <p key={j} lang="en">
                            {item.en}
                            {item.unclearScan && item.zh && item.en !== item.zh && ' · 旧译待核：' + item.zh}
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
                  if (
                    keep &&
                    !flag &&
                    source &&
                    !both &&
                    !match &&
                    !p.mathRuns?.length &&
                    !/[$\\=∑√±∫Ωθ↔≤×>]/.test(p.en)
                  )
                    return null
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
                      {(both || !p.zh || keep || flag || (lower && match)) && (
                        <p lang="en">
                          <TextWithMath
                            did={deck.id}
                            page={page}
                            terms={false}
                            text={p.en}
                            runs={p.mathRuns}
                          />
                        </p>
                      )}
                      {p.substitutionHint && (
                        <p>
                          建议读作：
                          <TextWithMath
                            did={deck.id}
                            page={page}
                            text={p.substitutionHint}
                            runs={p.mathRuns}
                          />
                        </p>
                      )}
                      {!!p.zh &&
                        !keep &&
                        (p.mathMissing || p.substitutionRisk || p.unclearScan ? (
                          <details className="parallel-originals" open={!!(lower && match)}>
                            <summary>展开待核译文</summary>
                            <p>
                              <TextWithMath did={deck.id} page={page} text={p.zh} runs={p.zhRuns} />
                            </p>
                          </details>
                        ) : (
                          <p>
                            <TextWithMath
                              did={deck.id}
                              page={page}
                              text={p.zh}
                              runs={p.zhRuns ?? p.mathRuns}
                            />
                          </p>
                        ))}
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
                })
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
