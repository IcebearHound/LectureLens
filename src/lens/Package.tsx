import { Inline } from '../Prose'
import { ServiceDownload } from './Media'
import { UploadBook } from './CloudBooks'
import { useAccount } from '../sync/identity'
import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  CloudUpload,
  ChevronRight,
  Download,
  FileArchive,
  FolderOpen,
  Languages,
  Layers,
  LibraryBig,
  LoaderCircle,
  Search,
  Presentation,
  ShieldCheck,
} from 'lucide-react'
import { Modal, Spinner } from '../common'
import { api, errorText, kindNames, lessonPlace, pptPlace, useRoom, type Book, type Course } from '../model'
import { downloadBlob, fileSize, reader, type Summary } from './portable'
import { SourceLink } from './Media'
import { tab } from '../preferences'
import { mlReview } from '../exam/mlPriorities'
import { reviewCode } from '../exam/priorities'
import { ChapterTag, LessonTag } from '../exam/ReviewPriority'
import './lens.css'

type Job = {
  token: string
  personal: boolean
  state: 'running' | 'ready' | 'cancelled' | 'failed'
  label: string
  done: number
  total: number
  filename: string
  size: number
  counts: Summary['counts']
}

export function ExportDialog({ course, book, close }: { course?: Course; book?: Book; close: () => void }) {
  const account = useAccount()
  const [syncing, prepareSync] = useState(false)
  const [personal, toggle] = useState(false)
  const root = 'course/' + course?.id + '/lens'
  const key = 'lens:export:' + course?.id
  const [token, track] = useState(() => tab.get(key) || '')
  const [job, update] = useState<Job>()
  const [error, report] = useState('')
  const [requesting, wait] = useState(false)
  function clear() {
    tab.set(key, null)
    track('')
    update(undefined)
    report('')
  }
  useEffect(() => {
    if (!token) return
    let active = true
    let id = 0
    async function poll() {
      try {
        const state = await api<Job>(root + '/' + token + (id ? '?poll' : ''))
        if (!active) return
        toggle(state.personal)
        update(state)
        if (state.state === 'running') id = window.setTimeout(poll, 850)
      } catch (e) {
        if (active) {
          clear()
          report(errorText(e))
        }
      }
    }
    void poll()
    return () => {
      active = false
      clearTimeout(id)
    }
  }, [root, token])
  async function begin(sync = false) {
    prepareSync(sync)
    wait(true)
    report('')
    try {
      const result = await api<Job>(root, { personal: !sync && personal })
      update(result)
      track(result.token)
      tab.set(key, result.token)
    } catch (e) {
      report(errorText(e))
    } finally {
      wait(false)
    }
  }
  async function cancel() {
    try {
      update(await api<Job>(root + '/' + token, {}))
    } catch (e) {
      report(errorText(e))
    }
  }
  const docs = book?.decks || []
  const lessons = docs.reduce((sum, d) => sum + (d.lessons?.length || 0), 0)
  const translated = docs.reduce((sum, d) => sum + (d.translation?.total || 0), 0)
  const success = job?.state === 'ready'
  const running = job?.state === 'running'
  const percent = job && job.total ? Math.floor((job.done / job.total) * 100) : 0
  return (
    <Modal title="课程包" subtitle="在本机生成，换个浏览器也能学" close={close} className="lens-export">
      <div className="modal-content">
        <section className="lens-open-link">
          <FolderOpen size={22} />
          <div>
            <h3>打开已有的 .lens</h3>
            <p>从浏览器书架阅读，不会改动本机课程。</p>
          </div>
          <a href="?lens" target="_blank" rel="noreferrer" className="link-btn">
            打开书架 <ArrowRight size={15} />
          </a>
        </section>
        {course && book && docs.length > 0 ? (
          <>
            <h3>
              {syncing && token ? '同步' : '导出'}《{course.name}》
            </h3>
            <div className="lens-totals">
              <span>
                <b>{docs.length}</b> 份资料
              </span>
              <span>
                <b>{course.pages.toLocaleString()}</b> 页原稿
              </span>
              <span>
                <b>{lessons}</b> 篇精讲
              </span>
              <span>
                <b>{book.terms.length.toLocaleString()}</b> 个术语
              </span>
              {translated > 0 && (
                <span>
                  <b>{translated}</b> 页译文
                </span>
              )}
            </div>
            {!token && !requesting && (
              <>
                <p>
                  包含当前课程的原文件、可见讲解、译文、知识地图、校正内容和阅读索引。自动省去重复图片缓存，不调用
                  AI。
                </p>
                <label className="lens-personal">
                  <input type="checkbox" checked={personal} onChange={() => toggle(!personal)} />
                  <span>
                    附带个人笔记和学习记录
                    <small>包括 PPT 批注、收藏、答题与阅读进度。分享给别人时建议不勾选。</small>
                  </span>
                </label>
                <div className="lens-privacy">
                  <ShieldCheck size={17} />
                  <span>
                    包内有完整原件。分享前请确认资料可以转发。密钥、对话、已归档资料和已隐藏精讲不导出。
                  </span>
                </div>
                <div className="lens-buttons">
                  <button className="primary-btn" onClick={() => void begin()}>
                    <FileArchive size={17} />
                    导出 .lens 课程包
                  </button>
                  {account && (
                    <button className="outline-btn" onClick={() => void begin(true)}>
                      <CloudUpload size={17} />
                      同步到云书架
                    </button>
                  )}
                </div>
                <p className="subtle">
                  {account
                    ? '云书架单独打包课程内容，确认后才上传。笔记与进度通过账号同步。'
                    : '登录后可将整门课加密同步到私人云书架。'}
                </p>
              </>
            )}
            {(requesting || (token && !job)) && <Spinner>正在准备导出…</Spinner>}
            {running && (
              <div className="lens-working" role="status">
                <h3>
                  <LoaderCircle className="spin" size={17} />
                  {job.label}
                </h3>
                <div>
                  <progress max={100} value={job.total ? percent : undefined} />
                  {job.total > 0 && <b>{percent}%</b>}
                </div>
                <p>首次处理较多分步画面时会慢一些。可以关闭弹窗，稍后再点「课程包」查看。</p>
                <button className="link-quiet" onClick={() => void cancel()}>
                  取消打包
                </button>
              </div>
            )}
            {success && (
              <div className="lens-finished">
                <h3>
                  <CheckCircle2 size={19} />
                  {job.filename} · {fileSize(job.size)}
                </h3>
                <p>
                  已校验完成
                  {job.counts.frames ? '，含 ' + job.counts.frames.toLocaleString() + ' 帧分步画面' : ''}。
                  {syncing ? '请在 30 分钟内确认同步。' : '请在 30 分钟内下载。'}
                </p>
                <div className="lens-buttons">
                  <ServiceDownload
                    className={syncing ? 'outline-btn' : 'primary-btn'}
                    href={'/api/' + root + '/' + token + '/download'}
                    download={job.filename}
                  >
                    <Download size={17} />
                    下载课程包
                  </ServiceDownload>
                  <button className="link-quiet" onClick={clear}>
                    重新导出
                  </button>
                </div>
                {account && !job.personal && (
                  <UploadBook
                    key={account.salt}
                    account={account}
                    course={course}
                    path={'/api/' + root + '/' + token + '/download'}
                    size={job.size}
                    preview={syncing}
                    onSynced={() => tab.set(key, null)}
                  />
                )}
              </div>
            )}
            {job && !running && !success && (
              <>
                <p role="status">{job.label}</p>
                <button className="outline-btn" onClick={clear}>
                  返回导出选项
                </button>
              </>
            )}
            {error && (
              <p className="lens-error" role="alert">
                {error}
              </p>
            )}
          </>
        ) : (
          <p>先在本机导入资料，就可以导出完整课程包。</p>
        )}
      </div>
    </Modal>
  )
}

