import { DownloadLink, receive } from './Download'
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Download,
  FolderOpen,
  Layers,
  LibraryBig,
  LockKeyhole,
  Trash2,
  X,
} from 'lucide-react'
import { Brand, Modal, Spinner } from '../common'
import { fileSize, reader, activatePackage, type Summary } from './portable'
import { openPackage } from './archive'
import { addFile, catalog, forget, loadFile, type Entry } from './shelf'
import published from '../../site/published-courses.json'
import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-sc'
import '@fontsource/ibm-plex-mono/latin-500.css'
import '../styles.css'
import '../explore.css'
import './lens.css'

const Classroom = lazy(() => import('../main'))

class BookBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <main className="initial">
        <h2>课程内容无法显示</h2>
        <p>请返回书架，重新打开课程或换用新导出的 .lens 文件。</p>
        <a className="primary-btn" href="?lens">
          返回书架
        </a>
      </main>
    ) : (
      this.props.children
    )
  }
}

function Stats({ summary: { course, counts } }: { summary: Summary }) {
  const parts = [course.decks + ' 份资料', course.pages.toLocaleString() + ' 页']
  if (counts.lessons) parts.push(counts.lessons + ' 篇精讲')
  if (counts.terms) parts.push(counts.terms.toLocaleString() + ' 个术语')
  if (counts.translatedPages) parts.push(counts.translatedPages + ' 页译文')
  return <p className="lens-stats">{parts.join(' · ')}</p>
}

type Selection = { file: File; pack: Awaited<ReturnType<typeof openPackage>> }
const current = new URLSearchParams(location.search).get('lens')
const publicKey = (slug: string) => 'public-' + slug
const publicPath = (slug: string) => './courses/' + published.release + '/' + slug + '.lens'

