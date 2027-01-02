import { useId, useState } from 'react'
import {
  SlidersHorizontal,
  CheckCircle2,
  Cpu,
  LoaderCircle,
  Cable,
  KeyRound,
  TerminalSquare,
} from 'lucide-react'
import { Modal } from '../common'
import { Disclosure } from '../control/Disclosure'
import { api, errorText, useRoom, type ModelConfig } from '../model'
import type { Engine } from './types'
import { withReasoning } from './reasoning'
import { profiles, profileId } from './profiles'

type Tool = NonNullable<ModelConfig['capabilities']> & {
  name: string
  description: string
  model: boolean
  required: boolean
  arg: string
}
type Props = { value: ModelConfig; change: (v: ModelConfig) => void; onCodex?: (v: ModelConfig) => void }
const labels: Record<string, string> = {
  none: '关闭',
  minimal: '极简',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '很高',
  max: '最高',
  ultra: '超高',
}
function capability(tool?: Tool) {
  if (!tool) return
  const { model, models, effort, levels, effortRequired } = tool
  return { model, models, effort, levels, effortRequired }
}
export function modelLabel(v: ModelConfig) {
  const name =
    v.provider === 'codex'
      ? 'Codex · ' + (v.codexModel || '默认模型')
      : v.provider === 'mcp'
        ? [v.name, v.mcpModel].filter(Boolean).join(' · ')
        : v.name
  const level = v.reasoningEffort
  return v.enabled ? name + (level ? ' · ' + (labels[level] || level) + '推理' : '') : '选择模型'
}

