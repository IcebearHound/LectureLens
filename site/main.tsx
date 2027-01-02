import { Inline } from '../src/Prose'
import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  BookA,
  Bookmark,
  BookOpen,
  BookOpenCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowDown,
  ArrowUp,
  FlaskConical,
  BookOpenText,
  FolderOpen,
  History,
  Layers,
  Link2,
  List,
  Maximize,
  Minimize,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { Gateway, ServiceButton } from '../src/control/Connect'
import { WorkspaceTools } from '../src/control/WorkspaceTools'
import { firstVisit, Tour } from '../src/control/Tour'
import { ReadingLookup } from '../src/ReadingLookup'
import { ReadingArea, useSelectionTools } from '../src/SelectionTools'
import { preferences } from '../src/preferences'
import { hosted, launchPort, needsLink } from '../src/service'
import { Brand, Marked, Modal, Spinner, Toggle } from '../src/common'
import {
  RoomContext,
  TeachingContext,
  pad,
  routeHash,
  useTeaching,
  type Activity,
  type Study,
} from '../src/model'
import { lensSelection } from '../src/lens/assistant'
import { reader } from '../src/lens/portable'
import { compilerStorage, guideRecords, publicStudy } from '../src/lens/compiler'
import { useCloud } from '../src/sync/Cloud'
import { compilerRecords, guidePosition } from '../src/sync/records'
import { visit } from './visit'
import { Checkpoint, LessonSurface } from '../src/Teaching'
import { isPaper } from '../src/exam/paperIndex'
import { ExamNotice } from '../src/exam/ExamLink'
import { Handoff, Recap, RecapBar } from '../src/summary/Recap'
import { linkGuide, turnRecap } from '../src/summary/outline'
import {
  CatalogContext,
  address,
  builtIn,
  catalog,
  chapterLabel,
  pinKey,
  resolveReading,
  useCatalog,
  type Item,
  type Jump,
} from './catalog'
import { Finder, Notes, Outline, Practice, Records, TermPane } from './Lists'
import Workshop from '../src/practice/Workshop'
import DeepLessons from './DeepLessons'
import { OriginalLinks } from './OriginalLinks'
import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-sc'
import '@fontsource/ibm-plex-mono/latin-500.css'
import '../src/styles.css'
import '../src/slides.css'
import '../src/explore.css'
import '../src/responsive.css'
import '../src/practice/workshop.css'
import './reader.css'

const tabs = [
  { id: 'study', name: '课程学习', icon: BookOpen },
  { id: 'terms', name: '术语库', icon: BookA },
  { id: 'practice', name: '推演练习', icon: FlaskConical },
  { id: 'records', name: '学习记录', icon: History },
] as const
const ChatPane = lazy(() => import('../src/Details').then((m) => ({ default: m.ChatPane })))
type Sheet =
  | 'ai'
  | 'study'
  | 'terms'
  | 'practice'
  | 'deep'
  | 'records'
  | 'notes'
  | 'saved'
  | 'search'
  | 'about'
  | 'tour'
  | 'new'
  | 'outline'
  | 'pane'
  | Activity
const mobileQuery = matchMedia('(max-width:980px)')

