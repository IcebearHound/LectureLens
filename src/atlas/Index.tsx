import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, FileCheck2, ListFilter, Map as MapIcon, Search, X } from 'lucide-react'
import { norm, useRoom } from '../model'
import { forPage } from '../practice/courseExamples'
import { type Atlas, type AtlasDeck, type AtlasPage, type Segment, span, pathTo, isCaution } from './model'

const filters = { segments: '片段', notes: '补讲', pages: '原页', review: '校对' }
type Filter = keyof typeof filters
type PageRef = { d: AtlasDeck; p: AtlasPage }
type Row = { n: number; start: number; end: number; title: string; lead?: string; active?: boolean }
export type Jump = (did: string, n: number) => void

// These signals can overlap: a worked example is still worth finding
// when the learner looks specifically for diagrams or animated steps.
const facets = {
  all: '全部原页',
  key: '重点',
  example: '例题与演示',
  method: '算法',
  code: '代码',
  rehearsal: '可推演例题',
  tables: '原表与练习',
  verify: '优先关系验算',
  flow: '数据流复算',
  itemTrace: 'LR 项目核对',
  steps: '分步演示',
  links: '含多条连线',
  formulas: '原稿公式',
}
type Facet = keyof typeof facets

function issueLabel(data: Atlas, p: AtlasPage) {
  return (
    p.issues.map((id) => data.issues[id]).join('、') ||
    (isCaution(p) ? '原稿疑点' : p.edit ? '我的校正' : p.metrics.overprint >= 10 ? '文字叠印' : '已核读')
  )
}
function PageRow({ row, active, jump }: { row: Row; active: boolean; jump: () => void }) {
  return (
    <button className="index-item" aria-current={active ? 'location' : undefined} onClick={jump}>
      <small>{span(row)}</small>
      <span>
        {row.lead && <em>{row.lead}</em>}
        {row.title}
      </span>
    </button>
  )
}
const choose = (s: Segment, d: AtlasDeck) =>
  d.pages.slice(s.start - 1, s.end).find((p) => p.issues.length)?.n || s.start

