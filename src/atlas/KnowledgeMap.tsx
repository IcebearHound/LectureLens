import { Inline } from '../Prose'
import { ExtractedText } from '../PdfText'
import { PageImage } from '../lens/Media'
import { SelectableImage } from '../PptSelection'
import { reader } from '../lens/portable'
import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowRight,
  BookA,
  BookOpenCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  FileSearch,
  Flag,
  Focus,
  Fullscreen,
  List,
  ListChecks,
  Map,
  MessageCircleQuestion,
  PencilLine,
  Plug,
  Presentation,
  ScanLine,
  ScanSearch,
  Target,
  Waypoints,
} from 'lucide-react'
import { Blank, Marked, Modal, Spinner } from '../common'
import { TermInfo } from '../Details'
import { SourceExercise } from '../practice/Paths'
import { FormulaShelf } from './Formulas'
import { TablePractice, TableShelf } from './Tables'
import { DiagramButton } from './Diagram'
import { FlowButton } from './Flow'
import { ItemButton } from './ItemReader'
import { type Deck, type Page, type Guide, errorText, imgUrl, useRoom } from '../model'
import {
  useAtlas,
  pathTo,
  supplementId,
  previewStep,
  frameSrc,
  span,
  evidence,
  refName,
  personalNote,
  isCaution,
  type AtlasDeck,
  type Atlas,
  type Segment,
  type AtlasPage,
} from './model'
import { StepButton } from './Steps'
import { PageInsight, Supplement } from './Learning'
import { AtlasIndex, type Jump } from './Index'
import { Connect, Correct, Inspect, Routes } from './Dialogs'

type Selected = { data: Atlas; d: AtlasDeck; p: AtlasPage }
type Panel = 'connect' | 'edit' | 'inspect' | 'goals' | 'index' | 'term' | ''

function band(p: AtlasPage) {
  if (p.issues.length || isCaution(p)) return 'concern'
  if (p.priority === 'meta') return 'meta'
  if (['example', 'step', 'analogy', 'diagram', 'code'].includes(p.role)) return 'example'
  return p.priority === 'key' ? 'key' : 'normal'
}
const legend = {
  key: '重点',
  example: '图例与演示',
  normal: '其他正文',
  meta: '目录与过渡',
  concern: '待核与疑点',
}
function ChapterStrip({ data, d, p, jump, s }: Selected & { jump: Jump; s: Segment }) {
  const [hover, over] = useState(0)
  const temp = d.pages[(hover || p.n) - 1] || p
  const left = ((temp.n - 0.5) / d.count) * 100
  const available = new Set(d.pages.map(band))
  return (
    <div className="chapter-strip">
      <div className="spread strip-head">
        <div>
          <b>本章脉络</b>
          <span>{d.segments.filter((x) => x.priority !== 'meta').length} 个教学片段</span>
        </div>
        <div className="atlas-legend">
          {(Object.keys(legend) as (keyof typeof legend)[])
            .filter((k) => available.has(k))
            .map((k) => (
              <span className={'band-' + k} key={k}>
                {legend[k]}
              </span>
            ))}
        </div>
      </div>
      <div className="strip-scroll">
        <div
          className="atlas-plot"
          style={{ '--count': d.count } as React.CSSProperties}
          onMouseLeave={() => over(0)}
        >
          {d.pages.map((x) => (
            <button
              className={'band-' + band(x) + (x.n >= s.start && x.n <= s.end ? ' in-part' : '')}
              key={x.n}
              onClick={() => jump(d.id, x.n)}
              aria-current={x.n === p.n ? 'page' : undefined}
              onMouseEnter={() => over(x.n)}
              tabIndex={-1}
              aria-label={'P' + x.n + ' · ' + x.label}
            >
              <i />
            </button>
          ))}
          {!!hover && (
            <div
              className="plot-tooltip"
              style={{ left: left + '%', transform: 'translateX(-' + left + '%)' }}
            >
              P{temp.n} · {data.roles[temp.role]} · {temp.label}
            </div>
          )}
        </div>
      </div>
      <div className="strip-footer">
        <b>P{p.n}</b>
        {s.end > s.start ? (
          <>
            <div className="strip-pages">
              {d.pages.slice(s.start - 1, s.end).map((x) => (
                <button
                  key={x.n}
                  title={x.label + ' · ' + data.roles[x.role]}
                  aria-label={'片段内第 ' + x.n + ' 页'}
                  aria-current={x.n === p.n ? 'page' : undefined}
                  onClick={() => jump(d.id, x.n)}
                >
                  {x.n}
                </button>
              ))}
            </div>
            <small>{span(s)} 同一片段</small>
          </>
        ) : (
          <span>{data.roles[p.role]} · 单页片段</span>
        )}
      </div>
    </div>
  )
}

