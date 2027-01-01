import { ReadingLookup, useTermClick } from './ReadingLookup'
import { termTitle } from './termTokens'
import { mlEdition, mlPapers } from './exam/paperIndex'
import { ExamNotice } from './exam/ExamLink'
import { LessonTag, ReviewHint, ReviewTag, ChapterTag } from './exam/ReviewPriority'
import { mlReview } from './exam/mlPriorities'
import { levels, pagePriority, reviewCode } from './exam/priorities'
import { useSlideCover } from './SlideCover'
import { PptSurface } from './Ppt'
import { InPlaceTranslation, PdfFit, type PdfView } from './PdfView'
import { usePptCopy } from './PptCopy'
import { usePageSelection, type SlideTools } from './PptSelection'
import { inkKey } from './slideInk'
import { Inline } from './Prose'
import { outlineTitle, sectionIdentity } from './outlineTitles'
import { PageImage, SourceLink } from './lens/Media'
import { reader, preload } from './lens/portable'
import { needsLink } from './service'
import { readingAssistance } from './readingAssistance'
import { preferences as settings } from './preferences'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ClipboardList,
  Code2,
  Download,
  FileText,
  Focus,
  FolderCog,
  GraduationCap,
  Keyboard,
  LayoutGrid,
  Languages,
  List,
  Maximize,
  Minimize,
  NotebookPen,
  PanelLeft,
  PanelRight,
  PencilLine,
  Presentation,
  ScanText,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
  MousePointerClick,
  BrainCircuit,
} from 'lucide-react'
import {
  type Deck,
  readingText,
  chapter,
  imgUrl,
  pad,
  placeKey,
  pptPlace,
  useRoom,
  kindNames,
  resume,
  sequenceSize,
  currentLesson,
  lessonPlace,
} from './model'
import { StudioLesson, NearbyLessons, ParallelView, Prose } from './studio/Reader'
import { Marked, Modal, Spinner, Toggle } from './common'
import { OutlineMarks, OutlineRow, outlineMarkKey } from './OutlineMarks'
import { ReadingArea, useSelectionTools } from './SelectionTools'
import { PageTasks, PageMarkEditor, LinkedWork } from './Materials'
import { ReadText } from './ReadText'
import { Inspector } from './Details'
import { RegionTrigger } from './Region'
import { ExtractedText } from './PdfText'
import { LessonSurface, Checkpoint } from './Teaching'
import { sourcePages } from './focus'
import { StudyAtlas } from './atlas/Learning'
import { FormulaShelf } from './atlas/Formulas'
import { TableShelf } from './atlas/Tables'
import { DiagramButton } from './atlas/Diagram'
import { FlowButton } from './atlas/Flow'
import { useAtlas, pathTo, frameSrc, previewStep } from './atlas/model'
import { StepButton } from './atlas/Steps'
import { SlideHits } from './atlas/SlideHits'
import { PathEntry, PathBar, PracticeLink } from './practice/Paths'
import { Recap, RecapBar, StudyHandoff } from './summary/Recap'

function chapterSections(d: Deck) {
  const sections = new Map<string, number[]>()
  d.guides.forEach((g, i) => {
    if (!sections.has(g.section)) sections.set(g.section, [])
    sections.get(g.section)!.push(i + 1)
  })
  return [...sections]
}

