import { Inline, Prose } from '../Prose'
import { CopyBlock } from '../studio/Agent'
import { ModelSwitch } from '../studio/Connection'
import { PageImage } from '../lens/Media'
import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  MonitorCog,
  ScanLine,
  ShieldCheck,
  Target,
} from 'lucide-react'
import { Modal, Spinner } from '../common'
import { api, errorText, imgUrl, useRoom, type Usage } from '../model'
import {
  type Atlas,
  type AtlasDeck,
  type AtlasPage,
  type Edit,
  type Assessment,
  isEligible,
  apiRoot,
  pathTo,
  useAtlas,
  refName,
} from './model'

type Close = () => void
type DialogProps = { data: Atlas; d: AtlasDeck; p: AtlasPage; close: Close }

export function Correct({ data, d, p, close }: DialogProps) {
  const { edit, retry } = useAtlas()
  const { notice } = useRoom()
  const [value, set] = useState<Edit>(p.edit || {})
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function submit(payload: Edit | null) {
    wait(true)
    try {
      await edit(d.id, [{ n: p.n, edit: payload }])
      notice(payload ? '已重新归类，原稿保持不变' : '已恢复课程判断')
      close()
    } catch (e) {
      fail(errorText(e))
      wait(false)
    }
  }
  const bind = (key: keyof Edit) => ({
    value: value[key] || '',
    onChange: (e: { target: { value: string } }) => set({ ...value, [key]: e.target.value }),
  })
  const pick = (key: keyof Edit, label: string, options: Record<string, string>, placeholder: string) => (
    <label>
      {label}
      <select {...bind(key)}>
        <option value="">{placeholder}</option>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <Modal
      title="校正此页"
      subtitle={refName(d) + ' · P' + p.n}
      close={() => {
        if (!busy) close()
      }}
    >
      <form
        className="modal-content atlas-form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(value)
        }}
      >
        <div className="atlas-fields">
          {pick('role', '本页作用', data.roles, '自动 · ' + data.roles[p.originalRole])}
          {pick('priority', '学习顺序', data.priorities, '自动排序')}
          {pick(
            'join',
            '片段边界',
            p.n === 1 ? { start: '从这页开始' } : { start: '从这页开始', previous: '与上一页接续' },
            '跟随上下文',
          )}
          {pick('state', '核读状态', { checked: '已确认', pending: '放入待核' }, '按线索判断')}
        </div>
        <label>
          小标题
          <input {...bind('title')} placeholder={p.label} />
        </label>
        <label>
          我的讲解
          <textarea rows={3} {...bind('note')} placeholder="例如：箭头方向表示依赖，不是执行顺序。" />
        </label>
        <details open={!!p.edit?.question}>
          <summary>补一道自测</summary>
          <label>
            问题
            <textarea rows={2} {...bind('question')} />
          </label>
          <label>
            参考答案
            <textarea rows={2} {...bind('answer')} />
          </label>
        </details>
        <p className="subtle">只改这门课的个人视图。作业、实验的勾选请在原课件下方更改。</p>
        {error && (
          <p className="form-error" role="alert">
            {error}{' '}
            {error.includes('刷新') && (
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  retry()
                  close()
                }}
              >
                重新读取
              </button>
            )}
          </p>
        )}
        <div className="form-actions">
          {p.edit && (
            <button type="button" className="link-quiet" onClick={() => void submit(null)} disabled={busy}>
              撤销本页校正
            </button>
          )}
          <button className="outline-btn" type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button className="primary-btn" disabled={busy || !Object.values(value).some((s) => s?.trim())}>
            {busy ? <Spinner /> : <Check size={16} />}
            保存校正
          </button>
        </div>
      </form>
    </Modal>
  )
}

type Proposal = { n: number; role: string; title: string; note: string; question: string; answer: string }
type Suggestion = { stamp: string; items: Proposal[]; mode: 'cache' | 'model'; usage: Usage }

