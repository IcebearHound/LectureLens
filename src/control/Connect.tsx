import { DownloadLink } from '../lens/Download'
import { useEffect, useState } from 'react'
import { ArrowRight, Download, ExternalLink, FolderOpen, PlugZap, Server, ShieldCheck } from 'lucide-react'
import { Modal, Spinner } from '../common'
import {
  address,
  downloadKit,
  downloadLauncher,
  hosted,
  launchPort,
  launcherOrigin,
  pair,
  probeLauncher,
  probeReader,
} from '../service'
import { preferences } from '../preferences'
import { errorText } from '../model'
import './control.css'

export function ServiceButton({ onClick, online = false }: { onClick?: () => void; online?: boolean }) {
  const label = online ? '本机服务面板' : launchPort ? '连接本机课程' : '本机服务'
  const body = (
    <>
      <Server size={18} />
      <span>{!online && launchPort ? '本机课程' : '本机服务'}</span>
      {online && <i />}
    </>
  )
  return onClick ? (
    <button
      className="service-link"
      data-entry={(!!launchPort && !online) || undefined}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      {body}
    </button>
  ) : (
    <a
      className="service-link"
      title={label}
      aria-label={label}
      href="?backend"
      target="_blank"
      rel="noopener"
    >
      {body}
    </a>
  )
}

const manualPort = 'll:manual-port'
function PortField({ value, change }: { value: string; change: (port: string) => void }) {
  return (
    <label>
      本机地址
      <span className="port-input">
        <span>http://127.0.0.1 :</span>
        <input
          aria-label="本机端口"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          onChange={(e) => change(e.target.value.trim())}
          required
        />
      </span>
    </label>
  )
}

