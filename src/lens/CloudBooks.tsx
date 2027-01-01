import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Cloud, CloudUpload, RefreshCw, Trash2 } from 'lucide-react'
import { Modal, Spinner } from '../common'
import { errorText, type Course } from '../model'
import { serviceFetch } from '../service'
import type { Account } from '../sync/account'
import { bookshelf, maxPackage, type CloudBook } from '../sync/books'
import { currentAccount } from '../sync/identity'
import { openPackage } from './archive'
import { fileSize } from './portable'

export function UploadBook({
  account,
  course,
  path,
  size,
  preview,
  onSynced,
}: {
  account: Account
  course: Course
  path: string
  size: number
  preview: boolean
  onSynced: () => void
}) {
  const [confirm, show] = useState(preview)
  const [progress, update] = useState<number>()
  const [error, warn] = useState('')
  const active = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => active.current?.abort(), [])
  async function upload() {
    if (active.current || currentAccount() !== account) return
    const controller = new AbortController()
    active.current = controller
    warn('')
    update(0)
    try {
      const { signal } = controller
      const shelf = await bookshelf(account, signal)
      const previous = (await shelf.list()).find((b) => b.id === course.id)
      if (previous && !window.confirm('替换云书架中《' + previous.name + '》的课程文件？学习记录会保留。')) {
        update(undefined)
        return
      }
      const res = await serviceFetch(path, { signal })
      if (!res.ok) throw Error('无法读取课程包，请重新导出。')
      const blob = await res.blob()
      if (blob.size !== size) throw Error('课程包不完整，请重新导出。')
      await shelf.upload(course, blob, update, previous?.version)
      onSynced()
    } catch (e) {
      update(undefined)
      if (!controller.signal.aborted) warn(errorText(e))
    } finally {
      active.current = undefined
    }
  }
  if (size > maxPackage) return <p>课程包超过云书架的 256 MiB 单课上限，可下载到本机。</p>
  if (progress === 100)
    return (
      <p role="status">
        已同步到{' '}
        <a className="link-btn" href="?lens" target="_blank" rel="noreferrer">
          我的云书架 <ArrowRight size={15} />
        </a>
        。资料更改后请重新同步。
      </p>
    )
  if (!confirm)
    return (
      <button className="outline-btn" onClick={() => show(true)}>
        <CloudUpload size={17} />
        同步到云书架
      </button>
    )
  return (
    <div className="book-upload">
      {progress === undefined ? (
        <>
          <p>
            将原稿、讲解和译文等完整课程内容（{fileSize(size)}）在浏览器加密后上传到「{account.name}
            」的私人云书架。请确认有权上传这些资料。
          </p>
          <div className="lens-buttons">
            <button className="primary-btn" onClick={() => void upload()}>
              确认加密同步
            </button>
            <button className="link-quiet" onClick={() => show(false)}>
              取消
            </button>
          </div>
        </>
      ) : (
        <>
          <p role="status">
            <Spinner>正在加密同步 · {progress}%</Spinner> 请保持窗口打开。
          </p>
          <progress max={100} value={progress} />
          <button className="link-btn" onClick={() => active.current?.abort()}>
            取消同步
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="lens-error">
          {error}
        </p>
      )}
    </div>
  )
}

export function CloudShelf({
  account,
  read,
  busy,
}: {
  account: Account
  busy: boolean
  read: (pack: Awaited<ReturnType<typeof openPackage>>, key: string) => Promise<void>
}) {
  const [items, list] = useState<CloudBook[]>([])
  const [loading, setLoading] = useState(true)
  const [epoch, reload] = useState(0)
  const [error, warn] = useState('')
  const [opening, select] = useState('')
  const [percent, update] = useState(0)
  const [deleting, confirm] = useState<CloudBook>()
  const [removing, remove] = useState(false)
  const active = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    warn('')
    void bookshelf(account, signal)
      .then((s) => s.list())
      .then(list)
      .catch((e) => {
        if (!signal.aborted) warn(errorText(e))
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false)
      })
    return () => {
      controller.abort()
      active.current?.abort()
    }
  }, [account, epoch])

  async function run(book: CloudBook, erase = false) {
    const controller = new AbortController()
    active.current = controller
    warn('')
    if (erase) remove(true)
    else {
      select(book.course)
      update(0)
    }
    try {
      const shelf = await bookshelf(account, controller.signal)
      if (erase) {
        await shelf.remove(book)
        list(items.filter((item) => item !== book))
      } else {
        const pack = await openPackage(await shelf.download(book, update))
        if (pack.summary.course.id !== book.id || pack.summary.personal) throw Error('课程包与云端目录不符。')
        if (!controller.signal.aborted && currentAccount() === account)
          await read(pack, 'cloud-' + book.course)
      }
    } catch (e) {
      if (!controller.signal.aborted) warn(errorText(e))
    } finally {
      active.current = undefined
      confirm(undefined)
      remove(false)
      select('')
    }
  }
  const disabled = !!opening || busy || loading
  return (
    <section className="lens-list cloud-books" aria-label="我的云书架">
      <div className="lens-public-heading">
        <h2>
          我的云书架 <small>{items.length}</small>
        </h2>
        <button className="link-btn" disabled={disabled} onClick={() => reload(epoch + 1)}>
          <RefreshCw size={15} />
          刷新云书架
        </button>
      </div>
      {loading && <Spinner>正在读取云书架…</Spinner>}
      {!loading && !items.length && !error && (
        <p className="subtle">
          在
          <a className="link-btn" href="?backend">
            本机课程
          </a>
          中点「课程包 → 同步到云书架」，换台设备也能在这里阅读。
        </p>
      )}
      {error && (
        <p role="alert" className="lens-error">
          {error}
        </p>
      )}
      {items.map((book) => (
        <div className="lens-item" key={book.course}>
          <button
            className="lens-reopen"
            disabled={disabled}
            aria-busy={opening === book.course}
            onClick={() => void run(book)}
          >
            <span>{opening === book.course ? <Spinner /> : <Cloud size={22} />}</span>
            <div>
              <h3>{book.name}</h3>
              <p className="lens-stats">
                {opening === book.course
                  ? '下载并解密 · ' + percent + '%'
                  : book.pages +
                    ' 页 · ' +
                    fileSize(book.size) +
                    ' · ' +
                    new Date(book.updated).toLocaleDateString() +
                    ' 同步'}
              </p>
            </div>
            <b>
              打开课程 <ArrowRight size={15} />
            </b>
          </button>
          {opening === book.course ? (
            <button className="link-btn" onClick={() => active.current?.abort()}>
              取消
            </button>
          ) : (
            <button
              className="icon-btn"
              aria-label={'删除云端课程 ' + book.name}
              disabled={disabled}
              onClick={() => confirm(book)}
            >
              <Trash2 size={17} />
            </button>
          )}
        </div>
      ))}
      {deleting && (
        <Modal title="删除云端课程？" className="lens-remove" close={() => !removing && confirm(undefined)}>
          <div className="modal-content">
            <p>
              将从「{account.name}」的云书架永久删除《{deleting.name}》。本机课程和云端学习记录都会保留。
            </p>
            <div className="lens-buttons">
              <button className="outline-btn" disabled={removing} onClick={() => confirm(undefined)}>
                取消
              </button>
              <button className="primary-btn" disabled={removing} onClick={() => void run(deleting, true)}>
                确认删除课程文件
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