export default function Desk({ local = false }: { local?: boolean }) {
  const [shelf, update] = useState<Entry[]>([])
  const [canSave, setCanSave] = useState(true)
  const [busy, setBusy] = useState(current ? '正在打开课程…' : '')
  const [issue, alert] = useState('')
  const [publicIssue, alertPublic] = useState('')
  const [selected, preview] = useState<Selection>()
  const [opened, enter] = useState(false)
  const [deleting, confirm] = useState<Entry>()
  const [drag, highlight] = useState(false)
  const [loadingCourse, setLoadingCourse] = useState('')
  const [percent, progress] = useState<number>()
  const [removing, remove] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const load = async () => {
    try {
      update((await catalog()).sort((a, b) => b.added - a.added))
    } catch {
      setCanSave(false)
    }
  }
  const start = async (pack: Selection['pack'], key?: string, isPublic = false) => {
    // The public URL remains shareable even if browser storage is unavailable.
    const value = await pack.connect(key, isPublic).catch((error) => {
      if (!isPublic) throw error
      return pack.connect()
    })
    const route = key === current ? location.hash : ''
    history.replaceState(null, '', location.pathname + '?lens' + (key ? '=' + key : '') + route)
    activatePackage(value)
    enter(true)
  }
  async function reopen(key: string) {
    setBusy('正在打开课程…')
    alert('')
    try {
      const file = await loadFile(key)
      if (!file) throw Error('当前浏览器中没有这门课，请重新选择 .lens 文件。')
      await start(await openPackage(file), key)
    } catch (e) {
      alert(e instanceof Error ? e.message : '读取失败，请重新选择课程包。')
      history.replaceState(null, '', location.pathname + '?lens')
    } finally {
      setBusy('')
    }
  }
  async function readPublished(item: (typeof published.courses)[number]) {
    setLoadingCourse(item.slug)
    setBusy('正在下载课程包…')
    alertPublic('')
    try {
      const response = await fetch(publicPath(item.slug))
      if (!response.ok) throw Error('课程文件暂不可用，请稍后重试。')
      const file = await receive(response, progress, item.size)
      progress(undefined)
      if (file.size !== item.size) throw Error('课程下载不完整，请重试。')
      setBusy('正在核对课程目录与索引…')
      const pack = await openPackage(file)
      if (
        pack.summary.course.id !== item.course.id ||
        pack.summary.course.revision !== item.course.revision ||
        pack.summary.personal
      )
        throw Error('课程版本不一致，请稍后重试。')
      await start(pack, publicKey(item.slug), true)
    } catch (e) {
      alertPublic(e instanceof Error ? e.message : '课程下载失败，请重试。')
      history.replaceState(null, '', location.pathname + '?lens')
    } finally {
      setBusy('')
      setLoadingCourse('')
      progress(undefined)
    }
  }
  useEffect(() => {
    document.title = '课程书架 · LectureLens'
    void load()
    if (current) {
      const item = !local && published.courses.find((entry) => publicKey(entry.slug) === current)
      if (item) void readPublished(item)
      else void reopen(current)
    }
  }, [])
  async function select(files: FileList | null) {
    highlight(false)
    if (!files?.length || busy) return
    alert('')
    preview(undefined)
    const file = files[0]
    if (files.length !== 1 || !file.name.toLowerCase().endsWith('.lens')) {
      alert('请一次选择一个 .lens 课程包。PPT、PDF 等原始资料请在本机版导入。')
      return
    }
    setBusy('正在核对课程目录与索引…')
    try {
      preview({ file, pack: await openPackage(file) })
    } catch (e) {
      alert(e instanceof Error ? e.message : '无法打开这个文件，请检查课程包。')
    } finally {
      setBusy('')
    }
  }
  async function open(save: boolean) {
    if (!selected || busy) return
    setBusy(save ? '正在保存到此浏览器…' : '正在打开…')
    alert('')
    try {
      const key = save ? await addFile(selected.file, selected.pack.summary) : undefined
      await start(selected.pack, key)
    } catch {
      alert(
        save
          ? '无法保存，请检查浏览器存储权限和剩余空间，或选择「临时阅读」。'
          : '课程打开失败，请重新选择文件。',
      )
    } finally {
      setBusy('')
    }
  }
  if (opened && reader)
    return (
      <BookBoundary>
        <Suspense
          fallback={
            <main className="initial">
              <Spinner>打开学习界面…</Spinner>
            </main>
          }
        >
          <Classroom />
        </Suspense>
      </BookBoundary>
    )
  const summary = selected?.pack.summary
  return (
    <div
      className="lens-desk"
      onDragOver={(e) => {
        e.preventDefault()
        if (!busy) highlight(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) highlight(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        void select(e.dataTransfer.files)
      }}
    >
      <header>
        <div>
          <a href="./" aria-label="LectureLens 首页">
            <Brand />
          </a>
          <a className="link-quiet" href="./">
            <ArrowLeft size={16} />
            {local ? '返回本机版' : '返回公开课'}
          </a>
        </div>
      </header>
      <main>
        <div className="lens-heading">
          <h1>课程书架</h1>
          <span>
            <LockKeyhole size={15} />
            个人课程和学习记录仅保存在此浏览器
          </span>
        </div>
        {!local && (
          <section className="lens-list lens-published" aria-label="公开课程">
            <div className="lens-public-heading">
              <h2>
                公开课程 <small>{published.courses.length}</small>
              </h2>
              <p className="subtle">无需安装后端，点击即可阅读。首次打开需要下载课程包。</p>
            </div>
            {published.courses.map((item) => (
              <div className="lens-item" key={item.slug}>
                <button
                  className="lens-reopen"
                  aria-busy={loadingCourse === item.slug}
                  disabled={!!busy}
                  onClick={() => void readPublished(item)}
                >
                  <span>{loadingCourse === item.slug ? <Spinner /> : <BookOpen size={22} />}</span>
                  <div>
                    <h3>{item.course.name}</h3>
                    {loadingCourse === item.slug ? (
                      <div className="lens-public-status" role="status">
                        {busy}
                        {percent !== undefined && (
                          <>
                            <b>{percent}%</b>
                            <progress aria-label="课程下载进度" max={100} value={percent} />
                          </>
                        )}
                      </div>
                    ) : (
                      <Stats summary={item} />
                    )}
                  </div>
                  <small>{fileSize(item.size)}</small>
                  {loadingCourse !== item.slug && (
                    <b>
                      在线阅读 <ArrowRight size={15} />
                    </b>
                  )}
                </button>
                <DownloadLink
                  className="icon-btn"
                  aria-label={'下载 ' + item.course.name}
                  title="下载 .lens 课程包"
                  href={publicPath(item.slug)}
                  size={item.size}
                  download={item.course.name + '.lens'}
                >
                  <Download size={18} />
                </DownloadLink>
              </div>
            ))}
            {publicIssue && (
              <p role="alert" className="lens-error">
                {publicIssue}
              </p>
            )}
          </section>
        )}
        <div className="lens-intro">
          <section
            className={'lens-drop' + (drag ? ' over' : '') + (summary ? ' preview' : '')}
            aria-label="导入课程包"
          >
            <input
              ref={input}
              aria-label="选择 .lens 文件"
              type="file"
              hidden
              accept=".lens"
              onChange={(e) => {
                void select(e.target.files)
                e.target.value = ''
              }}
            />
            {busy && !loadingCourse ? (
              <Spinner>{busy}</Spinner>
            ) : summary && selected ? (
              <>
                <button
                  aria-label="取消选择"
                  className="icon-btn lens-dismiss"
                  onClick={() => {
                    preview(undefined)
                    alert('')
                  }}
                >
                  <X size={18} />
                </button>
                <div className="lens-file-label">
                  <Check size={15} /> {fileSize(selected.file.size)} ·{' '}
                  {summary.personal ? '含个人记录' : '课程包'}
                </div>
                <h2>{summary.course.name}</h2>
                <Stats summary={summary} />
                <div className="lens-buttons">
                  {canSave && (
                    <button className="primary-btn" disabled={!!busy} onClick={() => void open(true)}>
                      <LibraryBig size={17} />
                      加入书架并阅读
                    </button>
                  )}
                  <button
                    className={canSave ? 'outline-btn' : 'primary-btn'}
                    disabled={!!busy}
                    onClick={() => void open(false)}
                  >
                    临时阅读
                  </button>
                </div>
                {canSave && <small>加入书架后，课程、笔记和进度会保存在此浏览器。临时阅读不保存。</small>}
              </>
            ) : (
              <>
                <div className="lens-cover" aria-hidden="true">
                  <Layers size={23} />
                  <b>.lens</b>
                </div>
                <h2>{drag ? '松开即可读取' : '将 .lens 课程包拖到这里'}</h2>
                <p>直接阅读精讲、翻看原稿、点开术语，也能做随堂自测。</p>
                <button className="primary-btn" disabled={!!busy} onClick={() => input.current?.click()}>
                  <FolderOpen size={18} />
                  选择课程包
                </button>
              </>
            )}
            {!canSave && !busy && (
              <small role="status">
                浏览器存储不可用，仍可临时阅读。要保留笔记和进度，请在离开前另存课程包并勾选个人记录。
              </small>
            )}
            {issue && (
              <p className="lens-error" role="alert">
                {issue}
              </p>
            )}
          </section>
          <aside>
            <h2>怎么制作课程包？</h2>
            <ol>
              <li>在电脑上启动本机版，导入课件、教材、作业或实验。</li>
              <li>在「精讲工坊」生成讲解或译文，也可以直接使用已有内容。</li>
              <li>点「课程包」导出 .lens，再到这里打开。</li>
            </ol>
            <a className="outline-btn" href="?backend">
              {local ? '管理本机服务' : '下载并连接本机服务'} <ArrowRight size={16} />
            </a>
          </aside>
        </div>
        {!!shelf.length && (
          <section className="lens-list" aria-label="已保存的课程">
            <h2>
              已保存的课程 <small>{shelf.length}</small>
            </h2>
            {shelf.map((entry) => (
              <div className="lens-item" key={entry.key}>
                <button className="lens-reopen" disabled={!!busy} onClick={() => void reopen(entry.key)}>
                  <span>
                    <BookOpen size={22} />
                  </span>
                  <div>
                    <h3>{entry.course.name}</h3>
                    <Stats summary={entry} />
                  </div>
                  <small>
                    {fileSize(entry.size)}
                    <br />
                    {new Date(entry.added).toLocaleDateString()} 加入
                  </small>
                  <b>
                    继续学习 <ArrowRight size={15} />
                  </b>
                </button>
                <button
                  className="icon-btn"
                  aria-label={'移除 ' + entry.course.name}
                  disabled={!!busy}
                  title="从书架移除"
                  onClick={() => confirm(entry)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            <p className="subtle">
              书架仅限当前浏览器。清理网站数据会移除课程和学习记录，请另外保管原始 .lens 文件。
            </p>
          </section>
        )}
      </main>
      {deleting && (
        <Modal title="从书架移除课程？" close={() => !removing && confirm(undefined)} className="lens-remove">
          <div className="modal-content">
            <p>将移除本浏览器中《{deleting.course.name}》的副本和学习记录。电脑里的 .lens 文件会保留。</p>
            <div className="lens-buttons">
              <button className="outline-btn" disabled={removing} onClick={() => confirm(undefined)}>
                取消
              </button>
              <button
                className="primary-btn"
                disabled={removing}
                onClick={async () => {
                  remove(true)
                  try {
                    await forget(deleting.key)
                    await load()
                  } catch {
                    alert('移除失败，请重试。')
                  } finally {
                    remove(false)
                    confirm(undefined)
                  }
                }}
              >
                {removing ? <Spinner>正在移除</Spinner> : '确认移除'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
