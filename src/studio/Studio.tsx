import { Inline } from '../Prose'
import { ServiceDownload, PageImage } from '../lens/Media'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Languages,
  Library,
  Pause,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { AgentPanel } from './Agent'
import { Modal, Spinner } from '../common'
import {
  api,
  errorText,
  imgUrl,
  kindNames,
  lessonPlace,
  useRoom,
  type Deck,
  type ModelConfig,
} from '../model'
import { Connection, validateConnection, modelLabel } from './Connection'
import { defaultOfflineEngine, OfflineModels } from './OfflineModels'
import { TranslationSetup } from '../control/Setup'
import { remember, saveTranslation, translationChoice } from './profiles'
import { Coverage, type PageTarget } from './Coverage'
import { FigureReview } from './FigureReview'
import { ListChecks } from 'lucide-react'
import {
  engineNames,
  live,
  origin,
  ranges,
  span,
  type Depth,
  type Preview,
  type StudioState,
  type TaskPreview,
  type ReviewTarget,
  reviewKinds,
  type Topic,
  type JobInfo,
} from './types'

const priority = (t: ReviewTarget) =>
  ['exam', 'key', 'practice', 'example'].includes(t.kind) || !!t.arrows?.length

function ReviewPreview({ targets }: { targets: ReviewTarget[] }) {
  const main = targets.filter((t) => !['extra', 'basic'].includes(t.kind))
  if (!main.length) return null
  const labels = (['exam', 'key', 'practice', 'example'] as const).flatMap((kind) => {
    const pages = main.filter((t) => t.kind === kind).map((t) => t.page)
    return pages.length ? [reviewKinds[kind] + ' ' + ranges(pages)] : []
  })
  const items = main.filter((t) => t.items.length > 1)
  const diagrams = main.filter((t) => t.arrows?.length)
  return (
    <small>
      {[
        ...new Set(main.flatMap((t) => t.goals || [])),
        ...labels,
        ...diagrams.map((t) => 'P' + t.page + ' 图中 ' + t.arrows!.length + ' 条连线'),
        ...items.map((t) => 'P' + t.page + ' 分讲 ' + t.items.length + ' 项'),
        '逐项自查 ≥ ' + main.reduce((sum, t) => sum + Math.max(1, t.items.length), 0) + ' 题',
      ].join(' · ')}
    </small>
  )
}

const base = (id: string) => 'course/' + id + '/studio'
const statuses = {
  running: '正在处理',
  queued: '等待处理',
  stopped: '已暂停',
  done: '已完成',
  failed: '需处理',
  partial: '部分完成',
}

export function useStudio(cid: string, refreshBook: () => Promise<void>, refresh: () => Promise<void>) {
  const [value, set] = useState<{ id: string; data: StudioState }>()
  const seq = useRef(0)
  const studio = value?.id === cid ? value.data : undefined
  const syncStudio = useCallback(
    async (changed = false) => {
      if (!cid) return
      const n = ++seq.current
      const data = await api<StudioState>(base(cid))
      if (n !== seq.current) return
      set({ id: cid, data })
      if (changed) await Promise.all([refreshBook(), refresh()])
    },
    [cid, refreshBook, refresh],
  )
  useEffect(() => {
    void syncStudio().catch(() => {})
    return () => {
      seq.current++
    }
  }, [syncStudio])
  const running = live(studio?.jobs[0])
  useEffect(() => {
    if (!running) return
    let stopped = false
    let handle: number
    const tick = async () => {
      const n = ++seq.current
      try {
        const data = await api<StudioState>(base(cid) + '?poll')
        if (stopped || n !== seq.current) return
        set({ id: cid, data })
        if (!live(data.jobs[0])) await Promise.all([refreshBook(), refresh()])
      } catch {
        /* the next status poll also handles a restarted service */
      } finally {
        if (!stopped) handle = window.setTimeout(tick, 1800)
      }
    }
    handle = window.setTimeout(tick, 1000)
    return () => {
      stopped = true
      clearTimeout(handle)
    }
  }, [cid, running, refreshBook, refresh])
  return { studio, syncStudio }
}

