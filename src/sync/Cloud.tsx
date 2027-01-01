import { useLayoutEffect, useMemo, useReducer, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  Cloud,
  CloudCheck,
  CloudOff,
  LockKeyhole,
  LogOut,
  RefreshCw,
  UserRound,
} from 'lucide-react'
import { Modal } from '../common'
import type { Place, Study } from '../model'
import { CourseSync } from './session'
import { login, signOut, useAccount } from './identity'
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
  const account = useAccount()
  const session = useMemo(
    () => (scope && account ? new CourseSync(scope, course, options, account) : undefined),
    [scope, course, account],
  )
  const [, refresh] = useReducer((n) => n + 1, 0)
  useLayoutEffect(() => {
    if (session) session.reader = options
  })
  useLayoutEffect(() => session?.watch(refresh), [session])
  return {
    record: (patch: Study) => session?.record(patch),
    button: scope && (
      <AccountButton key={scope} sync={session} name={name} resume={session?.last && resume(session.last)} />
    ),
  }
}

export function AccountButton({ sync, name, resume }: { sync?: CourseSync; name?: string; resume?: Resume }) {
  const account = useAccount()
  const [open, show] = useState(false)
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const Icon =
    !name || !account
      ? UserRound
      : sync?.busy
        ? RefreshCw
        : sync?.error
          ? CloudOff
          : sync?.active && !sync.pending && sync.time
            ? CloudCheck
            : Cloud
  const status = !account
    ? '未登录'
    : !sync
      ? '已登录'
      : sync.busy
        ? '正在同步'
        : sync.error
          ? '同步未完成'
          : !sync.active
            ? '已暂停'
            : sync.pending || !sync.time
              ? '等待同步'
              : '已同步'
  const close = () => {
    if (!busy) show(false)
  }
  const run = async (action: () => Promise<void>) => {
    wait(true)
    report('')
    try {
      await action()
    } catch (e) {
      report(e instanceof Error ? e.message : '暂时无法登录。')
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="icon-btn cloud-trigger"
        aria-label={name ? '云同步' : '账号与云同步'}
        aria-description={account ? account.name + ' · ' + status : '登录或注册账号'}
        aria-haspopup="dialog"
        data-status={status}
        title={account ? account.name + ' · ' + status : '登录或注册账号 · 云同步'}
        onClick={() => {
          report('')
          show(true)
        }}
      >
        <span className="account-icon">
          <Icon size={17} className={sync?.busy ? 'spin' : undefined} />
        </span>
        <span className="account-name">{account?.name || '登录'}</span>
      </button>
      {open &&
        createPortal(
          <Modal title="账号与云同步" subtitle={name} className="cloud-dialog" close={close}>
            <div className="modal-content">
              {account ? (
                <>
                  <div className="cloud-state">
                    <h3>
                      <UserRound size={17} /> {account.name}
                    </h3>
                    <button
                      className="link-quiet"
                      disabled={busy}
                      onClick={() => void run(() => signOut(account))}
                    >
                      <LogOut size={15} />
                      退出登录
                    </button>
                  </div>
                  {sync ? (
                    <Connected sync={sync} status={status} resume={resume} close={close} />
                  ) : (
                    <p>打开课程后自动同步学习记录。临时阅读不参与同步。</p>
                  )}
                  <a className="link-btn" href="?lens" target="_blank" rel="noreferrer">
                    我的云书架 <ArrowRight size={15} />
                  </a>
                  <p className="subtle">
                    要在其他设备上查看本机导入的资料，请在「课程包」中点「同步到云书架」。
                  </p>
                  <p className="subtle">退出后停止同步，已下载的学习记录仍保存在此设备。</p>
                </>
              ) : (
                <Login busy={busy} run={run} clear={() => report('')} />
              )}
              {(error || sync?.error) && (
                <p role="alert" className="cloud-error">
                  {error || sync?.error}
                </p>
              )}
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}

function Login({
  busy,
  run,
  clear,
}: {
  busy: boolean
  run: (action: () => Promise<void>) => Promise<void>
  clear: () => void
}) {
  const [signup, toggle] = useState(false)
  return (
    <>
      <div className="cloud-intro">
        <Cloud size={26} />
        <div>
          <h3>换台设备，接着学</h3>
          <p>网页和本机登录同一账号，自动合并每门课的进度、收藏、笔记和批注。</p>
        </div>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const fields = new FormData(event.currentTarget)
          void run(async () => {
            const password = String(fields.get('password'))
            if (signup && password !== fields.get('confirm')) throw Error('两次输入的密码不一致。')
            await login(signup ? 'register' : 'login', String(fields.get('username')), password)
          })
        }}
      >
        <label>
          用户名
          <input
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={32}
            placeholder="3–32 个字符，支持中文"
          />
        </label>
        <label>
          密码
          <input
            name="password"
            type="password"
            required
            maxLength={256}
            autoComplete={signup ? 'new-password' : 'current-password'}
            placeholder="至少 10 个字符"
          />
        </label>
        {signup && (
          <label>
            确认密码
            <input name="confirm" type="password" autoComplete="new-password" required maxLength={256} />
          </label>
        )}
        <div className="cloud-privacy">
          <LockKeyhole size={16} />
          <p>
            学习记录加密同步。仅在你确认同步到云书架时才上传加密的课程文件。模型配置不同步。
            {signup ? '请保存好密码，丢失后无法找回云端记录。' : '请只在个人设备上登录。'}
          </p>
        </div>
        <div className="cloud-options">
          <button className="primary-btn" disabled={busy}>
            {busy ? '请稍候…' : signup ? '注册并登录' : '登录'}
          </button>
          <button
            type="button"
            className="outline-btn"
            disabled={busy}
            onClick={() => {
              clear()
              toggle(!signup)
            }}
          >
            {signup ? '已有账号，去登录' : '注册账号'}
          </button>
        </div>
      </form>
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
  const [confirm, ask] = useState(false)
  if (!sync.active)
    return (
      <div className="cloud-privacy">
        <div>
          <h3>本课同步已暂停</h3>
          <p>
            {sync.other
              ? '本地学习记录曾与另一个账号同步。仅当这些记录属于你时，再合并到当前账号。'
              : '重新开启会将本地记录合并到当前账号。'}
          </p>
          <button className="link-btn" onClick={() => sync.enable(true)}>
            开启并合并本课记录 <ArrowRight size={15} />
          </button>
        </div>
      </div>
    )
  return (
    <>
      <div className="cloud-state">
        <div role="status">
          <h3>{status}</h3>
          <small>
            {sync.time ? '上次同步 ' + new Date(sync.time).toLocaleTimeString('zh-CN') : '正在合并本课记录'}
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
      {confirm ? (
        <>
          <p className="cloud-error">将永久删除账号中这门课的学习记录，各设备上的本地记录会保留。</p>
          <div className="form-actions">
            <button className="link-quiet start" disabled={sync.busy} onClick={() => ask(false)}>
              取消
            </button>
            <button
              className="outline-btn cloud-danger"
              disabled={sync.busy}
              onClick={() => {
                void sync.run('delete')
                ask(false)
              }}
            >
              确认删除云端记录
            </button>
          </div>
        </>
      ) : (
        <div className="form-actions">
          <button className="link-quiet start" disabled={sync.busy} onClick={() => sync.pause()}>
            暂停本课同步
          </button>
          {sync.canDelete && (
            <button className="link-quiet cloud-danger" disabled={sync.busy} onClick={() => ask(true)}>
              删除云端记录
            </button>
          )}
        </div>
      )}
    </>
  )
}
