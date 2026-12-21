import { ModelSwitch } from '../studio/Connection'
import { PageImage } from '../lens/Media'
import { useState } from 'react'
import { BookOpen, Sparkles, NotebookPen, Check } from 'lucide-react'
import { useRoom, api, errorText, placeKey, type Answer } from '../model'
import { Modal, Spinner } from '../common'
import { RichText } from '../Details'
import { useAtlas, isEligible, frameSrc, type AtlasDeck, type AtlasPage } from './model'

export function StepQuestion({
  d,
  p,
  step,
  method,
  version,
  close,
}: {
  d: AtlasDeck
  p: AtlasPage
  step: number
  method?: number
  version?: number
  close: () => void
}) {
  const { course, config, usage, state, save } = useRoom()
  const { refresh } = useAtlas()
  const [text, write] = useState('')
  const [include, attach] = useState(false)
  const canAttach = !!version && config.provider !== 'mcp'
  const image = include && canAttach
  const [busy, wait] = useState('')
  const [error, fail] = useState('')
  const [reply, set] = useState<{ answer: Answer; q: string }>()
  const [added, mark] = useState(false)
  const enabled = config.enabled && isEligible(p)
  const ask = async (model: boolean) => {
    if (busy || (model && !enabled)) return
    const q = text.trim() || '这一步为什么这样做？'
    wait(model ? '正在向模型提问…' : '正在查阅这一步…')
    fail('')
    try {
      const answer = await api<Answer>('course/' + course.id + '/ask', {
        deck: d.id,
        page: p.n,
        step,
        method,
        question: q,
        ...(model ? { confirm: true, model: { ...config, image: !!version && image } } : {}),
      })
      set({ answer, q })
      mark(false)
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait('')
      if (model) void refresh().catch(() => {})
    }
  }
  const keep = () => {
    if (!reply || added) return
    const key = 'note:' + placeKey({ deck: d.id, n: p.n, mode: 'page' })
    save({
      [key]: ((state[key] || '') + '\n\n【第 ' + step + ' 步】' + reply.q + '\n' + reply.answer.text).trim(),
      ['time:' + key]: Date.now(),
    })
    mark(true)
  }
  return (
    <Modal
      className="step-question"
      close={close}
      title="问这一步"
      subtitle={d.title + ' · P' + p.n + ' · 第 ' + step + ' 步'}
    >
      <div className="modal-content">
        <textarea
          data-focus
          aria-label="分步问题"
          rows={2}
          placeholder="这一步为什么这样做？"
          value={text}
          disabled={!!busy}
          onChange={(e) => write(e.target.value)}
        />
        {isEligible(p) && <ModelSwitch disabled={!!busy} />}
        {enabled ? (
          <>
            {canAttach && (
              <label className="ask-frame">
                <input
                  type="checkbox"
                  checked={image}
                  onChange={(e) => attach(e.target.checked)}
                  disabled={!!busy}
                />
                附上第 {step} 步画面
              </label>
            )}
            {image && version && (
              <PageImage
                className="question-preview"
                alt="将发送的画面"
                src={frameSrc(course.id, d.id, p.n, step, version)}
              />
            )}
            <p className="subtle">
              问 AI 将发送问题、本步与上一步的变化、配套讲解{image ? '和这张图，请确认没有隐私内容' : ''}。
              今日已调用 {usage.calls} 次。
            </p>
          </>
        ) : (
          <p className="subtle">
            {isEligible(p)
              ? '先在本地对照前一步和相关术语。需要 AI 推导时，可在学习设置中接入模型。'
              : '受保护的原页仅提供本地查阅。'}
          </p>
        )}
        <div className="form-actions">
          {busy ? (
            <Spinner>{busy}</Spinner>
          ) : (
            <>
              <button className={enabled ? 'outline-btn' : 'primary-btn'} onClick={() => void ask(false)}>
                <BookOpen size={16} />
                查本步讲解
              </button>
              {enabled && (
                <button className="primary-btn" onClick={() => void ask(true)}>
                  <Sparkles size={16} />问 AI{image ? ' · 含图' : ''}
                </button>
              )}
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {reply && !busy && !error && (
          <div className="step-response">
            <div className="spread">
              <b>
                {reply.answer.mode === 'local'
                  ? '本地查阅'
                  : reply.answer.mode === 'cache'
                    ? '已缓存的回答'
                    : 'AI 助教'}
              </b>
              <button className="link-btn" disabled={added} onClick={keep}>
                {added ? <Check size={15} /> : <NotebookPen size={15} />}
                {added ? '已存到本页笔记' : '存到本页笔记'}
              </button>
            </div>
            <RichText answer={reply.answer} onReference={close} />
          </div>
        )}
      </div>
    </Modal>
  )
}