function SourcePreview({ d, p, raw }: Selected & { raw: Page }) {
  const { go, course, showPanel } = useRoom()
  const step = reader?.online ? 0 : previewStep(p)
  const [missing, setMissing] = useState(false)
  const shown = missing ? 0 : step
  const url = shown ? frameSrc(course.id, d.id, p.n, shown, p.frames!) : imgUrl(d.id, p.n)
  const [zoom, expand] = useState(false)
  return (
    <div className="atlas-figure">
      <button className="atlas-zoom" type="button" aria-label="放大查看原稿" onClick={() => expand(true)}>
        <PageImage
          src={url}
          alt={'原稿第 ' + p.n + ' 页：' + p.label + (shown ? ' · 第 ' + shown + ' 步' : '')}
          onError={() => setMissing(true)}
          style={{ aspectRatio: raw.ratio }}
        />
        <span>
          <Fullscreen size={14} />
          {shown ? '放大分步画面 · 第 ' + shown + ' 步' : '放大原稿'}
        </span>
      </button>
      {zoom && (
        <Modal
          className="atlas-preview"
          title={p.label}
          subtitle={refName(d) + ' · P' + p.n + (shown ? ' · 第 ' + shown + ' 步' : '')}
          close={() => expand(false)}
        >
          <SelectableImage did={d.id} n={p.n} src={url} alt={'原稿 P' + p.n} />
        </Modal>
      )}
      <div className="figure-actions">
        <button className="outline-btn" onClick={() => go({ deck: d.id, mode: 'page', n: p.n })}>
          <Presentation size={16} />
          打开原课件
        </button>
        <StepButton d={d} p={p} />
        {!reader && (
          <button
            className="outline-btn"
            onClick={() => {
              go({ deck: d.id, mode: 'page', n: p.n })
              showPanel('chat')
            }}
            title="在原课件中打开本页问答"
          >
            <MessageCircleQuestion size={16} />
            问这页
          </button>
        )}
      </div>
    </div>
  )
}
function SourceText({ raw, did }: { raw: Page; did: string }) {
  if (!raw.text && !raw.ocr) return null
  return (
    <details className="read-source">
      <summary>
        <FileSearch size={16} />
        {raw.text ? '原文摘录' : ''}
        {raw.ocr ? (raw.text ? '与图片识字' : '图片识字') : ''}
        <ChevronDown size={15} />
      </summary>
      {raw.passages && <small>已按 PPTX 原段落合并换行、还原公式层级。符号以原图为准。</small>}
      {raw.text && <ExtractedText page={raw} did={did} />}
      {raw.ocr && (
        <>
          <small>图片识字 · 数学符号请对照原图</small>
          <p>
            <Marked text={raw.ocr} />
          </p>
        </>
      )}
    </details>
  )
}

