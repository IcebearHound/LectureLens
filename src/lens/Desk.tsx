import { DownloadLink } from './Download'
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
import { Blank, Brand, Modal, Spinner } from '../common'
import { fileSize, reader, activatePackage, type Summary } from './portable'
import { openPackage, openPublished } from './archive'
import { addFile, catalog, forget, loadFile, type Entry } from './shelf'
import { legacyKey, storageKey } from '../sync/session'
import { currentAccount, useAccount } from '../sync/identity'
import { CloudShelf } from './CloudBooks'
import { WorkspaceTools } from '../control/WorkspaceTools'
import { linked, publicBase } from '../service'
import { preferences } from '../preferences'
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
  retry = () => this.setState({ failed: false })
  componentDidCatch() {
    // The classroom's own Back/Forward listener is gone while the fallback is visible.
    window.addEventListener('popstate', this.retry, { once: true })
  }
  componentWillUnmount() {
    window.removeEventListener('popstate', this.retry)
  }
  render() {
    if (!this.state.failed) return this.props.children
    // A temporary file or cloud book exists only in this tab, with no reopenable URL.
    const canReload = !!new URLSearchParams(location.search).get('lens')
    return (
      <main role="alert">
        <Blank
          icon={<BookOpen />}
          title="暂时无法显示这一页"
          text={
            canReload ? '请检查网络连接后重新加载，或返回上一页继续阅读。' : '请重试，或从书架重新打开课程。'
          }
        >
          <div className="row">
            <button className="primary-btn" onClick={canReload ? () => location.reload() : this.retry}>
              {canReload ? '重新加载本页' : '重试'}
            </button>
            <a className="outline-btn" href="?lens">
              返回书架
            </a>
          </div>
        </Blank>
      </main>
    )
  }
}

function Stats({ summary: { course, counts } }: { summary: Summary }) {
  const parts = [course.decks + ' 份资料', course.pages.toLocaleString() + ' 页']
  if (course.id === 'compiler' && counts.guides) {
    parts.splice(0, 2, counts.guides + ' 讲', counts.lessons + ' 篇深入讲')
  } else if (counts.lessons) parts.push(counts.lessons + ' 篇精讲')
  if (counts.terms) parts.push(counts.terms.toLocaleString() + ' 个术语')
  if (counts.translatedPages) parts.push(counts.translatedPages + ' 页译文')
  return <p className="lens-stats">{parts.join(' · ')}</p>
}

type Selection = { file: File; pack: Awaited<ReturnType<typeof openPackage>> }
const current = new URLSearchParams(location.search).get('lens')
const publicKey = (slug: string) => 'public-' + slug
const publicPath = (slug: string) => publicBase + 'courses/' + published.release + '/' + slug

