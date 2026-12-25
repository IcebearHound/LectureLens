import { useEffect, useState } from 'react'
import { api, errorText } from '../model'
import { Spinner } from '../common'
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

function useModels(background = false) {
  const [models, update] = useState<Model[]>([])
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const transfer = models.find(active)
  const downloading = !!transfer
  useEffect(() => {
    if (busy || error) return
    let live = true
    let timer = 0
    async function poll() {
      try {
        const entries = await api<Model[]>(route + (background || downloading ? '?poll' : ''))
        if (!live) return
        update(entries)
        if (downloading && entries.some(active)) timer = window.setTimeout(poll, 800)
      } catch (e) {
        if (live) report(errorText(e))
      }
    }
    if (downloading) timer = window.setTimeout(poll, 800)
    else if (!models.length) void poll()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [background, downloading, busy, error, models.length])
  async function change(action?: 'download' | 'cancel', id?: string) {
    wait(true)
    report('')
    try {
      update(await api<Model[]>(route, action ? { engine: id, action } : undefined))
    } catch (e) {
      report(errorText(e))
    } finally {
      wait(false)
    }
  }
  return { models, transfer, busy, change, error }
}

export function ModelProgress({ transfer }: { transfer: Model }) {
  return (
    <div className="studio-download">
      <progress value={transfer.done || undefined} max={transfer.bytes} aria-label="模型下载进度" />
      <p role="status">
        <Spinner>
          {transfer.state === 'cancelling'
            ? '正在取消'
            : transfer.done >= transfer.bytes
              ? '正在校验模型'
              : transfer.runtimeBytes && transfer.done <= transfer.runtimeBytes
                ? '正在准备运行组件'
                : '正在下载模型'}
        </Spinner>
        {' · '}
        {transfer.label} · {Math.floor((transfer.done * 100) / transfer.bytes)}% ·{' '}
        {transfer.done ? size(transfer.done) : '0 B'} / {size(transfer.bytes)}
      </p>
    </div>
  )
}

// Importing a new course can overlap a model download started in setup.
export function BackgroundDownload() {
  const { transfer, error } = useModels(true)
  return transfer && !error ? <ModelProgress transfer={transfer} /> : null
}

export function OfflineModels({
  engine,
  choose,
  availability,
}: {
  engine: string
  choose: (id: string) => void
  availability: (value: boolean) => void
}) {
  const { models, transfer, busy, change, error } = useModels()
  const model = models.find((m) => m.id === engine)
  useEffect(() => availability(!!model?.ready), [engine, model?.ready, availability])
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
            <option value={engine}>{error ? '读取失败' : '正在读取引擎…'}</option>
          )}
        </select>
        {((!models.length && !error) || busy) && <Spinner />}
      </label>
      {transfer && !error && (
        <>
          <ModelProgress transfer={transfer} />
          <button
            className="link-quiet"
            disabled={busy || transfer.state === 'cancelling'}
            onClick={() => void change('cancel', transfer.id)}
          >
            取消下载
          </button>
        </>
      )}
      {model && (
        <>
          <p className="subtle">
            {model.detail} · 模型文件 {size(model.bytes - (model.runtimeBytes || 0))}
            {!!model.runtimeBytes && '，另需运行组件 ' + size(model.runtimeBytes)}
          </p>
          {active(model) ? null : model.state === 'downloaded' ? (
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
              disabled={busy || !!transfer}
              onClick={() => void change('download', engine)}
            >
              <Download size={16} /> {model.state === 'failed' ? '重试下载' : '下载模型'}
            </button>
          )}
          {model.requirement && <p className="subtle">{model.requirement}</p>}
          {model.message && <p role={model.state === 'failed' ? 'alert' : 'status'}>{model.message}</p>}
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