export function JobLine({ job, stop }: { job: JobInfo; stop: () => void }) {
  const busy = live(job)
  return (
    <div className={'work-progress ' + job.status} aria-live="polite">
      <div className="spread">
        <b>
          {busy ? (
            <RefreshCw size={15} className="spin" />
          ) : job.status === 'done' ? (
            <CheckCircle2 size={16} />
          ) : (
            <CircleAlert size={16} />
          )}
          {job.what === 'lessons' ? '精讲' : '翻译'} · {statuses[job.status]}
        </b>
        {busy ? (
          <button type="button" className="link-quiet" onClick={stop}>
            <Pause size={14} />
            本组后暂停
          </button>
        ) : (
          <span>{job.engineLabel || engineNames[job.provider]}</span>
        )}
      </div>
      {busy && job.total > 0 && <progress value={job.current} max={job.total} />}
      <p>
        {job.status !== 'done' && job.message + ' · '}已保存 {job.finished}{' '}
        {job.what === 'lessons' ? '节' : '页'}
        {job.total > 0 ? ' · ' + job.current + ' / ' + job.total + ' 组' : ''}
        {job.hits ? ' · 命中缓存 ' + job.hits + ' 组' : ''}
      </p>
      {!!job.errors.length && (
        <details>
          <summary>有 {job.errors.length} 组未通过核对</summary>
          {job.errors.map((e) => (
            <p key={e.index}>
              第 {e.index} 组 · {e.title}：{e.message}
            </p>
          ))}
        </details>
      )}
    </div>
  )
}

type Props = {
  agent?: boolean
  initialDraft?: string
  initial: Topic
  studio?: StudioState
  sync: (changed?: boolean) => Promise<void>
  apply: (v: ModelConfig) => void
  close: () => void
  batches: { id: string; ids: string[]; name: string }[]
  changeCourse: (id: string) => void
  clearBatch: () => void
}