function Sidebar({
  hidden,
  copyThumbnail,
}: {
  hidden: (n: number) => boolean
  copyThumbnail: (n: number) => void
}) {
  const {
    book,
    course,
    deck,
    place,
    go,
    progress,
    open,
    navigate,
    gid,
    state,
    page,
    showLeft,
    toggleLeft,
    notice,
    group,
  } = useRoom()
  const homework = book.decks.reduce(
    (count, d) => count + d.tasks.filter((t) => t.kind === 'homework').length,
    0,
  )
  const [expanded, setExpanded] = useState(deck.id)
  const [thumbs, setThumbs] = useState(!!place.ppt)
  const [filter, setFilter] = useState('')
  const code = reviewCode(book, deck.id)
  useEffect(() => {
    setThumbs(!!place.ppt)
    setFilter('')
  }, [place.ppt])
  const annotated = (n: number) => {
    const key = deck.id + ':page:' + n
    return !!(
      state[inkKey(deck.id, n)] ||
      state['selection:' + key] ||
      state['note:' + key] ||
      state['bookmark:' + key] ||
      state[outlineMarkKey('slide', deck.id, n)]
    )
  }
  const markedPages = thumbs && place.ppt ? deck.pages.filter((p) => annotated(p.n)) : []
  const personal = filter === 'marked' && markedPages.length > 0
  const buckets = useMemo(() => {
    if (!code) return []
    return levels
      .map((level) => ({ level, pages: deck.pages.filter((p) => pagePriority(code, p)?.[2] === level) }))
      .filter((group) => group.pages.length)
  }, [code, deck.pages])
  const reviewed = buckets.find((group) => group.level === filter)
  const visiblePages = personal ? markedPages : (reviewed?.pages ?? deck.pages)
  const lecture = deck.kind === 'lecture'
  const siblings = book.decks.filter((d) => d.kind === deck.kind)
  const location = place.ppt
    ? { done: page.n, total: deck.count }
    : place.mode === 'lesson'
      ? {
          done: siblings.reduce(
            (n, d) =>
              n + (d.lessons || []).filter((_, i) => state['done:' + placeKey(lessonPlace(d, i + 1))]).length,
            0,
          ),
          total: siblings.reduce((n, d) => n + (d.lessons?.length || 0), 0),
        }
      : lecture
        ? progress
        : { done: page.n, total: deck.count }
  const printed =
    deck.kind === 'textbook' && typeof state['offset:' + deck.id] === 'number'
      ? page.n - Number(state['offset:' + deck.id])
      : 0
  const nav = useRef<HTMLDivElement>(null)
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => setExpanded(deck.id), [deck.id])
  useEffect(() => {
    const p = active.current,
      parent = nav.current
    if (!p || !parent || !showLeft) return
    const r = p.getBoundingClientRect(),
      b = parent.getBoundingClientRect()
    if (r.y < b.y + 8 || r.bottom > b.bottom - 8) {
      parent.scrollTop += r.top - b.top - parent.clientHeight * 0.3
    }
  }, [expanded, showLeft, thumbs, filter, personal, deck.id, gid, page.n, place.mode, place.n])
  const choose = (d: Deck) => {
    if (d === deck) {
      setExpanded(expanded === d.id ? '' : d.id)
    } else {
      setExpanded(d.id)
      go(
        lecture
          ? place.mode === 'lesson' && d.lessons?.length
            ? lessonPlace(d, 1)
            : { deck: d.id, n: 1, mode: place.mode, ppt: place.ppt }
          : resume(d, state),
      )
    }
  }
  const current = page.n
  return (
    <aside className={'side-nav' + (showLeft ? '' : ' hidden')} aria-label="课程目录">
      <div className="course-block">
        <button
          className="course-choice"
          onClick={() => open('library')}
          title={reader ? '查看课程包目录' : '切换或管理课程'}
        >
          <span className="course-mark">
            {course.id === 'compiler' ? <Code2 size={23} strokeWidth={2.5} /> : <GraduationCap size={23} />}
          </span>
          <span>
            <strong>{course.name}</strong>
            <small>
              {group} · {siblings.length}{' '}
              {lecture ? '份课件' : deck.kind === 'textbook' ? '本教材' : '份' + kindNames[deck.kind]}
            </small>
          </span>
          <ChevronsUpDown size={17} />
        </button>
        <button className="icon-btn drawer-close" aria-label="关闭目录" onClick={toggleLeft}>
          <X size={18} />
        </button>
      </div>
      {homework > 0 && (
        <button className="homework-entry" onClick={() => navigate('materials', 'homework')}>
          <ClipboardList size={17} />
          作业清单
          <span>{homework} 项</span>
          <ChevronRight size={15} />
        </button>
      )}
      <div className="side-label spread">
        {thumbs && place.ppt && buckets.length > 0 ? (
          <select
            className="priority-filter"
            aria-label="按复习建议筛选原页"
            value={personal ? 'marked' : (reviewed?.level ?? '')}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">全部 {deck.count} 页</option>
            {buckets.map(({ level, pages }) => (
              <option value={level} key={level}>
                {level} {pages.length} 页
              </option>
            ))}
            {personal && <option value="marked">个人标记</option>}
          </select>
        ) : (
          <span>
            {thumbs
              ? '原页 · ' + deck.count + ' 页'
              : lecture
                ? '课程目录'
                : deck.kind === 'textbook'
                  ? '教材目录'
                  : kindNames[deck.kind] + '目录'}
          </span>
        )}
        {thumbs && place.ppt && (
          <button
            className="link-quiet ppt-filter"
            disabled={!markedPages.length}
            aria-pressed={personal}
            onClick={() => setFilter(personal ? '' : 'marked')}
          >
            {personal ? '全部页' : '已标记 ' + markedPages.length}
          </button>
        )}
        {!thumbs && lecture && !place.ppt && <PathEntry />}
        <button
          className="icon-btn"
          onClick={() => setThumbs(!thumbs)}
          title={thumbs ? '切换为课程目录' : lecture ? '查看原课件缩略图' : '查看原页缩略图'}
          aria-label={thumbs ? '切换为课程目录' : lecture ? '查看原课件缩略图' : '查看原页缩略图'}
        >
          {thumbs ? <List size={17} /> : <LayoutGrid size={16} />}
        </button>
      </div>
      <div className={thumbs ? 'side-scroll thumbs' : 'side-scroll'} ref={nav}>
        {thumbs ? (
          <>
            <button className="back-list" onClick={() => setThumbs(false)}>
              <ChevronLeft size={16} />
              <span>
                <Inline text={deck.title} />
              </span>
            </button>
            {visiblePages.map((p) => (
              <OutlineRow
                markKey={outlineMarkKey('slide', deck.id, p.n)}
                page={p.n}
                canOmit={lecture}
                data-covered={hidden(p.n) || undefined}
                title={'第 ' + p.n + ' 页 · ' + (hidden(p.n) ? '不讲内容' : p.title)}
                className="thumb"
                aria-keyshortcuts="Control+C Meta+C"
                onKeyDown={(e) => {
                  if (
                    e.defaultPrevented ||
                    e.nativeEvent.isComposing ||
                    e.altKey ||
                    e.shiftKey ||
                    !(e.ctrlKey || e.metaKey) ||
                    e.key.toLowerCase() !== 'c' ||
                    !window.getSelection()?.isCollapsed
                  )
                    return
                  e.preventDefault()
                  e.stopPropagation()
                  if (e.repeat) return
                  if (hidden(p.n)) notice('确认查看后可复制此页')
                  else copyThumbnail(p.n)
                }}
                key={p.n}
                ref={current === p.n ? active : null}
                data-active={current === p.n}
                onClick={() => go({ deck: deck.id, n: p.n, mode: 'page', ppt: place.ppt })}
              >
                <span>
                  {pad(p.n)}
                  {annotated(p.n) && <i className="ppt-dot" title="有标记" />}
                </span>
                <div>
                  <PageImage
                    loading="lazy"
                    src={imgUrl(deck.id, p.n, true)}
                    alt={hidden(p.n) ? '' : p.title}
                    style={{ aspectRatio: p.ratio }}
                  />
                  <small>
                    {hidden(p.n) ? (
                      '不讲内容'
                    ) : (
                      <>
                        <ReviewTag span={pagePriority(code, p)} />
                        <Inline text={p.title} />
                      </>
                    )}
                  </small>
                </div>
              </OutlineRow>
            ))}
          </>
        ) : (
          siblings.map((d, i) => {
            const open = expanded === d.id
            const isCurrent = d.id === deck.id
            const sections = lecture ? chapterSections(d) : []
            const chapterCode = lecture ? reviewCode(book, d.id) : ''
            const ml = mlReview[chapterCode]
            const toc = lecture
              ? []
              : d.toc.length
                ? d.toc
                : d.tasks.length > 1
                  ? d.tasks.map((t) => ({ title: t.label, n: t.n, level: 1 }))
                  : d.pages.flatMap((p) =>
                      p.n === 1 || p.n === d.count || p.n % (d.count > 35 ? 10 : 1) === 0
                        ? [{ n: p.n, title: '第 ' + p.n + ' 页', level: 1 }]
                        : [],
                    )
            const selected = toc.findLastIndex((item) => item.n <= current)
            return (
              <div key={d.id} className={'chapter-group' + (isCurrent ? ' selected' : '')}>
                <OutlineRow
                  markKey={outlineMarkKey('chapter', d.id)}
                  badge={ml && <ChapterTag chapter={ml} />}
                  canOmit={lecture}
                  className="chapter-row"
                  aria-expanded={open}
                  title={d.title}
                  onClick={() => choose(d)}
                >
                  {d.code === 'exam' ? (
                    <FileText size={16} />
                  ) : (
                    <span>{ml?.number || d.code || pad(i + 1)}</span>
                  )}
                  <strong>
                    <Inline text={ml?.title ?? d.title} />
                  </strong>
                  {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                </OutlineRow>
                {open && !lecture && (
                  <div className="sections doc-sections">
                    {toc.map((item, j) => {
                      const here = isCurrent && j === selected
                      return (
                        <OutlineRow
                          markKey={outlineMarkKey('toc', d.id, item.n, item.title, item.level)}
                          key={j}
                          title={outlineTitle(item.title) + ' · 第 ' + item.n + ' 页'}
                          className={here ? 'active' : ''}
                          ref={here ? active : null}
                          aria-current={here ? 'location' : undefined}
                          onClick={() => go({ deck: d.id, mode: 'page', n: item.n })}
                        >
                          <i />
                          <span style={{ paddingLeft: Math.min(3, item.level - 1) * 10 }}>
                            <Inline text={outlineTitle(item.title)} />
                          </span>
                          <small>{item.n}</small>
                        </OutlineRow>
                      )
                    })}
                  </div>
                )}
                {open && lecture && place.mode === 'lesson' && !!d.lessons?.length ? (
                  <div className="sections lesson-list">
                    {d.lessons.map((g, i) => {
                      const here = isCurrent && place.article === g.id
                      const p = lessonPlace(d, i + 1)
                      return (
                        <OutlineRow
                          markKey={outlineMarkKey('lesson', d.id, g.id)}
                          badge={<LessonTag code={chapterCode} lesson={g} />}
                          key={g.id}
                          ref={here ? active : null}
                          aria-current={here ? 'location' : undefined}
                          className={here ? 'active' : ''}
                          title={g.title}
                          onClick={() => go(p)}
                        >
                          {state['done:' + placeKey(p)] ? <CheckCircle2 size={13} className="ok" /> : <i />}
                          <span>
                            <Inline text={g.title} />
                          </span>
                        </OutlineRow>
                      )
                    })}
                  </div>
                ) : (
                  open &&
                  lecture && (
                    <div className="sections">
                      {sections.map(([label, indices]) => {
                        const current = isCurrent && indices.includes(gid)
                        const complete = indices.every((idx) => state['done:' + d.id + ':guide:' + idx])
                        const start = d.guides[indices[0] - 1]
                        const end = d.guides[indices[indices.length - 1] - 1]
                        return (
                          <OutlineRow
                            markKey={outlineMarkKey('section', d.id, sectionIdentity(d.id, label))}
                            badge={
                              <LessonTag code={chapterCode} lesson={{ start: start.start, end: end.end }} />
                            }
                            canOmit={!!label}
                            key={label}
                            ref={current ? active : null}
                            className={current ? 'active' : ''}
                            aria-current={current ? 'location' : undefined}
                            onClick={() => {
                              go({
                                deck: d.id,
                                mode: place.mode,
                                ppt: place.ppt,
                                n: place.mode === 'guide' ? indices[0] : start.start,
                              })
                            }}
                            title={outlineTitle(label)}
                          >
                            {complete ? <CheckCircle2 size={13} className="ok" /> : <i />}
                            <span>
                              <Inline text={outlineTitle(label)} />
                            </span>
                          </OutlineRow>
                        )
                      })}
                    </div>
                  )
                )}
              </div>
            )
          })
        )}
      </div>
      <div className="side-footer">
        <div className="spread">
          <span>
            {printed > 0
              ? '书内第 ' + printed + ' 页'
              : !lecture || place.ppt
                ? '当前页'
                : place.mode === 'lesson'
                  ? '拓展精讲进度'
                  : siblings.every((d) => d.code)
                    ? '精讲进度'
                    : '学习进度'}
          </span>
          <span>
            <b>{location.done}</b> / {location.total}
          </span>
        </div>
        <div className="progress-track">
          <div style={{ width: (location.done / location.total) * 100 + '%' }} />
        </div>
        <div className="spread">
          <button className="link-quiet" onClick={() => open('manage')}>
            <FolderCog size={16} />
            {reader ? '课程包目录' : '管理资料'}
          </button>
          <button
            className="icon-btn"
            title="键盘快捷键"
            aria-label="键盘快捷键"
            onClick={() => open('keys')}
          >
            <Keyboard size={17} />
          </button>
        </div>
      </div>
    </aside>
  )
}

