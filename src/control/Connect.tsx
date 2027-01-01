import { DownloadLink } from '../lens/Download'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Download, ExternalLink, FolderOpen, PlugZap, Server, ShieldCheck } from 'lucide-react'
import { Modal, Spinner } from '../common'
import {
  address,
  downloadKit,
  downloadLauncher,
  managedPort,
  serviceAddress,
  wakeReader,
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

type Launcher = Awaited<ReturnType<typeof probeLauncher>>
const defaultPort = () => launchPort || preferences.get(manualPort) || '7315'

export function PairForm({
  onConnect,
  launcher,
  checking = false,
  preferred,
  manual = false,
}: {
  onConnect: () => void
  launcher?: Launcher
  checking?: boolean
  preferred?: string
  manual?: boolean
}) {
  // A reconnect must not send pending edits to a different library.
  const bound = serviceAddress()
  const [custom, choose] = useState<string>()
  const port = bound ? new URL(bound).port || '80' : (custom ?? preferred ?? defaultPort())
  const [code, setCode] = useState('')
  const [showCode, enter] = useState(manual)
  const [busy, wait] = useState(false)
  const [digits, display] = useState('')
  const [error, report] = useState('')
  const [legacy, old] = useState(false)
  const active = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => active.current?.abort(), [])
  const managed = port === managedPort && !!launcher?.installed
  const base = address(port)
  async function submit() {
    if (busy || !base) return
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    wait(true)
    report('')
    try {
      let method = showCode ? 'code' : await probeReader(port)
      if (
        !method &&
        !launcher?.ready &&
        port === managedPort &&
        (managed || !!bound || launchPort === managedPort)
      ) {
        await wakeReader(signal)
        method = await probeReader(port)
      }
      signal.throwIfAborted()
      if (method === 'legacy' || (!method && managed && launcher?.ready)) {
        old(true)
        throw Error('当前后端还不支持本机确认。请先更新后端，或用旧版连接码查看课程。')
      }
      if (!method) throw Error('未找到本机服务。请确认服务已启动，并允许浏览器访问本地网络。')
      const number = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0')
      if (method === 'desktop') {
        display(number)
        // Paint the comparison number before opening the native confirmation.
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }
      const joined = await pair(
        port,
        method === 'code'
          ? { code: code.trim() }
          : method === 'desktop'
            ? { confirm: number }
            : { terminal: true },
        signal,
      )
      if (!joined) {
        enter(true)
        return
      }
      preferences.set(manualPort, port)
      setCode('')
      onConnect()
    } catch (e) {
      if (!signal.aborted) report(errorText(e))
    } finally {
      wait(false)
      display('')
    }
  }
  return (
    <form
      className="pair-form"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      {digits ? (
        <div className="pair-challenge" role="status">
          <h3>在 Windows 窗口中确认</h3>
          <output aria-label="核对数字">{digits}</output>
          <p className="subtle">只在两边数字一致时选择「是」。</p>
        </div>
      ) : (
        <>
          <h3>{managed ? 'Windows 启动器' : '连接这台电脑'}</h3>
          <p className="subtle">授权当前标签页读写本机课程和笔记、调用模型。刷新后需重新连接。</p>
          {showCode && (
            <label>
              一次性连接码
              <input
                aria-label="一次性连接码"
                className="code-input"
                autoComplete="off"
                inputMode="numeric"
                value={code}
                placeholder="8 位数字"
                required
                onChange={(e) => setCode(e.target.value.replace(/\s/g, ''))}
              />
              {!manual && !legacy && <small>请查看启动服务的终端，连接码 2 分钟内有效。</small>}
            </label>
          )}
          {legacy && (
            <a
              className="link-btn"
              href={managed ? launcherOrigin + '/?updates' : base + '/?backend=updates'}
              target="_blank"
              rel="noreferrer"
            >
              更新旧版后端 <ExternalLink size={14} />
            </a>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <button className="primary-btn" type="submit" disabled={busy || checking || !base}>
        {busy || checking ? (
          <Spinner>{digits ? '等待本机确认' : checking ? '正在查找本机服务' : '正在连接'}</Spinner>
        ) : (
          <>
            <PlugZap size={17} />
            连接本机服务
          </>
        )}
      </button>
      {!busy && (
        <details className="pair-options" open={manual || legacy || undefined}>
          <summary>端口与连接码</summary>
          {!bound && (
            <PortField
              value={port}
              change={(value) => {
                choose(value)
                old(false)
                setCode('')
                report('')
                enter(manual)
              }}
            />
          )}
          {showCode ? (
            <>
              {base && (
                <a href={base + '/?backend=access'} target="_blank" rel="noreferrer" className="link-btn">
                  旧版后端生成连接码 <ExternalLink size={14} />
                </a>
              )}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  enter(false)
                  report('')
                }}
              >
                改用本机确认
              </button>
            </>
          ) : (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                enter(true)
                report('')
              }}
            >
              使用已有连接码
            </button>
          )}
        </details>
      )}
    </form>
  )
}