function Extras({ current, back }: { current: Item; back: () => void }) {
  const room = useContext(RoomContext)
  const extras = current.guide.extras
  const { notice } = useTeaching()
  if (!extras.length) return null
  return (
    <section className="web-extras raw-extras">
      <h3 tabIndex={-1}>
        <Layers size={18} />
        再想一步 <small>{extras.length}</small>
        <button className="link-quiet" onClick={back}>
          <ArrowUp size={15} /> 返回讲义
        </button>
      </h3>
      {extras.map((e) => (
        <details key={e.anchor} id={'note-' + e.anchor}>
          <summary>
            <ChevronRight size={16} />
            <span>
              {e.sourcePage && <small className="web-source-label">原题</small>}
              <Inline text={e.title} />
            </span>
            <a
              className="extra-link"
              title="复制补讲链接"
              aria-label={'复制补讲链接：' + e.title}
              href={address({ item: current, extra: e })}
              onClick={async (event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                const url = event.currentTarget.href
                try {
                  await navigator.clipboard.writeText(url)
                  notice('已复制这条补讲的链接')
                } catch {
                  window.location.href = url
                  notice('请复制地址栏里的补讲链接')
                }
              }}
            >
              <Link2 size={16} />
            </a>
          </summary>
          <p>
            <Marked text={e.body} />
          </p>
          {e.sourcePage && (
            <button
              className="link-btn web-example-link"
              onClick={() =>
                visit(room, {
                  stage: 'study',
                  place: { deck: 'compiler-' + current.chapter.code, mode: 'page', n: e.sourcePage! },
                })
              }
            >
              对照课件第 {e.sourcePage} 页 <ChevronRight size={15} />
            </button>
          )}
          <div className="think">
            <strong>
              <Inline text={e.question} />
            </strong>
            <details>
              <summary>查看解答</summary>
              <p>
                <Marked text={e.answer} />
              </p>
            </details>
          </div>
        </details>
      ))}
    </section>
  )
}
function Controls({
  current,
  jump,
  toggle,
  showNotes,
}: {
  current: Item
  jump: Jump
  toggle: () => void
  showNotes: () => void
}) {
  const { items } = useCatalog()
  const { state, save, notice, marked } = useTeaching()
  const key = pinKey(current)
  const markedPage = !!state[key]
  const { index } = current
  return (
    <div className="slide-controls">
      <Toggle on={marked} label="术语标注" click={() => save({ noMarks: marked })} />
      <div className="pager">
        <button
          className="icon-btn"
          aria-label="上一讲"
          title="上一讲  ←"
          disabled={!index}
          onClick={() => jump(items[index - 1])}
        >
          <ChevronLeft size={18} />
        </button>
        <button className="page-target" title="跳转到其他讲" aria-label="跳转到其他讲" onClick={toggle}>
          <b>{pad(index + 1)}</b>
          <i>/</i>
          {items.length}
        </button>
        <button
          className="icon-btn"
          aria-label="下一讲"
          title="下一讲  →"
          disabled={index === items.length - 1}
          onClick={() => jump(items[index + 1])}
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="reader-actions">
        <button
          className={'icon-btn' + (markedPage ? ' starred' : '')}
          aria-pressed={markedPage}
          title={markedPage ? '取消收藏 (B)' : '收藏本讲 (B)'}
          aria-label={markedPage ? '取消收藏本讲' : '收藏本讲'}
          onClick={() => {
            save({ [key]: markedPage ? null : Date.now() })
            notice(markedPage ? '已取消收藏' : '已收藏本讲')
          }}
        >
          <Bookmark size={18} fill={markedPage ? 'currentColor' : 'none'} />
        </button>
        <button aria-label="写笔记" title="写笔记" className="icon-btn" onClick={showNotes}>
          <NotebookPen size={18} />
        </button>
      </div>
    </div>
  )
}

