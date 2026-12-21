import { useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Cpu, Sparkles } from 'lucide-react'
import { Modal } from '../common'
import { errorText, type ModelConfig } from '../model'
import { Connection, modelLabel, validateConnection } from '../studio/Connection'
import { defaultOfflineEngine, OfflineModels } from '../studio/OfflineModels'
import { profiles, remember, saveTranslation, translationChoice } from '../studio/profiles'
import { withReasoning } from '../studio/reasoning'
import type { Engine } from '../studio/types'
import './setup.css'

export function setupRequest() {
  const q = new URLSearchParams(location.search)
  const provider = q.get('provider')
  const effort = q.get('effort')
  return {
    setup: q.get('setup'),
    newCourse: q.has('new'),
    provider:
      provider === 'api' || provider === 'mcp' || provider === 'codex' ? (provider as Engine) : undefined,
    effort: effort && ['low', 'medium', 'high', 'xhigh'].includes(effort) ? effort : undefined,
  }
}

function fresh(config: ModelConfig, provider: Engine = 'codex'): ModelConfig {
  return withReasoning({
    provider,
    name: '',
    key: '',
    url: '',
    enabled: provider !== 'codex',
    budget: config.budget,
  })
}

function firstModel(config: ModelConfig, request: ReturnType<typeof setupRequest>) {
  const provider = request.provider || config.provider || (config.url ? 'api' : 'codex')
  const value = provider === (config.provider || 'api') ? config : fresh(config, provider)
  return withReasoning({
    ...value,
    provider,
    enabled: provider !== 'codex' || value.enabled,
    reasoningEffort: request.effort ?? value.reasoningEffort,
  })
}

function Steps({ translation = false }) {
  return (
    <ol aria-label="部署进度" className="setup-steps">
      <li>
        <i>
          <Check size={14} />
        </i>{' '}
        本机服务
      </li>
      <li aria-current={!translation ? 'step' : undefined}>
        <i>2</i> 连接 AI
      </li>
      <li aria-current={translation ? 'step' : undefined}>
        <i>3</i> 翻译
      </li>
    </ol>
  )
}

type Selection = { engine: string; model?: ModelConfig }
export function TranslationSetup({
  config,
  back,
  skip,
  finish,
}: {
  config: ModelConfig
  back?: () => void
  skip: () => void
  finish: (choice: Selection) => void
}) {
  const [local, offline] = useState(() => translationChoice()?.local ?? true)
  const [engine, choose] = useState(defaultOfflineEngine)
  const [ready, availability] = useState(false)
  const [model, edit] = useState(() => translationChoice()?.model || profiles()[0] || config)
  const [error, report] = useState('')
  const done = () => {
    try {
      if (!local) validateConnection(model)
      const selected = local ? undefined : model
      saveTranslation(selected)
      finish({ engine, model: selected })
    } catch (e) {
      report(errorText(e))
    }
  }
  return (
    <Modal title="英文资料怎么读？" className="setup-window" close={skip}>
      <div className="modal-content">
        {back && <Steps translation />}
        <p className="setup-intro">
          需要中英对照时，再选资料、核对范围、开始翻译。现在可以先跳过，下次翻译时再选。
        </p>
        <div className="depth-options two">
          <button
            aria-pressed={local}
            onClick={() => {
              offline(true)
              report('')
            }}
          >
            <Cpu size={17} />
            本机翻译<small>用 CPU，原文留在本机</small>
          </button>
          <button
            aria-pressed={!local}
            onClick={() => {
              offline(false)
              report('')
            }}
          >
            <Sparkles size={17} />
            使用 AI<small>选用已连接的模型</small>
          </button>
        </div>
        {local ? (
          <>
            <OfflineModels
              engine={engine}
              choose={(id) => {
                choose(id)
                availability(false)
              }}
              availability={availability}
            />
            {!ready && (
              <p className="setup-hint">选引擎只记住偏好。点「下载模型」才会下载，可以在后台继续。</p>
            )}
          </>
        ) : (
          <>
            <p className="setup-charge">翻译会把确认过的文字发给所选服务，可能消耗账户额度或产生费用。</p>
            <Connection
              value={model}
              change={(v) => {
                edit(v)
                report('')
              }}
            />
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer>
        {back && (
          <button className="link-quiet" onClick={back}>
            <ArrowLeft size={15} />
            上一步
          </button>
        )}
        <button className="outline-btn" onClick={skip}>
          {back ? '暂时跳过' : '稍后再选'}
        </button>
        <button className="primary-btn" onClick={done}>
          {back ? '保存并完成' : '使用此设置'}
          <Check size={16} />
        </button>
      </footer>
    </Modal>
  )
}

export function Setup({
  config,
  request,
  apply,
  finish,
  close,
}: {
  config: ModelConfig
  request: ReturnType<typeof setupRequest>
  apply: (v: ModelConfig) => void
  finish: () => void
  close: () => void
}) {
  const [translation, next] = useState(request.setup === 'translation')
  const [value, edit] = useState(() => firstModel(config, request))
  const [error, report] = useState('')
  const [saved, status] = useState('')
  const [form, reset] = useState(0)
  function commit(more: boolean) {
    try {
      validateConnection(value)
      const choice = { ...value, url: value.url.trim(), name: value.name.trim() }
      if (more) {
        remember(choice)
        if (!config.enabled) apply(choice)
        status('已添加 ' + modelLabel(choice))
        edit(fresh(choice, choice.provider === 'api' ? 'mcp' : 'api'))
        reset(form + 1)
        report('')
      } else {
        apply(choice)
        next(true)
      }
    } catch (e) {
      report(errorText(e))
    }
  }
  if (translation)
    return <TranslationSetup config={config} back={() => next(false)} skip={finish} finish={finish} />
  return (
    <Modal title="精讲和答疑，用哪个 AI？" className="setup-window" close={close}>
      <div className="modal-content">
        <Steps />
        <p className="setup-intro">只读课件可以跳过。密钥只留在当前标签页，刷新后需要重新连接。</p>
        <Connection
          key={form}
          value={value}
          change={(v) => {
            edit(v)
            report('')
          }}
        />
        {saved && (
          <p className="setup-hint" role="status">
            {saved}。可在上方切换连接。
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer>
        {value.enabled && (
          <button className="link-quiet" onClick={() => commit(true)}>
            再连一个
          </button>
        )}
        <button className="outline-btn" onClick={() => next(true)}>
          {config.enabled ? '沿用当前设置' : '暂不连接'}
        </button>
        <button className="primary-btn" disabled={!value.enabled} onClick={() => commit(false)}>
          设为默认并继续 <ArrowRight size={16} />
        </button>
      </footer>
    </Modal>
  )
}