export function Gateway({
  close,
  connect,
  creating = false,
  purpose,
}: {
  close: () => void
  connect: () => void
  creating?: boolean
  purpose?: 'ai' | 'slide'
}) {
  const query = new URLSearchParams(location.search)
  const manual = query.get('backend') === 'pair'
  const updating = query.get('backend') === 'updates' && !creating && !purpose
  const [status, update] = useState<Launcher>()
  const [checking, wait] = useState(!manual)
  const [attempt, retry] = useState(0)
  const [found, setFound] = useState(false)
  const [preferred, prefer] = useState(defaultPort)
  const [port, setPort] = useState(defaultPort)
  const [installing, installingNow] = useState(false)
  useEffect(() => {
    if (manual) return
    let active = true,
      timer = 0
    const until = Date.now() + (installing ? 120000 : attempt ? 13000 : 0)
    async function check() {
      const saved = defaultPort()
      const [launcher, reader] = await Promise.all([probeLauncher(), probeReader(saved)])
      if (!active) return
      const managed = !launchPort && launcher?.installed && (!reader || !preferences.get(manualPort))
      const selected = managed ? managedPort : saved
      prefer(selected)
      update(launcher)
      setFound(!!reader || !!launcher?.installed)
      if (updating && (reader || launcher?.installed)) {
        // Updating files is deliberately a local-only administrative action.
        location.replace(
          launcher?.installed && selected === managedPort
            ? launcherOrigin + '/?updates'
            : address(selected) + '/?backend=updates',
        )
        return
      }
      if (!reader && !launcher?.installed && Date.now() < until) {
        timer = window.setTimeout(check, installing ? 2300 : 900)
      } else wait(false)
    }
    void check()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [attempt, installing, manual, updating])

  if (updating)
    return (
      <Modal title="检查后端更新" className="desktop-pair" close={close}>
        <div className="modal-content">
          {checking ? (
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
              <a className="link-btn" href={launcherOrigin + '/?updates'}>
                打开 Windows 启动器面板 <ExternalLink size={15} />
              </a>
              <PortField value={port} change={setPort} />
              {address(port) && (
                <a className="link-btn" href={address(port) + '/?backend=updates'}>
                  在手动版检查更新 <ArrowRight size={15} />
                </a>
              )}
            </div>
          )}
        </div>
      </Modal>
    )

  const compact = found || manual || !!launchPort || checking
  const form = (
    <PairForm
      onConnect={connect}
      preferred={preferred}
      launcher={status}
      checking={checking}
      manual={manual}
    />
  )
  return (
    <Modal
      title={
        purpose === 'slide'
          ? '复制为 PPT 页'
          : purpose === 'ai'
            ? '连接 AI 助教'
            : creating
              ? '新建课程'
              : '本机课程'
      }
      subtitle={
        purpose === 'slide'
          ? '将原稿交给这台电脑上的 PowerPoint 复制。'
          : purpose === 'ai'
            ? '在当前页面连接模型，提问时才发送选文或图片。'
            : '直接在这里查看和导入资料，原稿保存在本机。'
      }
      className={compact ? 'desktop-pair' : 'gateway'}
      close={close}
    >
      {compact ? (
        <div className="modal-content">
          {form}
          {installing && checking && <p role="status">请打开下载的启动器，按提示安装。</p>}
        </div>
      ) : (
        <div className="gateway-grid about-site">
          {form}
          <section className="gateway-deploy">
            <h3>{status ? '继续安装' : '还没有后端？'}</h3>
            <p>Windows 启动器会安装本机服务。可选 Codex、模型 API 或 MCP，阅读公开课无需安装。</p>
            {status ? (
              <a className="primary-btn" href={launcherOrigin + '/'} target="_blank" rel="noreferrer">
                打开安装面板 <ExternalLink size={16} />
              </a>
            ) : (
              <DownloadLink
                className="primary-btn"
                href={downloadLauncher}
                download="LectureLens-Launcher.exe"
                onSaved={() => {
                  installingNow(true)
                  wait(true)
                  retry((n) => n + 1)
                }}
              >
                <Download size={16} />
                下载 Windows 启动器
              </DownloadLink>
            )}
            <a
              className="link-btn"
              href="lecturelens://open"
              onClick={() => {
                installingNow(false)
                wait(true)
                retry((n) => n + 1)
              }}
            >
              已安装？唤起启动器 <ArrowRight size={15} />
            </a>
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
        </div>
      )}
      <footer className="gateway-footer">
        <span>
          <ShieldCheck size={17} />
          仅连接本机
        </span>
        <a href="?lens" className="link-btn">
          <FolderOpen size={16} />
          课程书架
        </a>
      </footer>
    </Modal>
  )
}
