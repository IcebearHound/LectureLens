import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  BookA,
  Bookmark,
  BookOpen,
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Download,
  ExternalLink,
  FlaskConical,
  FolderOpen,
  History,
  Layers,
  Link2,
  List,
  MonitorDown,
  NotebookPen,
  PanelLeft,
  PanelRight,
  Search,
  X,
} from 'lucide-react'
import { Brand, Marked, Modal, Spinner, Toggle } from '../src/common'
import { TeachingContext, pad, useTeaching, type Activity, type Study } from '../src/model'
import { Checkpoint, LessonSurface } from '../src/Teaching'
import {
  CatalogContext,
  address,
  builtIn,
  catalog,
  chapterLabel,
  pinKey,
  repo,
  resolveReading,
  useCatalog,
  type Item,
  type Jump,
} from './catalog'
import { Finder, Notes, Outline, Practice, Records, TermPane } from './Lists'
import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-sc'
import '@fontsource/ibm-plex-mono/latin-500.css'
import '../src/styles.css'
import '../src/slides.css'
import '../src/explore.css'
import '../src/responsive.css'
import '../src/practice/workshop.css'
import './reader.css'

const Workshop = lazy(() => import('../src/practice/Workshop'))
const tabs = [
  { id: 'study', name: '课程学习', icon: BookOpen },
  { id: 'terms', name: '术语库', icon: BookA },
  { id: 'practice', name: '推演练习', icon: FlaskConical },
  { id: 'records', name: '学习记录', icon: History },
] as const
type Sheet =
  | 'study'
  | 'terms'
  | 'practice'
  | 'records'
  | 'notes'
  | 'saved'
  | 'search'
  | 'about'
  | 'outline'
  | 'pane'
  | Activity
const mobileQuery = matchMedia('(max-width:980px)')

function initial(key: string): Study {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}')
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {
    /* A blocked or cleared storage area must not prevent reading. */
  }
  return {}
}

