import { ServiceDownload } from './lens/Media'
import { Disclosure } from './control/Disclosure'
import { PreferenceLink, Preferences } from './control/WorkspaceTools'
import { BackgroundDownload } from './studio/OfflineModels'
import { ImportProgress } from './ImportProgress'
import { jobPercent } from './importTotals'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  ChartNoAxesColumn,
  Download,
  File,
  FileUp,
  FolderOpen,
  FolderPlus,
  LibraryBig,
  LockKeyhole,
  Pencil,
  Plus,
  Presentation,
  TriangleAlert,
  UploadCloud,
  X,
} from 'lucide-react'
import {
  api,
  errorText,
  isBusy,
  pptPlace,
  kindNames,
  kinds,
  norm,
  useRoom,
  type Book,
  type Category,
  type Suggestion,
  type Course,
  type ModelConfig,
  type Term,
} from './model'
import { Modal, Spinner } from './common'
import { Connection, modelLabel, validateConnection } from './studio/Connection'
import { reader } from './lens/portable'
import type { Topic } from './studio/types'
import type { GlobalProps } from './main'
import {
  acceptBooks,
  acceptFiles,
  byFileName,
  droppedFiles,
  folderOf,
  folderPlan,
  prepareFiles,
  type FolderMode,
  type UploadFile,
} from './importPlan'

function ErrorBox({ message }: { message: string }) {
  return message ? (
    <div className="form-error" role="alert">
      <TriangleAlert size={16} />
      {message}
    </div>
  ) : null
}
function CourseSelect({
  value,
  set,
  lib,
  folder,
  disabled,
}: {
  value: string
  set: (s: string) => void
  lib: GlobalProps['lib']
  folder?: string
  disabled?: boolean
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      aria-label={folder ? folder + ' 导入到' : '导入课程'}
      onChange={(e) => set(e.target.value)}
    >
      {folder && <option value="">按文件夹名称匹配或新建</option>}
      {lib.groups.flatMap((g) =>
        lib.courses
          .filter((c) => !c.archived && c.gid === g.id)
          .map((c) => (
            <option key={c.id} value={c.id}>
              {g.name} / {c.name}
            </option>
          )),
      )}
      {!folder && <option value="">＋ 新建课程</option>}
    </select>
  )
}

