import { Inline, Prose } from './Prose'
import { reader } from './lens/portable'
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookA,
  BookOpenCheck,
  Bookmark,
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Clock3,
  CornerDownLeft,
  Download,
  Layers3,
  LibraryBig,
  NotebookPen,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Target,
  Zap,
  X,
} from 'lucide-react'
import { Blank, Modal, SourceLink, StarTerm, NoteEditor } from './common'
import { TermInfo } from './Details'
import { inkKey, inkLabels, slideInk } from './slideInk'
import { DefinitionText } from './DefinitionText'
import { exportAnnotations } from './selectionRecords'
import { termEnglish, termMatch, termTitle } from './termTokens'
import { BatchEditor, eligible } from './BatchEditor'
import { quickPractice, type Card } from './focus'
import { pathTo, personalNote, supplementId, useAtlas } from './atlas/model'
import { lessonTerms } from './studio/types'
import { conclusion, stepText } from './studio/derive'
import { PathEntry, paths } from './practice/Paths'
import {
  type Deck,
  type Place,
  type Term,
  type Review,
  type Study,
  asPlace,
  download,
  flatten,
  localDay,
  norm,
  literal,
  placeKey,
  pptPlace,
  lessonPlace,
  refLabel,
  reviewTime,
  schedule,
  useRoom,
} from './model'

export function PageTitle({
  title,
  label,
  children,
}: {
  title: string
  label?: string
  children?: ReactNode
}) {
  const { course, open } = useRoom()
  return (
    <div className="view-top">
      <div>
        <button className="link-quiet" onClick={() => open('library')}>
          <LibraryBig size={15} />
          {course.name}
          <ChevronsUpDown size={14} />
        </button>
        <div className="row">
          <h1>{title}</h1>
          {label && <span>{label}</span>}
        </div>
      </div>
      <div className="row">{children}</div>
    </div>
  )
}