function Lesson() {
  const { guide, deck, go, open } = useRoom()
  const multiple = guide.end > guide.start
  return (
    <LessonSurface go={go}>
      <button
        className="slide-source"
        onClick={() => (multiple ? open('sources') : go({ deck: deck.id, mode: 'page', n: guide.anchor }))}
        title={multiple ? '查看本讲的精选与全部原稿' : '查看这张原稿'}
      >
        <FileText size={14} />
        原稿 {guide.start}
        {multiple ? '–' + guide.end : ''} 页{multiple && <ChevronDown size={13} />}
      </button>
    </LessonSurface>
  )
}

export function SourceShelf({ close }: { close: () => void }) {
  const { deck, guide, go } = useRoom()
  const [all, showAll] = useState(false)
  const list = useMemo(() => sourcePages(deck, guide), [deck, guide])
  const picks = list.filter((v) => v.chosen)
  const view = all ? list : picks
  return (
    <Modal title="本讲原稿" subtitle={guide.title} className="source-modal" close={close}>
      <div className="source-options spread">
        <div className="segmented">
          <button aria-pressed={!all} onClick={() => showAll(false)}>
            精选 {picks.length}
          </button>
          <button aria-pressed={all} onClick={() => showAll(true)}>
            全部 {list.length}
          </button>
        </div>
        <small>{all ? '按原课件顺序排列' : '优先选取例题和补充概念'}</small>
      </div>
      <section className="source-shelf" key={String(all)}>
        {view.map(({ page, extra, anchor, example }) => (
          <button
            key={page.n}
            onClick={() => go({ deck: deck.id, mode: 'page', n: page.n })}
            className={anchor ? 'main-ref' : ''}
          >
            <PageImage
              src={imgUrl(deck.id, page.n, true)}
              loading="lazy"
              alt=""
              width={132}
              style={{ aspectRatio: page.ratio }}
            />
            <div>
              <div className="row">
                <b>第 {page.n} 页</b>
                {anchor ? (
                  <small>{deck.code ? '精讲对应页' : '本节入口'}</small>
                ) : page.outline ? (
                  <small>目录</small>
                ) : example ? (
                  <small>例题</small>
                ) : null}
              </div>
              <strong>
                <Inline text={page.title} />
              </strong>
              {extra.length > 0 && !page.outline ? (
                <p>补充 · {extra.slice(0, 3).join('、')}</p>
              ) : (
                page.section && page.section !== page.title && <p>{page.section}</p>
              )}
            </div>
            <ChevronRight size={16} />
          </button>
        ))}
      </section>
    </Modal>
  )
}