function Reason({ data, p }: { data: Atlas; p: AtlasPage }) {
  const m = p.metrics
  const facts = [
    '原生文字 ' + m.native + ' 字',
    m.ocr ? '图片识字 ' + m.ocr + ' 字' : '',
    m.picture >= 1 ? '图片面积约 ' + Math.round(m.picture) + '%' : '',
    m.paths >= 4 ? '矢量图形 ' + m.paths + ' 处' : '',
    m.connectors ? '原稿连线或箭头 ' + m.connectors + ' 条' : '',
    m.tables ? '原稿表格 ' + m.tables + ' 张 · ' + m.tableAnswers + ' 个非空数据格' : '',
    p.n > 1 ? '与上页文字相似度 ' + m.similar + '%' : '',
    p.n > 1 ? '画面变化 ' + Math.round(m.change) + '%' : '',
    m.steps ? '演示变化 ' + m.steps + ' 组' : '',
    m.overlays ? '同位异色文字变化 ' + m.overlays + ' 处' : '',
    m.swaps ? '其中字序不同 ' + m.swaps + ' 处' : '',
  ].filter(Boolean)
  return (
    <details className="reason">
      <summary>
        <ScanSearch size={16} />
        判断依据{' '}
        <small>
          {p.edit?.state === 'checked'
            ? '个人确认'
            : p.checked
              ? '已对图核读'
              : '归类把握' + { high: '较高', medium: '一般', low: '较低' }[p.confidence]}
        </small>
        <ChevronDown size={15} />
      </summary>
      <p>{[...p.why, ...p.issues.map((id) => data.issues[id])].join('；')}。</p>
      <div>
        {facts.map((f) => (
          <span key={f}>{f}</span>
        ))}
      </div>
      {p.protected && <p>封面、教务、作业或检测到联系方式的页面不参与本机核图。</p>}
    </details>
  )
}

function GuideLink({ deck, id }: { deck: Deck; id: number }) {
  const { go } = useRoom()
  const g = deck.guides[id - 1]
  if (!g) return null
  return (
    <button className="atlas-link" onClick={() => go({ deck: deck.id, mode: 'guide', n: id })}>
      <BookOpenCheck size={16} />
      <span>
        {g.kind === 'extract' ? (g.trail ? '导读' : '重点页') : '精讲'} · <Inline text={g.title} />
      </span>
      <ArrowRight size={15} />
    </button>
  )
}