export function AtlasIndex({
  data,
  d,
  p,
  jump,
  close,
}: {
  data: Atlas
  d: AtlasDeck
  p: AtlasPage
  jump: Jump
  close?: () => void
}) {
  const { course, book } = useRoom()
  const [filter, set] = useState<Filter>('segments')
  const [search, type] = useState('')
  const [extra, view] = useState('attention')
  const [facet, select] = useState<Facet>('all')
  const [expanded, expand] = useState<string[]>([d.id])
  const holder = useRef<HTMLDivElement>(null)
  const q = norm(useDeferredValue(search))
  const results = useMemo(() => {
    if (!q) return
    const direct = q.match(/^(?:(?:第)?0?(\d+)(?:[.:：／/]|章))?[p页]?(\d+)页?$/)
    const map = new Map<string, Row[]>()
    for (const deck of data.decks) {
      const source = book.decks.find((db) => db.id === deck.id)!
      const rows: Row[] = []
      for (const s of deck.segments) {
        for (const page of deck.pages.slice(s.start - 1, s.end)) {
          const n = page.n
          const text = source.pages[n - 1]
          const match = direct
            ? (!direct[1] || Number(direct[1]) === Number(deck.code)) && n === Number(direct[2])
            : norm(
                [
                  s.title,
                  page.label,
                  page.note,
                  page.edit?.note,
                  page.edit?.question,
                  ...page.cards.map((i) => deck.cards[i].title + ' ' + deck.cards[i].body),
                  ...text.terms,
                  text.text,
                  text.ocr,
                  ...(text.formulas || []),
                ].join(' '),
              ).includes(q)
          if (match) rows.push({ n, start: n, end: n, title: page.label || s.title })
        }
      }
      if (rows.length) map.set(deck.id, rows)
    }
    return map
  }, [q, data, book])
  const reviews = useMemo(() => {
    const all: PageRef[] = data.decks.flatMap((d) => d.pages.map((p) => ({ d, p })))
    const flagged = all.filter(({ p }) => p.issues.length || isCaution(p)).sort((a, b) => b.p.rank - a.p.rank)
    return {
      attention: flagged,
      steps: flagged.filter(({ p }) => p.action === 'replay' || p.action === 'compare'),
      paired: all.filter(({ p }) => p.examplePage),
      vision: data.plan.flatMap((batch) => {
        const d = data.decks.find((x) => x.id === batch.deck)
        return d ? [{ d, p: d.pages[batch.pages[0] - 1] }] : []
      }),
      cautions: all.filter(({ p }) => isCaution(p)),
      manual: all.filter(({ p }) => p.edit),
      checked: all.filter(({ p }) => p.checked),
      collisions: all.filter(({ p }) => p.metrics.overprint >= 10),
      empty: all.filter(({ p }) => !p.metrics.native),
    }
  }, [data])
  const features = useMemo(() => {
    if (filter !== 'pages') return
    const count = new Map<Facet, number>()
    const visible = new Set<AtlasPage>()
    for (const deck of data.decks) {
      const src = book.decks.find((x) => x.id === deck.id)!
      const matched = results && new Set(results.get(deck.id)?.map((r) => r.n))
      for (const page of deck.pages) {
        if (matched && !matched.has(page.n)) continue
        const keys: Facet[] = ['all']
        if (page.priority === 'key') keys.push('key')
        if (page.role === 'method' || page.role === 'code') keys.push(page.role)
        if (['example', 'step'].includes(page.role)) keys.push('example')
        if (forPage(src, page.n) || page.itemTrace) keys.push('rehearsal')
        if (page.itemTrace) keys.push('itemTrace')
        if (page.metrics.tables) keys.push('tables')
        if (page.metrics.tableChecks) keys.push('verify')
        if (page.flow) keys.push('flow')
        if (page.metrics.steps) keys.push('steps')
        if (page.metrics.connectors >= 2) keys.push('links')
        if (page.metrics.formulas) keys.push('formulas')
        for (const key of keys) count.set(key, (count.get(key) || 0) + 1)
        if (keys.includes(facet)) visible.add(page)
      }
    }
    return { count, visible }
  }, [filter, data, book, results, facet])
  const rows = useMemo(
    () =>
      data.decks
        .map((deck) => {
          let items: Row[]
          if (features)
            items = deck.pages
              .filter((x) => features.visible.has(x))
              .map((x) => ({
                n: x.n,
                start: x.n,
                end: x.n,
                title: x.label || data.roles[x.role],
                lead:
                  facet === 'itemTrace' && x.itemTrace
                    ? x.itemTrace.mode +
                      ' · ' +
                      x.itemTrace.states.length +
                      ' 个状态' +
                      (x.itemTrace.moves.some((m) => m.symbol !== m.printed) ? ' · 标记有差异' : '')
                    : facet === 'flow' && x.flow
                      ? x.flow.checks[0].name +
                        (x.avoidTables?.length ? ' · 发现差异' : ' · ' + x.flow.blocks.length + ' 个基本块')
                      : x.metrics.inconsistentArrows
                        ? '连线与优先关系不符 · 对照原图'
                        : facet === 'links'
                          ? x.metrics.arrows
                            ? x.metrics.arrows + ' 条箭头可追踪'
                            : '检查原生连线'
                          : facet === 'tables' || facet === 'verify'
                            ? x.metrics.ruleViolations
                              ? '优先函数 · ' + x.metrics.ruleViolations + ' 格不符'
                              : x.metrics.tables + ' 张表 · 可练 ' + x.metrics.drillCells + ' 格'
                            : undefined,
              }))
          else if (results) items = results.get(deck.id) || []
          else if (filter === 'notes') {
            items = deck.cards.map((c) => ({ ...c, n: c.start }))
            for (const page of deck.pages)
              if (page.edit?.note || page.edit?.question)
                items.push({ start: page.n, end: page.n, n: page.n, title: page.label, lead: '我的校正' })
            items.sort((a, b) => a.n - b.n)
          } else
            items = deck.segments
              .filter((s) => s.priority !== 'meta')
              .map((s) => ({ ...s, n: choose(s, deck) }))
          return { deck, items }
        })
        .filter((g) => g.items.length),
    [data, results, filter, features],
  )
  useEffect(() => {
    expand([d.id])
  }, [d.id, filter])
  useEffect(() => {
    const parent = holder.current
    if (!parent) return
    if (q) {
      parent.scrollTop = 0
      return
    }
    const el =
      parent.querySelector<HTMLElement>('[aria-current=location]') ||
      parent.querySelector<HTMLElement>('[aria-current=step]')
    if (!el) {
      parent.scrollTop = 0
      return
    }
    if (
      el.offsetTop < parent.scrollTop + 35 ||
      el.offsetTop + el.offsetHeight > parent.scrollTop + parent.clientHeight - 30
    )
      parent.scrollTop = Math.max(0, el.offsetTop - parent.clientHeight * 0.32)
  }, [d.id, p.n, filter, facet, extra, q, data, expanded])
  const review = reviews[extra as keyof typeof reviews]
  const noRows = !results && filter === 'review' ? !review.length : !rows.length
  const amount = rows.reduce((sum, r) => sum + r.items.length, 0)
  return (
    <aside className="atlas-index">
      <div className="index-meta">
        <div className="spread">
          <h2>
            <MapIcon size={20} />
            知识地图
          </h2>
          {close && (
            <button className="icon-btn" onClick={close} aria-label="收起地图目录">
              <X size={18} />
            </button>
          )}
        </div>
        <p title={course.name}>
          {course.name} · {data.decks.length} 份课件 · {data.stats.pages.toLocaleString()} 页
        </p>
      </div>
      <label className="atlas-search">
        <Search size={16} />
        <input
          aria-label="搜索知识地图"
          placeholder="主题、术语或页码，如 4:28"
          type="search"
          value={search}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <div className="index-modes">
        {(Object.keys(filters) as Filter[]).map((key) => (
          <button
            key={key}
            aria-pressed={(!q || key === 'pages') && filter === key}
            onClick={() => {
              set(key)
              if (key !== 'pages') type('')
              else if (filter === 'pages') select('all')
            }}
          >
            {filters[key]}
            {key === 'review' && !!reviews.attention.length && <i />}
          </button>
        ))}
      </div>
      {features ? (
        <div className="index-sort">
          <ListFilter size={15} />
          <select aria-label="原页筛选" value={facet} onChange={(e) => select(e.target.value as Facet)}>
            {(Object.keys(facets) as Facet[]).map((k) => (
              <option key={k} value={k}>
                {facets[k]} · {features.count.get(k) || 0} 页
              </option>
            ))}
          </select>
          {results && (
            <button className="link-btn" onClick={() => type('')}>
              清空
            </button>
          )}
        </div>
      ) : results ? (
        <div className="index-sort">
          <span>找到 {amount} 页</span>
          <button className="link-btn" onClick={() => type('')}>
            清空
          </button>
        </div>
      ) : filter === 'review' ? (
        <>
          <div className="index-sort">
            <ListFilter size={15} />
            <select aria-label="校对筛选" value={extra} onChange={(e) => view(e.target.value)}>
              <option value="attention">待核与疑点 · {reviews.attention.length}</option>
              <option value="cautions">原稿疑点 · {reviews.cautions.length}</option>
              <option value="steps">先看分步 · {reviews.steps.length}</option>
              <option value="paired">算法配例题 · {reviews.paired.length} 页</option>
              <option value="vision">本机核图建议 · {reviews.vision.length} 组</option>
              <option value="manual">我的校正 · {reviews.manual.length}</option>
              <option value="empty">无原生文字 · {reviews.empty.length}</option>
              <option value="collisions">疑似叠印 · {reviews.collisions.length}</option>
              <option value="checked">已对图核读 · {reviews.checked.length}</option>
            </select>
          </div>
          {extra === 'attention' && (
            <p className="index-help">
              待核 {data.stats.pending} 页，含重点 {data.stats.priority} 页。
              {data.stats.pending > 0 ? (
                <>
                  {data.stats.replayFirst} 页先看分步，
                  {data.stats.exampleFirst ? data.stats.exampleFirst + ' 页先对照例题，' : ''}
                  {data.stats.vision} 页可选本机核图。
                </>
              ) : (
                '原稿疑点单列保留。'
              )}
            </p>
          )}
          {extra === 'vision' && (
            <p className="index-help">
              {data.plan.length ? (
                <>按优先级列出 {data.stats.vision} 页。逐组确认，每组至多调用 1 次。也可只看原图。</>
              ) : (
                '暂无需要本机模型的页面。仍可手动选页。'
              )}
            </p>
          )}
        </>
      ) : null}
      <div className="index-scroll" ref={holder}>
        {noRows ? (
          <div className="index-blank">
            <FileCheck2 size={22} />
            {features
              ? '没有符合条件的原页，换个筛选条件试试。'
              : results
                ? '没找到匹配页，试试更短的词。'
                : filter === 'review'
                  ? '这个筛选下没有待阅页面。'
                  : filter === 'notes'
                    ? '暂无补讲。可在原页校正中补写讲解或自测。'
                    : '暂时没有教学片段，切换到「原页」查看。'}
          </div>
        ) : filter === 'review' && !results ? (
          review.map(({ d: deck, p: page }) => {
            const batch = extra === 'vision' && page.batch ? data.plan[page.batch - 1] : undefined
            const end = batch?.pages.at(-1) ?? page.n
            return (
              <PageRow
                key={pathTo(deck.id, page.n)}
                row={{
                  n: page.n,
                  start: page.n,
                  end,
                  title: page.label,
                  lead:
                    (deck.code && deck.code !== 'exam' ? deck.code : deck.title) +
                    ' · ' +
                    (batch
                      ? '建议 ' + page.batch + ' · ' + (batch.mode === 'detail' ? '单页原图' : '小图辨认')
                      : issueLabel(data, page)),
                }}
                active={deck.id === d.id && p.n >= page.n && p.n <= end}
                jump={() => jump(deck.id, page.n)}
              />
            )
          })
        ) : (
          rows.map(({ deck, items }) => {
            const open = results ? true : expanded.includes(deck.id)
            return (
              <div key={deck.id} className="index-group">
                <button
                  className="index-chapter"
                  aria-current={deck.id === d.id ? 'step' : undefined}
                  aria-expanded={open}
                  onClick={() => {
                    if (results) {
                      jump(deck.id, items[0].n)
                      return
                    }
                    expand(open ? expanded.filter((s) => s !== deck.id) : [...expanded, deck.id])
                  }}
                >
                  {deck.code && deck.code !== 'exam' && <em>{deck.code}</em>}
                  <b>{deck.title}</b>
                  <small>{items.length}</small>
                  {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>
                {open &&
                  items.map((row, i) => (
                    <PageRow
                      key={i}
                      row={row}
                      active={deck.id === d.id && p.n >= row.start && p.n <= row.end}
                      jump={() => jump(deck.id, row.n)}
                    />
                  ))}
              </div>
            )
          })
        )}
      </div>
      <div className="index-footer">
        <button
          aria-label="查看教学片段"
          onClick={() => {
            type('')
            set('segments')
          }}
        >
          <b>{data.stats.teaching}</b>教学片段
        </button>
        <button
          aria-label="查看补讲"
          onClick={() => {
            type('')
            set('notes')
          }}
        >
          <b>{data.stats.cards}</b>原稿补讲
        </button>
        <button
          aria-label="查看图文核读"
          onClick={() => {
            type('')
            set('review')
            view('checked')
          }}
        >
          <b>{data.stats.reviewed}</b>图文核读
        </button>
      </div>
    </aside>
  )
}
