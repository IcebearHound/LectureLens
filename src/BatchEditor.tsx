import { Inline, Prose } from './Prose'
import { useRef, useState } from 'react'
import { ModelSwitch } from './studio/Connection'
import { Check, Sparkles, ShieldCheck } from 'lucide-react'
import { Modal, Spinner } from './common'
import { termPriorities } from './focus'
import { api, errorText, useRoom, type Term } from './model'

type Draft = Pick<Term, 'name' | 'meaning' | 'example' | 'tip'>
type Proposal = { items: Draft[]; mode: 'model' | 'cache' }

export const eligible = (t: Term) => t.source !== 'user' && t.source !== 'assist'

export function BatchEditor({
  items,
  close,
  refresh,
}: {
  items: Term[]
  close: () => void
  refresh: () => Promise<void>
}) {
  const { course, book, state, config, notice, open, usage } = useRoom()
  const [revision] = useState(course.revision)
  const [list] = useState(() => {
    const rank = termPriorities(book, state)
    return items
      .filter(eligible)
      .map((t) => {
        const { count, hard, star, here, score } = rank(t)
        const why = [
          hard ? '易错' : star ? '已收藏' : here ? '正在学' : '',
          !t.example ? '缺例子' : '',
          count ? count + ' 页出现' : '',
        ]
        return {
          t,
          why: why.filter(Boolean).join(' · '),
          score: score + (!t.example ? 6 : 0) + (t.source === 'excerpt' ? 3 : 0),
        }
      })
      .sort((a, b) => b.score - a.score)
  })
  const suggested = () => new Set(list.slice(0, 6).map((v) => v.t.name))
  const [batch, select] = useState(suggested)
  const [proposal, show] = useState<Proposal>()
  const [accepted, accept] = useState(new Set<string>())
  const [busy, wait] = useState(false),
    [err, error] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const selected = proposal ? accepted : batch,
    set = proposal ? accept : select
  const rows = proposal ? proposal.items.map((i) => i.name) : list.map((v) => v.t.name)
  const material = list
    .filter((v) => batch.has(v.t.name))
    .map(({ t: { name, en, meaning } }) => ({ name, en, meaning }))
  const count = material.reduce((n, t) => n + t.name.length + t.en.length + t.meaning.length, 0)
  const toggle = (name: string) => {
    const updated = new Set(selected)
    if (selected.has(name)) updated.delete(name)
    else updated.add(name)
    set(updated)
  }
  const change = (name: string, key: keyof Omit<Draft, 'name'>, value: string) => {
    if (proposal)
      show({ ...proposal, items: proposal.items.map((t) => (t.name === name ? { ...t, [key]: value } : t)) })
  }
  const submit = async () => {
    if (busy || !selected.size) return
    wait(true)
    error('')
    try {
      if (proposal) {
        const approved = proposal.items.filter((t) => accepted.has(t.name))
        if (approved.some((t) => !t.meaning.trim())) {
          error('写好勾选词条的释义后再应用。')
          return
        }
        await api('course/' + course.id + '/approve', { revision, items: approved })
        await refresh()
        close()
        notice('已更新 ' + approved.length + ' 个术语，可在编辑中单独撤回')
      } else {
        const result = await api<Proposal>('course/' + course.id + '/suggest', {
          revision,
          items: material,
          model: config,
        })
        accept(new Set())
        show(result)
        if (scroller.current) scroller.current.scrollTop = 0
        await refresh()
      }
    } catch (e) {
      error(errorText(e))
      await refresh()
    } finally {
      wait(false)
    }
  }
  return (
    <Modal
      className="batch-modal"
      title={proposal ? '核对释义与例子' : '批量补全释义'}
      close={() => {
        if (!busy) close()
      }}
      subtitle={
        proposal
          ? (proposal.mode === 'cache' ? '复用了上次的结果。' : '已生成草稿。') +
            '可直接改写，只保存勾选的词条。'
          : '从当前范围优先挑出易错、缺例子和反复出现的术语。手动编辑过的词条不会被替换。'
      }
    >
      <div className="batch-toolbar spread">
        <strong>
          {proposal ? '保留' : '已选'} {selected.size} / {rows.length}
        </strong>
        <div className="row">
          {!proposal && (
            <button className="link-quiet" disabled={busy} onClick={() => select(suggested())}>
              推荐选择
            </button>
          )}
          <button className="link-quiet" disabled={busy} onClick={() => set(new Set(rows))}>
            全选
          </button>
          <button className="link-quiet" disabled={busy} onClick={() => set(new Set())}>
            清空
          </button>
        </div>
      </div>
      <div className="batch-scroll" ref={scroller}>
        {!proposal
          ? list.map(({ t, why }) => (
              <label className={'batch-item' + (batch.has(t.name) ? ' chosen' : '')} key={t.name}>
                <input
                  type="checkbox"
                  aria-label={'选择 ' + t.name}
                  checked={batch.has(t.name)}
                  disabled={busy}
                  onChange={() => toggle(t.name)}
                />
                <div>
                  <div className="batch-heading">
                    <strong>
                      <Inline text={t.name} />
                      {t.en && (
                        <span>
                          <Inline text={t.en} />
                        </span>
                      )}
                    </strong>
                    <small>{why}</small>
                  </div>
                  <p>
                    <Prose text={t.meaning} terms={false} />
                  </p>
                </div>
              </label>
            ))
          : proposal.items.map((t) => (
              <section key={t.name} className={'batch-item draft' + (accepted.has(t.name) ? ' chosen' : '')}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={'保留 ' + t.name}
                    disabled={busy}
                    onChange={() => toggle(t.name)}
                    checked={accepted.has(t.name)}
                  />
                  <strong>
                    <Inline text={t.name} />
                  </strong>
                </label>
                <p>
                  原释义：
                  <Prose text={material.find((v) => v.name === t.name)?.meaning || ''} terms={false} />
                </p>
                {(
                  [
                    ['meaning', '释义'],
                    ['example', '例子'],
                    ['tip', '易混点'],
                  ] as const
                ).map(([key, text]) => (
                  <label className="draft-field" key={key}>
                    {text}
                    <textarea
                      rows={key === 'tip' ? 1 : 2}
                      value={t[key]}
                      aria-label={t.name + ' · ' + text}
                      disabled={busy}
                      onChange={(e) => change(t.name, key, e.target.value)}
                    />
                    {/[$\\*`|]/.test(t[key]) && (
                      <span className="draft-preview">
                        <Prose text={t[key]} terms={false} />
                      </span>
                    )}
                  </label>
                ))}
              </section>
            ))}
      </div>
      <footer className="batch-bottom">
        {err && (
          <p className="form-error" role="alert">
            {err}
          </p>
        )}
        {proposal ? (
          <p className="subtle">
            <ShieldCheck size={15} />
            收到 {rows.length} / {batch.size} 条可用建议。应用后保留原页链接，可以单独撤回。
          </p>
        ) : (
          <p className="subtle">
            <ShieldCheck size={15} />
            只发送勾选的词名、英文和原释义（约 {count} 字），不发送原页或笔记。
            {batch.size > 15 ? '本批较大，建议分次发送，避免模型回答被截断。' : ''}
          </p>
        )}
        <div className="spread">
          {proposal ? (
            <button
              className="link-quiet"
              disabled={busy}
              onClick={() => {
                show(undefined)
                error('')
              }}
            >
              返回重选
            </button>
          ) : (
            <div>
              <ModelSwitch disabled={busy} />
              {config.enabled && (
                <small>
                  {' '}
                  今日 {usage.calls}
                  {config.budget === null ? '' : ' / ' + config.budget}
                </small>
              )}
            </div>
          )}
          {!proposal && !config.enabled ? (
            <button className="primary-btn" onClick={() => open('settings')}>
              接入 AI 模型
            </button>
          ) : (
            <button className="primary-btn" disabled={busy || !selected.size} onClick={() => void submit()}>
              {busy ? (
                <Spinner>{proposal ? '正在保存' : '生成草稿…'}</Spinner>
              ) : proposal ? (
                <>
                  <Check size={16} />
                  确认应用 {accepted.size} 个
                </>
              ) : (
                <>
                  <Sparkles size={16} />
                  生成草稿 · 1 次请求
                </>
              )}
            </button>
          )}
        </div>
      </footer>
    </Modal>
  )
}
