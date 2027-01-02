import { HomeworkAnswer } from './HomeworkAnswer'
import { Inline, Prose } from './Prose'
import { PageImage, SourceLink } from './lens/Media'
import { mlEdition, mlOverview, mlPapers } from './exam/paperIndex'
import { pagePriority, reviewCode } from './exam/priorities'
import { compilerEdition } from './lens/compiler'
import { reader } from './lens/portable'
import { useState, useMemo, useDeferredValue } from 'react'
import {
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  BookMarked,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  ClipboardList,
  CodeXml,
  Download,
  FileText,
  Files,
  FileCode2,
  FlaskConical,
  FolderCog,
  ListTree,
  Plus,
  Presentation,
  Search,
  Upload,
} from 'lucide-react'
import {
  type Deck,
  type Kind,
  type Task,
  chapter,
  imgUrl,
  kindNames,
  kinds,
  norm,
  pad,
  refLabel,
  resume,
  taskKey,
  useRoom,
} from './model'
import { Blank } from './common'
import { PageTitle, FilterBox } from './Explore'
import type { PageMark } from './pageMarks'
import { useAtlas, type Assessment, pathTo } from './atlas/model'

const icons = { lecture: Presentation, homework: ClipboardList, lab: FlaskConical, textbook: BookMarked }
const prompts = {
  lecture: '按章节或课件名筛选',
  homework: '按题号、题目或章节筛选',
  lab: '按实验名或源文件筛选',
  textbook: '按书名或目录筛选',
}
const blankText = {
  lecture: '导入 PPT、PPTX 或 PDF 后，可以按章节学习，也可以直接查看每一页。',
  homework: '可导入 Word、PDF 或作业截图。课件中的作业页也会保留原页链接。',
  lab: '选择实验指导书、源码 ZIP 或包含 lab1、实验一等目录的课程文件夹。',
  textbook: '导入 PDF 或 EPUB，按目录读原书，点术语看解释。阅读进度自动保存。',
}
const units = { lecture: '份', homework: '项', lab: '项', textbook: '本' }

type Entry = { d: Deck; t?: Task }
function matches({ d, t }: Entry, q: string) {
  if (!q) return true
  return norm(
    [d.filename, d.title, chapter(d), t?.title, t?.label, ...d.toc.map((a) => a.title)].join(' '),
  ).includes(q)
}

// Use the same per-question evidence as the map. The small local word index
// keeps reading links available while the full layout pass is still loading.
function association(d: Deck, t: Task, goals?: Assessment[]) {
  return goals?.find((x) => x.deck === d.id && x.kind === t.kind && t.n === x.n && x.label === t.label)
}
function matchesFor(t: Task, item?: Assessment) {
  if (t.lessons.length) return
  if (!item) return t.matches
  return item.targets.map((x) => ({ deck: x.deck, n: x.guide, term: x.match?.[0] || '' }))
}