function localModel(url: string) {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)
  } catch {
    return false
  }
}
export function Inspect({ data, d, p, close }: DialogProps) {
  const { config, open, usage, course, notice } = useRoom()
  const { edit, refresh } = useAtlas()
  const batch = p.batch ? data.plan[p.batch - 1] : undefined
  const [mode, change] = useState<'overview' | 'detail'>('overview')
  const [first, move] = useState(Math.max(0, Math.min(p.n - 3, d.count - 6)))
  const [numbers, set] = useState<number[]>(isEligible(p) ? [p.n] : [])
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [response, show] = useState<Suggestion>()
  const [commit, approve] = useState<number[]>([])
  const enabled =
    config.enabled && (config.provider || 'api') === 'api' && !!config.name && localModel(config.url)
  const selected = numbers.slice().sort((a, b) => a - b)
  const count = mode === 'detail' ? 1 : 6
  const toggle = (list: number[], n: number) =>
    list.includes(n) ? list.filter((x) => x !== n) : [...list, n]
  const preview = d.pages.slice(first, first + 6)
  const useSelection = () => {
    if (!batch) return
    move(Math.max(0, Math.min(batch.pages[0] - 1, d.count - 6)))
    change(batch.mode)
    set(batch.pages)
    fail('')
  }
  const prompt = async () => {
    wait(true)
    fail('')
    try {
      show(
        await api<Suggestion>(apiRoot(course.id) + '/inspect', {
          model: config,
          confirm: true,
          stamp: data.stamp,
          deck: d.id,
          pages: selected,
          mode,
        }),
      )
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
      void refresh().catch(() => {})
    }
  }
  const save = async () => {
    if (!response || data.stamp !== response.stamp) {
      fail('课程已变更，请重新核对。')
      return
    }
    wait(true)
    try {
      const changes = response.items
        .filter((row) => commit.includes(row.n))
        .map(({ n, ...item }) => ({ n, edit: { ...d.pages[n - 1].edit, ...item, state: 'checked' } }))
      await edit(d.id, changes)
      notice('已采用 ' + changes.length + ' 页校正')
      close()
    } catch (e) {
      fail(errorText(e))
      wait(false)
    }
  }
  return (
    <Modal
      className="atlas-inspect"
      title="本机核图"
      subtitle={refName(d) + ' · 只发送勾选的图片和页码'}
      close={() => {
        if (!busy) close()
      }}
    >
      <div className="modal-content">
        {p.action && !response && (
          <div className="inspect-advice">
            <p>
              {data.actions[p.action]}。
              {batch && (
                <>
                  建议 {p.batch}：{batch.pages.map((n) => 'P' + n).join('、')} ·{' '}
                  {batch.mode === 'detail' ? '单页原图' : '小图合看'}。
                </>
              )}
            </p>
            {enabled && batch && (
              <button type="button" className="link-btn" disabled={busy} onClick={useSelection}>
                按建议选页
              </button>
            )}
          </div>
        )}
        {!enabled ? (
          <div className="atlas-disabled">
            <MonitorCog size={30} />
            <h3>{config.enabled ? '核图仅支持本机模型' : '尚未启用本机视觉模型'}</h3>
            <p>
              在学习设置中填写本机兼容接口和支持图片的模型名，启用本次会话。导入、读图、分步和手动校正无需模型。
            </p>
            <button
              className="primary-btn"
              onClick={() => {
                close()
                open('settings')
              }}
            >
              学习设置 <ArrowRight size={16} />
            </button>
          </div>
        ) : response ? (
          <>
            <p className="subtle">
              {response.mode === 'cache' ? '已复用同一请求的缓存' : '本机模型建议'} · 返回{' '}
              {response.items.length} / {numbers.length}{' '}
              页。勾选前请核对图片和公式，未勾选的结果不会写入课程。
            </p>
            {response.items.map((row) => (
              <label className="atlas-proposal" key={row.n}>
                <PageImage src={imgUrl(d.id, row.n, true)} alt={'原页 P' + row.n} />
                <span>
                  <b>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={commit.includes(row.n)}
                      onChange={() => approve(toggle(commit, row.n))}
                    />
                    P{row.n} · {data.roles[row.role]} · <Inline text={row.title} />
                  </b>
                  <span>
                    <Prose text={row.note} terms={false} />
                  </span>
                  {row.question && (
                    <span>
                      自测：
                      <Prose text={row.question} terms={false} />
                      <br />
                      参考答案：
                      <Prose text={row.answer} terms={false} />
                    </span>
                  )}
                  {d.pages[row.n - 1].edit && <em>采用后将替换本页已有的讲解、小标题、角色和自测。</em>}
                </span>
              </label>
            ))}
            <div className="form-actions">
              <button
                className="link-quiet"
                disabled={busy}
                onClick={() => {
                  show(undefined)
                  approve([])
                  fail('')
                }}
              >
                返回选页
              </button>
              <button className="primary-btn" disabled={busy || !commit.length} onClick={() => void save()}>
                {busy && <Spinner />}采用并标为已确认 · {commit.length} 页
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="spread">
              <div className="segmented">
                {(['overview', 'detail'] as const).map((m) => (
                  <button
                    key={m}
                    disabled={busy}
                    aria-pressed={mode === m}
                    onClick={() => {
                      change(m)
                      if (m === 'detail') set(numbers.slice(0, 1))
                    }}
                  >
                    {m === 'detail' ? '单页原图' : '小图合看'}
                  </button>
                ))}
              </div>
              <div className="row">
                <button
                  className="icon-btn"
                  disabled={first === 0 || busy}
                  aria-label="上一批图片"
                  onClick={() => move(Math.max(0, first - 6))}
                >
                  <ChevronLeft size={17} />
                </button>
                <small>
                  {first + 1}–{first + preview.length} / {d.count}
                </small>
                <button
                  className="icon-btn"
                  disabled={first + 6 >= d.count || busy}
                  aria-label="下一批图片"
                  onClick={() => move(first + 6)}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            </div>
            <div className="atlas-choices">
              {preview.map((row) => {
                const allowed = isEligible(row)
                return (
                  <button
                    key={row.n}
                    aria-pressed={numbers.includes(row.n)}
                    onClick={() => set(count === 1 ? [row.n] : toggle(numbers, row.n))}
                    disabled={
                      !allowed || busy || (count > 1 && numbers.length >= count && !numbers.includes(row.n))
                    }
                  >
                    <PageImage src={imgUrl(d.id, row.n, true)} alt="" />
                    <span>
                      {numbers.includes(row.n) && <Check size={14} />}P{row.n}
                      {!allowed ? ' · 受保护' : row.issues.length ? ' · 待核' : ''}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="spread">
              <b>
                已选 {numbers.length} / {count} 页
              </b>
              <button className="link-quiet" disabled={busy || !numbers.length} onClick={() => set([])}>
                全部取消
              </button>
            </div>
            <div className="inspect-thumbs">
              {selected.map((n) => (
                <button key={n} disabled={busy} onClick={() => set(toggle(numbers, n))}>
                  P{n} ×
                </button>
              ))}
            </div>
            <p className="subtle">
              {mode === 'detail'
                ? '看公式、小字时用原图。'
                : '把前后相连的几页一起看；缩略图可能看不清上下标。'}
              联系方式、封面、教务和任务页不可选。请先确认图片不含私人信息。
            </p>
            <div className="inspect-cost">
              <ShieldCheck size={17} />
              <span>
                <ModelSwitch localOnly disabled={busy} /> · {new URL(config.url).host}
                <br />
                至多调用 1 次 · 今日已用 {usage.calls}
                {config.budget === null ? '' : ' / ' + config.budget} 次 · 相同请求优先复用
              </span>
            </div>
            <div className="form-actions">
              {busy ? (
                <Spinner>正在向本机模型核对…</Spinner>
              ) : (
                <button className="primary-btn" disabled={!numbers.length} onClick={() => void prompt()}>
                  <ScanLine size={16} />
                  确认发送 {numbers.length} 张{mode === 'detail' ? '原图' : '小图'}
                </button>
              )}
            </div>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}

export function Routes({ goals, close }: { goals: Assessment[]; close: Close }) {
  const { navigate, book, go } = useRoom()
  const { data } = useAtlas()
  return (
    <Modal className="atlas-goals" title="题型路线" subtitle="从题型说明回到讲解这一题的原页。" close={close}>
      <ol>
        {goals.map((item, i) => (
          <li key={i}>
            <div className="spread">
              <h3>
                <span>{String(i + 1).padStart(2, '0')}</span>
                <Inline text={item.title} />
              </h3>
              <button
                className="link-quiet"
                onClick={() => {
                  close()
                  go({ deck: item.deck, n: item.n, mode: 'page' })
                }}
              >
                <Eye size={14} />
                题型 P{item.n}
              </button>
            </div>
            <p>{item.goal}</p>
            <div className="atlas-tags">
              {item.targets.map(({ deck, n }) => {
                const d = data?.decks.find((d) => d.id === deck)
                const title = book.decks.find((d) => d.id === deck)?.title
                return (
                  <button
                    key={deck + ':' + n}
                    title={d?.pages[n - 1]?.label || title}
                    onClick={() => {
                      close()
                      navigate('map', pathTo(deck, n))
                    }}
                  >
                    <Target size={14} />
                    {d?.code ? '第 ' + Number(d.code) + ' 章' : title} · P{n}
                  </button>
                )
              })}
              {!!item.missing && <small>有 {item.missing} 处来源尚未导入</small>}
            </div>
          </li>
        ))}
      </ol>
    </Modal>
  )
}

type Connection = { mcpServers: Record<string, { command: string; args: string[] }>; url: string }

export function Connect({ close }: { close: Close }) {
  const { course, open } = useRoom()
  const [info, set] = useState<Connection>()
  const [error, fail] = useState('')
  useEffect(() => {
    api<Connection>(apiRoot(course.id) + '/connect')
      .then(set)
      .catch((e) => fail(errorText(e)))
  }, [course.id])
  return (
    <Modal
      className="atlas-connect"
      title="本地接入"
      subtitle={course.name + ' · 只读查询无需模型密钥'}
      close={close}
    >
      <div className="modal-content">
        <p>
          让本机助手先用 study_route
          查目录，再按需读取原页、术语和推演步骤。保持学习平台运行，把下面的配置合并到支持 stdio
          的客户端，保留已有服务。
        </p>
        {info ? (
          <>
            <button
              className="link-btn"
              onClick={() => {
                close()
                open('studio')
              }}
            >
              需要制作 .lens？打开精讲工坊 → Agent 编排 <ArrowRight size={14} />
            </button>
            <CopyBlock
              title="MCP · 本课程（只读）"
              text={JSON.stringify({ mcpServers: info.mcpServers }, null, 2)}
            />
            <CopyBlock title="HTTP · GET" text={info.url + '?view=overview'} />
            <p className="subtle">
              查导读用 view=path，先学词表用 view=term&amp;mode=first。搜索用 search 加 q； 原页和演示用 page
              或 steps 加 deck、n。还可查 goals 和 review。
            </p>
            <a className="link-btn" href={info.url + '?view=overview'} target="_blank" rel="noreferrer">
              查看课程 JSON <ArrowRight size={15} />
            </a>
          </>
        ) : error ? (
          <p role="alert" className="form-error">
            {error}
          </p>
        ) : (
          <Spinner>正在读取配置…</Spinner>
        )}
        <div className="connect-info">
          <ShieldCheck size={18} />
          <p>
            只读工具不提供个人笔记、校正或进度。助手能读取查询结果；若它连接云端，请先检查其数据发送设置。
          </p>
        </div>
        <button
          className="outline-btn"
          onClick={() => {
            close()
            open('settings')
          }}
        >
          <MonitorCog size={16} />
          配置问答与核图模型
        </button>
      </div>
    </Modal>
  )
}
