import { useState } from 'react'
import { CheckCircle2, Cpu, LoaderCircle, Cable, KeyRound, TerminalSquare } from 'lucide-react'
import { api, errorText, type ModelConfig } from '../model'
import type { Engine } from './types'

type Tool = { name: string; description: string; model: boolean; required: boolean; arg: string }
type Props = { value: ModelConfig; change: (v: ModelConfig) => void; onCodex?: (v: ModelConfig) => void }
export function validateConnection(value: ModelConfig) {
  if (!value.enabled) throw Error('请先连接 Codex 或设置 API、MCP。')
  if (value.budget !== null && (!Number.isSafeInteger(value.budget) || value.budget < 0))
    throw Error('每日上限请填写非负整数，或留空。')
  if (value.provider === 'codex') {
    if (value.name !== 'Codex') throw Error('请先点击连接 Codex。')
    return
  }
  try {
    const url = new URL(value.url)
    if (
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      /[?#\\\s]/.test(value.url.trim())
    )
      throw Error()
  } catch {
    throw Error('请使用 HTTPS 或本机 HTTP 地址。不要把密钥写进网址。')
  }
  if (!value.name.trim())
    throw Error(value.provider === 'mcp' ? '请读取 MCP 工具列表，选择生成工具。' : '请填写服务提供的模型名。')
  if (value.provider === 'mcp' && value.mcpRequired && !value.mcpModel?.trim())
    throw Error('该 MCP 工具需要填写模型名称。')
}

export function Connection({ value, change, onCodex }: Props) {
  const [busy, setBusy] = useState('')
  const [warning, report] = useState('')
  const [tools, list] = useState<Tool[]>()
  const kind = value.provider || 'api'
  const patch = (fields: Partial<ModelConfig>) => {
    report('')
    change({ ...value, ...fields, enabled: true })
  }
  const choose = (provider: Engine) => {
    if (kind === provider && value.enabled) return
    list(undefined)
    patch({
      provider,
      key: '',
      url: kind === provider ? value.url : '',
      name: kind === provider && provider !== 'codex' ? value.name : '',
      mcpModel: kind === provider ? value.mcpModel : '',
      mcpRequired: kind === provider && value.mcpRequired,
    })
  }
  const connect = async () => {
    report('')
    setBusy('codex')
    try {
      const r = await api<{ ready: boolean; reason: string }>('studio/connect', { provider: 'codex' })
      if (!r.ready) throw Error(r.reason)
      const v: ModelConfig = {
        provider: 'codex',
        name: 'Codex',
        enabled: true,
        url: '',
        key: '',
        budget: value.budget,
      }
      change(v)
      onCodex?.(v)
    } catch (e) {
      report(errorText(e))
    } finally {
      setBusy('')
    }
  }
  const discover = async () => {
    setBusy('mcp')
    report('')
    try {
      validateConnection({ ...value, enabled: true, name: 'probe', mcpRequired: false })
      const r = await api<{ tools: Tool[] }>('studio/connect', {
        provider: 'mcp',
        url: value.url,
        key: value.key,
      })
      if (!r.tools.length)
        throw Error(
          '没有兼容的文本生成工具。请选择提供 prompt、input、text、question、query 或 messages 参数的服务。',
        )
      list(r.tools)
      patch({
        name: r.tools.length === 1 ? r.tools[0].name : '',
        mcpRequired: r.tools.length === 1 && r.tools[0].required,
      })
    } catch (e) {
      report(errorText(e))
    } finally {
      setBusy('')
    }
  }
  const tool = tools?.find((t) => t.name === value.name)
  return (
    <div className="connect-fields">
      <div className="engine-tabs">
        <button
          type="button"
          disabled={!!busy}
          aria-pressed={value.enabled && kind === 'codex'}
          onClick={connect}
        >
          {busy === 'codex' ? <LoaderCircle className="spin" size={16} /> : <TerminalSquare size={16} />}
          {kind === 'codex' && value.enabled && value.name ? '已连接 Codex' : '一键连接 Codex'}
        </button>
        <button
          type="button"
          disabled={!!busy}
          aria-pressed={value.enabled && kind === 'api'}
          onClick={() => choose('api')}
        >
          <KeyRound size={15} />
          模型 API
        </button>
        <button
          type="button"
          disabled={!!busy}
          aria-pressed={value.enabled && kind === 'mcp'}
          onClick={() => choose('mcp')}
        >
          <Cable size={15} />
          MCP
        </button>
      </div>
      {warning && (
        <p className="form-error" role="alert">
          {warning}
        </p>
      )}
      {kind === 'codex' || !value.enabled ? (
        <p className="connect-note">
          {value.enabled && value.name ? <CheckCircle2 size={16} /> : <Cpu size={16} />}
          {value.enabled && value.name
            ? '使用本机 Codex 登录。生成时通过 Codex 发送选定资料，使用其账户额度。'
            : '沿用本机 Codex 登录。连接检查不发送课件，不消耗模型额度。'}
        </p>
      ) : (
        <fieldset disabled={!!busy} className="connection-grid">
          <label>
            {kind === 'mcp' ? 'MCP 服务地址 · Streamable HTTP' : '接口地址'}
            <input
              type="url"
              required
              autoComplete="off"
              value={value.url}
              placeholder={kind === 'mcp' ? 'http://127.0.0.1:8000/mcp' : 'https://你的服务地址/v1'}
              onChange={(e) => {
                list(undefined)
                patch({ url: e.target.value, key: '', ...(kind === 'mcp' ? { name: '' } : {}) })
              }}
            />
          </label>
          <label>
            {kind === 'mcp' ? 'Bearer 令牌' : 'API 密钥'}
            <input
              type="password"
              autoComplete="new-password"
              placeholder="只在内存中保留，本机可留空"
              value={value.key}
              onChange={(e) => patch({ key: e.target.value })}
            />
          </label>
          {kind === 'api' ? (
            <>
              <label>
                模型名称
                <input
                  required
                  autoComplete="off"
                  placeholder="服务中可用的模型 ID"
                  value={value.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </label>
              <p className="subtle">
                兼容 Chat Completions。
                <br />
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => patch({ url: 'http://127.0.0.1:11434/v1', key: '' })}
                >
                  填入本机 Ollama 地址
                </button>
              </p>
            </>
          ) : (
            <>
              <button className="outline-btn" type="button" onClick={discover}>
                {busy === 'mcp' && <LoaderCircle size={15} className="spin" />}读取工具列表
              </button>
              {tools ? (
                <label>
                  文本生成工具
                  <select
                    required
                    value={value.name}
                    onChange={(e) =>
                      patch({
                        name: e.target.value,
                        mcpModel: '',
                        mcpRequired: tools.find((t) => t.name === e.target.value)?.required,
                      })
                    }
                  >
                    <option value="">选择工具</option>
                    {tools.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : value.name ? (
                <p>{value.name}</p>
              ) : null}
              {tool?.description && <p className="subtle span-all">{tool.description}</p>}
              {(tool?.model || (!tools && value.name)) && (
                <label className="span-all">
                  模型名称{value.mcpRequired ? '（必填）' : '（可选）'}
                  <input
                    value={value.mcpModel || ''}
                    required={value.mcpRequired}
                    onChange={(e) => patch({ mcpModel: e.target.value })}
                  />
                </label>
              )}
              <p className="subtle span-all">
                只选择你信任的文本生成工具。连接只列工具；生成时向所选工具发送文字，不附图片。
              </p>
            </>
          )}
        </fieldset>
      )}
      {value.enabled && (
        <label className="studio-budget">
          每日调用上限
          <input
            aria-label="每日调用上限"
            type="number"
            min={0}
            step={1}
            placeholder="不限"
            value={value.budget ?? ''}
            onChange={(e) => patch({ budget: e.target.value === '' ? null : Number(e.target.value) })}
          />
          <span>次，所有课程共享</span>
        </label>
      )}
    </div>
  )
}