function TaskHints({ item }: { item: Assessment }) {
  const { book, navigate } = useRoom()
  if (!item.hints?.length) return null
  return (
    <details className="question-hints">
      <summary>
        思路提示 · {item.hints.length} 步<ChevronDown size={14} />
      </summary>
      <ol>
        {item.hints.map(({ n, deck, title, body, step }, i) => {
          const code = book.decks.find((x) => x.id === deck)?.code
          return (
            <li key={i}>
              <div>
                <b>
                  <Inline text={title} />
                </b>
                <button
                  className="link-btn"
                  onClick={() => navigate('map', pathTo(deck, n) + (step ? '/' + step : ''))}
                >
                  {code ? Number(code) + ' 章 · ' : ''}P{n}
                  {step ? ' · 第 ' + step + ' 步' : ''}
                  <ArrowRight size={13} />
                </button>
              </div>
              <p>
                <Prose text={body} terms={false} />
              </p>
            </li>
          )
        })}
      </ol>
    </details>
  )
}
function Lessons({ d, task, inline = false }: { d: Deck; task: Task; inline?: boolean }) {
  const { book, go } = useRoom()
  const { data } = useAtlas()
  const item = association(d, task, data?.objectives)
  const matched = matchesFor(task, item)
  const topics =
    matched ??
    task.lessons.map(([code, n]) => ({
      deck: book.decks.find((d) => d.kind === 'lecture' && d.code === code)?.id,
      n,
      term: '',
    }))
  const links = topics.flatMap(({ deck, n, term }, i) => {
    const d = book.decks.find((d) => d.id === deck && d.kind === 'lecture')
    const g = d?.guides[n - 1]
    // Two parts may use different pages of the same reading unit.
    const ref = matched ? item?.targets[i] : undefined
    const cue =
      ref?.cue ||
      (ref?.trace
        ? '对照栈和输入串'
        : ref?.background
          ? '跨章参考：' + term
          : ref?.also
            ? ref.also + ' · 课件称' + term
            : ref?.shared?.length
              ? '同式：' + ref.shared[0]
              : ref?.inherited
                ? '承接：' + term
                : term
                  ? '同词：' + term
                  : '')
    return d && g
      ? [
          <button
            key={d.id + ':' + n + ':' + i}
            className="lesson-link"
            title={(d.code ? chapter(d) : d.title) + ' · ' + g.title}
            onClick={() =>
              go(
                ref && ref.n !== g.anchor
                  ? { deck: d.id, mode: 'page', n: ref.n }
                  : { deck: d.id, mode: 'guide', n },
              )
            }
          >
            <BookOpenCheck size={14} />
            <span>
              {ref?.part ? '第 ' + ref.part + ' 问 · ' : ''}
              <Inline text={ref?.cue ? cue : [cue, g.title].filter(Boolean).join(' · ')} />
              {ref?.match && ' · P' + ref.n}
            </span>
            <ChevronRight size={13} />
          </button>,
        ]
      : []
  })
  const check = item?.unresolved?.length ? (
    <small className="task-gap">第 {item.unresolved.join('、')} 问未找到直接讲解，请对照原题。</small>
  ) : null
  if (!links.length && !item?.hints?.length) return check
  const readings = (
    <div className="lesson-links">
      {links}
      {check}
      {item && <TaskHints item={item} />}
    </div>
  )
  if (inline) return readings
  return (
    <details className="task-links">
      <summary>
        <BookOpen size={14} />
        {matched ? '相关课件' : item?.hints?.length ? '精讲与提示' : '相关精讲'} <b>{links.length}</b>
        <ChevronDown size={14} />
      </summary>
      {readings}
    </details>
  )
}

function Complete({ d, t }: { d: Deck; t: Task }) {
  const { state, save } = useRoom()
  const key = taskKey(d, t)
  const done = !!state[key]
  return (
    <button
      className="task-check"
      aria-pressed={done}
      aria-label={(done ? '撤销完成 ' : '标记完成 ') + t.label}
      title={done ? '撤销完成' : '标记完成'}
      onClick={() => save({ [key]: done ? null : Date.now() })}
    >
      {done ? <CircleCheck size={21} /> : <Circle size={21} />}
    </button>
  )
}

function Assignment({ d, t }: { d: Deck; t: Task }) {
  const { book, go, state } = useRoom()
  const span = pagePriority(reviewCode(book, d.id), d.pages[t.n - 1])
  const core = span?.[4] === '作业' && span[2] === '核心'
  const done = !!state[taskKey(d, t)]
  const pages = '第 ' + t.n + (t.end > t.n ? '–' + t.end : '') + ' 页'
  return (
    <article className={'assignment' + (done ? ' completed' : '')}>
      <Complete d={d} t={t} />
      <button
        className="task-title"
        title="打开原题"
        onClick={() => go({ deck: d.id, n: t.n, mode: 'page' })}
      >
        {t.title !== t.label && (
          <span className={core ? 'review-tag' : undefined} data-priority={core ? span[2] : undefined}>
            <Inline text={t.label} />
            {core && ' · 核心'}
          </span>
        )}
        <strong>
          <Inline text={t.title} />
        </strong>
        <small>
          {d.kind === 'lecture'
            ? [chapter(d), d.title, pages].filter(Boolean).join(' · ')
            : d.filename + (d.count > 1 ? ' · ' + pages : '')}
        </small>
      </button>
      <Lessons d={d} task={t} />
      <div className="assignment-actions">
        <HomeworkAnswer d={d} t={t} />
        <button className="open-task link-btn" onClick={() => go({ deck: d.id, n: t.n, mode: 'page' })}>
          看原题
          <ChevronRight size={15} />
        </button>
      </div>
    </article>
  )
}