export function CourseManager({ lib, course, refresh, switchCourse, open, notice, close }: GlobalProps) {
  const [form, setForm] = useState<{ kind: 'group' | 'course'; name: string; gid: string; id?: string }>()
  const [err, error] = useState('')
  const [busy, wait] = useState(false)
  const [archive, showArchive] = useState(false)
  const list = lib.courses.filter((c) => !!c.archived === archive)
  const first = course?.gid || lib.groups[0].id
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!form || busy) return
    error('')
    wait(true)
    try {
      const result = await api<{ id: string }>('manage/' + form.kind, form)
      await refresh()
      if (form.kind === 'course' && !form.id) {
        switchCourse(result.id)
        return
      }
      setForm(undefined)
    } catch (e) {
      error(errorText(e))
    } finally {
      wait(false)
    }
  }
  const hide = async (c: Course) => {
    wait(true)
    try {
      await api('manage/archive', { type: 'course', id: c.id, archived: !c.archived })
      await refresh()
      notice(c.archived ? '课程已恢复' : '已归档，可随时恢复')
    } catch (e) {
      error(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title="我的课程" close={close} className="library-modal">
      <div className="modal-content">
        <div className="library-actions">
          <button
            className="outline-btn"
            onClick={() => {
              error('')
              setForm({ kind: 'group', name: '', gid: first })
            }}
          >
            <FolderPlus size={16} />
            新建分组
          </button>
          <button
            className="primary-btn"
            onClick={() => {
              error('')
              setForm({ kind: 'course', name: '', gid: first })
            }}
          >
            <Plus size={16} />
            新建课程
          </button>
        </div>
        {busy && <Spinner>正在更新课程…</Spinner>}
        {form && (
          <form onSubmit={submit} className="inline-form">
            <h3>
              {form.id ? '编辑' : '新建'}
              {form.kind === 'group' ? '分组' : '课程'}
            </h3>
            <div className="row">
              {form.kind === 'course' && (
                <select
                  aria-label="所属分组"
                  value={form.gid}
                  onChange={(e) => setForm({ ...form, gid: e.target.value })}
                >
                  {lib.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              )}
              <input
                key={form.kind + (form.id || '')}
                autoFocus
                required
                aria-label={form.kind === 'group' ? '分组名称' : '课程名称'}
                value={form.name}
                placeholder={form.kind === 'group' ? '例如：大三下' : '例如：计算机网络'}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              <button type="submit" className="primary-btn" disabled={!form.name.trim() || busy}>
                {form.id ? '保存' : '创建'}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setForm(undefined)}
                aria-label="取消编辑"
              >
                <X size={17} />
              </button>
            </div>
          </form>
        )}
        <ErrorBox message={err} />
        {lib.groups.map((g) => (
          <section className="course-group" key={g.id}>
            <div className="spread">
              <h3>{g.name}</h3>
              <div className="row">
                <button
                  className="icon-btn"
                  onClick={() => setForm({ kind: 'group', name: g.name, gid: g.id, id: g.id })}
                  title="重命名分组"
                  aria-label={'重命名' + g.name}
                >
                  <Pencil size={14} />
                </button>
                <button
                  className="icon-btn"
                  title="在本组新建课程"
                  aria-label={'在' + g.name + '新建课程'}
                  onClick={() => setForm({ kind: 'course', name: '', gid: g.id })}
                >
                  <Plus size={17} />
                </button>
              </div>
            </div>
            {list
              .filter((c) => c.gid === g.id)
              .map((c) => (
                <div className={'course-row' + (c.id === course?.id ? ' current' : '')} key={c.id}>
                  <button onClick={() => switchCourse(c.id)} disabled={archive} className="course-pick">
                    <span>
                      <BookOpen size={20} />
                    </span>
                    <div>
                      <b>{c.name}</b>
                      <small>
                        {c.decks} 份资料 · {c.pages.toLocaleString()} 页
                      </small>
                    </div>
                    {c.id === course?.id && <Check size={17} />}
                  </button>
                  <button
                    className="icon-btn"
                    title="编辑课程"
                    aria-label={'编辑课程 ' + c.name}
                    onClick={() => setForm({ kind: 'course', name: c.name, gid: c.gid, id: c.id })}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    className="icon-btn"
                    disabled={busy}
                    onClick={() => void hide(c)}
                    title={archive ? '恢复课程' : '归档课程'}
                    aria-label={archive ? '恢复课程' : '归档课程'}
                  >
                    {archive ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                  </button>
                </div>
              ))}
            {!list.some((c) => c.gid === g.id) && (
              <small>{archive ? '没有归档课程' : '本组还没有课程'}</small>
            )}
          </section>
        ))}
        <div className="modal-links spread">
          <button className="link-quiet" onClick={() => showArchive(!archive)}>
            {archive ? <ArchiveRestore size={16} /> : <Archive size={16} />}
            {archive ? '返回课程' : '已归档 (' + lib.courses.filter((c) => c.archived).length + ')'}
          </button>
          <button className="link-btn" onClick={() => open('import')}>
            <FileUp size={16} />
            导入资料
          </button>
        </div>
      </div>
    </Modal>
  )
}

function JobList({
  lib,
  refresh,
  subset,
}: {
  lib: GlobalProps['lib']
  refresh: GlobalProps['refresh']
  subset?: GlobalProps['lib']['jobs']
}) {
  const [failedOnly, filter] = useState(false)
  const jobs = subset ?? lib.jobs
  if (!jobs.length) return null
  const failures = jobs.filter((j) => j.status === 'error')
  const pending = jobs.filter(isBusy)
  const failed = failedOnly && failures.length > 0
  const list = failed
    ? failures
    : pending.length
      ? [
          ...pending.filter((j) => j.status === 'active'),
          ...pending.filter((j) => j.status !== 'active').reverse(),
          ...jobs.filter((j) => !isBusy(j)),
        ]
      : jobs
  const names = new Map(
    lib.courses.map((c) => [
      c.id,
      [lib.groups.find((g) => g.id === c.gid)?.name, c.name].filter(Boolean).join(' / '),
    ]),
  )
  return (
    <div className="jobs">
      <div className="spread">
        <h3>导入记录</h3>
        {!subset && (
          <button
            type="button"
            className="link-quiet"
            onClick={async () => {
              await api('manage/clear-jobs', {})
              await refresh()
            }}
          >
            清除已结束记录
          </button>
        )}
      </div>
      {!pending.length && <ImportProgress jobs={jobs} latest />}
      {!!failures.length && (
        <div className="job-count spread">
          <span>全部记录中有 {failures.length} 份未能导入</span>
          <button type="button" className="link-btn" onClick={() => filter(!failed)}>
            {failed ? '显示全部' : '只看失败'}
          </button>
        </div>
      )}
      {list.map((j) => (
        <div key={j.id} className="job" data-state={j.status}>
          <div>
            {isBusy(j) ? (
              <Spinner />
            ) : j.status === 'error' ? (
              <TriangleAlert size={16} />
            ) : (
              <CheckCircle2 size={16} />
            )}
            <span title={j.filename}>{j.filename}</span>
          </div>
          <small>
            {names.get(j.course)} · {j.kind && j.status !== 'error' && kindNames[j.kind] + ' · '}
            {j.message} {isBusy(j) && j.total > 0 ? j.current + ' / ' + j.total : ''}
          </small>
          {isBusy(j) && <progress aria-label={j.filename + ' 导入进度'} max={100} value={jobPercent(j)} />}
        </div>
      ))}
    </div>
  )
}

function KindSelect({
  value,
  change,
  disabled,
  label,
  suggestion,
}: {
  value: Category
  change: (k: Category) => void
  disabled: boolean
  label: string
  suggestion?: Suggestion
}) {
  return (
    <select
      className="kind-select"
      aria-label={label}
      title={suggestion?.basis}
      value={value}
      disabled={disabled}
      onChange={(e) => change(e.target.value as Category)}
    >
      <option value="">
        {suggestion?.kind
          ? '自动 · ' + kindNames[suggestion.kind]
          : suggestion
            ? '自动 · 待解析'
            : '自动识别'}
      </option>
      {kinds.map((k) => (
        <option key={k} value={k}>
          {kindNames[k]}
        </option>
      ))}
    </select>
  )
}

export function ImportDialog({
  lib,
  course,
  book,
  refresh,
  open,
  close,
  switchCourse,
  queueStudio,
  preset = '',
  initialPpt = false,
}: GlobalProps & {
  preset?: Category
  initialPpt?: boolean
  queueStudio: (ids: string[], what: Topic) => void
}) {
  const booksOnly = preset === 'textbook'
  const [ppt, setPpt] = useState(initialPpt)
  const [enrich, setEnrich] = useState(false)
  const [target, choose] = useState(course?.id || '')
  const [name, setName] = useState('')
  const [gid, group] = useState(course?.gid || lib.groups[0].id)
  const [newGroup, newName] = useState('')
  const [files, update] = useState<UploadFile[]>([])
  const [defaultKind, setDefaultKind] = useState<Category>(preset)
  const [assignedKinds, assignKind] = useState(new Map<UploadFile, Category>())
  const [guesses, setGuesses] = useState(new Map<UploadFile, Suggestion>())
  const [skipped, skip] = useState(0)
  useEffect(() => {
    let stale = false
    if (files.length && !ppt)
      void api<Suggestion[]>('classify', { files: files.map((f) => ({ name: f.name, folder: folderOf(f) })) })
        .then((k) => {
          if (!stale) setGuesses(new Map(files.map((f, i) => [f, k[i]])))
        })
        .catch(() => {
          if (!stale) setGuesses(new Map())
        })
    else if (!files.length) {
      setGuesses(new Map())
      assignKind(new Map())
      skip(0)
    }
    return () => {
      stale = true
    }
  }, [files, ppt])
  const [mode, changeMode] = useState<FolderMode>('single')
  const [destinations, assigned] = useState<{ id: string; label: string }[]>([])
  const [choices, redirect] = useState<Record<string, string>>({})
  const plan = useMemo(() => folderPlan(files, lib, mode, choices), [files, lib, mode, choices])
  const grouped = mode !== 'single'
  const remove = (omitted: File[]) => {
    const set = new Set(omitted)
    const left = files.filter((f) => !set.has(f))
    update(left)
    if (grouped && !folderPlan(left, lib, mode).count) changeMode('single')
  }
  const [drag, hover] = useState(false),
    [busy, wait] = useState(false)
  const scan = useRef<AbortController | null>(null)
  const [found, scanning] = useState<number | null>(null)
  const reading = found !== null
  const cancelScan = () => {
    scan.current?.abort()
    scan.current = null
    scanning(null)
  }
  const [receipts, setReceipts] = useState<Set<string>>(new Set())
  const [err, error] = useState('')
  const [sent, progress] = useState(0)
  const file = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null)
  useEffect(() => {
    folder.current?.setAttribute('webkitdirectory', '')
    return () => scan.current?.abort()
  }, [])
  const isSlide = (file: File) => /\.(pptx?|pdf|png|jpe?g|webp)$/i.test(file.name)
  const incompatible = ppt && files.some((f) => !isSlide(f))
  const add = (input: FileList | File[] | null, discarded = 0, failures: string[] = []) => {
    if (!input || busy) return
    const prepared = prepareFiles(Array.from(input), booksOnly)
    const eligible = ppt ? prepared.files.filter(isSlide) : prepared.files
    const skipped = prepared.skipped + prepared.files.length - eligible.length
    const warning = failures.length
      ? '有 ' +
        failures.length +
        ' 项无法读取：' +
        failures.slice(0, 3).join('、') +
        (failures.length > 3 ? ' 等' : '') +
        '。请检查权限，或点「选择文件夹」重试。'
      : ''
    if (!eligible.length) {
      error(
        warning ||
          (ppt
            ? '请选择 PPT、PPTX、PDF 或图片。'
            : booksOnly
              ? '没有找到教材文件。请选择 PDF、EPUB、Word 或文本文件。'
              : '未找到可导入的资料。可以点「选择文件夹」重试，实验源码请放在 lab1、实验一等项目目录中。'),
      )
      return
    }
    if (!target && !files.length) {
      if (ppt && eligible.length === 1 && !folderOf(eligible[0]))
        setName((old) => old || eligible[0].name.replace(/\.[^.]+$/, '').slice(0, 80))
      const roots = new Set(eligible.map((f) => folderOf(f).split('/')[0]))
      const root = eligible[0].webkitRelativePath?.split('/')[0]
      if (roots.size === 1 && root && folderOf(eligible[0])) setName((old) => old || root)
    }
    skip((old) => old + skipped + discarded)
    error(warning)
    setReceipts(new Set())
    assigned([])
    // A basename, modification time and size do not identify a file.
    // Only the local worker, which has the bytes, can skip duplicates.
    update((old) => [...old, ...eligible].sort(byFileName))
  }
  useEffect(() => {
    if (booksOnly || busy || reading) return
    const paste = (event: ClipboardEvent) => {
      const data = event.clipboardData
      if (!data || !(event.target instanceof Element && event.target.closest('dialog.import-modal'))) return
      if (
        data.types.includes('text/plain') &&
        event.target.closest('input, textarea, [contenteditable=true]')
      )
        return
      const incoming = Array.from(data.files)
        .map((item, i) => {
          const image = /^image\/(png|jpeg|webp)$/.exec(item.type)
          if (!image) return item
          const name = '粘贴图片-' + Date.now() + '-' + (i + 1) + '.' + image[1]
          return new window.File([item], name, { type: item.type })
        })
        .filter(isSlide)
      if (!incoming.length) return
      event.preventDefault()
      add(incoming)
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  })
  const drop = async (transfer: DataTransfer) => {
    if (busy || scan.current) return
    const controller = new AbortController()
    scan.current = controller
    scanning(0)
    error('')
    try {
      const result = await droppedFiles(transfer, controller.signal, scanning, booksOnly)
      if (!controller.signal.aborted) add(result.files, result.skipped, result.errors)
    } catch {
      if (!controller.signal.aborted) error('浏览器未能读取拖入的目录，请点「选择文件夹」重试。')
    } finally {
      if (!controller.signal.aborted) {
        scan.current = null
        scanning(null)
      }
    }
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!plan.count || busy || scan.current || plan.blocked || incompatible) return
    error('')
    wait(true)
    progress(0)
    let id = target
    const accepted = new Set<string>()
    const failed: UploadFile[] = []
    const problems: string[] = []
    try {
      let jobs: { id: string; file: UploadFile }[]
      if (grouped) {
        const courses = plan.targets.map(({ group, course, id }) => ({ group, course, id }))
        const { ids } = await api<{ ids: string[] }>('manage/folder-courses', { courses })
        jobs = plan.targets.flatMap((bucket, i) => bucket.files.map((file) => ({ file, id: ids[i] })))
        assigned(courses.map((c, i) => ({ id: ids[i], label: c.group + ' / ' + c.course })))
      } else {
        if (!id) {
          let g = gid
          if (!g) {
            g = (await api<{ id: string }>('manage/group', { name: newGroup })).id
            group(g)
          }
          id = (await api<{ id: string }>('manage/course', { gid: g, name })).id
          choose(id)
        }
        jobs = files.map((file) => ({ file, id }))
      }
      const batch = crypto.randomUUID()
      for (const [idx, job] of jobs.entries()) {
        const f = job.file
        const body = new FormData()
        body.append('batch', batch)
        if (ppt) body.append('reading', 'ppt')
        body.append('category', ppt ? 'lecture' : (assignedKinds.get(f) ?? defaultKind))
        body.append('folder', folderOf(f))
        if (f.project) {
          body.append('project', f.name)
          f.project.forEach((part) => body.append('part', part.file, part.path))
        } else body.append('file', f)
        try {
          const receipt = await api<{ id: string }>('course/' + job.id + '/import', body)
          accepted.add(receipt.id)
        } catch (e) {
          failed.push(f)
          problems.push(f.name + '：' + errorText(e))
        }
        progress(idx + 1)
      }
      if (grouped) {
        update([...failed, ...plan.loose])
        if (!failed.length) {
          changeMode('single')
          redirect({})
          if (plan.loose.length) choose('')
        }
      } else {
        update(failed)
      }
      error(problems.join('\n'))
    } catch (e) {
      error(errorText(e))
    } finally {
      setReceipts(accepted)
      await refresh()
      wait(false)
      if (!ppt && enrich && accepted.size) queueStudio([...accepted], booksOnly ? 'translate' : 'lessons')
    }
  }
  // A book import should neither show nor clear unrelated course history.
  const records = booksOnly
    ? lib.jobs.filter((j) =>
        receipts.size ? receipts.has(j.id) : j.course === target && j.kind === 'textbook',
      )
    : lib.jobs
  const running = records.filter(
    (j) => isBusy(j) && (j.course === target || destinations.some((v) => v.id === j.course)),
  ).length
  const finished =
    booksOnly && receipts.size && !running
      ? records.filter((j) => j.status === 'done' || j.status === 'duplicate')
      : []
  const imported = finished.filter((j) => j.status === 'done' && j.kind === 'textbook')
  const single = imported.length === 1 ? imported[0] : undefined
  // Job completion can arrive just before the refreshed course snapshot.
  const awaitingBook = single && target === course?.id && !book?.decks.some((d) => d.id === single.id)
  const shelf = { stage: 'materials', term: 'textbook' } as const
  const nextBook = single
    ? ({ stage: 'study', place: { deck: single.id, n: 1, mode: 'page' } } as const)
    : finished.some((j) => j.kind === 'textbook')
      ? shelf
      : undefined
  const firstSlide = (cid: string) => {
    if (!ppt) return
    const job = records.findLast((j) => receipts.has(j.id) && j.course === cid && j.status === 'done')
    if (job) return { stage: 'study', place: pptPlace(job.id, 1) } as const
  }
  const slide = firstSlide(target)
  const awaitingSlide = slide && target === course?.id && !book?.decks.some((d) => d.id === slide.place.deck)
  const active = lib.courses.find((c) => c.id === target)
  const fileRow = (f: UploadFile, i: number, loose = false) => (
    <div key={i} className="upload-row">
      {loose && <File size={15} />}
      {f.project ? (
        <details className="upload-project">
          <summary title={f.webkitRelativePath}>
            {f.name.slice(0, -4)} · {f.project.length} 个文件
          </summary>
          {f.project.map(({ path }) => (
            <small key={path}>{path}</small>
          ))}
        </details>
      ) : (
        <span title={f.webkitRelativePath || f.name}>
          {loose && folderOf(f) && <small className="upload-path">{folderOf(f)}</small>}
          {f.name}
        </span>
      )}
      {!ppt && (
        <KindSelect
          disabled={busy}
          value={assignedKinds.get(f) ?? defaultKind}
          label={f.name + ' 的资料类型'}
          suggestion={guesses.get(f)}
          change={(k) => assignKind((old) => new Map(old).set(f, k))}
        />
      )}
      <button
        type="button"
        className="icon-btn"
        disabled={busy}
        onClick={() => remove([f])}
        aria-label={'移除' + f.name}
      >
        <X size={14} />
      </button>
    </div>
  )
  return (
    <Modal
      title={preset === 'textbook' ? '导入教材原本' : '导入资料'}
      close={() => {
        if (!busy) close()
      }}
      subtitle={
        preset === 'textbook'
          ? '选择 PDF 或 EPUB。保留原书目录，扫描版会尝试本机文字识别。'
          : ppt
            ? '按原页顺序阅读，批注单独保存。原文件可随时下载。'
            : '按文件名、所在目录和正文识别课件、作业、实验与教材。'
      }
      className="import-modal"
    >
      <form
        onSubmit={submit}
        className="modal-content"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = busy || reading ? 'none' : 'copy'
          if (!busy && !reading) hover(true)
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) hover(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          hover(false)
          void drop(e.dataTransfer)
        }}
      >
        {!booksOnly && (
          <div className="import-reading segmented" aria-label="导入模式">
            <button
              type="button"
              disabled={busy || reading}
              aria-pressed={!ppt}
              onClick={() => setPpt(false)}
            >
              <BookOpen size={16} />
              常规导入
            </button>
            <button
              type="button"
              disabled={busy || reading}
              aria-pressed={ppt}
              onClick={() => {
                setPpt(true)
                setEnrich(false)
                if (!target && files.length === 1 && isSlide(files[0]))
                  setName((old) => old || files[0].name.replace(/\.[^.]+$/, '').slice(0, 80))
              }}
            >
              <Presentation size={16} />
              PPT 原稿模式
            </button>
          </div>
        )}
        {!course && !ppt && <BackgroundDownload />}
        {!busy && <ImportProgress jobs={records} />}
        <div className="spread form-label">
          <label>导入到</label>
          {!preset && !busy && (
            <a className="link-btn" href="?lens" target="_blank" rel="noreferrer">
              打开 .lens 课程包 <ChevronRight size={13} />
            </a>
          )}
          <button type="button" className="link-btn" disabled={busy} onClick={() => open('library')}>
            管理课程 <ChevronRight size={13} />
          </button>
        </div>
        {plan.depth >= 2 && (
          <select
            className="folder-mode"
            aria-label="目录结构"
            disabled={busy}
            value={mode}
            onChange={(e) => {
              changeMode(e.target.value as FolderMode)
              redirect({})
              error('')
            }}
          >
            <option value="single">全部放进一门课</option>
            <option value="semester">按目录分课：分组 / 课程 / 资料</option>
            {plan.depth >= 3 && <option value="library">按多组分课：总目录 / 分组 / 课程 / 资料</option>}
          </select>
        )}
        {!grouped && (!destinations.length || !!files.length) && (
          <>
            <CourseSelect
              lib={lib}
              disabled={busy}
              value={target}
              set={(id) => {
                if (!busy) {
                  choose(id)
                  setReceipts(new Set())
                }
              }}
            />
            {!target && (
              <div className="new-course">
                <label>
                  课程分组
                  <select value={gid} onChange={(e) => group(e.target.value)}>
                    {lib.groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                    <option value="">＋ 新建分组</option>
                  </select>
                </label>
                {!gid && (
                  <label>
                    分组名称
                    <input
                      required
                      value={newGroup}
                      onChange={(e) => newName(e.target.value)}
                      placeholder="例如：大三下"
                    />
                  </label>
                )}
                <label>
                  课程名称
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：操作系统"
                  />
                </label>
              </div>
            )}
          </>
        )}
        {incompatible && (
          <p role="alert" className="no">
            请只保留 PPT、PPTX、PDF 和图片，或切换到常规导入。
          </p>
        )}
        {ppt && skipped > 0 && <p className="subtle">已跳过 {skipped} 个不支持的文件或目录。</p>}
        {!ppt && !!files.length && (
          <div className="kind-default spread">
            <div>
              <b>批量设置类型</b>
              <small>
                {skipped
                  ? '已跳过 ' + skipped + ' 个无关文件或目录。'
                  : defaultKind
                    ? '可在下方为每份文件单独修改。'
                    : '自动分类会在解析正文后更新。'}
              </small>
            </div>
            <KindSelect
              value={defaultKind}
              change={(k) => {
                setDefaultKind(k)
                assignKind(new Map())
              }}
              label="批量设置类型"
              disabled={busy}
            />
          </div>
        )}
        {grouped && (
          <div className="directory-plan">
            <strong>
              {plan.groups} 个分组 · {plan.targets.length} 门课程 · {plan.count} 份资料
            </strong>
            <small>展开目录可核对文件或改为追加到已有课程。</small>
            <div className="plan-targets">
              {plan.buckets.map((b) => (
                <div key={b.key}>
                  <details>
                    <summary>
                      <b>
                        {b.group} / {b.course}
                      </b>
                      <small>
                        {b.files.length} 份 · {b.status}
                      </small>
                      {b.into && (
                        <em>
                          → {b.into.group} / {b.into.course}
                        </em>
                      )}
                    </summary>
                    {lib.courses.some((c) => !c.archived) && (
                      <CourseSelect
                        folder={b.group + ' / ' + b.course}
                        disabled={busy}
                        value={b.into?.id || ''}
                        lib={lib}
                        set={(id) => redirect((old) => ({ ...old, [b.key]: id }))}
                      />
                    )}
                    {b.files.map((f, i) => fileRow(f, i))}
                  </details>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={busy}
                    onClick={() => remove(b.files)}
                    title="从本次导入移除"
                    aria-label={'移出课程 ' + b.course}
                  >
                    <X size={15} />
                  </button>
                </div>
              ))}
            </div>
            {plan.blocked && <p className="no">课程已归档。请展开后改选其他课程，或将它从本次导入移除。</p>}
            {plan.loose.length > 0 && (
              <p>下列 {plan.loose.length} 份文件不在选定层级，本次不导入，保留在列表中。</p>
            )}
          </div>
        )}
        {!!destinations.length && !busy && (
          <div className="plan-done">
            <p className="subtle">
              点课程进入学习，转换进度见下方。{files.length ? '还有 ' + files.length + ' 份文件未提交。' : ''}
            </p>
            {destinations.map((d) => (
              <button
                key={d.id}
                className="link-btn"
                type="button"
                disabled={
                  ppt &&
                  !firstSlide(d.id) &&
                  records.some((j) => receipts.has(j.id) && j.course === d.id && isBusy(j))
                }
                onClick={() => switchCourse(d.id, booksOnly ? shelf : firstSlide(d.id))}
              >
                {d.label}
                <ArrowRight size={14} />
              </button>
            ))}
          </div>
        )}
        <div
          className={
            'dropzone' + (drag ? ' dragging' : '') + (files.length || destinations.length ? ' compact' : '')
          }
          aria-busy={reading}
        >
          <input
            type="file"
            multiple
            ref={file}
            hidden
            accept={ppt ? '.ppt,.pptx,.pdf,.png,.jpg,.jpeg,.webp' : booksOnly ? acceptBooks : acceptFiles}
            onChange={(e) => {
              add(e.target.files)
              e.target.value = ''
            }}
          />
          <input
            type="file"
            multiple
            ref={folder}
            hidden
            onChange={(e) => {
              add(e.target.files)
              e.target.value = ''
            }}
          />
          {reading ? (
            <div className="row" role="status">
              <Spinner>扫描文件夹 · 已找到 {found} 份</Spinner>
              <button type="button" className="link-quiet" onClick={cancelScan}>
                取消扫描
              </button>
            </div>
          ) : (
            <>
              {!files.length && !destinations.length && (
                <>
                  <UploadCloud size={30} />
                  <strong>
                    {ppt
                      ? '拖入 PPT、PPTX、PDF 或图片'
                      : booksOnly
                        ? '把教材或文件夹拖到这里'
                        : '把文件或文件夹拖到这里'}
                  </strong>
                  <small>
                    {preset === 'textbook'
                      ? 'PDF 保留原版式，EPUB 会在本机分页'
                      : ppt
                        ? '按 Ctrl+V 粘贴图片或 PowerPoint 页面，粘贴的页面以图片导入。'
                        : '会查找子文件夹里的课件、作业、实验和教材，确认后再导入。'}
                  </small>
                </>
              )}
              <div className="row">
                <button
                  type="button"
                  className="outline-btn"
                  disabled={busy}
                  onClick={() => file.current?.click()}
                >
                  <FileUp size={16} />
                  选择文件
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={busy}
                  onClick={() => folder.current?.click()}
                >
                  <FolderOpen size={16} />
                  选择文件夹
                </button>
              </div>
            </>
          )}
        </div>
        {plan.loose.length > 0 && (
          <div className="file-list">{plan.loose.map((f, i) => fileRow(f, i, true))}</div>
        )}
        <p className="subtle privacy">
          <LockKeyhole size={15} />
          {files.some((f) => f.project || /\.zip$/i.test(f.name))
            ? '仅在本机提取源码与说明，不执行程序或脚本，不调用 AI。'
            : '在本机处理，不调用 AI。同一课程的重复文件会自动跳过。'}
        </p>
        {!ppt && !!files.length && (
          <label className="import-enhance">
            <input
              type="checkbox"
              checked={enrich}
              onChange={(e) => setEnrich(e.target.checked)}
              disabled={busy}
            />
            <span>
              <strong>{booksOnly ? '导入后翻译英文全文' : '导入后制作 AI 精讲'}</strong>
              <small>
                {booksOnly
                  ? '可选本机离线翻译或已连接的模型。'
                  : '仅对识别出的课程课件分节。导入后选择 Codex、API 或 MCP，核对范围再生成。'}
              </small>
            </span>
          </label>
        )}
        <ErrorBox message={err} />
        <div className="form-actions">
          <button type="button" disabled={busy} className="outline-btn" onClick={close}>
            {running ? '后台处理' : '关闭'}
          </button>
          {!files.length && destinations.length ? (
            <button type="button" className="primary-btn" disabled={busy} onClick={() => open('library')}>
              我的课程 <ArrowRight size={15} />
            </button>
          ) : !files.length && booksOnly ? (
            !busy &&
            !!finished.length && (
              <button
                type="button"
                className="primary-btn"
                disabled={awaitingBook}
                onClick={() => switchCourse(target, nextBook)}
              >
                {single ? '打开教材' : nextBook ? '查看教材' : '进入课程'} <ArrowRight size={15} />
              </button>
            )
          ) : !files.length && ppt && receipts.size && (running || slide) ? (
            <button
              type="button"
              className="primary-btn"
              disabled={busy || !slide || awaitingSlide}
              onClick={() => switchCourse(target, slide)}
            >
              {slide ? '打开 PPT' : '正在处理课件…'} <ArrowRight size={15} />
            </button>
          ) : !files.length && (receipts.size || active?.decks || running) ? (
            <button type="button" className="primary-btn" onClick={() => switchCourse(target)}>
              进入课程 <ArrowRight size={15} />
            </button>
          ) : (
            <button
              className="primary-btn"
              disabled={
                busy ||
                reading ||
                !plan.count ||
                incompatible ||
                plan.blocked ||
                (!grouped && !target && (!name.trim() || (!gid && !newGroup.trim())))
              }
            >
              {busy ? (
                <Spinner>
                  上传中 {sent} / {plan.count}
                </Spinner>
              ) : files.length ? (
                '导入 ' + plan.count + ' 份资料'
              ) : (
                '开始导入'
              )}
            </button>
          )}
        </div>
        <JobList lib={lib} refresh={refresh} subset={booksOnly ? records : undefined} />
      </form>
    </Modal>
  )
}