/** Keep the complete strip in reach without making every reveal a new lesson. */
function TrailBar() {
  const { deck, guide, page, gid, guided, go, open, mobile } = useRoom()
  const { data } = useAtlas()
  if (!guide.trail?.length || page.n < guide.start || page.n > guide.end) return null
  const rows = data?.decks.find((d) => d.id === deck.id)?.pages
  const read = (n: number) =>
    go(n === guide.anchor ? { deck: deck.id, mode: 'guide', n: gid } : { deck: deck.id, mode: 'page', n })
  const stops = guide.trail
  const selected = stops.find((s) => s.n === page.n)
  const score = (s: (typeof stops)[number]) => {
    const p = rows?.[s.n - 1]
    if (s === selected || s.n === guide.anchor) return 100
    return (
      (p?.targets.length ? 12 : 0) +
      (p?.contrasts?.length ? 10 : 0) +
      ((p?.role || s.role) === 'method' ? 7 : 0) +
      (p?.priority === 'key' ? 3 : 0) +
      (s === stops[0] || s === stops.at(-1) ? 4 : 0)
    )
  }
  const preview = [...stops]
    .sort((a, b) => score(b) - score(a))
    .slice(0, mobile ? 3 : 4)
    .sort((a, b) => a.n - b.n)
  const range = guide.end === guide.start ? 'P' + guide.start : 'P' + guide.start + '–' + guide.end
  const many = guide.end > guide.start
  if (!guided && !many) return null
  return (
    <nav className="source-trail" aria-label="本节导读">
      <button
        className="trail-heading"
        title={guide.title + (guided ? ' · 查看全部原页' : ' · 回到本节导读')}
        onClick={() => (guided ? open('sources') : read(guide.anchor))}
      >
        <b>
          <Inline text={guide.title} />
        </b>
        <span>{guided ? range : '回到导读'}</span>
        <ChevronDown size={13} />
      </button>
      {many && (
        <div>
          {preview.map(({ n, role }) => {
            const current = rows?.[n - 1]
            const why = data?.roles[current?.role || role] || ''
            return (
              <button
                key={n}
                aria-current={page.n === n ? 'step' : undefined}
                title={(current?.label || deck.pages[n - 1].title) + ' · P' + n}
                onClick={() => read(n)}
              >
                {why} <span>P{n}</span>
              </button>
            )
          })}
          {(preview.length < stops.length || !selected) && (
            <button onClick={() => open('sources')}>
              {!selected ? '当前 P' + page.n : '更多'}
              <ChevronDown size={12} />
            </button>
          )}
        </div>
      )}
    </nav>
  )
}

function Original({
  fitWidth = false,
  pdf,
  layer,
  tools,
}: {
  fitWidth?: boolean
  pdf?: PdfView
  layer?: ReactNode
  tools?: SlideTools
}) {
  const ppt = layer !== undefined
  const { course, page, deck, term, selectTerm } = useRoom()
  const { data } = useAtlas()
  const d = data?.decks.find((d) => d.id === deck.id)
  const p = d?.pages[page.n - 1]
  const [original, showOriginal] = useState(!!reader?.online)
  const preview = p && previewStep(p)
  const step = (!ppt && !original && preview) || 0
  const [localZoom, change] = useState(1)
  const zoom = pdf?.zoom ?? localZoom
  const wide = pdf?.wide ?? fitWidth
  const [bad, set] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const path = step ? frameSrc(course.id, deck.id, page.n, step, p!.frames!) : imgUrl(deck.id, page.n)
  const [select, toggleSelect] = useState(false)
  const selection = usePageSelection(path, tools?.tool ?? (select ? 'select' : 'pointer'), tools)
  const [ready, loaded] = useState('')
  const pointer = useRef<{ x: number; y: number; top: number; left: number; dragging: boolean } | null>(null)
  const onZoom = (next: number, width = wide) => {
    const el = box.current!
    const x = (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth
    const y = (el.scrollTop + el.clientHeight / 2) / el.scrollHeight
    if (pdf) pdf.change({ wide: width, zoom: next })
    else change(next)
    requestAnimationFrame(() => {
      el.scrollLeft = el.scrollWidth * x - el.clientWidth / 2
      el.scrollTop = el.scrollHeight * y - el.clientHeight / 2
    })
  }
  return (
    <>
      <ReviewHint page={page} />
      {!ppt && d && p && (p.metrics.steps > 0 || !!p.examplePage) && (
        <div className="stage-ribbon">
          <StepButton d={d} p={p} />
          {preview ? (
            <>
              <span>{step ? '第 ' + step + ' 步预览' : '原始叠图'}</span>
              <button
                className="link-btn"
                onClick={() => {
                  showOriginal(!original)
                  set(false)
                }}
                title={step ? '对照所有动画层叠放的原始页面' : '切回去除叠印的分步画面'}
              >
                {step ? '查看原图' : '分步预览'}
              </button>
            </>
          ) : (
            <span>
              {p.examplePage
                ? d.pages[p.examplePage - 1].metrics.steps + ' 步演示 · 同节算法对照'
                : p.metrics.overprint >= 10
                  ? '原图有叠印，可按顺序拆读'
                  : p.label || '按原稿顺序演示'}
            </span>
          )}
        </div>
      )}
      <div className="original" style={{ '--ratio': page.ratio, '--page-zoom': zoom } as React.CSSProperties}>
        <div
          ref={box}
          className={'image-stage' + (wide ? ' fit-width' : '') + (zoom > 1 ? ' can-drag' : '')}
          onPointerDown={(e) => {
            if ((!wide && zoom === 1) || e.pointerType === 'touch') return
            pointer.current = {
              x: e.clientX,
              y: e.clientY,
              top: box.current!.scrollTop,
              left: box.current!.scrollLeft,
              dragging: false,
            }
          }}
          onPointerMove={(e) => {
            const p = pointer.current
            if (!p || !e.buttons) return
            if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) {
              p.dragging = true
              box.current!.setPointerCapture(e.pointerId)
            }
            if (p.dragging) {
              box.current!.scrollTop = p.top - e.clientY + p.y
              box.current!.scrollLeft = p.left - e.clientX + p.x
            }
          }}
          onPointerUp={() => (pointer.current = null)}
          onPointerCancel={() => (pointer.current = null)}
        >
          <div className="image-inner" {...selection.events}>
            {bad ? (
              <div className="image-error">
                原页图片加载失败。
                <button className="link-btn" onClick={() => set(false)}>
                  重试
                </button>
              </div>
            ) : (
              <PageImage
                key={path}
                draggable={false}
                alt={page.title + ' · 第 ' + page.n + ' 页' + (step ? ' · 第 ' + step + ' 步' : '')}
                src={path}
                onLoad={() => loaded(path)}
                onError={() => (step ? showOriginal(true) : set(true))}
              />
            )}
            {!bad && ready !== path && <Spinner>正在加载原页…</Spinner>}
            {!bad && ready === path && pdf?.translation && <InPlaceTranslation lines={pdf.translation} />}
            {!bad && ready === path && (
              <SlideHits
                did={deck.id}
                page={page}
                translation={pdf?.translation}
                step={step}
                current={term?.name}
                choose={selectTerm}
              />
            )}
            {!bad && ready === path && layer}
            {!bad && ready === path && selection.overlay}
          </div>
        </div>
      </div>
      {selection.menu}
      <Controls
        zoomTools={
          <div className="zoom-tools">
            {pdf && <PdfFit view={pdf} fit={(width) => onZoom(1, width)} />}
            {!ppt && (
              <button
                className="icon-btn source-select-tool"
                aria-label="框选"
                title="拖动框选并复制文字，按住 Alt 拖动平移"
                aria-pressed={select}
                onClick={() => toggleSelect(!select)}
              >
                <ScanText size={16} />
              </button>
            )}
            <button
              className="icon-btn"
              disabled={zoom <= 1}
              onClick={() => onZoom(zoom - 0.25)}
              aria-label="缩小"
            >
              <ZoomOut size={16} />
            </button>
            <button
              className="scale"
              title={wide ? '恢复适应宽度' : '恢复适合窗口'}
              onClick={() => onZoom(1)}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              className="icon-btn"
              disabled={zoom >= 4}
              onClick={() => onZoom(zoom + 0.25)}
              aria-label="放大"
            >
              <ZoomIn size={16} />
            </button>
          </div>
        }
      />
    </>
  )
}