type ReaderProps = { connect?: (target?: string) => void; cloudButton?: ReactNode }
function Reader({ connect, cloudButton }: ReaderProps) {
  const { course, items, paths, terms } = useCatalog()
  const room = useContext(RoomContext)
  const storage = compilerStorage
  const [local, update] = useState<Study>(() => (room ? {} : publicStudy()))
  const state = room?.state ?? local
  const [stored, ok] = useState(true)
  const find = () =>
    resolveReading(paths, location.hash ? location.hash.slice(2) : String(state.position || ''), items[0])
  const [standalone, move] = useState(find)
  const code = room?.deck.code
  const n = room?.place.n
  const summary = room?.place.summary
  const note = room?.place.note
  const reading = useMemo(() => {
    if (!code) return standalone
    const item = paths.get(code + '/' + n)!
    return { item, summary, extra: item.guide.extras.find((e) => e.anchor === note) }
  }, [code, n, summary, note, paths, standalone])
  const { item: current, extra } = reading
  const [sheet, open] = useState<Sheet>(() => {
    if (room) return 'study'
    const query = new URLSearchParams(location.search)
    if (query.has('new')) return 'new'
    if (query.has('backend') || query.has('setup') || query.has('library')) return 'about'
    if (launchPort) return 'study'
    return firstVisit(preferences.get(storage) || '') ? 'tour' : 'study'
  })
  const [mobile, setMobile] = useState(mobileQuery.matches)
  const [left, outline] = useState(true)
  const [right, pane] = useState(true)
  const [focused, focus] = useState(false)
  const overlay = mobile || focused
  const [tab, choose] = useState<'terms' | 'notes' | 'chat'>(room?.panel === 'chat' ? 'chat' : 'terms')
  useEffect(() => {
    if (overlay && tab === 'chat' && room?.config.enabled) open('pane')
  }, [room?.config.enabled])
  const [trail, setTrail] = useState<string[]>(() =>
    room?.route.term && terms.has(room.route.term) ? [room.route.term] : [],
  )
  const [message, show] = useState('')
  const timer = useRef(0)
  const main = useRef<HTMLElement>(null)
  const paneTrigger = useRef<HTMLButtonElement>(null)
  const assist = useRef<HTMLDivElement>(null)
  const supplement = useRef<HTMLButtonElement>(null)
  const persist = (patch: Study) => {
    update((old) => ({ ...old, ...patch }))
    void import('../src/lens/shelf')
      .then(({ updateProgress }) => updateProgress('public-compiler', guideRecords(patch, true), true))
      .catch(() => {})
  }
  const cloud = useCloud({
    scope: !room ? 'public:compiler' : undefined,
    course: course.id,
    name: course.name,
    initial: async () => {
      const { loadProgress } = await import('../src/lens/shelf')
      return (await loadProgress('public-compiler')) || {}
    },
    current: () => compilerRecords({ ...local, position: current.path }),
    apply: (patch) => {
      const guides = guideRecords(patch, false)
      if (Object.keys(guides).length) persist(guides)
    },
    resume: (place) => {
      const item = paths.get(guidePosition(place) || '')
      if (item && item !== current) return { title: item.guide.title, go: () => jump(item) }
      if (!item && place.mode !== 'guide')
        return {
          title: place.mode === 'lesson' ? '深入讲 · 第 ' + place.n + ' 讲' : '原稿 · 第 ' + place.n + ' 页',
          go: () => visit(null, { stage: 'study', place }),
        }
    },
  })
  const save = (patch: Study) => {
    if (room) return room.save(patch)
    cloud.record(guideRecords(patch, true))
    persist(patch)
  }
  const previous = useRef(current.path)
  useEffect(() => {
    if (!room && previous.current !== current.path) cloud.record(compilerRecords({ position: current.path }))
    previous.current = current.path
  }, [current.path])
  const notice = (s: string) => {
    clearTimeout(timer.current)
    show(s)
    timer.current = window.setTimeout(() => show(''), 2300)
  }
  const { guide, chapter, index, place } = current
  const target =
    '?lens=public-compiler&ai' +
    routeHash({
      cid: 'compiler',
      stage: 'study',
      place: { ...place, deck: 'compiler-' + chapter.code, note: extra?.anchor },
    })
  const connectAI = () => {
    if (room) room.open('settings')
    else if (hosted) open('ai')
    else location.assign(target)
  }
  const chat = () => {
    if (!room) return connectAI()
    choose('chat')
    if (needsLink()) return connectAI()
    if (overlay) open('pane')
    else pane(true)
  }
  const selection = useSelectionTools({
    location: current.id,
    terms,
    context: [guide.summary, ...guide.steps.flat(), guide.tip].join('\n'),
    follow: !overlay && right && tab === 'terms' ? (name) => selectTerm(name) : undefined,
    content: main,
    state,
    save,
    notice,
    definition: (quote) => terms.get(quote)?.meaning,
    ai: room ? lensSelection(room) : undefined,
    connect: connectAI,
    unavailable: needsLink()
      ? '连接本机服务后，可在当前页使用 AI。'
      : '在本机连接模型后即可询问 AI 或生成释义。',
  })
  const visiblePlace = { ...place, summary: reading.summary }
  const go = (to: typeof place) => {
    const item = paths.get(to.deck.replace(/^compiler-/, '') + '/' + to.n)
    if (item) jump(item, undefined, { summary: to.summary })
  }
  const close = () => open('study')
  const create = () => {
    if (room) return location.assign('?new')
    if (hosted) open('new')
    else location.assign('?new')
  }
  const jump: Jump = (item, highlight, { extra, summary } = {}) => {
    if (!item) return
    if (room) room.go({ ...item.place, note: extra?.anchor, summary })
    else {
      const hash = address({ item, extra, summary })
      if (hash !== location.hash) window.history.pushState(null, '', hash)
      move({ item, extra, summary })
    }
    setTrail(highlight ? [highlight] : [])
    close()
    if (highlight) choose('terms')
  }
  const side = (name: 'terms' | 'notes') => {
    choose(name)
    if (overlay) open('pane')
    else {
      pane(true)
      close()
    }
  }
  const selectTerm = (name: string) => {
    if (!terms.has(name)) return
    setTrail((old) =>
      old.at(-1) === name
        ? old
        : [
            ...(old.length ? old : guide.terms[0] && guide.terms[0] !== name ? [guide.terms[0]] : []),
            name,
          ].slice(-32),
    )
    side('terms')
  }
  useEffect(() => {
    if (room && !reader?.online) return
    try {
      const progress = room ? { ...publicStudy(), ...guideRecords(state, false) } : state
      localStorage.setItem(storage, JSON.stringify({ ...progress, position: current.path }))
      ok(true)
    } catch {
      ok(false)
    }
  }, [state, current, storage])
  useEffect(() => {
    const resize = () => {
      setMobile(mobileQuery.matches)
      focus(false)
      open((prev) => (prev === 'pane' || prev === 'outline' ? 'study' : prev))
    }
    mobileQuery.addEventListener('change', resize)
    return () => mobileQuery.removeEventListener('change', resize)
  }, [])
  useLayoutEffect(() => {
    document.title =
      (reading.summary === 'chapter'
        ? chapter.title + ' · 本章总结'
        : reading.summary === 'section'
          ? guide.section + ' · 本节总结'
          : isPaper(reading.summary)
            ? '往年原题'
            : reading.summary === 'exam'
              ? guide.title + ' · 考点精讲'
              : extra?.title || guide.title) +
      ' · ' +
      course.name +
      ' | LectureLens'
    const hash = address(reading)
    if (!room && !new URLSearchParams(location.search).has('library') && location.hash !== hash)
      window.history.replaceState(null, '', hash)
    if (extra) {
      const section = document.getElementById('note-' + extra.anchor)
      if (section instanceof HTMLDetailsElement) {
        section.open = true
        section.querySelector('summary')?.focus({ preventScroll: true })
        section.scrollIntoView({ block: 'start' })
      }
    } else if (main.current) main.current.scrollTop = 0
  }, [reading, course, guide, extra])
  useLayoutEffect(() => {
    const follow = () => {
      move(find())
      setTrail([])
      close()
    }
    const key = (e: KeyboardEvent) => {
      if (
        sheet !== 'study' ||
        e.isComposing ||
        e.defaultPrevented ||
        document.querySelector('dialog[open], .web-originals:popover-open')
      )
        return
      const c = e.key.toLowerCase()
      if (c === 'escape' && focused) {
        focus(false)
        return
      }
      if (c === 'k' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        open('search')
        return
      }
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target instanceof HTMLElement && e.target.closest('input,select,textarea,[contenteditable]'))
      )
        return
      switch (c) {
        case 'arrowleft':
        case 'pageup':
          e.preventDefault()
          if (reading.summary) go(turnRecap({ ...chapter, id: chapter.code }, visiblePlace, terms, -1))
          else jump(items[index - 1])
          break
        case 'arrowright':
        case 'pagedown':
          e.preventDefault()
          if (reading.summary) go(turnRecap({ ...chapter, id: chapter.code }, visiblePlace, terms, 1))
          else jump(items[index + 1])
          break
        case '/':
          e.preventDefault()
          open('search')
          break
        case 'g':
          open('outline')
          break
        case 'f':
          if (!mobile && !e.repeat) focus(!focused)
          break
        case 'h':
          save({ noMarks: !state.noMarks })
          break
        case 'b':
          save({ [pinKey(current)]: state[pinKey(current)] ? null : Date.now() })
          break
      }
    }
    if (!room) window.addEventListener('hashchange', follow)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('hashchange', follow)
      window.removeEventListener('keydown', key)
    }
  })
  const directory = <Outline current={current} jump={jump} history={() => open('records')} close={close} />
  const inspector = (
    <ReadingLookup.Provider value={selection.formulas}>
      <div ref={assist} className="study-assist" role="group" aria-label="学习助手">
        <button aria-pressed={tab === 'terms'} onClick={() => choose('terms')}>
          <BookA size={16} />
          术语解析
        </button>
        <button aria-pressed={tab === 'chat'} onClick={chat}>
          <Sparkles size={16} />
          AI 助教
        </button>
        <button aria-pressed={tab === 'notes'} onClick={() => choose('notes')}>
          <NotebookPen size={16} />
          笔记
        </button>
        <button
          className="icon-btn"
          title="收起侧栏"
          aria-label="收起侧栏"
          onClick={() => {
            if (overlay) close()
            else {
              pane(false)
              requestAnimationFrame(() => paneTrigger.current?.focus({ preventScroll: true }))
            }
          }}
        >
          {overlay ? <X size={18} /> : <PanelRightClose size={18} />}
        </button>
      </div>
      {tab === 'chat' && room ? (
        <Suspense fallback={<Spinner>正在打开助教…</Spinner>}>
          <ChatPane thread={current.path} />
        </Suspense>
      ) : tab === 'notes' ? (
        <Notes current={current} history={() => open('notes')} stored={stored} />
      ) : (
        <TermPane
          current={current}
          jump={jump}
          selected={trail.at(-1) || ''}
          previous={trail.length > 1 ? () => setTrail((old) => old.slice(0, -1)) : undefined}
          glossary={() => open('terms')}
        />
      )}
    </ReadingLookup.Provider>
  )
  const next = items[index + 1]
  const value = { guide, terms, selectTerm, marked: !state.noMarks, state, save, notice, place }
  return (
    <TeachingContext.Provider value={value}>
      <div className={'app web-app' + (focused ? ' reading-focus' : '')}>
        <header className="topbar">
          <button className="brand-zone" title="回到第一讲" onClick={() => jump(items[0])}>
            <Brand />
          </button>
          <nav className="main-tabs" aria-label="学习功能">
            {tabs.map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                aria-current={id === 'study' ? 'page' : undefined}
                onClick={() => (id === 'study' ? jump(current) : open(id))}
              >
                <Icon size={18} />
                {name}
              </button>
            ))}
          </nav>
          <div className="top-actions">
            <button
              className="search-btn"
              aria-label="搜索课程"
              title="搜索课程 (Ctrl+K)"
              onClick={() => open('search')}
            >
              <Search size={16} />
              <span>搜索课程内容</span>
              <kbd>Ctrl K</kbd>
            </button>
            <a
              className="web-open-lens"
              href="?lens"
              aria-label={room ? '课程书架' : '公开课程与课程书架'}
              title="浏览全部公开课程或打开 .lens 课程包"
            >
              <FolderOpen size={17} />
              <span>课程书架</span>
            </a>
            {!room && (
              <button className="web-create" aria-label="新建课程" title="新建课程" onClick={create}>
                <Plus size={17} />
                <span>新建课程</span>
              </button>
            )}
            <WorkspaceTools
              account={room ? cloudButton : cloud.button}
              service={!room && <ServiceButton onClick={hosted ? () => open('about') : undefined} />}
              settings={room && !needsLink() ? () => room.open('preferences') : undefined}
              model={connectAI}
              tour={() => open('tour')}
              marks={{ on: !state.noMarks, toggle: () => save({ noMarks: !state.noMarks }) }}
            />
          </div>
        </header>
        {!stored && (
          <div role="alert" className="sync-alert">
            当前浏览器无法保存记录。关闭页面前，请从「学习记录」导出。
          </div>
        )}
        <div
          className={
            'study-layout' + (overlay || !left ? ' no-left' : '') + (overlay || !right ? ' no-right' : '')
          }
        >
          {!overlay && left && <aside className="side-nav">{directory}</aside>}
          <ReadingArea {...selection.area}>
            <div className="reading-wrap">
              <div className="lesson-toolbar">
                <div className="lesson-location">
                  {!overlay && (
                    <button
                      aria-label="课程目录"
                      title={left ? '收起课程目录' : '展开课程目录'}
                      aria-expanded={left}
                      className="icon-btn"
                      onClick={() => outline(!left)}
                    >
                      {left ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
                    </button>
                  )}
                  <button
                    className="lesson-jump"
                    title="跳转到其他讲 (G)"
                    aria-label={overlay ? '课程目录' : undefined}
                    aria-haspopup="dialog"
                    onClick={() => open('outline')}
                  >
                    {overlay && <List size={19} />}
                    <span>{chapterLabel(chapter)}</span>
                    <b>
                      <Inline text={chapter.title} />
                    </b>
                    <ChevronDown size={15} />
                  </button>
                </div>
                <div className="lesson-actions">
                  {selection.button}
                  {!reading.summary && <OriginalLinks key={current.path} current={current} />}
                  <button className="web-deep" aria-haspopup="dialog" onClick={() => open('deep')}>
                    <BookOpenText size={17} />
                    深入讲
                  </button>
                  {!mobile && (
                    <button
                      className={focused ? 'exit-focus' : 'icon-btn focus-toggle'}
                      title={focused ? '退出专注阅读 (Esc)' : '专注阅读 (F)'}
                      aria-label={focused ? '退出专注阅读' : '专注阅读'}
                      aria-pressed={focused}
                      onClick={() => focus(!focused)}
                    >
                      {focused ? (
                        <>
                          <Minimize size={16} />
                          退出专注
                        </>
                      ) : (
                        <Maximize size={17} />
                      )}
                    </button>
                  )}
                  {(overlay || !right) && (
                    <button
                      ref={paneTrigger}
                      className="icon-btn"
                      aria-label="术语与笔记"
                      title="打开学习助手"
                      onClick={() => {
                        if (overlay) return open('pane')
                        pane(true)
                        requestAnimationFrame(() =>
                          assist.current
                            ?.querySelector<HTMLElement>('[aria-pressed=true]')
                            ?.focus({ preventScroll: true }),
                        )
                      }}
                    >
                      <PanelRightOpen size={18} />
                    </button>
                  )}
                </div>
              </div>
              <div className="slide-card">
                <RecapBar withLesson place={visiblePlace} go={go} />
                <ExamNotice place={visiblePlace} />
                {reading.summary ? (
                  <Recap place={visiblePlace} go={go} source={{ ...chapter, id: chapter.code }} />
                ) : (
                  <div key={current.path} className="stage-content">
                    <LessonSurface go={go}>
                      <div className="lesson-meta">
                        {guide.extras.length > 0 && (
                          <button
                            ref={supplement}
                            className="web-more"
                            onClick={() => {
                              const section = main.current?.querySelector<HTMLElement>('.web-extras')
                              if (!section) return
                              if (guide.extras.length === 1) section.querySelector('details')!.open = true
                              section.querySelector('h3')?.focus({ preventScroll: true })
                              section.scrollIntoView({ block: 'start' })
                            }}
                          >
                            补讲 {guide.extras.length}
                            <ArrowDown size={14} />
                          </button>
                        )}
                        <small className="web-section">
                          第 {place.n} / {chapter.guides.length} 讲
                        </small>
                      </div>
                    </LessonSurface>
                    <Controls
                      current={current}
                      jump={jump}
                      toggle={() => open('outline')}
                      showNotes={() => side('notes')}
                    />
                  </div>
                )}
              </div>
              {!reading.summary && (
                <section key={current.path}>
                  <div className="mobile-tools">
                    <button onClick={() => side('terms')}>
                      <BookA size={16} />
                      本讲术语
                    </button>
                    <button onClick={chat}>
                      <Sparkles size={16} />
                      AI 助教
                    </button>
                    <button onClick={() => side('notes')}>
                      <NotebookPen size={16} />
                      笔记
                    </button>
                  </div>
                  <Checkpoint />
                  <Extras
                    current={current}
                    back={() => {
                      if (extra) jump(current)
                      if (main.current) main.current.scrollTop = 0
                      supplement.current?.focus({ preventScroll: true })
                    }}
                  />
                  <div className="web-next">
                    {next ? (
                      <Handoff
                        {...linkGuide(guide, next.guide)}
                        label={next.chapter === chapter ? '下一讲' : '下一章'}
                        go={() => jump(next)}
                      />
                    ) : (
                      <button className="link-btn" onClick={() => open('records')}>
                        <BookOpenCheck size={16} />
                        查看学习记录
                      </button>
                    )}
                  </div>
                </section>
              )}
            </div>
          </ReadingArea>
          {!overlay && right && <aside className="inspector">{inspector}</aside>}
        </div>
        {selection.layers}
        {message && (
          <div className="toast" role="status">
            {message}
          </div>
        )}
        {sheet === 'outline' && (
          <Modal title="跳转到其他讲" close={close} className="web-drawer">
            {directory}
          </Modal>
        )}
        {sheet === 'pane' && overlay && (
          <Modal title="学习助手" close={close} className="web-drawer web-pane">
            {inspector}
          </Modal>
        )}
        {(sheet === 'search' || sheet === 'terms') && (
          <Finder jump={jump} close={close} glossary={sheet === 'terms'} select={selectTerm} />
        )}
        {(sheet === 'records' || sheet === 'notes' || sheet === 'saved') && (
          <Records
            jump={jump}
            close={close}
            start={sheet === 'records' ? 'wrong' : sheet}
            select={selectTerm}
          />
        )}
        {sheet === 'deep' && <DeepLessons current={current} close={close} />}
        {sheet === 'practice' && <Practice close={close} jump={jump} launch={open} />}
        {(sheet === 'lr' || sheet === 'll' || sheet === 'regex' || sheet === 'block') && (
          <Workshop kind={sheet} close={close} />
        )}
        {sheet === 'tour' && <Tour close={close} create={create} />}
        {sheet === 'ai' && connect && <Gateway purpose="ai" connect={() => connect(target)} close={close} />}
        {connect && (sheet === 'about' || sheet === 'new') && (
          <Gateway
            creating={sheet === 'new'}
            connect={() => {
              const url = new URL(location.href)
              const resume = url.searchParams.has('library')
              if (!resume) url.hash = ''
              if (sheet === 'new') {
                if (!url.searchParams.has('new')) url.searchParams.set('new', '')
              } else if (!url.searchParams.has('setup') && !resume) {
                url.searchParams.set('backend', '')
              }
              url.searchParams.set('library', '')
              history.replaceState(null, '', url)
              connect()
            }}
            close={() => {
              history.replaceState(null, '', location.pathname + location.hash)
              close()
            }}
          />
        )}
      </div>
    </TeachingContext.Provider>
  )
}
export default function App(props: ReaderProps) {
  const current = useMemo(() => catalog(builtIn, !!reader), [])
  return (
    <CatalogContext.Provider value={current}>
      <Reader {...props} />
    </CatalogContext.Provider>
  )
}