const homeworkGroups = [
  { kind: 'lecture', heading: '课件中的作业', Icon: Presentation },
  { kind: 'homework', heading: '单独上传的作业', Icon: FileText },
] as const

function HomeworkList({ entries }: { entries: Entry[] }) {
  return (
    <div className="homework-list">
      {homeworkGroups.map(({ kind, heading, Icon }) => {
        const group = entries.filter(({ d }) => d.kind === kind)
        if (!group.length) return null
        return (
          <section className="material-list list-homework" key={heading} aria-label={heading}>
            <h3>
              <Icon size={18} />
              {heading}
              <small>{group.length} 项</small>
            </h3>
            {group.map(({ d, t }) => t && <Assignment d={d} t={t} key={taskKey(d, t)} />)}
          </section>
        )
      })}
    </div>
  )
}

function Lab({ d, t }: { d: Deck; t: Task }) {
  const { go, state } = useRoom()
  const files = d.toc.filter((e) => e.n >= t.n && e.n <= t.end && e.level === 1)
  const open = () =>
    go(d.kind === 'lab' && d.tasks.length === 1 ? resume(d, state) : { deck: d.id, n: t.n, mode: 'page' })
  return (
    <article className={'project-row' + (state[taskKey(d, t)] ? ' completed' : '')}>
      <div className="project-heading">
        <Complete d={d} t={t} />
        <button className="project-title" onClick={open}>
          <strong>
            <Inline text={t.title} />
          </strong>
          <small>
            {d.kind === 'lecture'
              ? refLabel(d, t.n)
              : [d.filename, files.length && d.sourceCode ? files.length + ' 个文件' : '', d.count + ' 页']
                  .filter(Boolean)
                  .join(' · ')}
          </small>
        </button>
        <button className="link-btn" onClick={open}>
          查看实验
          <ArrowRight size={15} />
        </button>
      </div>
      {files.length > 0 && (
        <div className="project-files">
          {files.map((e, i) => (
            <button key={i} onClick={() => go({ deck: d.id, n: e.n, mode: 'page' })}>
              {/\.(md|txt|markdown)$/i.test(e.title) ? <FileText size={15} /> : <FileCode2 size={15} />}
              {e.title}
            </button>
          ))}
        </div>
      )}
      <Lessons d={d} task={t} inline />
    </article>
  )
}

function SlideRow({ d, i }: { d: Deck; i: number }) {
  const { state, navigate, go } = useRoom()
  const record = resume(d, state)
  const done = d.guides.filter((_, i) => state['done:' + d.id + ':guide:' + (i + 1)]).length
  const types = [...new Set(d.tasks.map((t) => t.kind))]
  return (
    <article className="slide-row">
      <button className="slide-name" onClick={() => go(record)}>
        <span className="lecture-number">
          {d.code === 'exam' ? <ClipboardList size={22} /> : d.code || pad(i + 1)}
        </span>
        <div>
          <strong>
            <Inline text={d.title} />
          </strong>
          <small>
            {d.filename.split('.').pop()?.toUpperCase()} · {d.count} 页 · {d.guides.length} 个
            {d.code ? '精讲主题' : d.guides[0]?.trail ? '导读主题' : '重点页'}
          </small>
        </div>
      </button>
      {!!types.length && (
        <div className="task-shortcuts">
          {types.map((kind) => (
            <button
              key={kind}
              className={'task-shortcut ' + kind}
              onClick={() => navigate('materials', kind + '/' + d.id)}
            >
              {kind === 'lab' ? <FlaskConical size={14} /> : <ClipboardList size={14} />}
              {d.tasks.filter((t) => t.kind === kind).length} 项{kindNames[kind]}
            </button>
          ))}
        </div>
      )}
      <div className="lecture-progress" title={done + ' / ' + d.guides.length + ' 已学完'}>
        <span>
          <i style={{ width: (100 * done) / d.guides.length + '%' }} />
        </span>
        <small>
          {done} / {d.guides.length}
        </small>
      </div>
      <button className="link-btn study-start" onClick={() => go(record)}>
        {state['read:' + d.id] ? '继续学习' : '开始学习'}
        <ArrowRight size={15} />
      </button>
    </article>
  )
}