export function validateConnection(value: ModelConfig) {
  if (!value.enabled) throw Error('请先连接 Codex 或设置 API、MCP。')
  if (value.budget !== null && (!Number.isSafeInteger(value.budget) || value.budget < 0))
    throw Error('每日上限请填写非负整数，或留空。')
  if (value.provider === 'mcp') {
    const cap = value.capabilities
    if (cap?.effortRequired && !value.reasoningEffort) throw Error('该 MCP 工具必须指定推理等级。')
    if (value.reasoningEffort && cap && !cap.effort) throw Error('这个 MCP 工具不接收推理等级。')
    if (cap?.models.length && value.mcpModel && !cap.models.includes(value.mcpModel))
      throw Error('请选择该 MCP 工具支持的模型。')
  }
  if (value.temperature !== undefined && !(value.temperature >= 0 && value.temperature <= 2))
    throw Error('温度范围是 0 到 2。')
  if (
    value.maxCompletionTokens !== undefined &&
    !(Number.isSafeInteger(value.maxCompletionTokens) && value.maxCompletionTokens > 0)
  )
    throw Error('输出上限请输入正整数。')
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

export function ProfileSelect({ value, change }: Props) {
  const choices = profiles()
  if (!choices.length) return null
  const selected = value.enabled ? choices.findIndex((c) => profileId(c) === profileId(value)) : -1
  return (
    <label className="session-profiles">
      本次会话的连接
      <select
        aria-label="本次会话的连接"
        value={selected}
        onChange={(e) => change(choices[Number(e.target.value)])}
      >
        <option value={-1} disabled>
          选择已有连接
        </option>
        {choices.map((v, i) => (
          <option value={i} key={i}>
            {modelLabel(selected === i ? value : v)}
            {v.url && ' · ' + v.url}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Connection({
  value,
  change,
  onCodex,
  allowLocal,
  showReasoning,
}: Props & { allowLocal?: boolean; showReasoning?: boolean }) {
  const [busy, setBusy] = useState('')
  const [warning, report] = useState('')
  const [tools, list] = useState<Tool[]>()
  const kind = value.provider || 'api'
  const modelsId = useId()
  const [models, showModels] = useState<string[]>([])
  const cap = kind === 'mcp' ? value.capabilities : undefined
  const current = value.codexModels?.find((m) => m.name === value.codexModel)
  const supported = kind === 'codex' ? current?.levels : cap?.levels
  const levels = supported?.length ? supported : Object.keys(labels)
  function selectTool(tool?: Tool) {
    const same = !!tool && value.name === tool.name
    patch({
      name: tool?.name || '',
      mcpRequired: tool?.required,
      capabilities: capability(tool),
      mcpModel: tool?.model && same ? value.mcpModel : '',
      reasoningEffort: value.reasoningEffort,
    })
  }
  const patch = (fields: Partial<ModelConfig>) => {
    report('')
    change(withReasoning({ ...value, ...fields, enabled: true }))
  }
  const choose = (provider: Engine) => {
    if (kind === provider) {
      if (!value.enabled) patch({ provider })
      return
    }
    list(undefined)
    showModels([])
    patch({
      provider,
      capabilities: undefined,
      reasoningEffort: undefined,
      maxCompletionTokens: undefined,
      temperature: undefined,
      key: '',
      url: '',
      name: '',
      mcpModel: '',
      mcpRequired: false,
    })
  }
  const connect = async () => {
    report('')
    setBusy('codex')
    try {
      const r = await api<{ ready: boolean; reason: string; models?: ModelConfig['codexModels'] }>(
        'studio/connect',
        { provider: 'codex' },
      )
      if (!r.ready) throw Error(r.reason)
      const v = withReasoning({
        provider: 'codex',
        name: 'Codex',
        codexModels: r.models,
        codexModel: value.codexModel,
        reasoningEffort: kind === 'codex' ? value.reasoningEffort : undefined,
        enabled: true,
        url: '',
        key: '',
        budget: value.budget,
      })
      change(v)
      onCodex?.(v)
    } catch (e) {
      report(errorText(e))
    } finally {
      setBusy('')
    }
  }
  const apiModels = async () => {
    setBusy('api')
    report('')
    try {
      validateConnection({ ...value, name: 'catalog' })
      const r = await api<{ models: { name: string }[] }>('studio/connect', {
        provider: 'api',
        url: value.url,
        key: value.key,
      })
      if (!r.models.length) throw Error('未列出模型，请手动填写。')
      showModels(r.models.map((m) => m.name))
      if (r.models.length === 1 && !value.name) patch({ name: r.models[0].name })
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
      validateConnection({
        ...value,
        enabled: true,
        name: 'probe',
        mcpRequired: false,
        capabilities: undefined,
      })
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
      selectTool(
        r.tools.find((v) => v.name === value.name) || (r.tools.length === 1 ? r.tools[0] : undefined),
      )
    } catch (e) {
      report(errorText(e))
    } finally {
      setBusy('')
    }
  }
  const tool = tools?.find((t) => t.name === value.name)
  const effort = value.reasoningEffort
  const params = [
    !showReasoning && effort && (labels[effort] || effort) + '推理',
    value.maxCompletionTokens != null && value.maxCompletionTokens + ' token',
    value.temperature != null && '温度 ' + value.temperature,
  ]
    .filter(Boolean)
    .join(' · ')
  const reasoning = (
    <label>
      推理等级{cap?.effortRequired ? '（必填）' : ''}
      <select
        aria-label="推理等级"
        value={effort || ''}
        onChange={(e) => patch({ reasoningEffort: e.target.value })}
      >
        <option value="">
          {cap?.effortRequired
            ? '请选择'
            : '服务默认' + (kind === 'codex' && current?.default ? ' · ' + current.default : '')}
        </option>
        {levels.map((k) => (
          <option key={k} value={k}>
            {labels[k] ? labels[k] + ' · ' + k : k}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <div className="connect-fields">
      {profiles().length > 0 && (
        <fieldset className="generation-options" disabled={!!busy}>
          <ProfileSelect
            value={value}
            change={(v) => {
              list(undefined)
              showModels([])
              report('')
              change({ ...v })
            }}
          />
        </fieldset>
      )}
      <div className={'engine-tabs' + (allowLocal ? ' with-local' : '')} role="group" aria-label="连接方式">
        {allowLocal && (
          <button
            type="button"
            disabled={!!busy}
            aria-pressed={!value.enabled}
            onClick={() => {
              report('')
              change({ ...value, enabled: false })
            }}
          >
            <Cpu size={16} />
            本地查阅
          </button>
        )}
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
      {!value.enabled && allowLocal ? null : kind === 'codex' || !value.enabled ? (
        <p className="connect-note">
          {value.enabled && value.name ? <CheckCircle2 size={16} /> : <Cpu size={16} />}
          {value.enabled && value.name
            ? '使用本机 Codex 登录。生成时通过 Codex 发送选定资料，使用其账户额度。'
            : '沿用本机 Codex 登录。连接检查不发送课件，不消耗模型额度。'}
        </p>
      ) : (
        <fieldset disabled={!!busy} className="connection-grid">
          <div className="connection-field">
            <div className="spread">
              <label htmlFor={modelsId + '-url'}>
                {kind === 'mcp' ? 'MCP 服务地址 · Streamable HTTP' : '接口地址'}
              </label>
              {kind === 'api' && (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    showModels([])
                    patch({ url: 'http://127.0.0.1:11434/v1', key: '' })
                  }}
                >
                  填入本机 Ollama 地址
                </button>
              )}
            </div>
            <input
              id={modelsId + '-url'}
              type="url"
              required
              autoComplete="off"
              value={value.url}
              placeholder={kind === 'mcp' ? 'http://127.0.0.1:8000/mcp' : 'https://你的服务地址/v1'}
              onChange={(e) => {
                list(undefined)
                showModels([])
                patch({
                  url: e.target.value,
                  key: '',
                  ...(kind === 'mcp' ? { name: '', capabilities: undefined, mcpModel: '' } : {}),
                })
              }}
            />
          </div>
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
            <div className="connection-field span-all">
              <div className="spread">
                <label htmlFor={modelsId + '-model'}>{models.length ? '可用模型' : '模型名称'}</label>
                {models.length ? (
                  <button type="button" className="link-btn" onClick={() => showModels([])}>
                    手动填写
                  </button>
                ) : (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={apiModels}
                    disabled={!value.url.trim() || !!busy}
                  >
                    {busy === 'api' && <LoaderCircle size={15} className="spin" />}
                    {busy === 'api' ? '读取中…' : '读取模型列表'}
                  </button>
                )}
              </div>
              {models.length ? (
                <select
                  id={modelsId + '-model'}
                  required
                  value={value.name}
                  onChange={(e) => patch({ name: e.target.value })}
                >
                  <option value="">选择模型</option>
                  {value.name && !models.includes(value.name) && (
                    <option value={value.name}>{value.name}（手动填写）</option>
                  )}
                  {models.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              ) : (
                <input
                  id={modelsId + '-model'}
                  required
                  autoComplete="off"
                  placeholder="服务中可用的模型 ID"
                  value={value.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              )}
            </div>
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
                    onChange={(e) => selectTool(tools.find((t) => t.name === e.target.value))}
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
              {(cap?.model || (!cap && !tools && value.name)) && (
                <label className="span-all">
                  模型名称{value.mcpRequired ? '（必填）' : '（可选）'}
                  <input
                    list={modelsId}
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
        <fieldset disabled={!!busy} className="connection-grid generation-options">
          {kind !== 'api' && (
            <datalist id={modelsId}>
              {(kind === 'codex' ? value.codexModels?.map((m) => m.name) : cap?.models)?.map((id) => (
                <option value={id} key={id} />
              ))}
            </datalist>
          )}
          {kind === 'codex' && (
            <label>
              Codex 模型
              <input
                list={modelsId}
                aria-label="Codex 模型"
                autoComplete="off"
                placeholder="默认模型 · 可填模型 ID"
                value={value.codexModel || ''}
                onChange={(e) => patch({ codexModel: e.target.value })}
              />
            </label>
          )}
          {kind === 'mcp' && cap && !cap.model && <p className="subtle">模型由该工具固定。</p>}
          {kind === 'mcp' && cap && !cap.effort ? (
            <p className="subtle">该工具不接受推理等级，沿用工具配置。</p>
          ) : (
            (kind === 'codex' || (kind === 'mcp' && value.name) || (kind === 'api' && showReasoning)) &&
            reasoning
          )}
          {kind === 'api' && (
            <Disclosure
              icon={SlidersHorizontal}
              className="generation-extra span-all"
              title={showReasoning ? '更多生成参数' : '推理与生成参数'}
              hint={params || '服务默认'}
            >
              <div className="connection-grid">
                {!showReasoning && reasoning}
                <label>
                  输出上限（token）
                  <input
                    type="number"
                    step="1"
                    min="1"
                    placeholder="服务默认"
                    value={value.maxCompletionTokens ?? ''}
                    onChange={(e) =>
                      patch({
                        maxCompletionTokens: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                  />
                </label>
                <label>
                  温度（0–2）
                  <input
                    type="number"
                    step="any"
                    min="0"
                    max="2"
                    placeholder="服务默认"
                    value={value.temperature ?? ''}
                    onChange={(e) =>
                      patch({ temperature: e.target.value === '' ? undefined : Number(e.target.value) })
                    }
                  />
                </label>
              </div>
              <p className="subtle span-all">
                兼容 Chat Completions。如果模型不支持推理等级，请选「服务默认」。
              </p>
            </Disclosure>
          )}
          {kind === 'codex' && (
            <p className="subtle span-all">候选来自本机 CLI，实际权限取决于账号。留空不指定模型。</p>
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

export function ModelSwitch({
  disabled = false,
  localOnly = false,
}: {
  disabled?: boolean
  localOnly?: boolean
}) {
  const { config, applyModel } = useRoom()
  const [draft, edit] = useState<ModelConfig>()
  const [warning, report] = useState('')
  const confirm = () => {
    if (!draft) return
    try {
      validateConnection(draft)
      if (
        localOnly &&
        ((draft.provider && draft.provider !== 'api') ||
          !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(draft.url).hostname))
      )
        throw Error('核图只允许本机模型 API。')
      applyModel(draft)
      edit(undefined)
    } catch (e) {
      report(errorText(e))
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        className="link-quiet model-switch"
        title="选择模型与推理等级"
        onClick={() => {
          edit(config)
          report('')
        }}
      >
        <SlidersHorizontal size={14} />
        <span>{modelLabel(config)}</span>
      </button>
      {draft && (
        <Modal
          title="模型与推理等级"
          subtitle={localOnly ? '核图仅使用本机模型 API' : '应用后用于接下来的 AI 请求，不会立即发送资料。'}
          close={() => edit(undefined)}
          className="settings-modal model-selector"
        >
          <div className="modal-content">
            <Connection value={draft} change={edit} showReasoning />
            {warning && <p className="form-error">{warning}</p>}
            <div className="form-actions">
              <button type="button" className="primary-btn" disabled={!draft.enabled} onClick={confirm}>
                应用连接
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