export default function Desk({ local = false }: { local?: boolean }) {
  const account = useAccount()
  const [shelf, update] = useState<Entry[]>([])
  const [canSave, setCanSave] = useState(true)
  const [busy, setBusy] = useState(current ? '正在打开课程…' : '')
  const [issue, alert] = useState('')
  const [publicIssue, alertPublic] = useState('')
  const [selected, preview] = useState<Selection>()
  const [opened, enter] = useState(false)
  const [owner, setOwner] = useState<string>()
  const [deleting, confirm] = useState<Entry>()
  const [drag, highlight] = useState(false)
  const [loadingCourse, setLoadingCourse] = useState('')
  const [removing, remove] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const load = async () => {
    try {
      update((await catalog()).sort((a, b) => b.added - a.added))
    } catch {
      setCanSave(false)
    }
  }
  const start = async (
    pack: Selection['pack'],
    key?: string,
    source: 'file' | 'public' | 'cloud' = 'file',
  ) => {
    const cloud = source === 'cloud'
    // The public URL remains shareable even if browser storage is unavailable.
    const value = await pack.connect(key, source !== 'file').catch((error) => {
      if (source !== 'public') throw error
      return pack.connect()
    })
    if (cloud && currentAccount() !== account) return
    if (cloud) setOwner(account?.salt)
    const route = key === current ? location.hash : ''
    const ai = (local || linked()) && new URLSearchParams(location.search).has('ai') ? '&ai' : ''
    history.replaceState(
      null,
      '',
      location.pathname + '?lens' + (key && !cloud ? '=' + key : '') + ai + route,
    )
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
    setBusy('正在加载讲义与知识地图…')
    alertPublic('')
    try {
      const pack = await openPublished(publicPath(item.slug), item.size)
      if (
        pack.summary.course.id !== item.course.id ||
        pack.summary.course.revision !== item.course.revision ||
        pack.summary.createdAt !== item.createdAt ||
        pack.summary.personal
      )
        throw Error('课程版本不一致，请稍后重试。')
      await start(pack, publicKey(item.slug), 'public')
    } catch (e) {
      alertPublic(e instanceof Error ? e.message : '课程下载失败，请重试。')
      history.replaceState(null, '', location.pathname + '?lens')
    } finally {
      setBusy('')
      setLoadingCourse('')
    }
  }
  useEffect(() => {
    document.title = '课程书架 · LectureLens'
    void load()
    if (current) {
      const item = published.courses.find((entry) => publicKey(entry.slug) === current)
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
      alert('请一次选择一个 .lens 课程包。PPT、PDF 等原始资料请在「本机课程」中导入。')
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
  const signedOut = owner && owner !== account?.salt
  useEffect(() => {
    if (signedOut) {
      history.replaceState(null, '', '?lens')
      location.reload()
    }
  }, [signedOut])
  if (signedOut) return null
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
          <a className="link-quiet" href="./" style={{ marginLeft: 'auto' }}>
            <ArrowLeft size={16} />
            {local ? '返回本机版' : '返回公开课'}
          </a>
          <WorkspaceTools />
        </div>
      </header>
      <main>
        <div className="lens-heading">
          <h1>课程书架</h1>
          <span>
            <LockKeyhole size={15} />
            {account ? '云端课程加密保存，学习记录自动同步' : '登录查看云书架，也可直接打开本地课程包'}
          </span>
        </div>
        {local && !current && new URLSearchParams(location.search).has('ai') && (
          <p role="status">
            已进入本机版。请选择同一份 .lens 文件，打开后连接 AI。网页书架中的私人文件不会自动传送。
          </p>
        )}
        {account && (
          <CloudShelf
            key={account.salt}
            account={account}
            busy={!!busy}
            read={(pack, key) => start(pack, key, 'cloud')}
          />
        )}
        <section className="lens-list lens-published" aria-label="公开课程">
          <div className="lens-public-heading">
            <h2>
              公开课程 <small>{published.courses.length}</small>
            </h2>
            <p className="subtle">原稿和分步演示按需加载，离线下载保留完整课程。</p>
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
                    </div>
                  ) : (
                    <Stats summary={item} />
                  )}
                </div>
                {loadingCourse !== item.slug && (
                  <b>
                    在线阅读 <ArrowRight size={15} />
                  </b>
                )}
              </button>
              <DownloadLink
                className="lens-offline"
                aria-label={'下载 ' + item.course.name}
                title={'下载完整 .lens 课程包 · ' + fileSize(item.size)}
                href={publicPath(item.slug) + '.lens'}
                size={item.size}
                download={item.course.name + '.lens'}
              >
                <Download size={18} />
                <span>
                  离线下载<small>{fileSize(item.size)}</small>
                </span>
              </DownloadLink>
            </div>
          ))}
          {publicIssue && (
            <p role="alert" className="lens-error">
              {publicIssue}
            </p>
          )}
        </section>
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
              <li>
                连接本机服务后
                <a className="link-btn" href="?new=ppt">
                  导入 PPT 原稿
                </a>
                ，保留版式，逐页查词、批注。
              </li>
              <li>需要时，再到「精讲工坊」制作讲解或译文。</li>
              <li>点「课程包」同步到私人云书架，或导出 .lens。</li>
            </ol>
            <a className="outline-btn" href="?new">
              新建课程 <ArrowRight size={16} />
            </a>
            <a className="link-btn" href="?backend">
              本机服务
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
              清理网站数据会移除书架和本地记录。云同步不包含课程文件，请保管好原始 .lens 文件。
            </p>
          </section>
        )}
      </main>
      {deleting && (
        <Modal title="从书架移除课程？" close={() => !removing && confirm(undefined)} className="lens-remove">
          <div className="modal-content">
            <p>
              将移除本浏览器中《{deleting.course.name}》的副本和本地学习记录。电脑里的 .lens
              文件和云端记录会保留。
            </p>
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
                    preferences.set(storageKey('shelf:' + deleting.key), null)
                    preferences.set(legacyKey('shelf:' + deleting.key), null)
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
