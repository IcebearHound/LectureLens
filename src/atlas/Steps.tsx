import { DefinitionText } from '../DefinitionText'
import { termTitle } from '../termTokens'
import { Inline } from '../Prose'
import { PageImage } from '../lens/Media'
import { reader, preload } from '../lens/portable'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Search,
  Layers3,
  RotateCcw,
  AlertCircle,
  Link2,
  Focus,
  Projector,
  LoaderCircle,
  MessageCircleQuestion,
  ZoomIn,
  ZoomOut,
  X,
} from 'lucide-react'
import { Marked, Modal, Spinner } from '../common'
import { SourceExercise } from '../practice/Paths'
import { SlideHits } from './SlideHits'
import { StepQuestion } from './StepQuestion'
import { Algorithm } from './Algorithm'
import { api, imgUrl, norm, errorText, useRoom, routeHash } from '../model'
import {
  apiRoot,
  frameSrc,
  pathTo,
  useAtlas,
  type AtlasDeck,
  type AtlasPage,
  type EventStep,
  type Timeline,
} from './model'

const labels = { in: '出现', out: '退出', move: '移动', accent: '强调' }

function readable(text: string) {
  const rows = text.split('\n')
  return rows.length > 1 && rows[0].trim() && new Set(rows).size === 1
    ? rows[0] + '（共 ' + rows.length + ' 处）'
    : text
}

function summary(changes: EventStep[]) {
  const main = changes.find((c) => c.action !== 'out' && c.text) || changes.find((c) => c.text) || changes[0]
  return main.text ? readable(main.text).replace(/\s+/g, ' ') : '图形' + labels[main.action]
}

export function StepButton({ d, p: source }: { d: AtlasDeck; p: AtlasPage }) {
  const [visible, show] = useState(false)
  const { route, navigate } = useRoom()
  const p = source.examplePage ? d.pages[source.examplePage - 1] : source
  if (!p.metrics.steps) return null
  const deep =
    route.stage === 'map' && route.term?.startsWith(pathTo(d.id, p.n) + '/')
      ? Number(route.term.split('/')[2])
      : 0
  const fromLink = deep ? Number(route.term?.split('/')[3]) : 0
  const method = source.examplePage ? source.n : p.methodPages?.includes(fromLink) ? fromLink : 0
  return (
    <>
      <button
        className="atlas-step-btn"
        onClick={() => show(true)}
        title={source.examplePage ? '把本页算法放在同一节的演示旁，逐步对照' : '按原 PPT 的分步变化阅读'}
      >
        <Layers3 size={16} />
        {source.examplePage ? '对照例题 · P' + p.n : '分步读图 · ' + p.metrics.steps}
      </button>
      {(visible || deep > 0) && (
        <StepReader
          d={d}
          p={p}
          initialRule={method}
          start={deep}
          key={d.id + ':' + p.n + ':' + deep + ':' + method}
          close={() => {
            show(false)
            if (deep) navigate('map', pathTo(d.id, p.n))
          }}
        />
      )}
    </>
  )
}

