import { useState } from 'react'
import { ArrowRight, Download, ExternalLink, FolderOpen, PlugZap, Server, ShieldCheck } from 'lucide-react'
import { Modal, Spinner } from '../common'
import { address, downloadKit, hosted, pair } from '../service'
import { errorText } from '../model'
import './control.css'

export function ServiceButton({ onClick, online = false }: { onClick?: () => void; online?: boolean }) {
  const label = online ? '本机服务面板' : '本机服务'
  const body = (
    <>
      <Server size={18} />
      <span>本机服务</span>
      {online && <i />}
    </>
  )
  return onClick ? (
    <button className="service-link" title={label} aria-label={label} onClick={onClick}>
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

export function PairForm({ onConnect }: { onConnect: () => void }) {
  const [port, setPort] = useState('7315')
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
          setCode('')
          onConnect()
        } catch (e) {
          report(errorText(e))
        } finally {
          wait(false)
        }
      }}
    >
      <h3>服务已启动？</h3>
      <label>
        本机地址
        <span className="port-input">
          <span>http://127.0.0.1 :</span>
          <input
            aria-label="本机端口"
            inputMode="numeric"
            autoComplete="off"
            value={port}
            onChange={(e) => setPort(e.target.value.trim())}
            required
          />
        </span>
      </label>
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
    </form>
  )
}

export function Gateway({ close, connect }: { close: () => void; connect: () => void }) {
  return (
    <Modal title="本机服务" subtitle="导入原稿，制作自己的互动课程" className="gateway" close={close}>
      <div className="gateway-grid about-site">
        <section>
          <h3>首次使用</h3>
          <ol className="gateway-steps">
            <li>
              <strong>下载并解压后端</strong>
              <p>需要 Python 3.11 或更高版本。模型按需下载。</p>
              <a className="outline-btn" href={downloadKit} download>
                <Download size={16} />
                下载后端 ZIP
              </a>
            </li>
            <li>
              <strong>启动本机服务</strong>
              <p>
                Windows 双击「启动学习平台.cmd」。其他系统在解压目录运行 <code>python3 start.py</code>
                。首次启动会安装依赖。
              </p>
            </li>
            <li>
              <strong>打开服务面板</strong>
              <p>可以直接在本机操作，也可用连接码授权此网页。生成精讲时可选 Codex、模型 API 或 MCP。</p>
            </li>
          </ol>
        </section>
        {hosted ? (
          <PairForm
            onConnect={() => {
              history.replaceState(null, '', location.pathname + '?backend')
              connect()
            }}
          />
        ) : (
          <a className="primary-btn" href="?backend">
            打开本机服务面板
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
