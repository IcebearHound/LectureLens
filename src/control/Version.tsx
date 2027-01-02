import { useEffect, useState } from 'react'
import { ExternalLink, Monitor, RefreshCw, Server } from 'lucide-react'
import { checkReader, installed } from '../landing'
import { hosted, launchPort, localPanel, serviceAddress } from '../service'
import { Disclosure } from './Disclosure'

export function WebVersion({ source = false, check = false }: { source?: boolean; check?: boolean }) {
  const [result, set] = useState('')
  const [busy, wait] = useState(false)
  const [newer, offer] = useState(false)
  async function compare() {
    wait(true)
    set('')
    offer(false)
    try {
      const latest = await checkReader(AbortSignal.timeout(9000))
      const same = latest.version === installed.version
      if (same) set('已是最新版本 · ' + latest.version)
      else if (source) set('线上版本 ' + latest.version + ' · 源码版请通过 Git 更新')
      else if (latest.build && latest.build < installed.build) set('当前构建较新，无需更新')
      else {
        set('新版本 ' + latest.version + ' 可用，保存进度后刷新。')
        offer(true)
      }
    } catch {
      set('暂时无法连接 GitHub Pages，请稍后重试。')
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (check) void compare()
  }, [check])
  return (
    <div className="version-row">
      <Monitor size={19} />
      <div>
        <strong>{source ? '源码版' : '网页版'}</strong>
        <small role="status">
          {busy ? '正在检查更新…' : result || (installed.version === 'dev' ? '开发环境' : installed.version)}
        </small>
      </div>
      {newer ? (
        <button type="button" className="outline-btn" onClick={() => location.reload()}>
          <RefreshCw size={15} />
          刷新到新版
        </button>
      ) : (
        <button type="button" className="outline-btn" disabled={busy} onClick={() => void compare()}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
          检查更新
        </button>
      )}
    </div>
  )
}

// The web reader may check its own resources. Installation always stays in
// the controller that owns the running backend, even for an authorized tab.
export function BackendLink({ launcher }: { launcher?: number }) {
  const base = serviceAddress()
  const manager = localPanel(launcher)
  // An unpaired reader uses the normal gateway in a new tab. Never probe
  // loopback on opening settings, or navigate away from unsaved reading work.
  const target = manager
    ? manager + '/?updates'
    : base
      ? base + '/?backend=updates'
      : './?backend=updates' + (launchPort ? '#local=' + launchPort : '')
  return (
    <div className="version-row">
      <Server size={19} />
      <div>
        <strong>本机后端</strong>
        <small>{manager ? '由 Windows 启动器管理' : '在本机面板确认安装'}</small>
      </div>
      <a role="button" className="outline-btn" href={target} target="_blank" rel="noopener noreferrer">
        <ExternalLink size={15} />
        {hosted ? '检查后端更新' : '检查更新'}
      </a>
    </div>
  )
}

export function Versions({ launcher }: { launcher?: number }) {
  return (
    <Disclosure icon={RefreshCw} title="版本与更新" hint={hosted ? '网页版与本机后端' : '本机后端'}>
      <section className="version-list" aria-label="版本与更新">
        {hosted && <WebVersion />}
        <BackendLink launcher={launcher} />
      </section>
    </Disclosure>
  )
}