export function Jump({ close }: { close: () => void }) {
  const { deck, place, go, guided, state, save } = useRoom()
  const count = sequenceSize(deck, place.mode)
  const [value, set] = useState(String(place.n))
  const isBook = deck.kind === 'textbook' && !deck.filename.toLowerCase().endsWith('.epub')
  const key = 'offset:' + deck.id
  const calibrated = isBook && typeof state[key] === 'number'
  const offset = calibrated ? Number(state[key]) : 0
  const [printed, selectMode] = useState(false)
  const [label, write] = useState(calibrated && place.n > offset ? String(place.n - offset) : '')
  const shift = printed ? offset : 0
  const min = Math.max(1, 1 - shift)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const current = list.current?.querySelector('button.active') as HTMLButtonElement | undefined
    if (current && list.current)
      list.current.scrollTop = Math.max(0, current.offsetTop - list.current.clientHeight * 0.35)
  }, [])
  const jump = (n: number) => {
    if (Number.isInteger(n) && n >= 1 && n <= count) {
      go(place.mode === 'lesson' ? lessonPlace(deck, n) : { ...place, n })
      close()
    }
  }
  return (
    <Modal
      title={
        place.mode === 'lesson'
          ? '本章拓展精讲'
          : guided
            ? deck.code
              ? '本章精讲'
              : deck.guides[0]?.trail
                ? '本章导读'
                : '课件重点页'
            : deck.kind === 'lecture'
              ? '跳转原课件'
              : '跳转原页'
      }
      subtitle={deck.title}
      close={close}
      className="jump"
    >
      {calibrated && (
        <div className="page-system segmented">
          <button
            aria-pressed={!printed}
            onClick={() => {
              selectMode(false)
              set(String(place.n))
            }}
          >
            文件页
          </button>
          <button
            aria-pressed={printed}
            onClick={() => {
              selectMode(true)
              set(String(Math.max(1, place.n - offset)))
            }}
          >
            书内页
          </button>
        </div>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          jump(Number(value) + shift)
        }}
      >
        <input
          type="number"
          data-focus
          required
          min={min}
          max={count - shift}
          aria-label="页码"
          value={value}
          onChange={(e) => set(e.target.value)}
          onFocus={(e) => e.target.select()}
        />
        <span>
          {min > 1 ? min + '–' : '/ '}
          {count - shift} 页
        </span>
        <button className="primary-btn">前往</button>
      </form>
      {isBook && (
        <details className="print-page">
          <summary>{calibrated ? '调整页码对应关系' : '书上页码与文件不同？'}</summary>
          <small>当前是文件第 {place.n} 页。填入这一页印着的阿拉伯数字，以后就可以按书内页码跳转。</small>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              save({ [key]: place.n - Number(label) })
              selectMode(true)
              set(label)
              e.currentTarget.closest('details')?.removeAttribute('open')
            }}
          >
            <input
              type="number"
              min={1}
              required
              aria-label="当前书内页码"
              value={label}
              onChange={(e) => write(e.target.value)}
            />
            {calibrated && (
              <button
                type="button"
                className="link-quiet"
                onClick={() => {
                  save({ [key]: null })
                  selectMode(false)
                  set(String(place.n))
                  write('')
                }}
              >
                清除
              </button>
            )}
            <button className="outline-btn">校准页码</button>
          </form>
        </details>
      )}
      <div className="jump-list" ref={list}>
        {(place.mode === 'lesson' ? deck.lessons || [] : guided ? deck.guides : deck.pages).map((g, i) => (
          <button key={i} className={place.n === i + 1 ? 'active' : ''} onClick={() => jump(i + 1)}>
            <span>{pad(i + 1)}</span>
            <div>
              <strong>{place.mode === 'lesson' ? <Prose text={g.title} terms={false} /> : g.title}</strong>
              {calibrated && i + 1 > offset && <small>书内第 {i + 1 - offset} 页</small>}
              {'start' in g && (
                <small>
                  原稿 {g.start}
                  {g.end !== g.start ? '–' + g.end : ''} 页
                  {state[
                    'done:' +
                      (place.mode === 'lesson'
                        ? placeKey(lessonPlace(deck, i + 1))
                        : deck.id + ':guide:' + (i + 1))
                  ]
                    ? ' · 已学完'
                    : ''}
                </small>
              )}
            </div>
            {place.n === i + 1 && <Check size={16} />}
          </button>
        ))}
      </div>
    </Modal>
  )
}