export function FilterBox({
  query,
  change,
  placeholder,
}: {
  query: string
  change: (v: string) => void
  placeholder: string
}) {
  return (
    <div className="filter">
      <Search size={17} />
      <input
        type="search"
        value={query}
        onChange={(e) => change(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
    </div>
  )
}

function ChapterSelect({ value, set }: { value: string; set: (v: string) => void }) {
  const { book } = useRoom()
  return (
    <div className="select-wrap">
      <select aria-label="范围" value={value} onChange={(e) => set(e.target.value)}>
        <option value="">全部资料</option>
        {book.decks.map((d) => (
          <option value={d.id} key={d.id}>
            {d.code && d.code !== 'exam' ? d.code + ' · ' : ''}
            {d.title}
          </option>
        ))}
      </select>
      <ChevronDown size={15} />
    </div>
  )
}

export function BrowseTerms({ refresh }: { refresh: () => Promise<void> }) {
  const { book, route, open, navigate, state, course, mobile } = useRoom()
  const { data } = useAtlas()
  const clues = useMemo(() => new Map(Object.entries(data?.implicit || {})), [data])
  const first = useMemo(() => new Map(Object.entries(data?.firstLook || {})), [data])
  const [origin, pickOrigin] = useState('')
  const [scope, range] = useState('')
  const glossary = useMemo(() => lessonTerms(book.decks, scope), [book, scope])
  const sources = useMemo(() => {
    const labels = {
      course: '课程词表',
      definition: '原文定义',
      excerpt: '摘录',
      scan: '图片识字',
      user: '我的词条',
      assist: 'AI 辅助',
    }
    const counts = new Map<string, number>()
    for (const t of book.terms) counts.set(t.source, (counts.get(t.source) || 0) + 1)
    const filters =
      counts.size > 1
        ? Object.entries(labels).flatMap(([id, title]) =>
            counts.has(id) ? [{ id, title, size: counts.get(id)! }] : [],
          )
        : []
    if (clues.size) filters.unshift({ id: 'implicit', title: '隐含概念', size: clues.size })
    if (first.size && first.size < book.terms.length)
      filters.unshift({ id: 'first', title: '先学', size: first.size })
    if (glossary.length) filters.push({ id: 'lesson', title: '精讲词表', size: glossary.length })
    return filters
  }, [book, clues, first, glossary])
  const activeSource = sources.some((s) => s.id === origin) ? origin : ''
  const [q, change] = useState(''),
    [star, setStar] = useState(false)
  const [batch, showBatch] = useState(false)
  const query = norm(useDeferredValue(q))
  const filtered = useMemo(() => {
    const target = book.decks.find((d) => d.id === scope)
    const inDeck = new Set(target?.pages.flatMap((p) => p.terms))
    target?.guides.forEach((g) => g.terms.forEach((n) => inDeck.add(n)))
    const list = (activeSource === 'lesson' ? glossary : book.terms).filter(
      (t) =>
        (!scope || t.deck === scope || inDeck.has(t.name)) &&
        (!activeSource ||
          activeSource === 'lesson' ||
          (activeSource === 'implicit'
            ? clues.has(t.name)
            : activeSource === 'first'
              ? first.has(t.name)
              : activeSource === t.source)) &&
        (!star || state['star:' + t.name]) &&
        (!query || termMatch(t, query)),
    )
    if (!book.decks.some((d) => d.code)) {
      const order = new Map(book.decks.map((d, i) => [d.id, i]))
      const level = (t: Term) =>
        first.has(t.name) ? 0 : t.source === 'scan' ? 3 : t.source === 'excerpt' ? 2 : 1
      list.sort(
        (a, b) =>
          level(a) - level(b) ||
          (order.get(a.deck) ?? Infinity) - (order.get(b.deck) ?? Infinity) ||
          a.page - b.page ||
          Number(b.source === 'definition') - Number(a.source === 'definition'),
      )
    }
    return list
  }, [scope, book, star, state, query, activeSource, clues, first, glossary])
  const item = (route.term && filtered.find((t) => t.name === route.term)) || filtered[0]
  const container = useRef<HTMLDivElement>(null)
  const [reading, read] = useState(!!route.term)
  const active = item
  useEffect(() => {
    const row = container.current?.querySelector('button[aria-pressed=true]')
    if (row && container.current) {
      const parent = container.current,
        r = row.getBoundingClientRect(),
        box = parent.getBoundingClientRect()
      if (r.top < box.top || r.bottom > box.bottom)
        parent.scrollTop += r.top - box.top - parent.clientHeight * 0.25
    }
  }, [route.term, reading])
  useEffect(() => {
    if (route.term) {
      read(true)
      if (!filtered.find((t) => t.name === route.term)) {
        range('')
        change('')
        setStar(false)
        pickOrigin('')
      }
    }
  }, [route.term])
  const exportTerms = () => {
    const esc = (s: string) => '"' + (/^[=+\-@\t\r]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"'
    const lines = [
      ['术语', '英文', '释义', '示例', '易混点', '出处', '原稿对照', '对照页', '先学依据'],
      ...filtered.map((t) => {
        const clue = clues.get(t.name)
        return [
          termTitle(t),
          termEnglish(t),
          t.meaning,
          t.example,
          t.tip,
          (t.lesson ? '精讲释义 · ' : '') +
            (book.decks.find((d) => d.id === t.deck)?.title || '') +
            (t.page ? ' p.' + t.page : ''),
          clue?.reason || '',
          clue ? 'p.' + clue.n + (clue.step ? ' 第 ' + clue.step + ' 步' : '') : '',
          first.get(t.name)?.join('；') || '',
        ]
      }),
    ]
    download(course.name + '-术语.csv', lines.map((r) => r.map(esc).join(',')).join('\r\n'))
  }
  return (
    <main className="explore">
      <div className="view-wrap">
        <PageTitle title="术语库" label={book.terms.length + ' 个术语'}>
          <button className="outline-btn optional" onClick={exportTerms} disabled={!filtered.length}>
            <Download size={16} />
            导出词表
          </button>
          {!reader && (
            <button className="primary-btn" onClick={() => open('custom')}>
              <Plus size={17} />
              添加术语
            </button>
          )}
        </PageTitle>
        <div className={'directory' + (reading ? ' mobile-reading' : '')}>
          <section className="term-index">
            <div className="filter-bar">
              <FilterBox query={q} change={change} placeholder="搜索术语、缩写或英文名" />
              <div className="spread">
                <ChapterSelect value={scope} set={range} />
                <button className="filter-saved" aria-pressed={star} onClick={() => setStar(!star)}>
                  <Star size={15} fill={star ? 'currentColor' : 'none'} />
                  已收藏
                </button>
              </div>
              {!!sources.length && (
                <div className="term-sources" role="group" aria-label="释义来源">
                  {sources.map(({ id, title, size }) => (
                    <button
                      key={id}
                      aria-pressed={activeSource === id}
                      onClick={() => pickOrigin(activeSource === id ? '' : id)}
                    >
                      {title} <span>{size}</span>
                    </button>
                  ))}
                  {activeSource === 'implicit' && (
                    <small>从图、例题和公式读懂来源页正文没直接写出的术语。</small>
                  )}
                  {activeSource === 'lesson' && (
                    <small>同名词只列一次。可回精讲看具体用法，核对后再收入正式词表。</small>
                  )}
                  {activeSource === 'first' && (
                    <small>优先看题型、作业涉及的词，反复使用的概念和有专页定义的术语。</small>
                  )}
                </div>
              )}
            </div>
            <div className="term-list" ref={container}>
              {filtered.map((t) => (
                <button
                  aria-pressed={item?.name === t.name}
                  key={t.name}
                  onClick={() => {
                    read(true)
                    navigate('terms', t.name)
                  }}
                >
                  <div>
                    <b>
                      <Inline text={termTitle(t)} />
                    </b>
                    {termEnglish(t) && (
                      <span>
                        <Inline text={termEnglish(t)} />
                      </span>
                    )}
                  </div>
                  {!!state['star:' + t.name] && <Star size={14} className="favorited" fill="currentColor" />}
                  <ChevronRight size={16} />
                </button>
              ))}
              {!filtered.length && <p className="empty-text">没有匹配的术语</p>}
            </div>
            <div className="list-stats spread">
              <small>当前范围 · {filtered.length} 个术语</small>
              {!reader && activeSource !== 'lesson' && filtered.some(eligible) && (
                <button className="link-btn" onClick={() => showBatch(true)}>
                  <Sparkles size={14} />
                  批量补全
                </button>
              )}
            </div>
          </section>
          <div className="term-page" key={active?.name || ''}>
            {mobile && (
              <button className="link-btn back-terms" onClick={() => read(false)}>
                <ChevronLeft size={15} />
                全部术语
              </button>
            )}
            {active ? (
              <TermInfo item={active} full />
            ) : (
              <Blank icon={<BookA />} title="没有匹配的术语" text="换个关键词或切换课件试试。" />
            )}
          </div>
        </div>
        {batch && <BatchEditor items={filtered} close={() => showBatch(false)} refresh={refresh} />}
      </div>
    </main>
  )
}

type Found = {
  title: string
  subtitle: string
  type: '术语' | '精讲' | '原页' | '公式' | '笔记' | '作业' | '实验' | '教材'
  place?: Place
  term?: string
  score: number
}
export function SearchDialog({ close }: { close: () => void }) {
  const { book, go, navigate, names, course, state } = useRoom()
  const [input, set] = useState(''),
    [active, highlight] = useState(0),
    [filter, category] = useState('全部')
  const [limit, more] = useState(45)
  const scroll = useRef<HTMLDivElement>(null)
  const deferred = useDeferredValue(input)
  const query = norm(deferred)
  const symbols = literal(deferred)
  const mathOnly = filter === '公式'
  const hasMath = useMemo(() => book.decks.some((d) => d.pages.some((p) => p.formulas?.length)), [book])
  const screens = useMemo(
    () =>
      new Map(
        book.decks.flatMap((d) =>
          (d.lessons || []).map((unit) => [unit, stepText(unit).map((row) => row.map(norm))] as const),
        ),
      ),
    [book],
  )
  const all = useMemo(() => {
    const found: Found[] = []
    if (mathOnly) {
      for (const d of book.decks) {
        for (const p of d.pages) {
          const lines = p.formulas?.filter((s) => literal(s).includes(symbols))
          if (!lines?.length) continue
          const exact = lines.find((s) => literal(s) === symbols)
          found.push({
            type: '公式',
            title: exact || lines[0],
            subtitle:
              refLabel(d, p.n) + ' · ' + p.title + (lines.length > 1 ? ' · 共 ' + lines.length + ' 条' : ''),
            place: { deck: d.id, n: p.n, mode: 'page' },
            score: exact ? 10 : 6,
          })
        }
      }
      return found.sort((a, b) => b.score - a.score)
    }
    for (const term of book.terms)
      if (termMatch(term, query)) {
        found.push({
          type: '术语',
          title: termTitle(term),
          term: term.name,
          subtitle: [termEnglish(term), term.meaning].filter(Boolean).join(' · '),
          score: [term.name, term.en, ...term.aliases].some((n) => norm(n) === query) ? 10 : 8,
        })
      }
    for (const term of lessonTerms(book.decks))
      if (termMatch(term, query)) {
        found.push({
          type: '术语',
          title: term.name,
          subtitle: '精讲词表 · ' + term.meaning,
          place: { deck: term.deck, mode: 'lesson', n: 1, article: term.article },
          term: term.name,
          score: [term.name, term.en].some((n) => norm(n) === query) ? 9 : 6,
        })
      }
    for (const deck of book.decks) {
      const type = ({ lecture: '原页', lab: '实验', homework: '作业', textbook: '教材' } as const)[deck.kind]
      if (norm(deck.title + ' ' + deck.filename).includes(query))
        found.push({
          type,
          title: deck.title,
          subtitle: deck.filename + ' · ' + deck.count + ' 页',
          place: { deck: deck.id, n: 1, mode: 'page' },
          score: norm(deck.title) === query ? 10 : 8,
        })
      for (const task of deck.tasks) {
        if (!norm(task.label + task.title).includes(query)) continue
        found.push({
          type: task.kind === 'lab' ? '实验' : '作业',
          title: task.title === task.label ? task.title : task.label + ' · ' + task.title,
          subtitle: refLabel(deck, task.n),
          place: { deck: deck.id, n: task.n, mode: 'page' },
          score: 10,
        })
      }
      for (const t of deck.toc) {
        if (!norm(t.title).includes(query)) continue
        found.push({
          type,
          title: t.title,
          subtitle: refLabel(deck, t.n),
          place: { deck: deck.id, n: t.n, mode: 'page' },
          score: 9,
        })
      }
      if (deck.kind === 'lecture')
        for (const [i, g] of deck.guides.entries()) {
          const strong = norm(g.title).includes(query)
          if (
            strong ||
            norm(g.section + g.summary + g.terms.join(' ') + g.steps.flat().join(' ') + g.tip).includes(query)
          )
            found.push({
              type: '精讲',
              title: g.title,
              subtitle: deck.title + ' · ' + g.section,
              place: { deck: deck.id, n: i + 1, mode: 'guide' },
              score: strong ? 9 : 6,
            })
        }
      for (const [i, unit] of (deck.lessons || []).entries()) {
        const strong = norm(unit.title + ' ' + unit.question).includes(query)
        const step = strong ? -1 : screens.get(unit)!.findIndex((row) => row.some((s) => s.includes(query)))
        const gist =
          !strong && step < 0 && unit.thread?.gist && norm(unit.thread.gist).includes(query)
            ? unit.thread.gist
            : ''
        const takeaway = conclusion(unit)
        if (
          strong ||
          step >= 0 ||
          gist ||
          norm(
            [
              unit.bridge,
              unit.takeaway,
              takeaway,
              ...unit.terms.map((t) => t.name + t.en + t.meaning + t.example),
              unit.quiz.q,
              unit.quiz.why,
              unit.figure.caption,
              unit.example.given,
              ...unit.example.work,
              unit.example.result,
              unit.trap,
            ].join(' '),
          ).includes(query)
        ) {
          found.push({
            type: '精讲',
            title: unit.title,
            subtitle:
              deck.title +
              ' · ' +
              (step >= 0
                ? '第 ' + (step + 1) + ' 步 · ' + unit.steps[step].title
                : gist
                  ? '本节总结 · ' + gist
                  : takeaway),
            place: {
              ...lessonPlace(deck, i + 1),
              ...(step >= 0 ? { step: step + 1 } : {}),
              ...(gist ? { summary: 'section' } : {}),
            },
            score: strong ? 11 : 7,
          })
        }
      }
      for (const p of deck.pages) {
        const strong = norm(p.title).includes(query)
        const formula = symbols && p.formulas?.find((s) => literal(s).includes(symbols))
        const scanned = !!p.ocr && !norm(p.text).includes(query) && norm(p.ocr).includes(query)
        const content = formula || (scanned ? p.ocr! : p.text)
        const value = norm(content)
        const at = value.indexOf(query)
        if (!strong && at < 0 && !norm(p.section).includes(query)) continue
        const slice =
          (formula ? '原稿公式 · ' : scanned ? '图片识字 · ' : '') +
          flatten(content).slice(Math.max(0, at - 14), Math.max(0, at) + 72)
        found.push({
          type,
          title: refLabel(deck, p.n) + ' · ' + p.title,
          subtitle: slice || p.section,
          place: { deck: deck.id, n: p.n, mode: 'page' },
          score: p.outline ? 1 : formula && norm(formula) === query ? 10 : strong ? 7 : formula ? 6 : 4,
        })
      }
    }
    for (const [k, v] of Object.entries(state))
      if (k.startsWith('note:') && typeof v === 'string' && norm(v).includes(query)) {
        const p = asPlace(k.slice(5)),
          d = book.decks.find((d) => d.id === p.deck)
        if (d && (!p.article || d.lessons?.some((g) => g.id === p.article)))
          found.push({
            type: '笔记',
            title:
              d.title +
              ' · ' +
              (p.article
                ? d.lessons?.find((g) => g.id === p.article)?.title
                : { page: '原页', guide: '精讲', lesson: '精讲', parallel: '双语' }[p.mode] + ' ' + p.n),
            subtitle: v,
            place: p,
            score: 7,
          })
      }
    return found.sort((a, b) => b.score - a.score)
  }, [book, state, query, symbols, mathOnly, screens])
  const list = filter === '全部' ? all : all.filter((r) => r.type === filter)
  const select = (r: Found) => {
    if (r.place) go(r.place, r.term)
    else if (r.term) navigate('terms', r.term)
    close()
  }
  const keydown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = Math.max(0, Math.min(active + (e.key === 'ArrowDown' ? 1 : -1), list.length - 1))
      if (next >= limit) more(limit + 45)
      highlight(next)
      requestAnimationFrame(() =>
        scroll.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' }),
      )
    }
    if (e.key === 'Enter' && list[active]) {
      e.preventDefault()
      select(list[active])
    }
  }
  return (
    <Modal title={'搜索 · ' + course.name} close={close} className="search-modal">
      <div className="search-input">
        <Search size={20} />
        <input
          autoComplete="off"
          data-focus
          value={input}
          onKeyDown={keydown}
          onChange={(e) => {
            set(e.target.value)
            highlight(0)
            more(45)
            if (scroll.current) scroll.current.scrollTop = 0
          }}
          placeholder={
            mathOnly ? '按式子查原页，区分大小写与上下标…' : '查找术语、作业、实验、教材原文和笔记…'
          }
          aria-label="全课搜索"
        />
        <button className="icon-btn" title="关闭 (Esc)" aria-label="关闭搜索" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {!input && !mathOnly && names.length > 0 && (
        <div className="search-suggest">
          <span>本页</span>
          {names.slice(0, 5).map((n) => (
            <button
              key={n}
              onClick={() => {
                set(n)
                category('全部')
                highlight(0)
              }}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      <div className="search-cats">
        {['全部', '术语', '精讲', '原页', ...(hasMath ? ['公式'] : []), '作业', '实验', '教材', '笔记'].map(
          (t) => (
            <button
              key={t}
              aria-pressed={t === filter}
              onClick={() => {
                category(t)
                highlight(0)
                more(45)
                if (scroll.current) scroll.current.scrollTop = 0
              }}
            >
              {t}
            </button>
          ),
        )}
        <small>
          {list.length} {mathOnly ? '页' : '项'}
        </small>
      </div>
      <div className="result-list" ref={scroll}>
        {list.slice(0, limit).map((r, i) => (
          <button key={i} aria-current={active === i} onClick={() => select(r)}>
            <span>{r.type}</span>
            <div>
              <b>
                <Inline text={r.title} />
              </b>
              <small>
                <Inline text={r.subtitle} />
              </small>
            </div>
            {active === i && <CornerDownLeft size={16} />}
          </button>
        ))}
        {list.length === 0 && (
          <p className="empty-text">
            {mathOnly
              ? '没有对应的 PPTX 公式。请检查大小写和上下标，或切换到「全部」查原文。'
              : '没有匹配的内容，试试更短的关键词。'}
          </p>
        )}
        {list.length > limit && (
          <button className="link-btn more" onClick={() => more(limit + 45)}>
            显示更多结果
          </button>
        )}
      </div>
    </Modal>
  )
}

type Session = { cards: Card[]; index: number; redo: number }
export function ReviewView() {
  const { book, state, save, go, navigate, route, notice, open } = useRoom()
  const { data } = useAtlas()
  const [scope, range] = useState('')
  const [run, start] = useState<Session>()
  const [picked, pick] = useState<number>()
  const [revealed, show] = useState(false)
  const [now, at] = useState(Date.now)
  const [size, resize] = useState(10)
  useEffect(() => {
    const t = setInterval(() => at(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])
  const inScope = book.decks.filter((d) => !scope || scope === d.id)
  const scopedNames = new Set(
    scope
      ? inScope.flatMap((d) => [...d.guides.flatMap((g) => g.terms), ...d.pages.flatMap((p) => p.terms)])
      : [],
  )
  const questions: Card[] = inScope
    .filter((d) => d.kind === 'lecture')
    .flatMap((d) => [
      ...d.guides.flatMap((g, i) => {
        const place: Place = { deck: d.id, n: i + 1, mode: 'guide' }
        return g.quiz ? [{ id: 'q:' + placeKey(place), q: g.quiz, place, deck: d }] : []
      }),
      ...(d.lessons || []).map((g, i) => {
        const place = lessonPlace(d, i + 1)
        return { id: 'q:' + placeKey(place), q: g.quiz, place, deck: d }
      }),
    ])
  const words: Card[] = book.terms
    .filter((t) => !scope || scope === t.deck || scopedNames.has(t.name))
    .map((t) => {
      const p = data?.decks.find((d) => d.id === t.deck)?.pages[t.page - 1]
      const caution =
        (t.source === 'excerpt' || t.source === 'definition') && p?.contrasts?.length
          ? '同章的' + (p.variant || '表述') + '有差异，请先核对原文'
          : t.source === 'scan'
            ? '含图片识字，请对照原图'
            : t.source === 'excerpt' && !t.lesson && !t.translation
              ? t.support === 'mention'
                ? '只有提及，不是定义'
                : t.support === 'fragment'
                  ? '片段可能缺字或缺公式，先看原图'
                  : '这是相关原文，不是已核对的定义'
              : undefined
      return {
        id: 't:' + t.name,
        term: t,
        deck: book.decks.find((d) => d.id === t.deck),
        first: Object.hasOwn(data?.firstLook || {}, t.name),
        caution,
      }
    })
  const wrong = questions.filter((c) => state['wrong:' + c.id.slice(2)])
  const starred = words.filter((c) => c.term && state['star:' + c.term.name])
  const rating = (c: Card) => state['due:' + c.id] as Review | undefined
  const notes: Card[] = (data?.decks || []).flatMap((d) => {
    const deck = inScope.find((x) => x.id === d.id)
    if (!deck) return []
    const extra = d.pages.flatMap((p) => personalNote(p) ?? [])
    return [...d.cards, ...extra].map((note) => ({
      id: supplementId(d.id, note),
      deck,
      note,
      place: { deck: d.id, mode: 'page' as const, n: note.start },
    }))
  })
  const all = [...words, ...questions, ...notes]
  const due = all
    .filter((c) => (rating(c)?.due || Infinity) <= now)
    .sort((a, b) => rating(a)!.due - rating(b)!.due)
  const upcoming = all
    .filter((c) => rating(c) && rating(c)!.due > now)
    .sort((a, b) => rating(a)!.due - rating(b)!.due)
  const begin = (items: Card[], preserveOrder = false) => {
    const order = (card: Card) => {
      const due = rating(card)?.due
      return due ? (due <= now ? due : due + now) : now
    }
    const ordered = preserveOrder ? items : [...items].sort((a, b) => order(a) - order(b))
    start({ cards: ordered, index: 0, redo: 0 })
    pick(undefined)
    show(false)
  }
  useEffect(() => {
    const card = words.find((c) => c.term?.name === route.term)
    if (card) begin([card])
  }, [route.term])
  const card = run?.cards[run.index]
  const rate = (answer: 0 | 1 | 2) => {
    if (!run || !card) return
    const review = schedule(rating(card), answer)
    const q = card.q
    const patch: Study = { ['due:' + card.id]: review }
    if (q) {
      const k = card.id.slice(2)
      if (answer > 0 && picked === q.answer) {
        patch['wrong:' + k] = null
        patch['done:' + k] = Date.now()
      } else if (picked !== q.answer) patch['wrong:' + k] = Date.now()
    }
    save(patch)
    at(Date.now())
    notice('下次复习：' + reviewTime(review))
    start({ ...run, index: run.index + 1, redo: run.redo + Number(answer === 0) })
    pick(undefined)
    show(false)
  }
  const choose = (i: number) => {
    if (!card?.q) return
    pick(i)
    show(true)
    const k = card.id.slice(2)
    const correct = i === card.q.answer
    const at = Date.now()
    save({
      ['quiz:' + k]: { choice: i, ok: correct, at },
      ...(correct
        ? { ['done:' + k]: at }
        : { ['wrong:' + k]: at, ['due:' + card.id]: schedule(undefined, 0) }),
    })
  }
  const exit = () => {
    start(undefined)
    navigate('review')
  }
  const title = scope ? inScope[0]?.title : '全部资料'
  useEffect(() => {
    if (!card) return
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        document.querySelector('dialog[open]')
      )
        return
      const field = e.target as HTMLElement
      if (field.isContentEditable || field.closest('input,textarea,select')) return
      if (!revealed) {
        const option = 'abc'.indexOf(e.key.toLowerCase())
        if (card.q && option >= 0) {
          e.preventDefault()
          choose(option)
        }
        if ((card.term || card.note) && e.key === ' ' && !field.closest('button')) {
          e.preventDefault()
          show(true)
        }
        return
      }
      if (e.key === '1' || ((e.key === '2' || e.key === '3') && (!card.q || card.q.answer === picked))) {
        e.preventDefault()
        rate(e.key === '1' ? 0 : e.key === '2' ? 1 : 2)
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  useEffect(() => {
    document.querySelector('.review-run')?.parentElement?.scrollTo(0, 0)
  }, [run?.index])
  if (run)
    return (
      <main className="explore">
        <div className="review-run">
          <div className="spread">
            <button className="link-quiet" onClick={exit}>
              <ArrowLeft size={16} />
              结束本轮
            </button>
            <span>
              {Math.min(run.index + 1, run.cards.length)} / {run.cards.length}
            </span>
          </div>
          <div className="progress-track">
            <div style={{ width: (run.index / run.cards.length) * 100 + '%' }} />
          </div>
          {card ? (
            <section className="practice">
              <div className="spread">
                <span>
                  {card.deck?.title || '课程术语'}
                  {card.why && (
                    <small className="why-card">
                      <Inline text={card.why} />
                    </small>
                  )}
                </span>
                {card.term && <StarTerm name={card.term.name} />}
              </div>
              {card.note ? (
                <div className="flash recall-flash">
                  <small>
                    {card.note.personal ? '我的自测' : '补讲自测'} · P{card.note.start}
                  </small>
                  <h2>
                    <Inline text={card.note.question} />
                  </h2>
                  {revealed ? (
                    <div className="flash-answer">
                      <p>
                        <Prose text={card.note.answer} terms={false} />
                      </p>
                      {card.note.body && (
                        <p>
                          <Prose text={card.note.body} terms={false} />
                        </p>
                      )}
                    </div>
                  ) : (
                    <button className="primary-btn" onClick={() => show(true)}>
                      查看答案 <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              ) : card.term ? (
                <div className="flash">
                  <h2>
                    <Inline text={termTitle(card.term)} />
                  </h2>
                  {termEnglish(card.term) && (
                    <small>
                      <Inline text={termEnglish(card.term)} />
                    </small>
                  )}
                  {revealed ? (
                    <div className="flash-answer">
                      <DefinitionText label={'术语 · ' + card.term.name}>
                        <p>
                          <Prose detectMath text={card.term.meaning} terms={false} />
                        </p>
                        {card.caution && <small>{card.caution}</small>}
                        {!card.caution && !card.term.translation && card.term.source === 'excerpt' && (
                          <small>原文摘录 · 请结合上下文理解</small>
                        )}
                        {card.term.example && (
                          <p>
                            <Prose detectMath text={card.term.example} terms={false} />
                          </p>
                        )}
                        {card.term.tip && (
                          <p>
                            <Prose detectMath text={card.term.tip} terms={false} />
                          </p>
                        )}
                      </DefinitionText>
                    </div>
                  ) : (
                    <button className="primary-btn" onClick={() => show(true)}>
                      查看释义 <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              ) : (
                card.q && (
                  <div className="practice-quiz">
                    <h2>
                      <Inline text={card.q.q} />
                    </h2>
                    {card.q.options.map((v, i) => (
                      <button
                        key={i}
                        disabled={revealed}
                        onClick={() => choose(i)}
                        className={
                          'choice' +
                          (!revealed
                            ? ''
                            : i === card.q!.answer
                              ? ' correct'
                              : i === picked
                                ? ' incorrect'
                                : '')
                        }
                      >
                        <span>{'ABC'[i]}</span>
                        <Inline text={v} />
                      </button>
                    ))}
                    {revealed && (
                      <p>
                        <b>{picked === card.q.answer ? '答对了。' : '再看看这一步。'}</b>{' '}
                        <Prose text={card.q.why} terms={false} />
                      </p>
                    )}
                  </div>
                )
              )}
              {revealed && (
                <div className="rating">
                  <button onClick={() => rate(0)}>
                    没记住<small>10 分钟后</small>
                  </button>
                  {(!card.q || picked === card.q.answer) && (
                    <>
                      <button onClick={() => rate(1)}>
                        有点模糊<small>1 天后</small>
                      </button>
                      <button onClick={() => rate(2)}>
                        掌握了<small>{reviewTime(schedule(rating(card), 2))}</small>
                      </button>
                    </>
                  )}
                </div>
              )}
              {card.deck && (
                <div className="practice-source">
                  {card.note && card.place ? (
                    <button
                      className="link-btn"
                      onClick={() => navigate('map', pathTo(card.place!.deck, card.place!.n))}
                    >
                      <BookOpenCheck size={15} />
                      回看补讲
                    </button>
                  ) : card.place ? (
                    <button className="link-btn" onClick={() => go(card.place!)}>
                      <BookOpenCheck size={15} />
                      回到精讲
                    </button>
                  ) : (
                    card.term && <SourceLink deck={card.deck} n={card.term.page} term={card.term.name} />
                  )}
                </div>
              )}
              <small className="practice-keys">
                {revealed
                  ? card.q && card.q.answer !== picked
                    ? '按 1 安排重练'
                    : '按 1 / 2 / 3 评价掌握程度'
                  : card.q
                    ? '按 A / B / C 选择答案'
                    : card.note
                      ? '按空格查看答案'
                      : '按空格查看释义'}
              </small>
            </section>
          ) : (
            <Blank
              icon={<CheckCircle2 />}
              title="本轮复习完成"
              text={'完成 ' + run.index + ' 项，' + run.redo + ' 项将在 10 分钟后再练。'}
            >
              <button className="primary-btn" onClick={exit}>
                返回复习室
              </button>
            </Blank>
          )}
        </div>
      </main>
    )

  const list: [string, string, ReactNode, Card[]][] = [
    ['错题重练', '重做精讲中答错的题', <RotateCcw />, wrong],
    ['术语闪卡', '回想含义，再看解释', <Layers3 />, words],
    ['随堂题库', '按课件系统练习', <Target />, questions],
    ['收藏术语', '只复习标星的词条', <Star />, starred],
  ]
  const trusted = all.filter((c) => !c.caution || rating(c) || (c.term && state['star:' + c.term.name]))
  const quick = quickPractice(book, state, trusted, now, size || all.length)
  const quizCount = quick.filter((c) => c.q || c.note).length
  const ahead = quick[0]?.why === '提前复习'
  const mix = [
    quizCount ? quizCount + ' 道自测' : '',
    quick.length - quizCount ? quick.length - quizCount + ' 张闪卡' : '',
  ]
    .filter(Boolean)
    .join('、')
  return (
    <main className="explore">
      <div className="view-wrap review-home">
        <PageTitle title="复习室">
          <ChapterSelect value={scope} set={range} />
        </PageTitle>
        <div className="review-banner">
          <div>
            <span>
              <CalendarCheck size={17} />
              {title}
            </span>
            <h2>
              {!all.length
                ? '还没有练习内容'
                : !quick.length
                  ? '先核对词条出处'
                  : due.length
                    ? '有 ' + due.length + ' 项到期了'
                    : ahead
                      ? '当前复习已完成'
                      : '来一轮快速复习'}
            </h2>
            <p>
              {!all.length
                ? '可在术语库添加词条，制作自己的闪卡。'
                : !quick.length
                  ? '这些词条含图片识字或原稿疑点。可从下方「术语闪卡」逐一核对，也可以编辑后再背。'
                  : ahead
                    ? '下次复习：' + localDay(rating(upcoming[0])!.due)
                    : '本轮有 ' +
                      mix +
                      '。' +
                      (due.length ? '优先练习最早到期的内容。' : '优先练习关联错题、收藏和最近学过的内容。')}
            </p>
            <div className="fast-actions">
              <button className="primary-btn" disabled={!quick.length} onClick={() => begin(quick, true)}>
                {ahead ? '提前复习' : '开始复习'}
                {quick.length ? ' · ' + quick.length + ' 项' : ''}
                <ArrowRight size={16} />
              </button>
              {!!quick.length && (
                <select aria-label="每轮数量" value={size} onChange={(e) => resize(Number(e.target.value))}>
                  <option value="5">每轮 5 项</option>
                  <option value="10">每轮 10 项</option>
                  <option value="20">每轮 20 项</option>
                  <option value="0">全部待练</option>
                </select>
              )}
              {due.length > 0 && (
                <button className="link-btn" onClick={() => begin(due)}>
                  只复习到期项
                </button>
              )}
            </div>
          </div>
          <div className="card-art" aria-hidden="true">
            <div />
            <div />
            <div>
              <Zap fill="currentColor" />
              <i />
              <i />
              <i />
            </div>
          </div>
        </div>
        <div className="review-grid">
          {list.map(([name, desc, icon, items]) => (
            <button key={name} onClick={() => begin(items)} disabled={!items.length}>
              <span>{icon}</span>
              <div>
                <h3>
                  {name} <small>{items.length}</small>
                </h3>
                <p>{desc}</p>
              </div>
              <ChevronRight size={19} />
            </button>
          ))}
        </div>
        {!!notes.length && (
          <button className="recall-entry" onClick={() => begin(notes)}>
            <BookOpenCheck size={19} />
            <b>补讲自测 · {notes.length}</b>
            <span>看图、推导与易漏步骤，先试着自己讲清楚</span>
            <ChevronRight size={17} />
          </button>
        )}
        {book.decks.some((d) => d.code) && (
          <section className="review-labs">
            <div className="spread">
              <h3>推演练习</h3>
              <PathEntry />
            </div>
            <div>
              {paths.map((p, i) => (
                <button key={p.lab} onClick={() => open(p.lab)}>
                  <span>0{i + 1}</span>
                  <Inline text={p.title} />
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          </section>
        )}
        {upcoming.length > 0 && (
          <section className="upcoming">
            <h3>
              <Clock3 size={17} />
              接下来复习
            </h3>
            {upcoming.slice(0, 8).map((c) => (
              <button key={c.id} onClick={() => begin([c])}>
                <span>
                  <Inline text={c.term?.name || c.q?.q || ''} />
                </span>
                <small>{localDay(rating(c)!.due)}</small>
              </button>
            ))}
          </section>
        )}
      </div>
    </main>
  )
}

type Note = {
  place: Place
  key: string
  deck: Deck
  title: string
  stamp: number
  body: string
  starred: boolean
}
export function NotesView() {
  const { book, course, go, state, save, navigate, notice } = useRoom()
  const [tab, setTab] = useState(0)
  const [query, change] = useState('')
  const [edit, setEdit] = useState<Note>()
  const keys = Object.keys(state).filter((k) => /^(note|bookmark):/.test(k) && state[k])
  const entries: Note[] = []
  for (const key of new Set(keys.map((k) => k.slice(k.indexOf(':') + 1)))) {
    const place = asPlace(key),
      deck = book.decks.find((d) => d.id === place.deck)
    if (!deck) continue
    if (place.article) place.n = (deck.lessons?.findIndex((g) => g.id === place.article) ?? -1) + 1
    const title = (
      place.mode === 'lesson' ? deck.lessons || [] : place.mode === 'guide' ? deck.guides : deck.pages
    )[place.n - 1]?.title
    if (!title) continue
    const body = (state['note:' + key] as string) || ''
    const stamp = Number(state['time:note:' + key] || state['bookmark:' + key] || 0)
    entries.push({ place, key, title, deck, body, starred: !!state['bookmark:' + key], stamp })
  }
  entries.sort((a, b) => b.stamp - a.stamp)
  const words = book.terms.filter((t) => state['star:' + t.name])
  const slides = book.decks.flatMap((d) =>
    d.pages.flatMap((p) => {
      const key = inkKey(d.id, p.n)
      if (!state[key]) return []
      const marks = slideInk(state[key])
      if (!marks.length) return []
      const title = d.title + ' · 第 ' + p.n + ' 页'
      const body = marks
        .flatMap((m) =>
          'body' in m ? [inkLabels[m.kind] + (m.quote ? '「' + m.quote + '」' : '') + '：' + m.body] : [],
        )
        .join('\n\n')
      return [{ key, title, pageTitle: p.title, body, count: marks.length, place: pptPlace(d.id, p.n) }]
    }),
  )
  const annotations = exportAnnotations(state, (key) => {
    const place = asPlace(key)
    const deck = book.decks.find((d) => d.id === place.deck)
    const title =
      place.mode === 'lesson'
        ? deck?.lessons?.find((g) => g.id === place.article)?.title
        : (place.mode === 'guide' ? deck?.guides : deck?.pages)?.[place.n - 1]?.title
    return title ? deck?.title + ' · ' + title : undefined
  })
  const text = norm(query)
  const marked = slides.filter((s) => norm(s.title + s.pageTitle + s.body).includes(text))
  const matches = entries.filter(
    (n) => (tab === 1 ? n.starred : n.body) && norm(n.title + n.body + n.deck.title).includes(text),
  )
  const exportNotes = () => {
    const articles = entries.map(
      (n) =>
        '## ' +
        n.title +
        '\n\n' +
        n.deck.title +
        ' · ' +
        { guide: '精讲', lesson: '拓展精讲', page: '原页', parallel: '双语' }[n.place.mode] +
        ' ' +
        n.place.n +
        '\n\n' +
        n.body,
    )
    const commentary = slides.filter((s) => s.body).map((s) => '### ' + s.title + '\n\n' + s.body)
    const saved = words.map((t) => '### ' + termTitle(t) + '\n\n' + t.meaning + '\n\n' + t.example)
    download(
      course.name + '-学习笔记.md',
      [
        '# ' + course.name,
        ...articles,
        ...saved,
        ...(commentary.length ? ['## PPT 批注', ...commentary] : []),
        ...(annotations.length ? ['## 选文批注', ...annotations] : []),
      ].join('\n\n'),
    )
  }
  const labels = ['笔记', '收藏页面', '收藏术语', 'PPT 批注']
  return (
    <main className="explore">
      <div className="view-wrap notes-view">
        <PageTitle title="收藏与笔记">
          <button
            className="outline-btn"
            disabled={!entries.length && !words.length && !annotations.length && !slides.some((s) => s.body)}
            onClick={exportNotes}
          >
            <Download size={16} />
            导出 Markdown
          </button>
        </PageTitle>
        <div className="spread notebook-tools">
          <div className="segmented">
            {labels.map((l, i) => (
              <button key={l} aria-pressed={i === tab} onClick={() => setTab(i)}>
                {l}{' '}
                {
                  [
                    entries.filter((n) => n.body).length,
                    entries.filter((n) => n.starred).length,
                    words.length,
                    slides.length,
                  ][i]
                }
              </button>
            ))}
          </div>
          <FilterBox query={query} change={change} placeholder="在收藏与笔记中搜索" />
        </div>
        {tab === 3
          ? marked.map((s) => (
              <article className="clip" key={s.key}>
                <Pencil size={17} />
                <button onClick={() => go(s.place)}>
                  <h3>
                    <Inline text={s.pageTitle} />
                  </h3>
                  <small>
                    {s.title} · {s.count} 处批注
                  </small>
                  {s.body && (
                    <p>
                      <Prose text={s.body} terms={false} />
                    </p>
                  )}
                </button>
                <ChevronRight size={18} />
              </article>
            ))
          : tab === 2
            ? words
                .filter((t) => termMatch(t, text))
                .map((t) => (
                  <article className="clip" key={t.name}>
                    <StarTerm name={t.name} />
                    <button onClick={() => navigate('terms', t.name)}>
                      <h3>
                        <Inline text={termTitle(t)} />
                      </h3>
                      <p>
                        <Prose detectMath text={t.meaning} terms={false} />
                      </p>
                    </button>
                    <ChevronRight size={18} />
                  </article>
                ))
            : matches.map((n) => (
                <article key={n.key} className="clip">
                  <button
                    className="icon-btn"
                    title={n.starred ? '取消收藏' : '收藏页面'}
                    aria-label={n.starred ? '取消收藏' : '收藏页面'}
                    onClick={() => {
                      save({ ['bookmark:' + n.key]: n.starred ? null : Date.now() })
                      notice(n.starred ? '已取消收藏' : '已收藏页面')
                    }}
                  >
                    <Bookmark
                      size={18}
                      className={n.starred ? 'starred' : ''}
                      fill={n.starred ? 'currentColor' : 'none'}
                    />
                  </button>
                  <button onClick={() => go(n.place)}>
                    <h3>
                      <Inline text={n.title} />
                    </h3>
                    <small>
                      {n.deck.title} ·{' '}
                      {{ guide: '精讲', lesson: '拓展精讲', page: '原页', parallel: '双语' }[n.place.mode]}{' '}
                      {n.place.n}　{localDay(n.stamp)}
                    </small>
                    {n.body && (
                      <p>
                        <Prose text={n.body} terms={false} />
                      </p>
                    )}
                  </button>
                  <button className="link-quiet" onClick={() => setEdit(n)}>
                    <NotebookPen size={15} />
                    {n.body ? '编辑' : '写笔记'}
                  </button>
                </article>
              ))}
        {!(tab === 3
          ? marked.length
          : tab === 2
            ? words.filter((t) => termMatch(t, text)).length
            : matches.length) && (
          <Blank
            icon={tab === 2 ? <Star /> : tab === 1 ? <Bookmark /> : <NotebookPen />}
            title={query ? '没有匹配的内容' : '暂无' + labels[tab]}
            text={
              query
                ? '换个关键词试试。'
                : [
                    '在课件旁的笔记页记录想法，或把助教的回答存为笔记。',
                    '在放映区点书签，就能随时回到那一页。',
                    '在术语旁点星标，把易混淆的词留到这里。',
                    '在 PPT 模式里画重点、写评论或添加释义，随时回到标过的原页。',
                  ][tab]
            }
          >
            <button className="primary-btn" onClick={() => navigate(tab === 2 ? 'terms' : 'study')}>
              {tab === 2 ? '浏览术语库' : '回到课件'}
              <ArrowRight size={15} />
            </button>
          </Blank>
        )}
        {edit && (
          <Modal close={() => setEdit(undefined)} title="编辑笔记" className="edit-note">
            <NoteEditor place={edit.place} title={edit.title} />
          </Modal>
        )}
      </div>
    </main>
  )
}