function BookRow({ d, query }: { d: Deck; query: string }) {
  const { go, state } = useRoom()
  const record = resume(d, state)
  const started = !!state['read:' + d.id]
  const current = d.toc.findLastIndex((t) => t.n <= record.n)
  const filtered = d.toc.filter((t) => norm(t.title).includes(query))
  const list = filtered.length ? filtered : d.toc
  const read = () => go(record)
  return (
    <article className="volume">
      <div className="volume-meta">
        <button className="book-cover" aria-label={'阅读 ' + d.title} onClick={read}>
          <PageImage src={imgUrl(d.id, 1, true)} loading="lazy" alt="" />
        </button>
        <div>
          <h2>
            <Inline text={d.title} />
          </h2>
          <small>
            {d.filename.split('.').pop()?.toUpperCase()} · {d.count.toLocaleString()} 页
            {d.toc.length > 0 && ' · ' + d.toc.length + ' 条目录'}
          </small>
          {started && (
            <p>
              上次读到第 {record.n} 页{current >= 0 ? ' · ' + d.toc[current].title : ''}
            </p>
          )}
          <div className="book-actions">
            <button className="primary-btn" onClick={read}>
              <BookOpen size={16} />
              {started ? '继续阅读' : '开始阅读'}
            </button>
            {record.n > 1 && (
              <button className="link-quiet" onClick={() => go({ deck: d.id, n: 1, mode: 'page' })}>
                从头读
              </button>
            )}
            <SourceLink deck={d} className="link-quiet">
              <Download size={15} />
              原文件
            </SourceLink>
          </div>
        </div>
      </div>
      {list.length ? (
        <div className="volume-outline">
          <h4>
            <ListTree size={16} />
            {query && filtered.length ? '匹配目录' : '章节目录'}
          </h4>
          <div>
            {list.map((t, i) => (
              <button
                key={i}
                aria-current={started && d.toc[current] === t ? 'location' : undefined}
                onClick={() => go({ deck: d.id, n: t.n, mode: 'page' })}
                style={{ paddingLeft: Math.min(t.level - 1, 4) * 16 + 8 + 'px' }}
              >
                <span>
                  <Inline text={t.title} />
                </span>
                <small>{t.n}</small>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="subtle">
          这本书没有识别到章节目录。阅读时可以按页码跳转，或在「搜索课程内容」中查原文。
        </p>
      )}
    </article>
  )
}

/** A task is a pointer, not a detached copy; assignment state follows it
 * from the library to the original page, even for several tasks on one page. */
export function PageTasks() {
  const { deck, page, navigate } = useRoom()
  const tasks = deck.tasks.filter((t) => t.n <= page.n && page.n <= t.end)
  if (!tasks.length) return null
  return (
    <section className="page-tasks">
      <div className="spread">
        <h3>
          <ClipboardList size={17} />
          {deck.kind === 'lecture' ? '本页任务' : kindNames[deck.kind]}
        </h3>
        <button className="link-btn" onClick={() => navigate('materials', tasks[0].kind)}>
          全部{kindNames[tasks[0].kind]}
          <ChevronRight size={14} />
        </button>
      </div>
      {tasks.map((t) => (
        <div className="page-task" key={taskKey(deck, t)}>
          <Complete d={deck} t={t} />
          <div>
            <strong>
              <Inline text={t.title === t.label ? t.title : t.label + ' · ' + t.title} />
            </strong>
            {t.kind === 'homework' && <HomeworkAnswer d={deck} t={t} />}
            <Lessons d={deck} task={t} inline />
          </div>
        </div>
      ))}
    </section>
  )
}

export function LinkedWork() {
  const { book, deck, gid, state, go } = useRoom()
  const { data } = useAtlas()
  const work = book.decks.flatMap((d) =>
    d.tasks
      .filter(
        (t) =>
          t.lessons.some(([code, n]) => deck.code === code && n === gid) ||
          matchesFor(t, association(d, t, data?.objectives))?.some((m) => m.deck === deck.id && m.n === gid),
      )
      .map((t) => ({ d, t })),
  )
  if (!work.length) return null
  return (
    <section className="page-tasks linked-work">
      <h3>
        <ClipboardList size={17} />
        本讲相关任务
      </h3>
      {work.map(({ d, t }) => (
        <button
          key={taskKey(d, t)}
          className="linked-task"
          onClick={() => go({ deck: d.id, n: t.n, mode: 'page' })}
        >
          {state[taskKey(d, t)] ? (
            <CircleCheck size={17} className="ok" />
          ) : t.kind === 'lab' ? (
            <FlaskConical size={17} />
          ) : (
            <FileText size={17} />
          )}
          <span>
            <Inline text={t.title === t.label ? t.title : t.label + ' · ' + t.title} />
          </span>
          <small>{t.kind === 'lab' ? '查看实验' : '看原题'}</small>
          <ChevronRight size={15} />
        </button>
      ))}
    </section>
  )
}

export function PageMarkEditor() {
  const { deck, page, state, save, notice } = useRoom()
  const mark = state.pageMarks?.[deck.id]?.[page.n]
  const [kind, select] = useState<PageMark['kind'] | ''>(mark?.kind || '')
  const [title, write] = useState(mark?.title || '')
  const task = kind === 'homework' || kind === 'lab'
  return (
    <details className="page-mark">
      <summary>{mark ? '更改本页标记' : '标记本页为作业或实验'}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const all = { ...state.pageMarks }
          const pages = { ...all[deck.id] }
          if (kind) pages[page.n] = { kind, title: title.trim() }
          else delete pages[page.n]
          if (Object.keys(pages).length) all[deck.id] = pages
          else delete all[deck.id]
          save({ pageMarks: all })
          e.currentTarget.closest('details')?.removeAttribute('open')
          notice(
            !kind
              ? '已恢复自动识别'
              : kind === 'skip'
                ? '已从任务中移除本页'
                : '已放入资料库 · ' + kindNames[kind],
          )
        }}
      >
        <small>只更正这一页。手动标记会替代本页的自动结果，随时可以恢复。</small>
        <div className="row">
          <select
            aria-label="本页任务类型"
            value={kind}
            onChange={(e) => select(e.target.value as typeof kind)}
          >
            <option value="">自动识别</option>
            <option value="homework">一项作业</option>
            <option value="lab">一项实验</option>
            <option value="skip">不是任务</option>
          </select>
          {task && (
            <input
              value={title}
              aria-label="任务标题"
              placeholder={page.title}
              onChange={(e) => write(e.target.value)}
            />
          )}
          <button className="primary-btn">保存标记</button>
        </div>
      </form>
    </details>
  )
}

export function Materials() {
  const { book, route, navigate, open, state, go } = useRoom()
  const machineLearning = mlEdition(book)
  const [token, source] = route.term?.split('/') || []
  const selected = kinds.find((k) => k === token) || 'lecture'
  const current = book.decks.find((d) => d.id === source)
  const [query, setQuery] = useState('')
  const q = norm(useDeferredValue(query))
  const [status, show] = useState('全部')
  const [origin, setOrigin] = useState('')
  const rows = useMemo(() => {
    const entries: Record<Kind, Entry[]> = { lecture: [], homework: [], lab: [], textbook: [] }
    for (const d of book.decks) {
      if (d.kind === 'lecture' || d.kind === 'textbook') entries[d.kind].push({ d })
      for (const t of d.tasks) entries[t.kind].push({ d, t })
    }
    return entries
  }, [book])
  const mixed =
    selected === 'homework' &&
    !current &&
    homeworkGroups.every(({ kind }) => rows.homework.some(({ d }) => d.kind === kind))
  const scope = rows[selected].filter(
    (r) => (!current || r.d.id === current.id) && (!mixed || !origin || r.d.kind === origin),
  )
  const tasks = selected === 'homework' || selected === 'lab'
  const complete = ({ d, t }: Entry) => !!t && !!state[taskKey(d, t)]
  const done = scope.filter(complete).length
  const list = scope.filter(
    (row) => matches(row, q) && (!tasks || status === '全部' || complete(row) === (status === '已完成')),
  )
  const Icon = icons[selected]
  const add = () => open(selected === 'textbook' ? 'bookImport' : 'import')
  const change = (k: Kind) => {
    setQuery('')
    setOrigin('')
    show('全部')
    navigate('materials', k)
  }
  return (
    <main className="explore materials">
      <div className="view-wrap">
        <PageTitle
          title={selected === 'homework' ? '作业清单' : '课程资料'}
          label={selected === 'homework' ? undefined : book.decks.length + ' 份文件'}
        >
          {(machineLearning || compilerEdition(book)) && (
            <button
              className="outline-btn"
              onClick={() =>
                go({
                  deck: machineLearning ? mlOverview : 'compiler-exam',
                  mode: 'guide',
                  n: 1,
                  summary: machineLearning ? mlPapers[0].key : 'papers',
                })
              }
            >
              <Files size={16} />
              往年原题
            </button>
          )}
          <button className="outline-btn" onClick={() => open('manage')}>
            <FolderCog size={16} />
            {reader ? '课程包目录' : '管理资料'}
          </button>
        </PageTitle>
        <nav aria-label="资料类型" className="material-tabs">
          {kinds.map((k) => {
            const Symbol = icons[k]
            return (
              <button key={k} data-kind={k} aria-pressed={selected === k} onClick={() => change(k)}>
                <i>
                  <Symbol size={22} />
                </i>
                <strong>{kindNames[k]}</strong>
                <span>
                  {rows[k].length}
                  <small> {units[k]}</small>
                </span>
              </button>
            )
          })}
        </nav>
        {!!rows[selected].length && (
          <div className="material-tools">
            <div className="material-context">
              {tasks ? (
                <>
                  <div className="segmented">
                    {['全部', '待完成', '已完成'].map((k) => (
                      <button key={k} aria-pressed={status === k} onClick={() => show(k)}>
                        {k}
                      </button>
                    ))}
                  </div>
                  <small>
                    {done} / {scope.length} 已完成
                  </small>
                </>
              ) : selected === 'textbook' ? (
                reader ? (
                  <h3>教材目录</h3>
                ) : (
                  <button className="primary-btn" onClick={add}>
                    <Plus size={17} />
                    导入教材
                  </button>
                )
              ) : (
                <h3>
                  <Presentation size={18} />
                  课件目录
                </h3>
              )}
            </div>
            {mixed && (
              <select
                className="homework-source"
                aria-label="作业来源"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
              >
                <option value="">全部来源</option>
                {homeworkGroups.map(({ kind }) => (
                  <option key={kind} value={kind}>
                    {kind === 'lecture' ? '课件提取' : '单独上传'} ·{' '}
                    {rows.homework.filter(({ d }) => d.kind === kind).length}
                  </option>
                ))}
              </select>
            )}
            <FilterBox query={query} change={setQuery} placeholder={mixed ? '搜索作业' : prompts[selected]} />
          </div>
        )}
        {current && (
          <button className="source-filter" onClick={() => change(selected)}>
            {current.title}
            <span>清除筛选 ×</span>
          </button>
        )}
        {!rows[selected].length ? (
          <div className="materials-blank">
            <Blank
              icon={<Icon size={32} />}
              title={'还没有' + kindNames[selected]}
              text={reader ? '这个课程包没有收录此类资料。' : blankText[selected]}
            >
              {!reader && (
                <button className="primary-btn" onClick={add}>
                  <Upload size={16} />
                  {selected === 'textbook' ? '导入教材' : '选择资料'}
                </button>
              )}
            </Blank>
          </div>
        ) : !list.length ? (
          <div className="materials-blank">
            <Blank icon={<Search />} title="没有匹配的资料" text="试试其他关键词，或清除当前筛选。">
              <button className="outline-btn" onClick={() => change(selected)}>
                显示全部
              </button>
            </Blank>
          </div>
        ) : selected === 'homework' ? (
          <HomeworkList entries={list} />
        ) : (
          <div className={'material-list list-' + selected}>
            {list.map(({ d, t }) =>
              t ? (
                <Lab key={taskKey(d, t)} d={d} t={t} />
              ) : d.kind === 'textbook' ? (
                <BookRow key={d.id} d={d} query={q} />
              ) : (
                <SlideRow key={d.id} d={d} i={rows.lecture.findIndex((e) => e.d === d)} />
              ),
            )}
          </div>
        )}
        {selected === 'lab' && !!list.length && (
          <p className="project-note">
            <CodeXml size={16} />
            仅阅读源码与说明，平台不会编译或运行实验程序。
          </p>
        )}
      </div>
    </main>
  )
}