function Controls({ zoomTools }: { zoomTools?: ReactNode }) {
  const { book, place, deck, save, state, notice, turn, marked, toggleMarked, immersive, expand, open } =
    useRoom()
  const n = place.n,
    count = sequenceSize(deck, place.mode)
  const k = 'bookmark:' + placeKey(place),
    starred = !!state[k]
  const siblings = book.decks.filter(
    (d) =>
      d.kind === deck.kind &&
      (place.mode !== 'lesson' || d.lessons?.length) &&
      (place.mode !== 'parallel' || d.translation),
  )
  const first = n === 1 && deck === siblings[0],
    last = n === count && deck === siblings.at(-1)
  return (
    <div className="slide-controls">
      <div className="reader-switches">
        <Toggle on={marked} click={toggleMarked} label="术语标注" />
        {zoomTools}
      </div>
      <div className="pager">
        <button
          className="icon-btn"
          disabled={first}
          onClick={() => turn(-1)}
          title={n === 1 && !first ? '上一份资料' : '上一页  ←'}
          aria-label="上一页"
        >
          <ChevronLeft size={19} />
        </button>
        <button
          className="page-target"
          title="点击跳页 (G)"
          aria-label="跳转页码"
          onClick={() => open('jump')}
        >
          <b>{pad(n)}</b>
          <i>/</i>
          {pad(count)}
        </button>
        <button
          className="icon-btn"
          disabled={last}
          onClick={() => turn(1)}
          title={n === count && !last ? '下一份资料' : '下一页  →'}
          aria-label="下一页"
        >
          <ChevronRight size={19} />
        </button>
      </div>
      <div className="reader-actions">
        {!reader && zoomTools && <RegionTrigger />}
        <button
          className={'icon-btn' + (starred ? ' starred' : '')}
          aria-pressed={starred}
          title={starred ? '取消收藏 (B)' : '收藏本页 (B)'}
          aria-label={starred ? '取消收藏本页' : '收藏本页'}
          onClick={() => {
            save({ [k]: starred ? null : Date.now() })
            notice(starred ? '已取消收藏' : '已收藏本页')
          }}
        >
          <Bookmark size={18} fill={starred ? 'currentColor' : 'none'} />
        </button>
        <SourceLink
          deck={deck}
          className="icon-btn source-download"
          aria-label="下载原文件"
          title={'下载 ' + deck.filename}
        >
          <Download size={18} />
        </SourceLink>
        <button
          className="icon-btn"
          onClick={expand}
          title={immersive ? '退出专注 (Esc)' : '专注放映 (F)'}
          aria-label={immersive ? '退出专注' : '专注放映'}
        >
          {immersive ? <Minimize size={18} /> : <Maximize size={18} />}
        </button>
      </div>
    </div>
  )
}

function LocalCheckpoint() {
  const { guide, place, terms, selectTerm, go, open, navigate } = useRoom()
  const lookup = useTermClick(selectTerm)
  const repeat = guide.repeatQuiz
  const term = terms.get(guide.terms[0])
  const [reveal, set] = useState(false)
  return (
    <Checkpoint>
      {guide.quiz ? null : guide.holdQuiz ? (
        <>
          <p className="question">这里的表述或符号可能不一致。先核对原稿，再试着解释差异。</p>
          <button className="outline-btn" onClick={() => navigate('map', pathTo(place.deck, guide.anchor))}>
            对照原文 <ArrowRight size={15} />
          </button>
        </>
      ) : repeat ? (
        <>
          <p className="question">
            第 {repeat.n} 页也定义了「
            <Inline text={terms.get(repeat.name)?.translation?.name || repeat.name} />
            」。两页各用它解决什么问题？
          </p>
          <button className="outline-btn" onClick={() => navigate('map', pathTo(place.deck, repeat.n))}>
            回看第 {repeat.n} 页 <ArrowRight size={15} />
          </button>
        </>
      ) : term ? (
        <>
          <p className="question">
            不看课件，你能用自己的话解释「
            <Inline text={termTitle(term)} />
            」吗？
          </p>
          <button className="outline-btn" onClick={() => set(!reveal)}>
            {reveal ? '收起' : '查看参考解释'}
          </button>
          {reveal && (
            <div className="quiz-result pass">
              <Prose text={term.meaning} terms={false} />{' '}
              <button className="link-btn" onClick={(e) => lookup(term.name, e.currentTarget)}>
                展开词条
              </button>
            </div>
          )}
        </>
      ) : (
        <p>看完本页，试着写下一个关键词和它的含义。</p>
      )}
      {guide.kind === 'extract' && (
        <button
          className="link-btn extract-source"
          onClick={() =>
            guide.start === guide.end ? go({ ...place, mode: 'page', n: guide.start }) : open('sources')
          }
        >
          查看原稿第 {guide.start}
          {guide.end !== guide.start ? '–' + guide.end : ''} 页 <ArrowRight size={15} />
        </button>
      )}
    </Checkpoint>
  )
}

function OriginalExtras() {
  const { page, guide, deck, gid, go, open, navigate } = useRoom()
  const { data } = useAtlas()
  const atlas = data?.decks.find((d) => d.id === deck.id)
  const trace = atlas?.pages[page.n - 1]?.flow
  const card = atlas?.cards.find((c) => c.start <= page.n && c.end >= page.n)
  const hitGuide = guide.start <= page.n && page.n <= guide.end
  const section = deck.toc.findLast((t) => t.n <= page.n)
  return (
    <div className="raw-extras">
      <div className="spread">
        <h3>
          <Focus size={17} />
          <span>
            <Marked text={section?.title || page.section || page.title} />
          </span>
        </h3>
        {deck.kind === 'lecture' ? (
          <button
            className="link-btn"
            onClick={() =>
              card && !card.guide
                ? navigate('map', pathTo(deck.id, page.n))
                : go({ deck: deck.id, mode: 'guide', n: card?.guide || gid })
            }
          >
            {card && !card.guide
              ? '本页补讲'
              : (hitGuide || card ? '对应' : '邻近') + (deck.code ? '精讲' : guide.trail ? '导读' : '重点页')}
            <ArrowRight size={15} />
          </button>
        ) : (
          <button className="link-btn" onClick={() => navigate('materials', deck.kind)}>
            返回资料库
            <ArrowRight size={15} />
          </button>
        )}
      </div>
      {!reader && !page.terms.length && (
        <button className="link-quiet" onClick={() => open('custom')}>
          <PencilLine size={14} />
          为本页补充术语
        </button>
      )}
      {!reader && deck.kind === 'lecture' && <PageMarkEditor key={page.n} />}
      {trace && <FlowButton key={'f:' + deck.id + ':' + page.n} trace={trace} did={deck.id} n={page.n} />}
      {deck.kind === 'lecture' && page.diagram && (
        <DiagramButton key={'drawing:' + deck.id + ':' + page.n} page={page} did={deck.id} />
      )}
      {deck.kind === 'lecture' && (
        <TableShelf key={'table:' + deck.id + ':' + page.n} page={page} did={deck.id} />
      )}
      {deck.kind === 'lecture' && <FormulaShelf key={deck.id + ':' + page.n} did={deck.id} page={page} />}
      {page.text && (
        <details>
          <summary>查看提取的文字{page.passages && ' · 已对照 PPTX 段落'}</summary>
          <ExtractedText page={page} did={deck.id} />
        </details>
      )}
      {page.ocr && (
        <details>
          <summary>查看图片识字结果 · 公式请以原图为准</summary>
          <p>
            <Marked text={page.ocr} />
          </p>
        </details>
      )}
      <SourceLink deck={deck} className="link-quiet raw-download">
        <Download size={14} />
        下载原文件
      </SourceLink>
    </div>
  )
}

