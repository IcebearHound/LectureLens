import { useEffect, useState } from 'react'
import { api, errorText } from '../model'
import { preferences } from '../preferences'
import { fileSize } from '../lens/portable'
import { Download, RefreshCw } from 'lucide-react'

export const defaultOfflineEngine = () => {
  const id = preferences.get('ll:cpu-engine')
  return id === 'hy-mt3-1.8b' || id === 'hy-mt3-7b' ? id : 'quickmt'
}
const route = 'studio/offline-models'
export type Model = {
  id: string
  label: string
  detail: string
  bytes: number
  runtimeBytes?: number
  state: 'missing' | 'downloading' | 'cancelling' | 'downloaded' | 'failed'
  ready: boolean
  done: number
  message: string
  requirement: string
}
const active = (model: Model) => model.state === 'downloading' || model.state === 'cancelling'
const size = (bytes: number) =>
  bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(2) + ' GiB' : fileSize(bytes)

export function OfflineModels({
  engine,
  choose,
  availability,
}: {
  engine: string
  choose: (id: string) => void
  availability: (value: boolean) => void
}) {
  const [models, update] = useState<Model[]>([])
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const model = models.find((m) => m.id === engine)
  const downloading = models.some(active)
  useEffect(() => availability(!!model?.ready), [engine, model?.ready, availability])
  useEffect(() => {
    let live = true
    let timer = 0
    async function poll() {
      try {
        const entries = await api<Model[]>(route + (timer ? '?poll' : ''))
        if (!live) return
        update(entries)
        if (entries.some(active)) timer = window.setTimeout(poll, 800)
      } catch (e) {
        if (live) report(errorText(e))
      }
    }
    void poll()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [downloading])
  async function change(action?: 'download' | 'cancel') {
    wait(true)
    report('')
    try {
      update(await api<Model[]>(route, action ? { engine, action } : undefined))
    } catch (e) {
      report(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <div className="studio-offline">
      <label>
        <b>本机翻译引擎</b>
        <select
          value={engine}
          disabled={!models.length}
          onChange={(e) => {
            preferences.set('ll:cpu-engine', e.target.value)
            choose(e.target.value)
          }}
        >
          {models.length ? (
            models.map((m) => (
              <option value={m.id} key={m.id}>
                {m.label}
              </option>
            ))
          ) : (
            <option value={engine}>正在读取引擎…</option>
          )}
        </select>
      </label>
      {model && (
        <>
          <p className="subtle">
            {model.detail} · 模型文件 {size(model.bytes - (model.runtimeBytes || 0))}
            {!!model.runtimeBytes && '，另需运行组件 ' + size(model.runtimeBytes)}
          </p>
          {active(model) ? (
            <div className="studio-download">
              <progress value={model.done} max={model.bytes} aria-label="模型下载进度" />
              <p role="status">
                {model.state === 'cancelling' ? '正在取消' : '正在下载'} ·{' '}
                {model.done ? size(model.done) : '0 B'} / {size(model.bytes)}
              </p>
              <button
                className="link-quiet"
                disabled={busy || model.state === 'cancelling'}
                onClick={() => void change('cancel')}
              >
                取消下载
              </button>
            </div>
          ) : model.state === 'downloaded' ? (
            <div className="spread">
              <span role="status">
                {model.ready ? '模型已就绪 · 课程内容留在本机' : '权重已下载 · 还需安装运行依赖'}
              </span>
              {!model.ready && (
                <button className="link-quiet" disabled={busy} onClick={() => void change()}>
                  <RefreshCw size={14} /> 检查依赖
                </button>
              )}
            </div>
          ) : (
            <button
              className="outline-btn"
              disabled={busy || downloading}
              onClick={() => void change('download')}
            >
              <Download size={16} /> {model.state === 'failed' ? '重试下载' : '下载模型'}
            </button>
          )}
          {model.requirement && <p className="subtle">{model.requirement}</p>}
          {model.message && <p role={model.state === 'failed' ? 'alert' : 'status'}>{model.message}</p>}
          {downloading && !active(model) && (
            <p className="subtle">另一个模型正在下载。可以切回该引擎查看进度或取消。</p>
          )}
        </>
      )}
      {error && (
        <div className="spread">
          <p className="warn" role="alert">
            {error}
          </p>
          <button className="link-quiet" disabled={busy} onClick={() => void change()}>
            重试
          </button>
        </div>
      )}
    </div>
  )
}