function Extras({ current }: { current: Item }) {
  const extras = current.guide.extras
  const { notice } = useTeaching()
  if (!extras.length) return null
  return (
    <section className="web-extras raw-extras">
      <h3>
        <Layers size={18} />
        再想一步 <small>{extras.length}</small>
      </h3>
      {extras.map((e) => (
        <details key={e.anchor} id={'note-' + e.anchor}>
          <summary>
            <ChevronRight size={16} />
            <span>{e.title}</span>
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
          <div className="think">
            <strong>{e.question}</strong>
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

function About({ close }: { close: () => void }) {
  return (
    <Modal title="下载本机后端" close={close} className="web-dialog">
      <div className="modal-content about-site">
        <p>
          已有 .lens 文件？
          <a className="link-btn" href="?lens">
            打开课程包
          </a>{' '}
          就能阅读，不用安装后端。
        </p>
        <h3>用自己的资料生成课程</h3>
        <ol>
          <li>准备 Python 3.11 或更高版本。下载后端并完整解压，已包含编译好的网页。</li>
          <li>
            Windows 双击「启动学习平台.cmd」，其他系统在目录中运行 <code>python3 start.py</code>
            。首次运行会下载依赖。
          </li>
          <li>
            打开「导入资料」。要生成图文精讲，勾选「导入后制作 AI 精讲」，再选 Codex、API 或
            MCP，先查看范围与调用次数。
          </li>
          <li>生成后，点「课程包」导出 .lens 文件。在网页上打开即可继续学习。</li>
        </ol>
        <p className="subtle">
          读取 PowerPoint 或 Word 需本机安装 Office 或 LibreOffice。后端不附带个人课程、模型或密钥。
        </p>
        <div className="row">
          <a className="primary-btn" href="LectureLens-Backend.zip" download>
            <Download size={16} />
            下载后端 ZIP
          </a>
          <a href={repo + '#readme'} target="_blank" rel="noreferrer" className="link-btn">
            GitHub 使用说明
            <ExternalLink size={14} />
          </a>
        </div>
      </div>
    </Modal>
  )
}

function Reader() {
  const { course, items, paths, terms } = useCatalog()
  const storage = 'lecturelens:pages:' + course.id + ':v1'
  const [state, update] = useState(() => initial(storage))
  const [stored, ok] = useState(true)
  const find = () =>
    resolveReading(paths, location.hash ? location.hash.slice(2) : String(state.position || ''), items[0])
  const [reading, move] = useState(find)
  const { item: current, extra } = reading
  const [sheet, open] = useState<Sheet>('study')
  const [mobile, setMobile] = useState(mobileQuery.matches)
  const [left, outline] = useState(true)
  const [right, pane] = useState(true)
  const [tab, choose] = useState<'terms' | 'notes'>('terms')
  const [trail, setTrail] = useState<string[]>([])
  const [message, show] = useState('')
  const timer = useRef(0)
  const main = useRef<HTMLElement>(null)
  const save = (patch: Study) => update((old) => ({ ...old, ...patch }))
  const notice = (s: string) => {
    clearTimeout(timer.current)
    show(s)
    timer.current = window.setTimeout(() => show(''), 2300)
  }
  const { guide, chapter, index, place } = current
  const close = () => open('study')
  const jump: Jump = (item, highlight, extra) => {
    if (!item) return
    const hash = address({ item, extra })
    if (hash !== location.hash) window.history.pushState(null, '', hash)
    move({ item, extra })
    setTrail(highlight ? [highlight] : [])
    close()
    if (highlight) choose('terms')
  }
  const side = (name: 'terms' | 'notes') => {
    choose(name)
    if (mobile) open('pane')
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
    try {
      localStorage.setItem(storage, JSON.stringify({ ...state, position: current.path }))
      ok(true)
    } catch {
      ok(false)
    }
  }, [state, current, storage])
  useEffect(() => {
    const resize = () => {
      setMobile(mobileQuery.matches)
      open((prev) => (prev === 'pane' || prev === 'outline' ? 'study' : prev))
    }
    mobileQuery.addEventListener('change', resize)
    return () => mobileQuery.removeEventListener('change', resize)
  }, [])
  useLayoutEffect(() => {
    document.title = (extra?.title || guide.title) + ' · ' + course.name + ' | LectureLens'
    const hash = address(reading)
    if (location.hash !== hash) window.history.replaceState(null, '', hash)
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
    document.querySelector('.side-scroll .active')?.scrollIntoView({ block: 'nearest' })
  }, [current, left, sheet])
  useEffect(() => {
    const follow = () => {
      move(find())
      setTrail([])
      close()
    }
    const key = (e: KeyboardEvent) => {
      if (sheet !== 'study' || e.isComposing || e.defaultPrevented) return
      const c = e.key.toLowerCase()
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
          jump(items[index - 1])
          break
        case 'arrowright':
        case 'pagedown':
          e.preventDefault()
          jump(items[index + 1])
          break
        case '/':
          e.preventDefault()
          open('search')
          break
        case 'g':
          open('outline')
          break
        case 'h':
          save({ noMarks: !state.noMarks })
          break
        case 'b':
          save({ [pinKey(current)]: state[pinKey(current)] ? null : Date.now() })
          break
      }
    }
    window.addEventListener('hashchange', follow)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('hashchange', follow)
      window.removeEventListener('keydown', key)
    }
  })
  const directory = (
    <Outline key={chapter.code} current={current} jump={jump} history={() => open('records')} />
  )
  const inspector = (
    <>
      <div className="pane-tabs">
        <button aria-pressed={tab === 'terms'} onClick={() => choose('terms')}>
          <BookA size={16} />
          术语解析
        </button>
        <button aria-pressed={tab === 'notes'} onClick={() => choose('notes')}>
          <NotebookPen size={16} />
          笔记
        </button>
        <button
          className="icon-btn"
          title="收起侧栏"
          aria-label="收起侧栏"
          onClick={() => (mobile ? close() : pane(false))}
        >
          <X size={17} />
        </button>
      </div>
      {tab === 'notes' ? (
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
    </>
  )
  const next = items[index + 1]
  const value = { guide, terms, selectTerm, marked: !state.noMarks, state, save, notice, place }
  return (
    <TeachingContext.Provider value={value}>
      <div className="app web-app">
        <header className="topbar">
          <button className="brand-zone" title="回到第一讲" onClick={() => jump(items[0])}>
            <Brand />
          </button>
          <nav className="main-tabs" aria-label="学习功能">
            {tabs.map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                aria-current={sheet === id ? 'page' : undefined}
                onClick={() => (id === 'study' ? jump(current) : open(id))}
              >
                <Icon size={18} />
                {name}
              </button>
            ))}
          </nav>
          <div className="top-actions">
            <button className="search-btn" aria-label="搜索课程" onClick={() => open('search')}>
              <Search size={16} />
              <span>搜索课程内容</span>
              <kbd>Ctrl K</kbd>
            </button>
            <a
              className="primary-btn web-open-lens"
              href="?lens"
              aria-label="打开课程包"
              title="打开 .lens 课程包"
            >
              <FolderOpen size={17} />
              打开课程包
            </a>
            <button
              className="link-quiet web-backend"
              title="下载本机后端"
              aria-label="本机完整版"
              onClick={() => open('about')}
            >
              <MonitorDown size={17} />
              <span>下载后端</span>
            </button>
          </div>
        </header>
        {!stored && (
          <div role="alert" className="sync-alert">
            当前浏览器无法保存记录。关闭页面前，请从「学习记录」导出。
          </div>
        )}
        <div className={'study-layout' + (!left ? ' no-left' : '') + (!right ? ' no-right' : '')}>
          {!mobile && left && <aside className="side-nav">{directory}</aside>}
          <main className="reading" ref={main}>
            <div className="reading-wrap">
              <div className="reader-header">
                <div className="crumb">
                  <button
                    aria-label="课程目录"
                    title="切换目录"
                    className="icon-btn"
                    onClick={() => (mobile ? open('outline') : outline(!left))}
                  >
                    {mobile ? <List size={19} /> : <PanelLeft size={18} />}
                  </button>
                  <div>
                    <span>{chapterLabel(chapter)}</span>
                    <ChevronRight size={14} />
                    <button className="crumb-title" onClick={() => open('outline')}>
                      <b>{chapter.title}</b>
                      <ChevronsUpDown size={14} />
                    </button>
                  </div>
                </div>
                <div className="row">
                  {guide.extras.length > 0 && (
                    <button
                      className="link-quiet web-more"
                      onClick={() =>
                        main.current?.querySelector('.web-extras')?.scrollIntoView({ block: 'start' })
                      }
                    >
                      <Layers size={15} />
                      补讲 {guide.extras.length}
                    </button>
                  )}
                  <button
                    className="icon-btn"
                    aria-label="术语与笔记"
                    title="切换术语与笔记"
                    onClick={() => (mobile ? side('terms') : pane(!right))}
                  >
                    <PanelRight size={18} />
                  </button>
                </div>
              </div>
              <section key={current.path} className="stage-content">
                <div className="slide-card">
                  <LessonSurface>
                    <small className="web-section">
                      第 {place.n} / {chapter.guides.length} 讲
                    </small>
                  </LessonSurface>
                  <Controls
                    current={current}
                    jump={jump}
                    toggle={() => open('outline')}
                    showNotes={() => side('notes')}
                  />
                </div>
                <div className="mobile-tools">
                  <button onClick={() => side('terms')}>
                    <BookA size={16} />
                    本讲术语
                  </button>
                  <button onClick={() => side('notes')}>
                    <NotebookPen size={16} />
                    笔记
                  </button>
                </div>
                <Checkpoint />
                <Extras current={current} />
                <div className="web-next">
                  {next ? (
                    <button className="link-btn" onClick={() => jump(next)}>
                      下一讲 · {next.guide.title}
                      <ArrowRight size={16} />
                    </button>
                  ) : (
                    <button className="link-btn" onClick={() => open('records')}>
                      <BookOpenCheck size={16} />
                      查看学习记录
                    </button>
                  )}
                </div>
              </section>
            </div>
          </main>
          {!mobile && right && <aside className="inspector">{inspector}</aside>}
        </div>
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
        {sheet === 'pane' && mobile && (
          <Modal title="术语与笔记" close={close} className="web-drawer web-pane">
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
        {sheet === 'practice' && <Practice close={close} jump={jump} launch={open} />}
        {(sheet === 'lr' || sheet === 'll' || sheet === 'regex' || sheet === 'block') && (
          <Suspense
            fallback={
              <div className="toast">
                <Spinner>准备推演</Spinner>
              </div>
            }
          >
            <Workshop kind={sheet} close={close} />
          </Suspense>
        )}
        {sheet === 'about' && <About close={close} />}
      </div>
    </TeachingContext.Provider>
  )
}
export default function App() {
  const current = useMemo(() => catalog(builtIn), [])
  return (
    <CatalogContext.Provider value={current}>
      <Reader />
    </CatalogContext.Provider>
  )
}