function References({
  s,
  data,
  source,
  choose,
  p,
}: {
  s: Segment
  data: Atlas
  source: Deck
  choose: (name: string) => void
  p: AtlasPage
}) {
  const { go, terms } = useRoom()
  const names = Array.from(new Set([...source.pages[p.n - 1].terms, ...s.terms])).filter((name) =>
    terms.has(name),
  )
  const [more, expand] = useState(false)
  const links = s.links.map((i) => data.objectives[i]).filter(Boolean)
  if (!s.guides.length && !links.length && !names.length) return null
  return (
    <section className="atlas-references">
      {!!names.length && (
        <div>
          <h3>
            <BookA size={18} />
            片段术语 <small>{names.length}</small>
          </h3>
          <div className="atlas-tags">
            {names.slice(0, more ? names.length : 9).map((name) => (
              <button key={name} onClick={() => choose(name)}>
                <Inline text={name} />
              </button>
            ))}
            {names.length > 9 && (
              <button className="atlas-more" onClick={() => expand(!more)}>
                {more ? '收起' : '另 ' + (names.length - 9) + ' 个'}
                <ChevronDown size={14} className={more ? 'up' : ''} />
              </button>
            )}
          </div>
        </div>
      )}
      {(!!s.guides.length || !!links.length) && (
        <div>
          <h3>
            <Waypoints size={18} />
            关联学习
          </h3>
          {s.guides.map((id) => (
            <GuideLink key={id} id={id} deck={source} />
          ))}
          {links.map((item, i) => (
            <button
              className="atlas-link"
              key={i}
              onClick={() => go({ deck: item.deck, n: item.n, mode: 'page' })}
              title={item.goal || item.basis}
            >
              {item.kind === 'exam' ? <Target size={16} /> : <ListChecks size={16} />}
              <span>
                {item.label} · <Inline text={item.title} />
              </span>
              <ArrowRight size={15} />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

function ReadAlong({
  data,
  d,
  p,
  guide,
  raw,
  choose,
}: {
  data: Atlas
  d: AtlasDeck
  p: AtlasPage
  guide?: Guide
  raw: Page
  choose: (term: string) => void
}) {
  const own = personalNote(p)
  const cards = p.priority === 'meta' ? [] : p.cards.map((i) => d.cards[i])
  const guided =
    guide && guide.kind !== 'extract' && p.priority !== 'meta' && !['task', 'aside'].includes(p.role)
  return (
    <div className="atlas-copy">
      {(!!evidence(p) || !!p.issues.length || !!p.contrasts?.length) && (
        <div className="page-intel">
          {evidence(p) && (
            <span className="atlas-kicker">
              <Focus size={16} />
              {p.edit?.note ? '本页讲解' : '读图提示'}
            </span>
          )}
          <PageInsight p={p} deck={d.id} choose={choose} />
          {!!p.issues.length && (
            <p className="pending-line">
              <AlertCircle size={16} />
              {p.issues.map((i) => data.issues[i]).join(' · ')}
              {p.action && (
                <span>
                  {data.actions[p.action]}
                  {p.batch ? ' · 本机核图建议 ' + p.batch : ''}
                </span>
              )}
            </p>
          )}
        </div>
      )}
      <SourceExercise did={d.id} n={p.n} />
      {p.itemTrace && <ItemButton deck={d} n={p.n} trace={p.itemTrace} />}
      {p.flow && <FlowButton key={'f:' + d.id + ':' + p.n} trace={p.flow} did={d.id} n={p.n} />}
      {raw.diagram && <DiagramButton key={d.id + ':' + p.n} page={raw} did={d.id} />}
      <TablePractice page={raw} did={d.id} />
      {own && <Supplement d={d} card={own} choose={choose} />}
      {cards.map((card) => (
        <Supplement key={supplementId(d.id, card)} d={d} card={card} choose={choose} />
      ))}
      {!cards.length && guided && (
        <div className="atlas-guide">
          <span className="atlas-kicker">
            <BookOpenCheck size={16} />
            对应精讲 · {span(guide)}
          </span>
          <h3>
            <Inline text={guide.title} />
          </h3>
          <p>
            <Marked text={guide.summary} choose={choose} />
          </p>
          {guide.tip && (
            <p className="atlas-tip">
              <CircleHelp size={16} />
              <span>
                <Marked text={guide.tip} choose={choose} />
              </span>
            </p>
          )}
        </div>
      )}
      {!cards.length &&
        !guided &&
        !evidence(p) &&
        (p.priority === 'meta' || p.role === 'task' ? (
          <div className="atlas-secondary">
            <span className="atlas-kicker">
              <List size={16} />
              {data.roles[p.role]}
            </span>
            <p>
              {p.role === 'task'
                ? '这页保留为课程任务。打开原课件，可以标记进度、查看题目和相关精讲。'
                : '保留原页与位置，默认不作为新知识点。若这页有教学内容，可以手动校正。'}
            </p>
          </div>
        ) : (
          <div className="atlas-excerpt">
            <span className="atlas-kicker">
              <FileSearch size={16} />
              {raw.text ? '原文摘录' : raw.ocr ? '图片识字 · 请对照原图' : '图示原页'}
            </span>
            {raw.text ? (
              <ExtractedText did={d.id} page={raw} choose={choose} />
            ) : (
              <p>
                <Marked
                  text={raw.ocr || '没有可靠的文字。可对照前后页，或选中本页使用本机视觉模型。'}
                  choose={choose}
                />
              </p>
            )}
          </div>
        ))}
    </div>
  )
}

function AtlasContent({ data }: { data: Atlas }) {
  const { route, deck, page, book, mobile, terms, navigate, notice } = useRoom()
  const { edit } = useAtlas()
  const [panel, open] = useState<Panel>('')
  const [word, lookup] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const [requested, number] = route.term?.split('/') || []
  const d =
    data.decks.find((x) => x.id === requested) || data.decks.find((x) => x.id === deck.id) || data.decks[0]
  const p =
    (requested === d.id
      ? d.pages[Number(number) - 1]
      : !requested && d.id === deck.id
        ? d.pages[page.n - 1]
        : undefined) ||
    d.pages.find((x) => !['extra', 'meta'].includes(x.priority)) ||
    d.pages[0]
  const s = d.segments.find((x) => x.start === p.segment)!
  const source = book.decks.find((x) => x.id === d.id)!
  const raw = source.pages[p.n - 1]
  const goals = data.objectives.filter((o) => o.kind === 'exam')
  const pageKey = pathTo(d.id, p.n)
  const term = terms.get(word)
  const close = () => open('')
  const jump: Jump = (id, n) => {
    close()
    navigate('map', pathTo(id, n))
  }
  const choose = (word: string) => {
    lookup(word)
    open('term')
  }
  const turn = (delta: number) => {
    const n = p.n + delta
    if (n > 0 && n <= d.count) jump(d.id, n)
    else {
      const next = data.decks[data.decks.indexOf(d) + delta]
      if (next) jump(next.id, delta > 0 ? 1 : next.count)
    }
  }
  useEffect(() => {
    function arrows(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        document.querySelector('dialog[open]') ||
        (e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')
      )
        return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        turn(e.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    addEventListener('keydown', arrows)
    return () => removeEventListener('keydown', arrows)
  })
  useEffect(() => {
    scroll.current?.scrollTo(0, 0)
    open('')
  }, [pageKey])
  const mark = async () => {
    const pending = p.edit?.state !== 'pending'
    try {
      await edit(d.id, [{ n: p.n, edit: { ...p.edit, state: pending ? 'pending' : '' } }])
      notice(pending ? '已放入校对目录' : '已取消个人待查')
    } catch (error) {
      notice(errorText(error))
    }
  }
  const selected = { data, d, p }
  const index = <AtlasIndex {...selected} jump={jump} close={mobile ? close : undefined} />
  const dialog = { ...selected, close }
  return (
    <main className="atlas">
      {mobile
        ? panel === 'index' && (
            <Modal title="地图目录" className="index-dialog" close={close}>
              {index}
            </Modal>
          )
        : index}
      <div className="atlas-scroll" ref={scroll}>
        <div className="atlas-wrap">
          <header className="map-head">
            <div className="row">
              {mobile && (
                <button className="outline-btn index-open" onClick={() => open('index')}>
                  <List size={16} />
                  目录
                </button>
              )}
              <label className="atlas-select">
                <span>{refName(d)}</span>
                <ChevronDown size={16} />
                <select
                  aria-label="选择地图课件"
                  value={d.id}
                  onChange={(e) => {
                    const next = data.decks.find((x) => x.id === e.target.value)!
                    jump(
                      next.id,
                      next.pages.find((x) => x.priority === 'key' || x.priority === 'normal')?.n || 1,
                    )
                  }}
                >
                  {data.decks.map((x) => (
                    <option value={x.id} key={x.id}>
                      {refName(x)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="row">
              {!!goals.length && (
                <button className="link-btn" aria-label="题型路线" onClick={() => open('goals')}>
                  <Target size={17} />
                  <span>题型路线</span>
                </button>
              )}
              {!reader && (
                <button className="link-quiet" aria-label="本地接入" onClick={() => open('connect')}>
                  <Plug size={17} />
                  <span>本地接入</span>
                </button>
              )}
            </div>
          </header>
          <ChapterStrip key={d.id} {...selected} jump={jump} s={s} />
          <article className="atlas-paper" key={pageKey}>
            <div className="atlas-article-top">
              <div>
                <span className={'page-badge band-' + band(p)}>{data.roles[p.role]}</span>
                <span>{data.priorities[p.priority]}</span>
                {s.title !== p.label && (
                  <span title={s.title}>
                    <Inline text={s.title} />
                  </span>
                )}
              </div>
              <div className="page-numbers">
                <button
                  className="icon-btn"
                  aria-label="上一张原页"
                  onClick={() => turn(-1)}
                  disabled={d === data.decks[0] && p.n === 1}
                >
                  <ChevronLeft size={17} />
                </button>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    jump(d.id, Number(new FormData(e.currentTarget).get('page')))
                  }}
                >
                  <input
                    name="page"
                    aria-label="跳至原稿页"
                    type="number"
                    min={1}
                    max={d.count}
                    defaultValue={p.n}
                    required
                    onFocus={(e) => e.target.select()}
                  />
                </form>
                <small>/ {d.count}</small>
                <button
                  className="icon-btn"
                  aria-label="下一张原页"
                  onClick={() => turn(1)}
                  disabled={d === data.decks.at(-1) && p.n === d.count}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            </div>
            <h1>
              <Inline text={p.label || s.title} />
            </h1>
            <div className="atlas-split">
              <div className="atlas-side">
                <SourcePreview {...selected} raw={raw} />
                <div className="evidence-stack">
                  <Reason data={data} p={p} />
                  <TableShelf key={'table:' + pageKey} page={raw} did={d.id} />
                  <FormulaShelf key={pageKey} did={d.id} page={raw} atlas />
                  <SourceText raw={raw} did={d.id} />
                </div>
                {!reader && (
                  <div className="atlas-actions">
                    <button className="link-quiet" onClick={() => open('edit')}>
                      <PencilLine size={15} />
                      {p.edit ? '编辑校正' : '校正此页'}
                    </button>
                    <button
                      className="link-quiet"
                      aria-pressed={p.edit?.state === 'pending'}
                      onClick={() => void mark()}
                    >
                      <Flag size={15} />
                      {p.edit?.state === 'pending' ? '取消待查' : '标为待查'}
                    </button>
                    <button className="link-quiet" onClick={() => open('inspect')}>
                      <ScanLine size={15} />
                      本机核图
                    </button>
                  </div>
                )}
              </div>
              <ReadAlong {...selected} guide={source.guides[p.guide - 1]} raw={raw} choose={choose} />
            </div>
            <References s={s} source={source} data={data} p={p} choose={choose} />
          </article>
        </div>
      </div>
      {panel === 'term' && term && (
        <Modal title="术语解析" close={close}>
          <div className="modal-content">
            <TermInfo item={term} full close={close} />
          </div>
        </Modal>
      )}
      {panel === 'connect' && <Connect close={close} />}
      {panel === 'goals' && <Routes goals={goals} close={close} />}
      {panel === 'edit' && <Correct {...dialog} />}
      {panel === 'inspect' && <Inspect {...dialog} />}
    </main>
  )
}

export default function KnowledgeMap() {
  const { book, open, navigate } = useRoom()
  const { data, error, retry } = useAtlas()
  if (data?.decks.length) return <AtlasContent data={data} />
  const empty = !book.decks.some((d) => d.kind === 'lecture' && !d.sourceCode)
  return (
    <main className="atlas-wait">
      {empty ? (
        <Blank
          icon={<Map />}
          title={reader ? '课程包里没有课件' : '先导入课程课件'}
          text="知识地图围绕课件组织。教材、实验和作业仍可在资料库中查阅。"
        >
          <button className="primary-btn" onClick={() => (reader ? navigate('materials') : open('import'))}>
            {reader ? '前往资料库' : '导入资料'}
          </button>
        </Blank>
      ) : error ? (
        <Blank icon={<AlertCircle />} title="未能读取知识地图" text={error}>
          <button className="primary-btn" onClick={retry}>
            重新读取
          </button>
        </Blank>
      ) : (
        <Spinner>{reader ? '正在读取知识地图…' : '在本机整理页面、图示与演示步骤…'}</Spinner>
      )}
    </main>
  )
}