export function ManageDecks({ book, lib, close, course, refresh, open }: GlobalProps & { book: Book }) {
  const [busy, wait] = useState(false),
    [err, error] = useState('')
  const [repairStatus, setRepairStatus] = useState('')
  const damaged = book.decks.reduce(
    (count, d) =>
      count + d.pages.filter((p) => p.missingGlyphs || /\ufffd/.test(p.title + p.text + p.section)).length,
    0,
  )
  const repair = async () => {
    wait(true)
    error('')
    setRepairStatus('正在对照原稿修复文字…')
    try {
      const result = await api<{ pages: number; unresolved: number }>(
        'course/' + book.id + '/repair-text',
        {},
      )
      await refresh()
      setRepairStatus(
        '已重新提取 ' +
          result.pages +
          ' 页。' +
          (result.unresolved
            ? '其中 ' + result.unresolved + ' 页仍有缺字，请对照原图。'
            : '请重新预览精讲范围。'),
      )
    } catch (e) {
      setRepairStatus('')
      error(errorText(e))
    } finally {
      wait(false)
    }
  }
  const act = async (url: string, data: unknown) => {
    wait(true)
    error('')
    try {
      await api('manage/' + url, data)
      await refresh()
    } catch (e) {
      error(errorText(e))
    } finally {
      wait(false)
    }
  }
  const move = (i: number, by: number) => {
    const decks = book.decks.map((d) => d.id)
    const [item] = decks.splice(i, 1)
    decks.splice(i + by, 0, item)
    void act('order', { course: book.id, decks })
  }
  const restore = async (name: string) => {
    wait(true)
    error('')
    try {
      await api('course/' + book.id + '/term', { name, hidden: false })
      await refresh()
    } catch (e) {
      error(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal
      title="管理资料"
      close={close}
      subtitle={
        course?.name +
        ' · ' +
        book.decks.length +
        ' 份资料，共 ' +
        (course?.pages || 0).toLocaleString() +
        ' 页'
      }
    >
      <div className="modal-content manage-decks">
        <div className="spread">
          <button onClick={() => open('library')} className="link-quiet">
            <LibraryBig size={16} />
            切换课程
          </button>
          <button className="link-btn" onClick={() => open('package')}>
            导出课程包
          </button>
          <button className="primary-btn" onClick={() => open('import')}>
            <Plus size={16} />
            导入资料
          </button>
        </div>
        <ErrorBox message={err} />
        {!!damaged && (
          <div className="spread">
            <p className="subtle">{damaged} 页有缺字。用本机字体和文字识别重读原稿，不调用 AI。</p>
            <button className="link-btn" disabled={busy} onClick={repair}>
              修复文字
            </button>
          </div>
        )}
        {repairStatus && (
          <p role="status" className="subtle">
            {repairStatus}
          </p>
        )}
        {book.decks.map((d, i) => (
          <div className="manage-row" key={d.id}>
            <FileTextIcon />
            <div>
              <strong>{d.title}</strong>
              <small>
                {d.count} 页 · {d.manual ? '手动指定' : d.basis}
              </small>
              <KindSelect
                label={d.filename + ' 的资料类型'}
                suggestion={{ kind: d.detected, basis: d.basis }}
                value={d.manual ? d.kind : ''}
                disabled={busy}
                change={(category) => void act('category', { id: d.id, category })}
              />
            </div>
            <button
              className="icon-btn"
              disabled={busy || !i}
              onClick={() => move(i, -1)}
              title="上移"
              aria-label={'上移' + d.title}
            >
              <ArrowUp size={15} />
            </button>
            <button
              className="icon-btn"
              disabled={busy || i === book.decks.length - 1}
              onClick={() => move(i, 1)}
              title="下移"
              aria-label={'下移' + d.title}
            >
              <ArrowDown size={15} />
            </button>
            <ServiceDownload
              className="icon-btn"
              title="下载原文件"
              aria-label={'下载' + d.title}
              href={'/api/files/' + d.id + '/source'}
              download={d.filename}
            >
              <Download size={15} />
            </ServiceDownload>
            <button
              className="icon-btn"
              title="归档资料"
              aria-label={'归档' + d.title}
              disabled={busy}
              onClick={() => act('archive', { id: d.id, type: 'deck', archived: true })}
            >
              <Archive size={15} />
            </button>
          </div>
        ))}
        {book.archived.length > 0 && (
          <>
            <h3>已归档</h3>
            {book.archived.map((d) => (
              <div className="manage-row" key={d.id}>
                <div>
                  <strong>{d.title}</strong>
                  <small>{d.count} 页</small>
                </div>
                <button
                  className="link-btn"
                  disabled={busy}
                  onClick={() => act('archive', { id: d.id, type: 'deck', archived: false })}
                >
                  <ArchiveRestore size={16} />
                  恢复
                </button>
              </div>
            ))}
          </>
        )}
        {!!book.ignored?.length && (
          <>
            <h3>已忽略的术语</h3>
            {book.ignored.map((name) => (
              <div key={name} className="manage-row">
                <div>
                  <strong>{name}</strong>
                </div>
                <button className="link-btn" disabled={busy} onClick={() => restore(name)}>
                  恢复术语
                </button>
              </div>
            ))}
          </>
        )}
        {busy ? (
          <Spinner>正在更新本地索引…</Spinner>
        ) : (
          <p className="subtle">归档只隐藏资料。恢复后可继续使用原来的学习记录。</p>
        )}
        {lib.jobs.length > 0 && <JobList lib={lib} refresh={refresh} />}
      </div>
    </Modal>
  )
}
function FileTextIcon() {
  return (
    <span className="doc-icon">
      <File size={17} />
    </span>
  )
}

function UsageSettings({
  lib,
  course,
  config,
}: Pick<GlobalProps, 'lib' | 'course'> & { config: ModelConfig }) {
  const [confirm, ask] = useState(false)
  const [busy, wait] = useState(false)
  const [message, status] = useState('')
  const [err, error] = useState('')
  const { calls, hits } = lib.usage
  const limit = config.budget
  const clear = async () => {
    if (!course || busy) return
    if (!confirm) {
      status('')
      error('')
      ask(true)
      return
    }
    wait(true)
    try {
      await api('manage/clear-answers', { course: course.id })
      status('本课回答缓存已清除')
    } catch (e) {
      error(errorText(e))
    } finally {
      ask(false)
      wait(false)
    }
  }
  return (
    <Disclosure
      icon={ChartNoAxesColumn}
      title={reader ? '模型用量' : '用量与缓存'}
      hint={`今日 ${calls}${limit == null ? '' : ' / ' + limit} 次`}
      onClose={() => ask(false)}
    >
      <div className="usage">
        <p className="subtle">
          今日请求 {calls} 次，复用缓存 {hits} 次。
          {limit == null ? '未设每日上限。' : '所有课程共享每日上限。'}
          {reader ? '课程包只发送文字，不缓存问题或回答。' : '命中缓存不计次数，已发出的失败请求也计入上限。'}
        </p>
        {course && !reader && (
          <>
            <button className="link-quiet" type="button" disabled={busy} onClick={clear}>
              {busy ? '正在清除…' : confirm ? '确认清除本课缓存' : '清除本课缓存'}
            </button>
            {confirm && !busy && (
              <button type="button" className="link-quiet" onClick={() => ask(false)}>
                取消
              </button>
            )}
            {message && (
              <p role="status" className="subtle">
                {message}
              </p>
            )}
            <ErrorBox message={err} />
          </>
        )}
      </div>
    </Disclosure>
  )
}

type SettingsProps = GlobalProps & {
  config: ModelConfig
  apply: (v: ModelConfig) => void
  marks: { on: boolean; toggle: () => void }
  direct: boolean
}

export function Settings(props: SettingsProps) {
  const { lib, course, config, marks, direct, open, close } = props
  const [view, show] = useState<'overview' | 'model' | 'back'>('overview')
  if (direct || view === 'model')
    return <ModelSettings {...props} cancel={direct ? close : () => show('back')} />
  return (
    <Modal title="学习设置" close={close} className="workspace-dialog settings-modal">
      <Preferences
        marks={marks}
        launcher={lib.launcher}
        modelName={config.enabled ? modelLabel(config) : '本地查阅'}
        model={() => show('model')}
        focusModel={view === 'back'}
        tour={reader ? undefined : () => open('tour')}
      >
        <UsageSettings lib={lib} course={course} config={config} />
        <PreferenceLink
          label={reader ? '课程包目录' : '管理课程'}
          icon={LibraryBig}
          onClick={() => open('library')}
        />
      </Preferences>
    </Modal>
  )
}

function ModelSettings({
  config,
  apply,
  notice,
  close,
  cancel,
  direct,
}: SettingsProps & { cancel: () => void }) {
  const [value, set] = useState(config)
  const [err, error] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (value.enabled) {
      try {
        validateConnection(value)
      } catch (e) {
        error(errorText(e))
        return
      }
    }
    apply(
      value.enabled
        ? { ...value, url: value.url.trim(), name: value.name.trim() }
        : { ...config, enabled: false, key: '' },
    )
    notice(value.enabled ? '模型设置已保存，确认发送后才会调用' : '当前使用本地查阅')
    close()
  }
  return (
    <Modal title="AI 与模型连接" close={cancel} className="settings-modal model-settings">
      <form onSubmit={submit}>
        <div className="modal-content">
          <Connection
            allowLocal
            value={value}
            change={(v) => {
              set(v)
              error('')
            }}
          />
          <div className="settings-explain">
            <LockKeyhole size={17} />
            <p>
              {value.enabled
                ? '密钥只留在当前标签页，刷新后回到本地查阅。提问可附相关段落、词条和最近两轮对话。图片和整课生成需另选，费用按所选服务计算。'
                : config.enabled
                  ? '保存后停用 AI，清除本次会话的模型连接。查词和检索原文仍可用。'
                  : '查词和检索原文都在本机完成，不调用模型。连接 Codex 只检查本机登录状态，不发送课件。'}
            </p>
          </div>
        </div>
        <div className="settings-footer">
          <ErrorBox message={err} />
          <div className="form-actions">
            <button className="outline-btn" type="button" onClick={cancel}>
              {value.enabled || config.enabled ? '取消' : direct ? '关闭' : '返回设置'}
            </button>
            {(value.enabled || config.enabled) && <button className="primary-btn">保存设置</button>}
          </div>
        </div>
      </form>
    </Modal>
  )
}

export function EditTerm({
  info,
  close,
  refresh,
}: {
  info?: Term
  close: () => void
  refresh: () => Promise<void>
}) {
  const { deck, page, course, book, terms, notice, route, selectTerm } = useRoom()
  const [draft, set] = useState<Term>(
    info || {
      name: '',
      en: '',
      meaning: '',
      example: '',
      tip: '',
      page: page.n,
      deck: deck.id,
      source: 'user',
      aliases: [],
    },
  )
  const [busy, wait] = useState(false),
    [err, error] = useState('')
  const [confirm, question] = useState(false)
  const src = book.decks.find((d) => d.id === draft.deck)
  const assisted = info?.source === 'assist'
  const automatic = !!info && !info.lesson && !assisted && info.source !== 'user' && info.source !== 'course'
  const save = async (remove = false) => {
    const name = draft.name.trim()
    if (!info && [...terms.keys()].some((k) => norm(k) === norm(name))) {
      error('已有同名术语，请打开已有词条进行编辑。')
      return
    }
    if (remove && !confirm) {
      question(true)
      return
    }
    wait(true)
    error('')
    try {
      await api(
        'course/' + course.id + '/term',
        automatic && remove ? { name, hidden: true } : { ...draft, remove },
      )
      await refresh()
      close()
      notice(
        remove
          ? automatic
            ? '已忽略，可在「管理资料」中恢复'
            : assisted
              ? '已撤回辅助释义'
              : '已撤回手动释义'
          : '已更新本课术语和原页标注',
      )
      if (!remove && (route.stage === 'terms' || route.stage === 'study')) selectTerm(name)
    } catch (e) {
      error(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title={info ? '编辑术语' : '添加术语'} close={close} className="edit-term-modal">
      <form
        className="modal-content model-fields"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="term-inputs">
          <label>
            术语
            <input
              required
              data-focus
              value={draft.name}
              readOnly={!!info}
              placeholder="概念名称"
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            英文名或缩写
            <input
              value={draft.en}
              placeholder="选填"
              onChange={(e) => set({ ...draft, en: e.target.value })}
            />
          </label>
        </div>
        <label>
          释义
          <textarea
            required
            rows={4}
            value={draft.meaning}
            onChange={(e) => set({ ...draft, meaning: e.target.value })}
            placeholder="用自己的话解释这个概念"
          />
        </label>
        <label>
          例子
          <textarea
            rows={2}
            value={draft.example}
            onChange={(e) => set({ ...draft, example: e.target.value })}
            placeholder="选填"
          />
        </label>
        <label>
          易混点
          <input
            value={draft.tip}
            onChange={(e) => set({ ...draft, tip: e.target.value })}
            placeholder="选填"
          />
        </label>
        <div className="term-inputs location">
          <label>
            关联资料
            <select value={draft.deck} onChange={(e) => set({ ...draft, deck: e.target.value, page: 1 })}>
              <option value="">不关联原页</option>
              {book.decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            页码
            <input
              type="number"
              disabled={!src}
              min="1"
              max={src?.count}
              value={draft.page || ''}
              required={!!src}
              onChange={(e) => set({ ...draft, page: Number(e.target.value) })}
            />
          </label>
        </div>
        <ErrorBox message={err} />
        <div className="form-actions">
          {(info?.source === 'user' || assisted) && (
            <button type="button" disabled={busy} className="link-quiet start" onClick={() => save(true)}>
              {confirm ? '确认撤回' : assisted ? '撤回辅助释义' : '撤回手动释义'}
            </button>
          )}
          {automatic && (
            <button type="button" disabled={busy} className="link-quiet start" onClick={() => save(true)}>
              {confirm ? '确认忽略' : '忽略此词'}
            </button>
          )}
          <button type="button" className="outline-btn" onClick={close}>
            取消
          </button>
          <button className="primary-btn" disabled={busy || !draft.name.trim() || !draft.meaning.trim()}>
            {busy ? <Spinner>正在标注</Spinner> : '保存术语'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function Shortcuts({ close }: { close: () => void }) {
  return (
    <Modal title="键盘快捷键" close={close} className="keys-modal">
      <div className="modal-content">
        {[
          ['前后翻页', '←', '→'],
          ['本章目录与跳页', 'G'],
          ['搜索课程内容', 'Ctrl K', '/'],
          ['显示或隐藏术语标注', 'H'],
          ['收藏或取消收藏本页', 'B'],
          ['专注放映', 'F'],
          ['关闭弹窗或退出专注', 'Esc'],
          ['查看快捷键', '?'],
        ].map(([label, ...keys]) => (
          <div key={label} className="spread">
            <span>{label}</span>
            <div className="row">
              {keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  )
}