export function StudioDialog({
  agent,
  initialDraft,
  initial,
  studio,
  sync,
  apply,
  close,
  batches,
  changeCourse,
  clearBatch,
}: Props) {
  const { book, course, config, deck, go, notice, usage } = useRoom()
  const [topic, setTopic] = useState<Topic>(initial)
  const [depth, setDepth] = useState<Depth>('balanced')
  const [tab, setTab] = useState<'setup' | 'history' | 'review' | 'agent'>(
    agent || initialDraft ? 'agent' : live(studio?.jobs[0]) ? 'history' : 'setup',
  )
  const history = tab === 'history'
  const [target, aim] = useState<PageTarget>()
  const [translation] = useState(translationChoice)
  const [local, offline] = useState(translation?.local ?? true)
  const [askTranslation, promptTranslation] = useState(!translation)
  const [offlineEngine, selectEngine] = useState(defaultOfflineEngine)
  const [localReady, localAvailability] = useState(false)
  const [repair, setRepair] = useState(false)
  const [images, setImages] = useState(true)
  const [figureChoices, setFigureChoices] = useState<Record<string, Record<number, boolean>>>({})
  const [figureTask, showFigures] = useState<TaskPreview>()
  const [glossary, setGlossary] = useState('')
  const [lessonModel, setLessonModel] = useState(config)
  const [translatedBy, translateWith] = useState(translation?.model || config)
  const model = topic === 'translate' ? translatedBy : lessonModel
  const setModel = topic === 'translate' ? translateWith : setLessonModel
  const [plan, setPlan] = useState<Preview>()
  const [busy, wait] = useState('')
  const [error, report] = useState('')
  const [preview, show] = useState<{
    messages: { content: string }[]
    images: number[]
    resized: number[]
    did: string
  }>()
  const bucket = batches.find((x) => x.id === course.id)
  const [docs, choose] = useState<string[]>(bucket?.ids || [deck.id])
  const [selected, select] = useState<string[]>([])
  const [paused, pause] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const translate = topic === 'translate'
  const attachImages = !translate && images && model.provider !== 'mcp'
  const ai = !translate || !local
  const candidates = book.decks.filter(
    (d) =>
      !d.sourceCode &&
      (translate ? local || d.kind === 'lecture' || d.kind === 'textbook' : d.kind === 'lecture'),
  )
  const pick = candidates.filter((d) => docs.includes(d.id))
  const alreadyTaught = (task: TaskPreview) => {
    if (task.taught != null) return task.taught
    const lessons = pick.find((d) => d.id === task.deck)?.lessons
    return (
      !!lessons?.length &&
      task.pages.every((n) => lessons.some((unit) => unit.steps.some((s) => s.page === n)))
    )
  }
  const fresh = (task: TaskPreview) => task.eligible && !task.saved && !alreadyTaught(task)
  // A previous writer may have quoted a worked example without covering
  // its siblings. Offer those sections for an explicit, never automatic redo.
  const needsChecks = (task: TaskPreview) => {
    if (!task.eligible || task.saved || !alreadyTaught(task)) return false
    const units = pick.find((d) => d.id === task.deck)?.lessons || []
    return task.reviewTargets?.some(
      (t) =>
        priority(t) &&
        !units.some((unit) => {
          const steps = unit.checks?.filter((c) => unit.steps[c.step - 1]?.page === t.page).map((c) => c.step)
          return new Set(steps).size >= Math.max(1, t.items.length)
        }),
    )
  }
  const list = plan?.what === 'lessons' ? plan.tasks.filter((p) => selected.includes(p.key)) : []
  const used = studio?.usage.calls ?? usage.calls
  const available = model.budget == null ? Infinity : Math.max(0, model.budget - used)
  const calls =
    plan?.what === 'lessons' ? list.filter((p) => !p.saved).length : Math.min(plan?.calls || 0, available)
  const partial = plan?.what === 'translate' && ai && calls < plan.calls
  const focused =
    plan?.what === 'lessons' && target
      ? plan.tasks.find((t) => t.deck === target.deck && t.pages.includes(target.n))
      : undefined
  const latest = studio?.jobs[0]
  const running = live(latest)
  const total = book.decks.reduce((n, d) => n + (d.lessons?.length || 0), 0)
  const docsWithTranslation = book.decks.filter((d) => d.translation)
  const endpoint = base(course.id)
  const reset = () => {
    show(undefined)
    showFigures(undefined)
    report('')
    setPlan(undefined)
    select([])
    box.current?.scrollTo(0, 0)
  }
  const chooseTopic = (what: Topic) => {
    setTab('setup')
    setTopic(what)
    reset()
    aim(undefined)
    if (
      !book.decks.some(
        (d) => docs.includes(d.id) && (what === 'translate' || d.kind === 'lecture') && !d.sourceCode,
      )
    )
      choose([])
  }
  const commit = (v: ModelConfig) => {
    if (translate) remember(v)
    else apply(v)
    notice('已连接 Codex，尚未发送课件')
  }
  const request = async (name: string, fn: () => Promise<void>) => {
    if (busy) return
    wait(name)
    report('')
    try {
      await fn()
    } catch (e) {
      report(errorText(e))
    } finally {
      wait('')
    }
  }
  useEffect(() => {
    void sync().catch((e) => report(errorText(e)))
  }, [sync])
  const preflight = (edits = figureChoices, keepSelection = false) =>
    request('preview', async () => {
      if (ai) validateConnection(model)
      const p = await api<Preview>(endpoint + '/preview', {
        what: topic,
        depth,
        decks: pick.map((d) => d.id),
        images: attachImages,
        figureChoices: attachImages
          ? Object.fromEntries(pick.filter((d) => edits[d.id]).map((d) => [d.id, edits[d.id]]))
          : undefined,
        glossary,
        target,
        repair: translate && repair,
        model: ai ? { ...model, key: '' } : null,
        offlineEngine: ai ? undefined : offlineEngine,
      })
      setPlan(p)
      setFigureChoices(edits)
      showFigures(undefined)
      if (p.what === 'lessons')
        select(
          p.tasks
            .filter(
              (t) =>
                t.eligible &&
                !t.saved &&
                (keepSelection
                  ? t.pages.every((n) =>
                      list.some(
                        (prev) =>
                          prev.deck === t.deck &&
                          prev.pages.includes(n) &&
                          (!alreadyTaught(t) || alreadyTaught(prev)),
                      ),
                    )
                  : target
                    ? t.deck === target.deck && t.pages.includes(target.n)
                    : fresh(t)),
            )
            .map((t) => t.key),
        )
      if (!keepSelection) box.current?.scrollTo(0, 0)
    })
  const inspect = (key: string, task?: TaskPreview) =>
    request('inspect', async () => {
      const r = await api<{ messages: { content: string }[] }>(endpoint + '/peek', {
        token: plan!.token,
        key,
      })
      show({ ...r, did: task?.deck || '', images: task?.figures || [], resized: task?.resized || [] })
    })
  const start = () =>
    request('start', async () => {
      if (ai) {
        validateConnection(model)
        if (!translate) apply(model)
      }
      await api(endpoint + '/start', {
        token: plan!.token,
        keys: selected,
        model: ai ? model : null,
        offlineEngine: ai ? undefined : offlineEngine,
        limit: partial ? calls : undefined,
      })
      if (translate) saveTranslation(local ? undefined : model)
      reset()
      setTab('history')
      aim(undefined)
      await sync(true)
    })
  const visibility = (id: string, hide: boolean) =>
    request('visibility', async () => {
      await api(endpoint + (hide ? '/hide' : '/restore'), { id })
      await sync(true)
      notice(hide ? '已隐藏，可在成果底部恢复' : '已恢复精讲')
    })
  const stop = () =>
    request('stop', async () => {
      await api(endpoint + '/stop', { id: latest!.id })
      pause(latest!.id)
      await sync()
    })
  const toggle = (seq: string[], key: string) =>
    seq.includes(key) ? seq.filter((k) => k !== key) : [...seq, key]
  const row = (d: Deck) => (
    <label className="file-tick" key={d.id}>
      <input
        type="checkbox"
        checked={docs.includes(d.id)}
        onChange={() => {
          aim(undefined)
          choose(toggle(docs, d.id))
        }}
      />
      <span>
        <strong>{d.title}</strong>
        <small>
          {kindNames[d.kind]} · {d.count} 页{d.english ? ' · 英文为主' : ''}
          {!!d.lessons?.length && ' · ' + d.lessons.length + ' 节精讲'}
          {d.translation ? ' · 已译 ' + d.translation.total + ' 页' : ''}
        </small>
      </span>
    </label>
  )
  const plannedRow = (t: TaskPreview) => (
    <div className={'planned-line' + (t === focused ? ' focused' : '')} key={t.key}>
      <label className="file-tick">
        <input
          type="checkbox"
          disabled={!t.eligible}
          checked={selected.includes(t.key)}
          onChange={() => select(toggle(selected, t.key))}
        />
        <span>
          <strong>
            <Inline text={t.title} />
          </strong>
          <small>
            {ranges(t.pages)} · {t.chars.toLocaleString()} 字符
            {t.figures.length ? ' · 附图 ' + ranges(t.figures) : ' · 仅文字'}
            {t.imageSplit ? ' · 分批续讲' : ''}
            {t.saved
              ? t.saved.hidden
                ? ' · 可恢复'
                : ' · 已保存'
              : alreadyTaught(t)
                ? ' · 已讲过，勾选可重做'
                : ''}
          </small>
          {t.reviewTargets && <ReviewPreview targets={t.reviewTargets} />}
          {!!t.unpictured.length && (
            <small className="warn">
              {t.eligible
                ? '有图未附'
                : model.provider === 'mcp'
                  ? '文字不足，MCP 仅支持文字'
                  : '缺少文字，请先选择附图'}
              ：{ranges(t.unpictured)}
            </small>
          )}
        </span>
      </label>
      <div className="planned-actions">
        {t.figureChoices && (
          <button className="link-quiet" onClick={() => showFigures(t)}>
            {attachImages ? '核对附图' : '查看原图'}
          </button>
        )}
        <button className="link-quiet" onClick={() => inspect(t.key, t)}>
          <Eye size={15} />
          预览
        </button>
      </div>
    </div>
  )
  const canRepair = pick.length > 0 && pick.every((d) => d.count === d.translation?.total)
  const nothing = plan?.what === 'translate' && plan.repair && plan.documents.every((d) => !d.updates)
  const disabled =
    !!busy ||
    running ||
    nothing ||
    (plan
      ? (plan.what === 'lessons' && !list.length) || calls > available || (partial && calls === 0)
      : !pick.length || (!ai && !localReady) || (translate && repair && !canRepair))
  const ready =
    plan?.what === 'translate'
      ? partial
        ? '先译 ' + calls + ' 批'
        : '开始' + (ai ? '翻译' : '离线翻译')
      : '制作 ' + list.length + ' 节'
  if (askTranslation && translate && tab === 'setup')
    return (
      <TranslationSetup
        config={config}
        skip={() => promptTranslation(false)}
        finish={({ engine, model }) => {
          offline(!model)
          if (model) translateWith(model)
          selectEngine(engine)
          promptTranslation(false)
        }}
      />
    )
  return (
    <Modal title="精讲工坊" subtitle={course.name} close={close} className="studio-modal">
      <div className="studio-tabs">
        <button
          disabled={!!busy}
          aria-pressed={tab === 'setup' && !translate}
          onClick={() => chooseTopic('lessons')}
        >
          <Sparkles size={16} />
          制作精讲
        </button>
        <button
          disabled={!!busy}
          aria-pressed={tab === 'setup' && translate}
          onClick={() => chooseTopic('translate')}
        >
          <Languages size={17} />
          全文翻译
        </button>
        <button
          disabled={!!busy}
          aria-pressed={tab === 'review'}
          onClick={() => {
            reset()
            setTab('review')
          }}
        >
          <ListChecks size={17} />
          核查遗漏
        </button>
        <button
          disabled={!!busy}
          aria-pressed={history}
          onClick={() => {
            reset()
            setTab('history')
            void sync(true).catch((e) => report(errorText(e)))
          }}
        >
          <Library size={16} />
          学习成果{running && <i className="studio-pulse" />}
        </button>
        <button
          disabled={!!busy}
          aria-pressed={tab === 'agent'}
          onClick={() => {
            reset()
            setTab('agent')
          }}
        >
          Agent 编排
        </button>
      </div>
      <div className="studio-scroll" ref={box}>
        {batches.length > 0 && (
          <div className="recent-import">
            <span>本次导入</span>
            {batches.map((b) => (
              <button
                key={b.id}
                className="link-btn"
                aria-pressed={b.id === course.id}
                disabled={!!busy}
                onClick={() => {
                  if (b.id !== course.id) changeCourse(b.id)
                  else {
                    reset()
                    setTab('setup')
                    aim(undefined)
                    choose(b.ids)
                  }
                }}
              >
                {b.name} · {b.ids.length}
              </button>
            ))}
            <button className="link-quiet" onClick={clearBatch}>
              收起
            </button>
          </div>
        )}
        {latest && (history || running) && <JobLine job={latest} stop={stop} />}
        {running && latest?.id === paused && (
          <p className="subtle">已请求暂停。正在等待本组返回，不会再发送下一组。</p>
        )}
        {tab === 'agent' ? (
          <AgentPanel sync={sync} initial={initialDraft} />
        ) : tab === 'review' ? (
          <Coverage
            prepare={(t) => {
              chooseTopic('lessons')
              choose([t.deck])
              aim(t)
              setDepth('deep')
            }}
          />
        ) : history ? (
          <>
            <div className="spread studio-row">
              <h3>
                {total} 节精讲 · {docsWithTranslation.length} 份对照译文
              </h3>
              <button className="link-quiet" onClick={() => request('sync', () => sync(true))}>
                <RefreshCw size={14} />
                刷新
              </button>
            </div>
            {!total && !docsWithTranslation.length && !running && (
              <div className="studio-empty">
                <BookOpenCheck size={30} />
                <p>还没有精讲或译文</p>
                <button className="primary-btn" onClick={() => chooseTopic('lessons')}>
                  选课件，制作第一节
                </button>
              </div>
            )}
            {book.decks
              .filter((d) => d.lessons?.length || d.translation)
              .map((d) => (
                <details
                  className="finished-deck"
                  key={d.id}
                  open={d === deck || !!d.lessons?.some((a) => latest?.lessons.includes(a.id))}
                >
                  <summary>
                    <ChevronRight size={16} />
                    <strong>{d.title}</strong>
                    <small>
                      {d.lessons?.length ? d.lessons.length + ' 节' : ''}{' '}
                      {d.translation ? '已译 ' + d.translation.total + ' 页' : ''}
                    </small>
                  </summary>
                  {d.translation && (
                    <div className="finished-line">
                      <button onClick={() => go({ deck: d.id, mode: 'parallel', n: 1 })}>
                        <Languages size={16} /> 阅读中英对照
                      </button>
                      {d.translation.total === d.count && (
                        <ServiceDownload
                          className="link-btn"
                          download={d.title + ' · 中英对照.pdf'}
                          href={'/api/course/' + course.id + '/translations/' + d.id + '/parallel.pdf'}
                        >
                          <Download size={15} />
                          双语 PDF
                        </ServiceDownload>
                      )}
                    </div>
                  )}
                  {d.lessons?.map((a, i) => (
                    <div className="finished-line" key={a.id}>
                      <button onClick={() => go(lessonPlace(d, i + 1))}>
                        <span>
                          <Inline text={a.title} />
                          <small>
                            {origin(a.provider)} · {span(a.start, a.end)} · 引证 {a.cited.length} 页
                          </small>
                        </span>
                      </button>
                      <button
                        className="icon-btn"
                        title="隐藏这节精讲"
                        aria-label="隐藏这节精讲"
                        onClick={() => visibility(a.id, true)}
                      >
                        <EyeOff size={16} />
                      </button>
                    </div>
                  ))}
                </details>
              ))}
            {!!studio?.hidden.length && (
              <details className="finished-deck">
                <summary>已隐藏 · {studio.hidden.length} 节</summary>
                {studio.hidden.map((h) => (
                  <div className="finished-line" key={h.id}>
                    <Inline text={h.title} />
                    <button className="link-btn" onClick={() => visibility(h.id, false)}>
                      恢复
                    </button>
                  </div>
                ))}
              </details>
            )}
            {(studio?.jobs.length || 0) > 1 && (
              <details className="finished-deck">
                <summary>之前的任务</summary>
                {studio?.jobs.slice(1).map((job) => (
                  <JobLine key={job.id} job={job} stop={stop} />
                ))}
              </details>
            )}
          </>
        ) : plan ? (
          <>
            <div className="spread studio-row">
              <h3>{translate ? '核对译文范围' : '选择精讲小节'}</h3>
              <span>{ai ? modelLabel(model) : engineNames[plan.provider]}</span>
            </div>
            {plan.what === 'lessons' ? (
              <>
                <p className="studio-description">
                  共 {plan.tasks.length} 节，已选 {list.length} 节。{!target && '默认跳过已讲过的页。'}
                  {list.some((t) => t.imageSplit) && '附图较多的内容已分批，选中的图都会发送。'}
                </p>
                {target && (
                  <p className="audit-target">
                    核对 P{target.n} ·{' '}
                    {!focused
                      ? '此页被识别为非正文或含敏感标记，已留在本机。'
                      : focused.saved
                        ? '本组已有结果，可在学习成果中查看。'
                        : !focused.eligible
                          ? '本组文字不足，请返回勾选附图后预览。'
                          : '对应 ' + ranges(focused.pages) + '，已优先列出。'}
                  </p>
                )}
                <div className="studio-selection">
                  <button onClick={() => select(plan.tasks.filter(fresh).map((t) => t.key))}>
                    选全部新节
                  </button>
                  <button
                    onClick={() =>
                      select(
                        plan.tasks
                          .filter(fresh)
                          .slice(0, 1)
                          .map((t) => t.key),
                      )
                    }
                  >
                    先试一节
                  </button>
                  {model.budget !== null && (
                    <button
                      onClick={() =>
                        select(
                          plan.tasks
                            .filter(fresh)
                            .slice(0, available)
                            .map((t) => t.key),
                        )
                      }
                    >
                      按今日额度选
                    </button>
                  )}
                  {plan.tasks.some((t) => fresh(t) && t.reviewTargets?.some(priority)) && (
                    <button
                      onClick={() =>
                        select(
                          plan.tasks
                            .filter((t) => fresh(t) && t.reviewTargets?.some(priority))
                            .map((t) => t.key),
                        )
                      }
                    >
                      只选重点新节
                    </button>
                  )}
                  <button onClick={() => select([])}>清空</button>
                </div>
                {pick.map((d) => {
                  const work = plan.tasks
                    .filter((p) => p.deck === d.id)
                    .sort((a, b) => Number(b === focused) - Number(a === focused))
                  const ex = plan.excluded[d.id]
                  const completed = work.filter(alreadyTaught)
                  const taught = completed.reduce((n, t) => n + t.pages.length, 0)
                  const pending = work.filter(fresh)
                  const supplement = completed.filter(needsChecks)
                  const gaps = pending.flatMap((t) => t.pages).sort((a, b) => a - b)
                  const clear = pending.every((t) => selected.includes(t.key))
                  const other = selected.filter((k) => !work.some((t) => t.key === k))
                  const repeatable = work.filter((t) => t.eligible && !t.saved)
                  const fold = taught > 0 && !focused && pending.length > 0
                  const redo = repeatable.length > pending.length && (
                    <button
                      className="link-quiet"
                      onClick={() => select([...other, ...repeatable.map((t) => t.key)])}
                    >
                      全选本份（含重做）
                    </button>
                  )
                  return (
                    <div className="planned" key={d.id}>
                      <div className="spread">
                        <strong>{d.title}</strong>
                        {(!clear || other.length < selected.length) && (
                          <button
                            className="link-btn"
                            onClick={() => select(clear ? other : [...other, ...pending.map((t) => t.key)])}
                          >
                            {clear ? '清空本份' : '选本份新节'}
                          </button>
                        )}
                      </div>
                      {taught > 0 && (
                        <p>
                          已讲过 {taught} 页。{gaps.length > 0 && '可补讲 ' + ranges(gaps) + '。'}
                          {!fold && redo}
                        </p>
                      )}
                      {supplement.length > 0 && (
                        <p>
                          有 {supplement.length} 节旧讲的重点或例题缺少配套自查。
                          <button
                            className="link-btn"
                            onClick={() => select([...other, ...supplement.map((t) => t.key)])}
                          >
                            本份只选这些节重做
                          </button>
                        </p>
                      )}
                      {!!(ex?.private.length || ex?.other.length) && (
                        <details>
                          <summary>{ex.private.length + ex.other.length} 页仅留在本机</summary>
                          {!!ex.private.length && <p>含联系方式等敏感标记：{ranges(ex.private)}</p>}
                          {!!ex.other.length && <p>目录、任务或非正文：{ranges(ex.other)}</p>}
                        </details>
                      )}
                      {(fold ? work.filter((t) => !alreadyTaught(t)) : work).map(plannedRow)}
                      {fold && (
                        <details
                          className="planned-past"
                          open={completed.some((t) => selected.includes(t.key))}
                        >
                          <summary>查看或重做已讲过的页</summary>
                          {redo}
                          {completed.map(plannedRow)}
                        </details>
                      )}
                    </div>
                  )
                })}
                <p className="studio-description">
                  共 {list.reduce((s, t) => s + t.pages.length, 0)} 页正文、
                  {list.reduce((s, t) => s + t.figures.length, 0)} 张原图。原图可能含署名，发送前可逐节查看。
                </p>
              </>
            ) : (
              <>
                <p className="studio-description">
                  {plan.repair ? '只重译带翻译警告的英文原句' : '按原页保留图表与算式'}，共 {plan.unique}{' '}
                  条新句段，分 {plan.batches} 批。{ai ? '不附图片。' : '全文留在电脑上，不调用在线模型。'}
                </p>
                {!ai && plan.engineLabel && <p className="subtle">本次引擎：{plan.engineLabel}</p>}
                {nothing && <p className="warn">没有需要重译的句段。扫描识字、缺字和图示仍需对照原稿。</p>}
                {!plan.repair && pick.some((d) => d.translation) && (
                  <p className="warn">重新翻译会逐页替换已有的对照译文。原页不受影响。</p>
                )}
                {plan.documents.map((d) => (
                  <div className="planned" key={d.deck}>
                    <strong>{book.decks.find((x) => x.id === d.deck)?.title}</strong>
                    {plan.repair && (
                      <p>
                        仅更新 {d.updates} 页，保留 {d.retained} 条已有句段。
                      </p>
                    )}
                    <p>
                      {d.pages} 页 · 复用 {d.memory} 条 · 去重 {d.repeat} 条 · 术语或符号直接保留 {d.direct}{' '}
                      条
                    </p>
                    {!!d.unread.length && (
                      <details>
                        <summary>没有可译段落的 {d.unread.length} 页将保留原图</summary>
                        {ranges(d.unread)}
                      </details>
                    )}
                  </div>
                ))}
                {ai && plan.batches > 0 && (
                  <details className="planned">
                    <summary>检查每批要发送的文字</summary>
                    <div className="studio-selection">
                      {Array.from({ length: plan.batches }, (_, i) => (
                        <button key={i} onClick={() => inspect(String(i))}>
                          第 {i + 1} 批
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}
            {partial && (
              <p className="warn">
                今天还可请求 {calls} 次。
                {calls
                  ? '只会发送前 ' + calls + ' 批。下次用相同的连接和术语表重新预览，已译句段会自动复用。'
                  : '请稍后继续，或使用离线翻译。'}
              </p>
            )}
            {calls > available && (
              <p className="form-error">
                预计超过今天剩余的 {available} 次额度。请减少选择，或返回调整每日上限。
              </p>
            )}
          </>
        ) : (
          <>
            <h3>{translate ? '翻译整份资料，按页对照' : '从原页到一节可以学懂的课'}</h3>
            <p className="studio-description">
              {translate
                ? '提取可读英文和本机识字结果，保留原页，可下载中英对照 PDF。'
                : '把相邻知识点串成问题、图解、逐步推导和例题。原稿、导读与学习记录都保留。'}
            </p>
            {target && (
              <p className="audit-target">
                核对 {pick[0]?.title} · P{target.n}，预览时只预选这一组。
                <button className="link-btn" onClick={() => aim(undefined)}>
                  取消定位
                </button>
              </p>
            )}
            <fieldset disabled={!!busy} className="studio-setup">
              <div className="spread studio-row">
                <strong>
                  选择资料{' '}
                  <small>
                    {pick.length} / {candidates.length}
                  </small>
                </strong>
                <div className="studio-selection">
                  {translate && (
                    <button onClick={() => choose(candidates.filter((d) => d.english).map((d) => d.id))}>
                      英文资料
                    </button>
                  )}
                  <button
                    onClick={() => {
                      aim(undefined)
                      choose(candidates.map((d) => d.id))
                    }}
                  >
                    全选
                  </button>
                  <button
                    onClick={() => {
                      aim(undefined)
                      choose([])
                    }}
                  >
                    清空
                  </button>
                </div>
              </div>
              <div className="studio-pick">
                {candidates.map(row)}
                {!candidates.length && (
                  <p className="subtle">本课程暂无适用资料。请先导入课件，或检查资料分类。</p>
                )}
              </div>
              {translate ? (
                <>
                  <div className="spread studio-row">
                    <strong>翻译方式</strong>
                  </div>
                  <div className="depth-options two">
                    <button aria-pressed={local} onClick={() => offline(true)}>
                      <Cpu size={17} />
                      本机离线<small>CPU 翻译 · 模型按需下载</small>
                    </button>
                    <button aria-pressed={!local} onClick={() => offline(false)}>
                      <Sparkles size={17} />
                      LLM 翻译<small>Codex · 模型 API · MCP</small>
                    </button>
                  </div>
                  {local && (
                    <OfflineModels
                      engine={offlineEngine}
                      choose={(id) => {
                        selectEngine(id)
                        localAvailability(false)
                      }}
                      availability={localAvailability}
                    />
                  )}
                  {!local && (
                    <p className="subtle">
                      按句去重后分批翻译。已定位的独立公式直接取原图，行内公式和代码用占位符保护。只发送预览中的文字，不上传
                      PDF。使用在线模型会消耗额度，费用按所选服务计算。
                    </p>
                  )}
                  {(repair || canRepair) && (
                    <>
                      <label className="studio-attach">
                        <input
                          type="checkbox"
                          checked={repair}
                          onChange={(e) => setRepair(e.target.checked)}
                        />
                        只重译有翻译警告的句段，保留其他译文
                      </label>
                      {repair && !canRepair && (
                        <p className="warn">请只勾选已有完整译文的资料，或取消定向重译。</p>
                      )}
                      {repair && canRepair && (
                        <p className="subtle">
                          {local
                            ? '只在本机处理待核原句。换一个引擎或指定译名，可以避免重复使用同一份缓存。'
                            : '只发送被标记的原句。单纯的识字疑点和图表不交给文字模型猜测。'}
                        </p>
                      )}
                    </>
                  )}
                  <details className="custom-dictionary">
                    <summary>指定术语译名（可选）</summary>
                    <textarea
                      rows={3}
                      value={glossary}
                      placeholder="每行一项，如 training set=训练集"
                      onChange={(e) => setGlossary(e.target.value)}
                    />
                  </details>
                </>
              ) : (
                <>
                  <div className="spread studio-row">
                    <strong>精讲密度</strong>
                    <small>随内容量和演示步骤调整</small>
                  </div>
                  <div className="depth-options">
                    {(
                      [
                        ['compact', '串讲', '约 14 页一节'],
                        ['balanced', '标准', '约 8 页一节'],
                        ['deep', '细讲', '约 4 页一节'],
                      ] as const
                    ).map(([id, title, note]) => (
                      <button key={id} aria-pressed={depth === id} onClick={() => setDepth(id)}>
                        {title}
                        {depth === id && <Check size={14} />}
                        <small>{note}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {ai && (
                <>
                  <div className="spread studio-row">
                    <strong>生成连接</strong>
                    <small>今日已用 {used} 次</small>
                  </div>
                  <Connection value={model} change={setModel} onCodex={commit} />
                  {!translate && model.provider !== 'mcp' && (
                    <label className="studio-attach">
                      <input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} />
                      自动附上关键原图（纯文字页不发截图）
                    </label>
                  )}
                </>
              )}
            </fieldset>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <footer className="studio-bottom">
        {tab !== 'setup' ? (
          <>
            <small>
              {running
                ? '关闭后会继续处理，可随时查看进度。'
                : history
                  ? '精讲与翻译保存在本机。'
                  : '本机核对，不调用 AI。'}
            </small>
            <button className="primary-btn" onClick={close}>
              {running ? '后台处理' : '完成'}
            </button>
          </>
        ) : (
          <>
            {plan ? (
              <button className="link-quiet" onClick={reset} disabled={!!busy}>
                <ArrowLeft size={15} />
                修改
              </button>
            ) : null}
            <small>
              {plan
                ? '预计最多 ' + calls + ' 次模型请求' + (ai ? ' · 按所选服务计费' : '')
                : ai
                  ? '预览不会发送资料'
                  : '无需 API 密钥'}
            </small>
            <button
              className="primary-btn"
              disabled={disabled}
              onClick={plan ? start : () => void preflight()}
            >
              {busy ? <Spinner>处理中…</Spinner> : running ? '本课处理中' : plan ? ready : '预览处理范围'}
              {!busy && !running && <ArrowRight size={15} />}
            </button>
          </>
        )}
      </footer>
      {figureTask && (
        <FigureReview
          key={figureTask.key}
          task={figureTask}
          busy={!!busy}
          error={error}
          close={() => {
            if (!busy) {
              showFigures(undefined)
              report('')
            }
          }}
          apply={
            !attachImages
              ? undefined
              : (edits) =>
                  void preflight(
                    {
                      ...figureChoices,
                      [figureTask.deck]: { ...figureChoices[figureTask.deck], ...edits },
                    },
                    true,
                  )
          }
        />
      )}
      {preview && (
        <Modal title="实际请求内容" close={() => show(undefined)} className="studio-peek">
          <div className="modal-content">
            {preview.images.map((n) => (
              <details key={n} open>
                <summary>
                  第 {n} 页原图{preview.resized.includes(n) ? ' · 单张过大，已等比缩小发送副本' : ''}
                </summary>
                <PageImage
                  src={
                    preview.resized.includes(n)
                      ? imgUrl(preview.did, n).replace(/\.png$/, '.lesson.png')
                      : imgUrl(preview.did, n)
                  }
                  alt={'第 ' + n + ' 页'}
                />
              </details>
            ))}
            <details>
              <summary>
                生成规则 <ChevronDown size={14} />
              </summary>
              <pre>{preview.messages[0].content}</pre>
            </details>
            <pre>{JSON.stringify(JSON.parse(preview.messages[1].content), null, 2)}</pre>
          </div>
        </Modal>
      )}
    </Modal>
  )
}
