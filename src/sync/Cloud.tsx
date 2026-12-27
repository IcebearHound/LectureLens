import { useLayoutEffect, useMemo, useReducer, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  Check,
  Cloud,
  CloudCheck,
  CloudOff,
  Copy,
  Eye,
  EyeOff,
  LockKeyhole,
  RefreshCw,
} from 'lucide-react'
import { Modal } from '../common'
import type { Place, Study } from '../model'
import { CourseSync } from './session'
import './cloud.css'

type Resume = { title: string; go: () => void }
type Options = {
  scope?: string
  course: string
  name: string
  current: () => Study
  initial?: () => Promise<Study>
  apply: (patch: Study) => void
  resume: (place: Place) => Resume | undefined
}

export function useCloud(options: Options) {
  const { scope, course, name, resume } = options
  const session = useMemo(() => (scope ? new CourseSync(scope, course, options) : undefined), [scope, course])
  const [, refresh] = useReducer((n) => n + 1, 0)
  useLayoutEffect(() => {
    if (session) session.reader = options
  })
  useLayoutEffect(() => session?.watch(refresh), [session])
  return {
    record: (patch: Study) => session?.record(patch),
    button: session && (
      <CloudButton key={scope} sync={session} name={name} resume={session.last && resume(session.last)} />
    ),
  }
}

function CloudButton({ sync, name, resume }: { sync: CourseSync; name: string; resume?: Resume }) {
  const [open, show] = useState(false)
  const Icon = sync.busy ? RefreshCw : sync.error ? CloudOff : sync.code && !sync.pending ? CloudCheck : Cloud
  const status = sync.busy
    ? '正在同步'
    : sync.error
      ? '同步未完成'
      : !sync.code
        ? '未开启'
        : sync.pending || !sync.time
          ? '等待同步'
          : '已同步'
  return (
    <>
      <button
        type="button"
        className="icon-btn cloud-trigger"
        aria-label="云同步"
        aria-haspopup="dialog"
        data-status={status}
        title={'云同步 · ' + status}
        onClick={() => show(true)}
      >
        <Icon size={20} className={sync.busy ? 'spin' : undefined} />
      </button>
      {open &&
        createPortal(
          <Modal
            title="云同步"
            subtitle={name}
            className="cloud-dialog"
            close={() => {
              if (!sync.busy || sync.code) show(false)
            }}
          >
            <div className="modal-content">
              {sync.code ? (
                <Connected sync={sync} status={status} resume={resume} close={() => show(false)} />
              ) : (
                <Connect sync={sync} />
              )}
              {!!sync.error && (
                <p role="alert" className="cloud-error">
                  {sync.error}
                </p>
              )}
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}

function Connect({ sync }: { sync: CourseSync }) {
  const [join, setJoin] = useState(false)
  const [value, change] = useState('')
  return (
    <>
      <div className="cloud-intro">
        <Cloud size={26} />
        <div>
          <h3>换台设备，接着学</h3>
          <p>同步这门课的阅读位置、学习进度、自测、收藏、笔记和选文批注（含高亮、评论与释义）。</p>
        </div>
      </div>
      <div className="cloud-privacy">
        <LockKeyhole size={16} />
        <p>记录在浏览器加密后存入 Cloudflare，不上传课件文件。同步码保存在此浏览器，请勿在公用设备上开启。</p>
      </div>
      {join ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void sync.run('join', value)
          }}
        >
          <label>
            这门课的同步码
            <input
              autoFocus
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="粘贴 LL1- 开头的同步码"
              value={value}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          <p className="subtle">将合并两边的记录。持码人可以查看你的笔记和批注，请只使用自己的同步码。</p>
          <div className="form-actions">
            <button
              type="button"
              className="link-quiet start"
              disabled={sync.busy}
              onClick={() => setJoin(false)}
            >
              返回
            </button>
            <button className="primary-btn" disabled={sync.busy || !value.trim()}>
              {sync.busy ? '正在连接…' : '连接并合并'}
            </button>
          </div>
        </form>
      ) : (
        <div className="cloud-options">
          <button className="primary-btn" disabled={sync.busy} onClick={() => void sync.run('create')}>
            {sync.busy ? '正在开启…' : '开启并创建同步码'}
          </button>
          <button className="outline-btn" disabled={sync.busy} onClick={() => setJoin(true)}>
            已有同步码
          </button>
        </div>
      )}
    </>
  )
}

function Connected({
  sync,
  status,
  resume,
  close,
}: {
  sync: CourseSync
  status: string
  resume?: Resume
  close: () => void
}) {
  const [reveal, setReveal] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirm, ask] = useState<'disconnect' | 'delete'>()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sync.code!)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      setReveal(true)
    }
  }
  return (
    <>
      <div className="cloud-state">
        <div role="status">
          <h3>{status}</h3>
          <small>
            {sync.time ? '上次同步 ' + new Date(sync.time).toLocaleTimeString('zh-CN') : '仅同步当前课程'}
          </small>
        </div>
        <button className="outline-btn" disabled={sync.busy} onClick={() => void sync.run('sync')}>
          <RefreshCw size={15} className={sync.busy ? 'spin' : undefined} /> 立即同步
        </button>
      </div>
      {resume && !sync.pending && (
        <button
          className="cloud-resume"
          onClick={() => {
            close()
            resume.go()
          }}
        >
          <span>接着读 · {resume.title}</span>
          <ArrowRight size={16} />
        </button>
      )}
      <h3>在另一台设备上打开这门课</h3>
      <p className="subtle">点「云同步 → 已有同步码」，粘贴下方的同步码。</p>
      <div className="cloud-code">
        <input
          readOnly
          aria-label="本课同步码"
          type={reveal ? 'text' : 'password'}
          autoComplete="off"
          value={sync.code}
          onFocus={(e) => e.target.select()}
        />
        <button
          className="icon-btn"
          aria-label={reveal ? '隐藏同步码' : '显示同步码'}
          onClick={() => setReveal(!reveal)}
        >
          {reveal ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
        <button className="link-btn" onClick={copy}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <p className="subtle">持码人可读取、修改或删除记录。请私下备份，同步码丢失后无法找回。</p>
      {confirm ? (
        <>
          <p className="cloud-error">
            {confirm === 'delete'
              ? '删除后，所有设备都无法再使用此码。云端记录无法恢复，本地记录保留。'
              : '此浏览器会忘记同步码，尚未上传的修改不会再同步。本地和云端的记录都保留。'}
          </p>
          <div className="form-actions">
            <button className="link-quiet start" disabled={sync.busy} onClick={() => ask(undefined)}>
              取消
            </button>
            <button
              className="outline-btn cloud-danger"
              disabled={sync.busy}
              onClick={() => {
                if (confirm === 'delete') void sync.run('delete')
                else sync.disconnect()
                ask(undefined)
              }}
            >
              {confirm === 'delete' ? '确认删除云端记录' : '确认断开'}
            </button>
          </div>
        </>
      ) : (
        <div className="form-actions">
          <button className="link-quiet start" disabled={sync.busy} onClick={() => ask('disconnect')}>
            断开此设备
          </button>
          {sync.canDelete && (
            <button className="link-quiet cloud-danger" disabled={sync.busy} onClick={() => ask('delete')}>
              删除云端记录
            </button>
          )}
        </div>
      )}
    </>
  )
}