function StepReader({
  d,
  p,
  initialRule,
  start,
  close,
}: {
  d: AtlasDeck
  p: AtlasPage
  initialRule: number
  start: number
  close: () => void
}) {
  const { course, state, save, book, terms, navigate } = useRoom()
  const page = book.decks.find((x) => x.id === d.id)!.pages[p.n - 1]
  const { data, retry } = useAtlas()
  const key = 'step:' + d.id + ':' + p.n
  const [value, set] = useState<Timeline>()
  const [error, fail] = useState('')
  const [index, choose] = useState(() =>
    Math.min(p.metrics.steps - 1, Math.max(0, start ? start - 1 : Number(state[key]) || 0)),
  )
  const [original, view] = useState(false)
  const [boxes, highlight] = useState(true)
  const [seen, loaded] = useState('')
  const [failed, broken] = useState('')
  const [asking, ask] = useState(false)
  const [zoom, enlarge] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const [word, lookup] = useState('')
  const [keyOnly, only] = useState(false)
  const [msg, say] = useState('')
  const [busy, wait] = useState(false)
  const [copied, mark] = useState(false)
  const [query, search] = useState('')
  const [rule, compare] = useState(initialRule)
  const method = d.pages[rule - 1]
  const scroll = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const frames = value?.frames || []
  const changes = frames[index] || []
  const trace = p.arrowSteps?.[index + 1]
  const move = p.itemTrace?.moves.find((m) => m.step === index + 1)
  const cues = value?.cues || []
  const cue = cues.find((item) => item.step <= index + 1 && item.end >= index + 1)
  const term = terms.get(word)
  const repeat =
    index > 0 &&
    changes.length > 0 &&
    changes.every(
      (c) =>
        c.action === 'in' &&
        frames[index - 1].some(
          (prev) => prev.action === 'in' && prev.shape === c.shape && prev.text === c.text,
        ),
    )
  const version = value?.images
  const active = version && !original
  const url = active ? frameSrc(course.id, d.id, p.n, index + 1, version) : imgUrl(d.id, p.n)
  const ready = seen === url && failed !== url
  const build = async () => {
    wait(true)
    say('')
    try {
      const response = await api<{ images: number }>(apiRoot(course.id) + '/build', {
        deck: d.id,
        n: p.n,
        confirm: true,
        stamp: data?.stamp,
      })
      set((current) => (current ? { ...current, images: response.images } : current))
      retry()
    } catch (e) {
      say(errorText(e))
    } finally {
      wait(false)
    }
  }
  const copy = async () => {
    const link =
      location.origin +
      location.pathname +
      location.search +
      routeHash({
        cid: course.id,
        stage: 'map',
        term: pathTo(d.id, p.n) + '/' + (index + 1) + (method ? '/' + rule : ''),
      })
    try {
      await navigator.clipboard.writeText(link)
      mark(true)
    } catch {
      say(link)
    }
  }
  const leave = () => {
    if (value && index !== Number(state[key] || 0)) save({ [key]: index || null })
    close()
  }
  useEffect(() => {
    let stale = false
    api<Timeline>(apiRoot(course.id) + '/steps/' + d.id + '/' + p.n)
      .then((v) => {
        if (!stale) set(v)
      })
      .catch((e) => {
        if (!stale) fail(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [course.id, d.id, p.n])
  useEffect(() => {
    mark(false)
    lookup('')
    if (!version || original || !frames[index + 1]) return
    return preload(frameSrc(course.id, d.id, p.n, index + 2, version))
  }, [index, version, original, course.id, d.id, p.n, value, rule])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      const target = e.target
      if (!(target instanceof HTMLElement)) return
      // Removing a term chip or disabling the last arrow can return focus to
      // body. Never consume keys belonging to a nested dialog or worksheet.
      const own = canvas.current?.closest('dialog')
      if (
        !own ||
        (target.closest('dialog') !== own &&
          (target !== document.body || document.querySelectorAll('dialog[open]').length !== 1))
      )
        return
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.altKey ||
        asking ||
        target.closest('input,textarea,select,[contenteditable]')
      )
        return
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      choose((i) =>
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? frames.length - 1
            : Math.max(0, Math.min(frames.length - 1, i + (e.key === 'ArrowLeft' ? -1 : 1))),
      )
    }
    if (frames.length) addEventListener('keydown', keys)
    return () => removeEventListener('keydown', keys)
  }, [frames.length, asking])
  useEffect(() => {
    const parent = list.current
    const selected = parent?.querySelector<HTMLElement>('[aria-current=true]')
    if (parent && selected) {
      const resize = new ResizeObserver(() => {
        if (
          selected.offsetTop < parent.scrollTop ||
          selected.offsetTop + selected.offsetHeight > parent.scrollTop + parent.clientHeight
        )
          parent.scrollTop = selected.offsetTop - parent.clientHeight * 0.32
      })
      resize.observe(parent)
      return () => resize.disconnect()
    }
  }, [index, value, query, keyOnly, rule])
  useEffect(() => {
    const target = canvas.current
    if (!target || !zoom || !ready) return
    const mark = target.querySelector<HTMLElement>('.staged-image i')
    if (!mark) return
    const x = mark.offsetLeft + Math.min(mark.offsetWidth, target.clientWidth - 36) / 2
    const y = mark.offsetTop + Math.min(mark.offsetHeight, target.clientHeight - 36) / 2
    target.scrollTo(x - target.clientWidth / 2, y - target.clientHeight / 2)
  }, [zoom, ready, index, boxes])
  useEffect(() => {
    scroll.current?.scrollTo(0, 0)
  }, [index, word])
  const filtered = (
    keyOnly
      ? cues.map((c) => ({ i: c.step - 1, title: c.title, text: c.note, active: c === cue }))
      : frames.map((row, i) => ({
          i,
          title: p.arrowSteps?.[i + 1] || summary(row),
          text: row.map((c) => c.text).join(' '),
          active: index === i,
        }))
  ).filter(
    ({ title, text, i }) =>
      !query.trim() || String(i + 1) === query.trim() || norm(title + text).includes(norm(query)),
  )
  return (
    <Modal
      className={'staged-modal' + (method ? ' paired-modal' : '')}
      title={method ? '例题与算法' : '分步读图'}
      subtitle={d.title + ' · 原稿 P' + p.n + ' · PPTX 演示顺序'}
      actions={
        !!value && (
          <button
            className="step-zoom icon-btn"
            aria-label={zoom ? '适合窗口' : '放大分步画面'}
            title={zoom ? '适合窗口' : '放大后可拖动画面'}
            aria-pressed={zoom}
            onClick={() => enlarge(!zoom)}
          >
            {zoom ? <ZoomOut size={19} /> : <ZoomIn size={19} />}
          </button>
        )
      }
      close={leave}
    >
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : !value ? (
        <div className="modal-content">
          <Spinner>读取本页演示步骤…</Spinner>
        </div>
      ) : (
        <div className={'staged-grid' + (method ? ' paired-grid' : '')}>
          <section className="staged-body">
            <div
              ref={canvas}
              className={'staged-canvas' + (ready && zoom ? ' zoomed' : '')}
              aria-busy={!ready && failed !== url}
              onPointerDown={(e) => {
                if (
                  zoom &&
                  e.button === 0 &&
                  e.pointerType === 'mouse' &&
                  !(e.target as HTMLElement).closest('button')
                )
                  e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                if (zoom && e.pointerType === 'mouse' && e.currentTarget.hasPointerCapture(e.pointerId))
                  e.currentTarget.scrollBy(-e.movementX, -e.movementY)
              }}
            >
              {!ready &&
                (failed === url ? (
                  <div role="alert" className="form-error">
                    画面读取失败，仍可查看下方文字。
                  </div>
                ) : (
                  <Spinner>加载画面…</Spinner>
                ))}
              <div className="staged-image" style={{ visibility: ready ? 'visible' : 'hidden' }}>
                <PageImage
                  key={url}
                  src={url}
                  onLoad={() => {
                    loaded(url)
                    broken('')
                  }}
                  alt={'原稿第 ' + p.n + ' 页' + (active ? ' · 第 ' + (index + 1) + ' 步' : '')}
                  draggable={false}
                  onError={() => {
                    broken(url)
                    if (active) {
                      view(true)
                      say('未能读取分步画面，已显示原图。')
                    }
                  }}
                />
                {ready && boxes && (
                  <SlideHits
                    page={page}
                    did={d.id}
                    step={active ? index + 1 : 0}
                    current={word}
                    choose={lookup}
                  />
                )}
                {ready &&
                  boxes &&
                  changes.map(
                    ({ box, action }, i) =>
                      box &&
                      action !== 'out' && (
                        <i
                          aria-hidden
                          key={index + '-' + i}
                          style={{
                            left: box[0] / 100 + '%',
                            top: box[1] / 100 + '%',
                            width: (box[2] - box[0]) / 100 + '%',
                            height: (box[3] - box[1]) / 100 + '%',
                          }}
                        />
                      ),
                  )}
              </div>
            </div>
            <div className="staged-tools">
              <button
                className="icon-btn"
                aria-label="回到第一步"
                disabled={index === 0}
                onClick={() => choose(0)}
              >
                <RotateCcw size={16} />
              </button>
              <button
                className="outline-btn"
                disabled={!index}
                aria-label="上一步"
                onClick={() => choose((i) => i - 1)}
              >
                <ArrowLeft size={17} />
              </button>
              <input
                type="range"
                aria-label="演示步骤"
                min={1}
                max={frames.length}
                value={index + 1}
                onChange={(e) => choose(Number(e.target.value) - 1)}
              />
              <b>
                {index + 1} / {frames.length}
              </b>
              <button
                className="primary-btn"
                aria-label="下一步"
                disabled={index >= frames.length - 1}
                onClick={() => choose((i) => i + 1)}
              >
                <ArrowRight size={17} />
              </button>
            </div>
            <div className="staged-changes" ref={scroll} aria-live="polite" tabIndex={-1}>
              {term ? (
                <div className="step-meaning">
                  <DefinitionText label={'术语 · ' + term.name}>
                    <p>
                      <b>
                        <Inline text={termTitle(term)} />
                      </b>
                      　<Marked detectMath text={term.meaning} skip={term.name} choose={lookup} />
                      {term.example && (
                        <>
                          <br />
                          例如：
                          <Marked detectMath text={term.example} skip={term.name} choose={lookup} />
                        </>
                      )}
                    </p>
                  </DefinitionText>
                  <button
                    className="icon-btn"
                    aria-label="返回步骤变化"
                    onClick={() => {
                      lookup('')
                      scroll.current?.focus({ preventScroll: true })
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
              ) : (
                <>
                  {cue && (
                    <div className="step-cue">
                      <span>解读</span>
                      <p>
                        <b>
                          <Inline text={cue.title} />
                        </b>
                        　<Marked text={cue.note} choose={lookup} />
                      </p>
                    </div>
                  )}
                  {move && (
                    <div className="step-cue">
                      <span>移点</span>
                      <p>
                        <b>
                          I{move.start} 沿 {move.symbol} 到 I{move.end}。
                        </b>
                        {move.printed !== move.symbol && ' 本步标为 ' + move.printed + '，与项目不符。'}
                        {move.pairs.map((pair) => pair.join(' 变成 ')).join('；')}。
                        <button
                          className="link-btn"
                          onClick={() => {
                            leave()
                            navigate('map', pathTo(d.id, p.n) + '/lr/' + move.end + '/' + move.start)
                          }}
                        >
                          项目核对 <ArrowRight size={13} />
                        </button>
                      </p>
                    </div>
                  )}
                  {trace && !move && (
                    <div className="step-cue step-arrow">
                      <span>连线</span>
                      <p>{trace}</p>
                    </div>
                  )}
                  {changes.map((c, j) =>
                    trace && !c.text && c.action === 'in' && changes.length === 1 ? null : (
                      <div key={j} className={'event-' + c.action}>
                        <span>{labels[c.action]}</span>
                        <p>
                          <Marked text={readable(c.text) || '图形或无文字对象'} choose={lookup} />
                        </p>
                      </div>
                    ),
                  )}
                </>
              )}
            </div>
            <div className="staged-options">
              {!reader && (
                <button className="link-btn" onClick={() => ask(true)}>
                  <MessageCircleQuestion size={15} />
                  问这一步
                </button>
              )}
              <SourceExercise did={d.id} n={p.n} compact />
              {version ? (
                <button
                  className="link-quiet"
                  onClick={() => {
                    say('')
                    view(!original)
                  }}
                >
                  <Projector size={15} />
                  {original ? '回到分步' : '对照原图'}
                </button>
              ) : reader ? null : (
                <button
                  className="link-btn"
                  onClick={() => void build()}
                  disabled={busy}
                  title="使用本机 Office 在副本上还原每步画面，首次可能需要几分钟。"
                >
                  {busy ? <LoaderCircle size={15} className="spin" /> : <Layers3 size={15} />}
                  {busy ? '本机还原中…' : '还原分步画面'}
                </button>
              )}
              <button className="link-quiet" aria-pressed={boxes} onClick={() => highlight(!boxes)}>
                <Focus size={15} />
                {boxes ? '隐藏标框' : '显示标框'}
              </button>
              {(!reader || reader.persistent) && (
                <button
                  className="link-quiet"
                  onClick={() => void copy()}
                  title={reader ? '复制仅限此浏览器使用的阅读位置' : '复制这一步'}
                >
                  <Link2 size={15} />
                  {copied ? '已复制' : '复制这一步'}
                </button>
              )}
            </div>
            <small className="staged-caption" role="status">
              {msg ||
                (repeat
                  ? '原稿连续触发同一对象，保留此步以对应原演示顺序。'
                  : active
                    ? '按原 PPT 的出现与退出顺序重建静态画面，公式以画面为准。'
                    : busy
                      ? '正在生成本机副本，可先关闭再回来。'
                      : '原始静态图可能有叠字，下方文字按演示顺序拆读。')}
              {value.skipped > 0 && '另有 ' + value.skipped + ' 个无法拆读的效果。'}
            </small>
          </section>
          <aside>
            {p.methodPages?.length && (
              <div className="segmented method-tabs" role="group" aria-label="对照同节算法">
                <button aria-pressed={!rule} onClick={() => compare(0)}>
                  步骤目录
                </button>
                {p.methodPages.map((n) => (
                  <button
                    key={n}
                    aria-pressed={rule === n}
                    title={d.pages[n - 1].label}
                    onClick={() => compare(n)}
                  >
                    算法 P{n}
                  </button>
                ))}
              </div>
            )}
            {method ? (
              <Algorithm
                key={rule}
                deck={d.id}
                method={method}
                cues={value.rules || []}
                boxes={boxes}
                step={index + 1}
                choose={choose}
                lookup={lookup}
              />
            ) : (
              <>
                {cues.length > 0 && (
                  <div className="segmented step-tabs">
                    <button
                      aria-pressed={!keyOnly}
                      onClick={() => {
                        only(false)
                        search('')
                      }}
                    >
                      全部 {frames.length} 步
                    </button>
                    <button
                      aria-pressed={keyOnly}
                      onClick={() => {
                        only(true)
                        search('')
                      }}
                    >
                      关键 {cues.length} 处
                    </button>
                  </div>
                )}
                <label className="atlas-search">
                  <Search size={16} />
                  <input
                    type="search"
                    placeholder={keyOnly ? '查找关键点' : '查文字或输入步号'}
                    aria-label="查找步骤"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                </label>
                <div className="staged-list" ref={list}>
                  {filtered.length ? (
                    filtered.map(({ title, i, active }) => (
                      <button key={i} onClick={() => choose(i)} aria-current={active}>
                        <span>{i + 1}</span>
                        <b>{title}</b>
                      </button>
                    ))
                  ) : (
                    <p className="subtle">
                      <AlertCircle size={15} /> 没有找到对应文字。
                    </p>
                  )}
                </div>
              </>
            )}
          </aside>
          {asking && (
            <StepQuestion
              d={d}
              p={p}
              step={index + 1}
              method={method?.n}
              version={version}
              close={() => ask(false)}
            />
          )}
        </div>
      )}
    </Modal>
  )
}