export function PairForm({ onConnect, target = '?backend' }: { onConnect: () => void; target?: string }) {
  const [port, setPort] = useState(launchPort || preferences.get(manualPort) || '7315')
  const [code, setCode] = useState('')
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const base = address(port)
  return (
    <form
      className="pair-form"
      onSubmit={async (e) => {
        e.preventDefault()
        wait(true)
        report('')
        try {
          await pair(port, code.trim())
          preferences.set(manualPort, port)
          setCode('')
          onConnect()
        } catch (e) {
          report(errorText(e))
        } finally {
          wait(false)
        }
      }}
    >
      {!launchPort && <h3>服务已启动？</h3>}
      <PortField value={port} change={setPort} />
      <label>
        一次性连接码
        <input
          aria-label="一次性连接码"
          className="code-input"
          value={code}
          inputMode="numeric"
          autoComplete="off"
          placeholder="8 位数字"
          onChange={(e) => setCode(e.target.value.replace(/\s/g, ''))}
          required
        />
      </label>
      {base && (
        <a href={base + '/?backend=access'} target="_blank" rel="noopener noreferrer" className="link-btn">
          在本机面板生成连接码 <ExternalLink size={14} />
        </a>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <button type="submit" className="primary-btn" disabled={busy}>
        {busy ? (
          <Spinner>正在连接</Spinner>
        ) : (
          <>
            <PlugZap size={17} />
            连接本机服务
          </>
        )}
      </button>
      <p className="subtle">仅授权当前标签页。刷新或关闭后要重新连接。</p>
      {base && (
        <a className="link-btn" href={base + '/' + target} rel="noreferrer">
          直接打开本机版 <ArrowRight size={14} />
        </a>
      )}
    </form>
  )
}

const remembered = 'll:windows-launcher'

export function Gateway({
  close,
  connect,
  creating = false,
  aiTarget,
  slideTarget,
}: {
  close: () => void
  connect?: () => void
  creating?: boolean
  aiTarget?: string
  slideTarget?: string
}) {
  const query = new URLSearchParams(location.search)
  const manual = query.get('backend') === 'pair'
  const updating = query.get('backend') === 'updates' && !creating && !aiTarget && !slideTarget
  const fromDesktop = !!(launchPort && connect && !aiTarget && !slideTarget && !updating && !creating)
  const createPath = query.get('new') === 'ppt' ? '?new=ppt' : '?new'
  const target =
    slideTarget || aiTarget || (creating ? createPath : updating ? '?backend=updates' : '?backend')
  const launcherPath = updating
    ? '/?updates'
    : creating
      ? createPath === '?new=ppt'
        ? '/new?new=ppt'
        : '/new'
      : '/open' + target
  const [status, update] = useState<Awaited<ReturnType<typeof probeLauncher>>>()
  const [checking, wait] = useState(true)
  const [attempt, retry] = useState(0)
  const [waitingForInstall, download] = useState(false)
  const [probing, setProbing] = useState(false)
  const [port, setPort] = useState(launchPort || preferences.get(manualPort) || '7315')
  useEffect(() => {
    if (fromDesktop) return
    let active = true,
      timer = 0
    const until = Date.now() + (waitingForInstall ? 120000 : 13500)
    let recovering = !updating && attempt > 0
    async function check() {
      const [result, reader] = await Promise.all([
        probeLauncher(),
        hosted && !manual && !waitingForInstall ? probeReader(port) : undefined,
      ])
      if (!active) return
      if (hosted && !manual && !waitingForInstall && (result?.installed || reader)) {
        if (result?.installed) preferences.set(remembered, 'yes')
        const useLauncher = result?.installed && (!reader || !launchPort || (updating && port === '7316'))
        const destination = useLauncher
          ? result.ready && !updating
            ? address('7316') + '/' + target
            : launcherOrigin + launcherPath
          : reader + '/' + target
        // Closing restores the original reader URL before navigation so
        // Back never triggers a second automatic hand-off.
        close()
        location.assign(destination)
        return
      }
      if (result) {
        setProbing(false)
        if (result.installed) preferences.set(remembered, 'yes')
        update(result)
        wait(false)
        if (result.installed) return
      } else if (
        hosted &&
        !manual &&
        !recovering &&
        !waitingForInstall &&
        preferences.get(remembered) === 'yes'
      ) {
        recovering = true
        location.href = 'lecturelens://open'
      }
      if ((waitingForInstall || recovering) && Date.now() < until) {
        setProbing(true)
        timer = window.setTimeout(check, waitingForInstall ? 2500 : 850)
        return
      }
      setProbing(false)
      wait(false)
    }
    void check()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [attempt, target, waitingForInstall, fromDesktop])

  const join = () => {
    history.replaceState(null, '', location.pathname + (creating ? createPath : '?backend'))
    connect?.()
  }
  if (fromDesktop)
    return (
      <Modal
        title="连接本机课程"
        className="desktop-pair"
        subtitle="在本机面板生成一次性连接码，授权此网页使用本机资料库。"
        close={close}
      >
        <div className="modal-content">
          <PairForm target={target} onConnect={join} />
        </div>
      </Modal>
    )

  if (updating)
    return (
      <Modal title="检查后端更新" className="desktop-pair" close={close}>
        <div className="modal-content">
          {checking || probing ? (
            <Spinner>正在查找本机服务…</Spinner>
          ) : (
            <div className="pair-form">
              <p>未找到运行中的服务。请先启动后端，并允许浏览器访问本地网络。</p>
              <button
                className="primary-btn"
                onClick={() => {
                  wait(true)
                  retry(attempt + 1)
                }}
              >
                重新查找
              </button>
              <a className="link-btn" href={launcherOrigin + launcherPath}>
                打开 Windows 启动器面板 <ExternalLink size={15} />
              </a>
              <PortField value={port} change={setPort} />
              {address(port) && (
                <a className="link-btn" href={address(port) + '/' + target}>
                  在手动版检查更新 <ArrowRight size={15} />
                </a>
              )}
            </div>
          )}
        </div>
      </Modal>
    )

  return (
    <Modal
      title={
        slideTarget ? '在本机复制 PPT 页' : aiTarget ? '在本机询问 AI' : creating ? '新建课程' : '本机服务'
      }
      subtitle={
        slideTarget
          ? '需要 Windows 桌面版 PowerPoint。在本机版打开原页，选「复制 → 复制为 PPT 页」。'
          : aiTarget
            ? '在本机连接模型后再提问，阅读和批注无需安装。'
            : creating
              ? '原稿保存在本机。选择一种方式连接，就能开始导入。'
              : '导入原稿，制作自己的互动课程'
      }
      className="gateway"
      close={close}
    >
      <div className="gateway-grid about-site">
        <section className="gateway-deploy">
          {status ? (
            <>
              <h3>{status.installed ? (status.ready ? '本机服务已启动' : '启动器已就绪') : '继续安装'}</h3>
              <p>在启动器中管理安装位置、登录自启和闲置退出。课程、模型和学习记录都保存在本机。</p>
              {probing && !status.installed && <Spinner>等待本机安装，详细进度见启动器面板</Spinner>}
              {status.installed && (
                <>
                  <a className="primary-btn" href={launcherOrigin + launcherPath}>
                    {creating ? '新建课程' : '进入本机课程'}
                    <ArrowRight size={17} />
                  </a>
                  {!creating && (
                    <a className="outline-btn" href={launcherOrigin + '/new'}>
                      新建课程
                    </a>
                  )}
                </>
              )}
              <a className={status.installed ? 'link-btn' : 'primary-btn'} href={launcherOrigin + '/'}>
                打开启动器面板 <ExternalLink size={15} />
              </a>
            </>
          ) : (
            <>
              <h3>Windows 一键部署</h3>
              <p>
                下载并打开启动器，选好磁盘或文件夹。安装时就能选 Codex、模型 API 或 MCP，翻译可以稍后再设。
              </p>
              {checking ? (
                <Spinner>正在检查本机启动器…</Spinner>
              ) : (
                <>
                  {waitingForInstall ? (
                    <p className="gateway-note" role="status">
                      {probing && <Spinner />}
                      请在下载列表中打开 LectureLens-Launcher.exe，再按系统提示确认。
                    </p>
                  ) : null}
                  <DownloadLink
                    className="primary-btn"
                    href={downloadLauncher}
                    download="LectureLens-Launcher.exe"
                    onSaved={() => {
                      download(true)
                      setProbing(true)
                      retry((n) => n + 1)
                    }}
                  >
                    <Download size={16} />
                    {waitingForInstall ? '重新下载启动器' : '下载 Windows 启动器'}
                  </DownloadLink>
                  <small>Windows 10 / 11 · x64 · 无需另装 Python</small>
                  <a
                    className="link-btn"
                    href="lecturelens://open"
                    onClick={() => {
                      wait(true)
                      download(false)
                      retry((n) => n + 1)
                    }}
                  >
                    已安装？唤起启动器 <ArrowRight size={15} />
                  </a>
                  {!!attempt && !probing && (
                    <p className="gateway-note">
                      连接不上？请允许浏览器访问本地网络，或直接
                      <a href={launcherOrigin + '/'}>打开本机面板</a>。
                    </p>
                  )}
                </>
              )}
            </>
          )}
          <details className="gateway-manual">
            <summary>手动启动或使用其他系统</summary>
            <p>
              需要 Python 3.11 或更高版本。解压后，Windows 双击「启动学习平台.cmd」，其他系统运行{' '}
              <code>python3 start.py</code>。
            </p>
            <DownloadLink className="outline-btn" href={downloadKit} download="LectureLens-Backend.zip">
              <Download size={16} />
              下载后端 ZIP
            </DownloadLink>
          </details>
        </section>
        {aiTarget || slideTarget ? (
          <section className="gateway-deploy">
            <h3>已启动本机版？</h3>
            <p>允许浏览器访问本地网络，或直接打开已启动的服务。</p>
            <a
              className="outline-btn"
              href={address(launchPort || preferences.get(manualPort) || '7315') + '/' + target}
            >
              在手动版打开
            </a>
            <a className="link-btn" href={launcherOrigin + launcherPath}>
              从启动器打开
            </a>
          </section>
        ) : hosted && connect ? (
          <PairForm target={target} onConnect={join} />
        ) : (
          <a className="primary-btn" href={creating ? createPath : '?backend'}>
            {creating ? '用当前服务新建课程' : '打开本机服务面板'}
            <ArrowRight size={16} />
          </a>
        )}
      </div>
      <footer className="gateway-footer">
        <span>
          <ShieldCheck size={17} />
          阅读公开课或课程包不需要后端
        </span>
        <a href="?lens" className="link-btn">
          <FolderOpen size={16} />
          打开课程包
        </a>
      </footer>
    </Modal>
  )
}