function SaveCopy({ close }: { close: () => void }) {
  const { course, state } = useRoom()
  const [personal, include] = useState(false)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  async function save() {
    wait(true)
    try {
      const blob = await reader!.copy(state, personal)
      downloadBlob(blob, course.name + (personal ? ' · 含个人记录' : '') + '.lens')
      close()
    } catch {
      report('另存失败，请检查可用空间和原课程包，再试一次。')
    } finally {
      wait(false)
    }
  }
  return (
    <Modal
      title="另存课程包"
      close={() => {
        if (!busy) close()
      }}
      className="lens-export"
    >
      <div className="modal-content">
        <h3>《{course.name}》</h3>
        <p>保留全部原文件、讲解和索引，不更改书架中的课程。请只分享可以转发的资料。</p>
        <label className="lens-personal">
          <input
            type="checkbox"
            disabled={busy}
            checked={personal}
            onChange={(e) => include(e.target.checked)}
          />
          <span>
            附带个人笔记和学习记录
            <small>
              {personal
                ? '包括刚写的笔记、收藏、答题和阅读进度，适合在别的设备上继续学。'
                : '新文件将去掉个人记录，包括原课程包带来的笔记和 PPT 批注。'}
            </small>
          </span>
        </label>
        <button className="primary-btn" disabled={busy} onClick={() => void save()}>
          {busy ? <LoaderCircle className="spin" size={17} /> : <Download size={17} />}
          {busy ? '正在打包…' : '下载 .lens 副本'}
        </button>
        {error && (
          <p role="alert" className="lens-error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}

export function Contents({ close }: { close: () => void }) {
  const { book, course, go } = useRoom()
  const [query, set] = useState('')
  const [copy, showCopy] = useState(false)
  const text = query.trim().toLowerCase()
  const counts = reader!.summary.counts
  const docs = book.decks
    .map((d) => {
      const code = reviewCode(book, d.id)
      return { d, code, chapter: mlReview[code] }
    })
    .filter(
      ({ d, chapter }) =>
        !text ||
        [chapter?.title, d.title, d.filename, kindNames[d.kind], ...(d.lessons || []).map((a) => a.title)]
          .join(' ')
          .toLowerCase()
          .includes(text),
    )
  return (
    <Modal
      title={course.name}
      subtitle={
        reader!.persistent ? '保存在此浏览器 · 进度自动保存' : '临时阅读 · 关闭页面后不保留进度和笔记'
      }
      close={close}
      className="lens-catalog"
    >
      <div className="lens-catalog-head">
        <div className="spread">
          <span>
            {course.decks} 份资料 · {course.pages.toLocaleString()} 页 · {counts.lessons} 篇
            {reader?.compiler ? '深入讲' : '精讲'}
          </span>
          <div className="row">
            <button className="link-btn" onClick={() => showCopy(true)}>
              <Download size={15} />
              另存课程包
            </button>
            <a href="?lens" className="link-btn">
              <LibraryBig size={16} />
              课程书架
            </a>
          </div>
        </div>
        <label>
          <Search size={16} />
          <input
            data-focus
            placeholder="搜索文件、资料类型或精讲标题"
            value={query}
            onChange={(e) => set(e.target.value)}
          />
        </label>
      </div>
      {copy && <SaveCopy close={() => showCopy(false)} />}
      <div className="modal-content lens-catalog-body">
        {docs.map(({ d, code, chapter }) => (
          <section key={d.id}>
            <div className="spread">
              <h3>
                <Inline text={chapter?.title ?? d.title} />
                {chapter && (
                  <>
                    {' '}
                    <ChapterTag chapter={chapter} />
                  </>
                )}
              </h3>
              <SourceLink deck={d} className="link-quiet">
                <Download size={15} />
                原文件
              </SourceLink>
            </div>
            <p>
              {kindNames[d.kind]} · {d.count} 页 · {d.filename}
            </p>
            <div className="lens-buttons">
              {d.kind === 'lecture' && (
                <button className="outline-btn" onClick={() => go(pptPlace(d.id, 1))}>
                  <Presentation size={15} /> PPT 模式
                </button>
              )}
              <button className="outline-btn" onClick={() => go({ deck: d.id, mode: 'page', n: 1 })}>
                <BookOpen size={15} />
                查看原稿
              </button>
              {!!d.guides.length && d.kind === 'lecture' && (
                <button className="link-btn" onClick={() => go({ deck: d.id, mode: 'guide', n: 1 })}>
                  <Layers size={15} />
                  {d.code ? '精讲' : '导读'} · {d.guides.length}
                </button>
              )}
              {d.translation && (
                <button className="link-btn" onClick={() => go({ deck: d.id, mode: 'parallel', n: 1 })}>
                  <Languages size={15} />
                  双语对照 · {d.translation.total} 页
                </button>
              )}
            </div>
            {d.lessons?.map((a, i) => (
              <button key={a.id} className="lens-unit" onClick={() => go(lessonPlace(d, i + 1))}>
                <span>{String(i + 1).padStart(2, '0')}</span>
                <b>
                  <Inline text={a.title} />
                </b>
                {(chapter || code === '07' || code === '08') && <LessonTag code={code} lesson={a} />}
                <small>{a.steps.length} 步</small>
                <ChevronRight size={15} />
              </button>
            ))}
          </section>
        ))}
        {!docs.length && <p>没有匹配的资料或讲解。</p>}
      </div>
    </Modal>
  )
}
