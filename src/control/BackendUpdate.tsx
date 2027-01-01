import { ArrowUpCircle, Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, errorText } from '../model'
import { preferences } from '../preferences'
import { WebVersion } from './Version'

export type UpdateStatus = {
  version: string
  summary: string
  size: number
  phase: '' | 'check' | 'download' | 'verify' | 'backup'
  done: number
  message: string
}

const labels = {
  check: '正在检查更新…',
  download: '正在下载后端',
  verify: '正在校验并试运行新版…',
  backup: '正在备份学习记录…',
}

export function BackendUpdate({
  version,
  status,
  manager,
  blocked,
  reconnecting,
  refresh,
}: {
  version?: string
  status?: UpdateStatus
  manager: string
  blocked: string
  reconnecting: boolean
  refresh: () => void
}) {
  const [automatic, setAuto] = useState(() => preferences.get('ll:auto-update') !== 'off')
  const [skipped, skip] = useState(() => preferences.get('ll:skip-version'))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [original] = useState(version)
  const [requested] = useState(() => new URLSearchParams(location.search).get('backend') === 'updates')
  const day = new Date().toDateString()
  const phase = status?.phase
  const offer = status?.version && skipped !== status.version && !phase

  async function send(action: 'check' | 'install' | 'cancel', manual = true) {
    if (action === 'check') {
      preferences.set('ll:last-check', day)
      if (manual) {
        skip(null)
        preferences.set('ll:skip-version', null)
      }
    }
    setPending(true)
    setError('')
    try {
      await api('control/update', action === 'install' ? { action, version: status?.version } : { action })
      refresh()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }

  useEffect(() => {
    if (!status || phase) return
    const manual = new URLSearchParams(location.search).get('backend') === 'updates'
    if (manual) {
      // Consume the explicit check once, even when daily checks are disabled.
      const url = new URL(location.href)
      url.searchParams.set('backend', '')
      url.searchParams.set('offline', '')
      history.replaceState(null, '', url)
      void send('check')
    } else if (automatic && preferences.get('ll:last-check') !== day) void send('check', false)
  }, [automatic])

  if (!version && !status && !manager)
    return (
      <div className="backend-update">
        <WebVersion source check={requested} />
      </div>
    )

  return (
    <div className="backend-update">
      <div className="backend-version">
        <ArrowUpCircle size={18} />
        <strong>后端版本</strong>
        <code>{version || (manager ? '启动器管理' : '源码版')}</code>
        {manager ? (
          <a className="link-btn" href={manager + '/?updates'} target="_blank" rel="noopener">
            在启动器检查更新
          </a>
        ) : status ? (
          original !== version ? (
            <button className="link-btn" disabled={!!blocked} onClick={() => location.reload()}>
              刷新使用新版
            </button>
          ) : (
            <button className="link-btn" disabled={pending || !!phase} onClick={() => void send('check')}>
              检查更新
            </button>
          )
        ) : (
          <span>{version ? '请检查安装目录的写入权限' : '通过 Git 更新'}</span>
        )}
      </div>
      {status && (
        <>
          <div className="backend-check">
            <label>
              <input
                type="checkbox"
                checked={automatic}
                onChange={(event) => {
                  preferences.set('ll:auto-update', event.target.checked ? null : 'off')
                  setAuto(event.target.checked)
                }}
              />
              每天打开面板时自动检查
            </label>
            <span role="status">
              {reconnecting
                ? '正在重启服务，请保持启动窗口开启…'
                : phase
                  ? labels[phase]
                  : error || status.message || (status.version && !offer ? '已跳过此版本' : '')}
            </span>
          </div>
          {phase === 'download' && !reconnecting && (
            <div className="backend-check">
              <progress aria-label="后端下载进度" value={status.done} max={status.size} />
              {Math.round((100 * status.done) / status.size)}%
              <button className="link-btn" disabled={pending} onClick={() => void send('cancel')}>
                取消下载
              </button>
            </div>
          )}
          {offer && (
            <div className="backend-offer">
              <strong>
                发现新版 {status.version} · {(status.size / 1000000).toFixed(1)} MB
              </strong>
              {status.summary && <p>{status.summary}</p>}
              <p>
                {blocked ||
                  '升级会重启服务，保留课程、笔记和模型。请先下载已导出的课程包，升级后重新连接 AI 和网页。'}
              </p>
              <div className="panel-buttons">
                <button
                  className="primary-btn"
                  disabled={pending || !!blocked}
                  onClick={() => void send('install')}
                >
                  <Download size={16} />
                  下载并原地升级
                </button>
                <button
                  className="link-quiet"
                  disabled={pending}
                  onClick={() => {
                    preferences.set('ll:skip-version', status.version)
                    skip(status.version)
                  }}
                >
                  跳过此版本
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