export function StudyView() {
  const room = useRoom()
  const {
    terms,
    notice,
    article,
    deck,
    place,
    guided,
    rendered,
    guide,
    page,
    gid,
    go,
    showLeft,
    toggleLeft,
    showRight,
    toggleRight,
    showPanel,
    closeDrawers,
    immersive,
    mobile,
    open,
    navigate,
    state,
    save,
  } = room
  const [preferences, remember] = useState<Record<string, string>>({})
  const lecture = deck.kind === 'lecture'
  const readable = !!(page.source || page.text || page.ocr)
  const desired =
    preferences[deck.id] ||
    (!reader && settings.get('ll:layout:' + deck.id)) ||
    (page.source ? 'text' : 'wide')
  const view = desired === 'text' && !readable ? 'wide' : desired
  const parallel = place.mode === 'parallel'
  const asText = !parallel && !lecture && view === 'text'
  const fit = (value: string) => {
    if (!reader) settings.set('ll:layout:' + deck.id, value)
    remember((prev) => ({ ...prev, [deck.id]: value }))
  }
  const center = useRef<HTMLElement>(null)
  const local = placeKey(place) + (place.summary || '') + (place.ppt ? ':ppt' : '')
  const assist = readingAssistance(room)
  const step = article?.steps[(place.step || 1) - 1]
  const selection = useSelectionTools({
    terms,
    context: [
      ...(step && article
        ? [
            step.body,
            step.why,
            step.quote,
            article.title,
            article.bridge,
            ...article.terms.map((t) => t.meaning),
          ]
        : guided
          ? [guide.summary, ...guide.steps.flat(), guide.tip]
          : []),
      readingText(page),
      page.ocr,
    ].join('\n'),
    follow: showRight && room.panel === 'terms' ? room.selectTerm : undefined,
    location: placeKey(place),
    pptText: lecture && rendered,
    content: center,
    state,
    save,
    notice,
    ...assist,
  })
  const title = useMemo(() => chapter(deck), [deck])
  useEffect(() => {
    if (center.current) center.current.scrollTop = 0
  }, [local])
  useEffect(() => {
    const p = rendered && !asText ? page.n + 1 : 0
    if (p && p <= deck.count) return preload(imgUrl(deck.id, p))
  }, [deck, rendered, page.n, asText])
  const bilingual = !!((!reader && deck.english) || deck.translation) && !deck.sourceCode
  const translator = bilingual ? (
    <button
      aria-pressed={parallel}
      onClick={() =>
        deck.translation ? go({ deck: deck.id, mode: 'parallel', n: page.n }) : open('translate')
      }
    >
      <Languages size={15} />
      {deck.translation ? '双语' : '翻译'}
    </button>
  ) : null
  // Multiple lessons (or steps) may cite the same page. Return to the one
  // the learner left before falling back to the nearest matching lesson.
  const fromLesson = useRef<typeof place>(undefined)
  const enterLesson = () => {
    if (article) return place.summary ? go({ ...place, summary: undefined }) : undefined
    if (!deck.lessons?.length) return open('studio')
    const from = fromLesson.current
    if (
      place.ppt &&
      from &&
      from.deck === deck.id &&
      deck.lessons.find((a) => a.id === from.article)?.steps[(from.step || 1) - 1]?.page === page.n
    )
      return go(from)
    go(lessonPlace(deck, currentLesson(deck, page.n), place.mode === 'page' ? page.n : undefined))
  }
  const switchMode = (mode: 'guide' | 'page') =>
    go({ deck: deck.id, mode, n: mode === 'page' ? page.n : gid })
  const { cover, hidden, restore } = useSlideCover()
  const copy = usePptCopy()
  const overlay = mobile || immersive
  return (
    <div className={'study-layout' + (!showLeft ? ' no-left' : '') + (!showRight ? ' no-right' : '')}>
      {overlay && (showLeft || showRight) && (
        <button aria-label="收起侧栏" className="overlay" onClick={closeDrawers} />
      )}
      {copy.gateway}
      <OutlineMarks
        key={deck.id}
        state={state}
        save={save}
        pageActions={(close, n) => (hidden(n) ? <small>确认查看后可复制此页</small> : copy.actions(close, n))}
      >
        <Sidebar hidden={hidden} copyThumbnail={copy.copyThumbnail} />
      </OutlineMarks>
      <ReadingArea {...selection.area}>
        <div className="reading-wrap">
          <div className="reader-header">
            <div className="crumb">
              <button
                className="icon-btn"
                aria-label={showLeft ? '收起目录' : '展开目录'}
                title="切换课程目录"
                onClick={toggleLeft}
              >
                <PanelLeft size={18} />
              </button>
              <div>
                {lecture ? (
                  <span>{title}</span>
                ) : (
                  <button className="doc-back" onClick={() => navigate('materials', deck.kind)}>
                    {title}
                  </button>
                )}
                <ChevronRight size={15} />
                <button
                  className="crumb-title"
                  onClick={() => open('jump')}
                  title={deck.title + ' · 查看目录 (G)'}
                >
                  <b>
                    <Inline text={deck.title} />
                  </b>
                  <ChevronDown size={14} />
                </button>
              </div>
            </div>
            <div className="row">
              {selection.button}
              {lecture ? (
                <div className="segmented study-modes" aria-label="阅读模式">
                  {!deck.code &&
                    (!reader || !!deck.lessons?.length) &&
                    (!deck.pptFirst || !!deck.lessons?.length) && (
                      <button aria-pressed={!!article} onClick={enterLesson}>
                        <Sparkles size={15} />
                        {deck.lessons?.length ? '精讲' : 'AI 精讲'}
                      </button>
                    )}
                  <button
                    aria-pressed={place.mode === 'guide'}
                    onClick={() => {
                      if (place.mode !== 'guide' || place.summary) switchMode('guide')
                    }}
                  >
                    <BookOpenCheck size={15} />
                    {deck.code ? '精讲' : deck.guides[gid - 1]?.trail ? '导读' : '重点页'}
                  </button>
                  {!!deck.code && !!deck.lessons?.length && (
                    <button aria-pressed={!!article} onClick={enterLesson}>
                      深入讲
                    </button>
                  )}
                  <button
                    aria-pressed={!!place.ppt}
                    onClick={() => {
                      if (place.ppt) return
                      fromLesson.current = article ? { ...place, summary: undefined } : undefined
                      go(pptPlace(deck.id, page.n))
                    }}
                    title="按原页顺序观看，逐页标记或写评论"
                  >
                    <Presentation size={15} />
                    PPT 模式
                  </button>
                  {place.ppt && mlEdition(room.book) && (
                    <button
                      onClick={() => go({ deck: deck.id, mode: 'page', n: page.n, summary: mlPapers[0].key })}
                    >
                      <ClipboardList size={15} />
                      往年原题
                    </button>
                  )}
                  {!place.ppt && (
                    <button
                      aria-pressed={place.mode === 'page'}
                      onClick={() => {
                        if (place.mode !== 'page' || place.summary) switchMode('page')
                      }}
                    >
                      原课件
                    </button>
                  )}
                  {translator}
                </div>
              ) : (
                <div className="segmented doc-fit" aria-label="适应方式">
                  <button
                    aria-pressed={!parallel && view === 'wide'}
                    onClick={() => {
                      fit('wide')
                      if (parallel) switchMode('page')
                    }}
                  >
                    适宽
                  </button>
                  <button
                    aria-pressed={!parallel && view === 'fit'}
                    onClick={() => {
                      fit('fit')
                      if (parallel) switchMode('page')
                    }}
                  >
                    整页
                  </button>
                  <button
                    aria-pressed={asText}
                    onClick={() => {
                      fit('text')
                      if (parallel) switchMode('page')
                    }}
                    disabled={!readable}
                    title={readable ? '可选择文字和调整字号' : '本页没有可读取的文字'}
                  >
                    {page.source?.code ? '源码' : '文字'}
                  </button>
                  {translator}
                </div>
              )}
              {!mobile && (
                <button
                  className="icon-btn"
                  aria-label={showRight ? '收起学习助手' : '展开学习助手'}
                  title="切换学习助手"
                  onClick={toggleRight}
                >
                  <PanelRight size={18} />
                </button>
              )}
            </div>
          </div>
          {!place.ppt && !immersive && lecture && !cover && <RecapBar go={go} place={place} />}
          {!immersive && !cover && lecture && <ExamNotice place={place} />}
          {restore}
          {cover ? (
            <div className="slide-card raw-card">
              {cover}
              <Controls />
            </div>
          ) : place.ppt ? (
            <PptSurface assist={assist} copy={copy}>
              {(layer, tools, pdf) => <Original layer={layer} tools={tools} pdf={pdf} />}
            </PptSurface>
          ) : place.summary ? (
            <div className="slide-card">
              <Recap source={deck} place={place} go={go} />
            </div>
          ) : (
            <>
              {!immersive && lecture && !article && !parallel && <PathBar />}
              <div className={'slide-card' + (rendered ? ' raw-card' : '')}>
                <div
                  className="stage-content"
                  key={parallel ? deck.id + '-parallel' : local + (!lecture ? view : '')}
                >
                  {!immersive && lecture && !parallel && guide.trail && <TrailBar />}
                  {article ? (
                    <>
                      <StudioLesson unit={article} />
                      <Controls />
                    </>
                  ) : parallel ? (
                    <>
                      {mlEdition(room.book) && <ReviewHint page={page} />}
                      <ParallelView />
                      <Controls />
                    </>
                  ) : asText ? (
                    <>
                      <ReadText />
                      <Controls />
                    </>
                  ) : rendered ? (
                    <Original fitWidth={!lecture && view === 'wide'} />
                  ) : (
                    <>
                      <Lesson />
                      <Controls />
                    </>
                  )}
                </div>
              </div>
              {!immersive && lecture && <StudyHandoff />}
            </>
          )}
          {overlay && (
            <div className="mobile-tools">
              <button onClick={() => showPanel('terms')}>
                <BookOpen size={16} />
                术语{page.terms.length > 0 ? '解析' : ''}
              </button>
              <button onClick={() => (reader && needsLink() ? open('settings') : showPanel('chat'))}>
                <Sparkles size={16} />
                AI 助教
              </button>
              <button onClick={() => showPanel('notes')}>
                <NotebookPen size={16} />
                笔记
              </button>
            </div>
          )}
          {!cover && place.ppt && !immersive && <PageTasks />}
          {!cover && !place.ppt && !place.summary && (
            <>
              {!immersive && !guided && <PageTasks />}
              {!immersive && lecture && !article && !parallel && <NearbyLessons />}
              {!immersive && lecture && !article && !parallel && <PracticeLink />}
              {!immersive && guided && !guide.contextOnly && <LocalCheckpoint key={local} />}
              {!immersive && lecture && !article && !parallel && <StudyAtlas key={'atlas:' + local} />}
              {!immersive && !guided && !asText && !parallel && <OriginalExtras />}
              {!immersive && guided && !article && <LinkedWork />}
              {!immersive && (
                <div className="foot-hint">
                  {guided && guide.kind === 'hero' ? (
                    <span>
                      <MousePointerClick size={14} />
                      单击标注词查看解释
                    </span>
                  ) : (
                    <span>
                      <BrainCircuit size={14} />
                      {article
                        ? '精讲对照 ' + article.pages.length + ' 页原稿'
                        : guided
                          ? (deck.code ? '精讲' : guide.trail ? '导读' : '重点页') +
                            '关联 ' +
                            (guide.end - guide.start + 1) +
                            ' 页原稿'
                          : '第 ' + page.n + ' 页 · 共 ' + deck.count + ' 页'}
                    </span>
                  )}
                  <button onClick={() => open('keys')}>
                    <Keyboard size={14} />
                    快捷键
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </ReadingArea>
      <ReadingLookup.Provider value={selection.formulas}>
        <Inspector />
      </ReadingLookup.Provider>
      {selection.layers}
    </div>
  )
}
