import { isPaper } from '../src/exam/paperIndex'
import { Inline, Prose, Markdown } from '../src/Prose'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  BookOpenCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  Code2,
  Download,
  FlaskConical,
  FolderOpen,
  GraduationCap,
  Lightbulb,
  Link2,
  LocateFixed,
  Map as MapIcon,
  NotebookPen,
  Search,
  Star,
  Target,
} from 'lucide-react'
import { Blank, Marked, Modal } from '../src/common'
import { OutlineMarks, OutlineRow, outlineMarkKey } from '../src/OutlineMarks'
import { LessonTag } from '../src/exam/ReviewPriority'
import { DefinitionText } from '../src/DefinitionText'
import { exportAnnotations } from '../src/selectionRecords'
import { RoomContext, download, useTeaching, type Activity } from '../src/model'
import { CourseMaterials } from './CourseMaterials'
import { visit } from './visit'
import { norm, termMatch } from '../src/termTokens'
import { paths as routes } from '../src/practice/Paths'
import {
  address,
  chapterLabel,
  noteKey,
  searchPassages,
  starKey,
  pinKey,
  useCatalog,
  type Item,
  type Jump,
} from './catalog'

type ListProps = { current: Item; jump: Jump }
type Close = { close: () => void }

export function Outline({ current, jump, history, close }: { history: () => void } & ListProps & Close) {
  const { course, items, groups } = useCatalog()
  const room = useContext(RoomContext)
  const { state, save } = useTeaching()
  const [expanded, set] = useState(current.chapter.code)
  const [materials, showMaterials] = useState(false)
  const list = useRef<HTMLElement>(null)
  const locate = () => list.current?.querySelector('.active')?.scrollIntoView({ block: 'center' })
  useLayoutEffect(() => {
    // A dialog is still closed until the parent Modal runs its layout effect.
    set(current.chapter.code)
    const frame = requestAnimationFrame(locate)
    return () => cancelAnimationFrame(frame)
  }, [current])
  const done = items.filter((t) => state['done:' + t.id]).length
  const identity = (
    <>
      <span className="course-mark">
        <Code2 size={21} />
      </span>
      <span>
        <strong>
          {course.name}
          {room && (
            <span className="package-link">
              课程包目录
              <ChevronRight size={13} />
            </span>
          )}
        </strong>
        <small>
          {items.length} 讲 · {course.terms.length} 个术语
        </small>
      </span>
    </>
  )
  return (
    <OutlineMarks state={state} save={save}>
      <div className="course-block">
        {room ? (
          <button
            className="course-choice lens-index-btn"
            aria-label="课程包目录"
            aria-haspopup="dialog"
            title="打开课程包目录"
            onClick={() => {
              close()
              room.open('package')
            }}
          >
            {identity}
          </button>
        ) : (
          <div className="course-choice">{identity}</div>
        )}
      </div>
      <nav className="course-shortcuts" aria-label="课程工具">
        <button
          onClick={() =>
            visit(room, {
              stage: 'map',
              term: 'compiler-' + current.chapter.code + '/' + current.guide.anchor,
            })
          }
        >
          <MapIcon size={18} />
          知识地图
        </button>
        <button onClick={() => visit(room, { stage: 'materials', term: 'homework' })}>
          <ClipboardList size={18} />
          作业清单
        </button>
        <button aria-haspopup="dialog" onClick={() => showMaterials(true)}>
          <FolderOpen size={18} />
          课程资料
        </button>
      </nav>
      {materials && (
        <CourseMaterials
          showPapers={() => {
            showMaterials(false)
            jump(current, undefined, { summary: 'papers' })
          }}
          close={() => showMaterials(false)}
        />
      )}
      <div className="spread side-label">
        <span>课程目录</span>
        <button
          className="here"
          onClick={() => {
            set(current.chapter.code)
            requestAnimationFrame(locate)
          }}
        >
          <LocateFixed size={14} /> 定位本讲
        </button>
      </div>
      <nav ref={list} className="side-scroll" aria-label="课程目录">
        {course.chapters.map((c) => {
          const visible = c.code === expanded
          return (
            <div key={c.code} className={'chapter-group' + (current.chapter === c ? ' selected' : '')}>
              <OutlineRow
                markKey={outlineMarkKey('chapter', c.code)}
                title={c.title}
                className="chapter-row"
                aria-expanded={visible}
                onClick={() => set(visible ? '' : c.code)}
              >
                <span>{c.code === 'exam' ? <GraduationCap size={16} /> : c.code}</span>
                <strong>
                  <Inline text={c.title} />
                </strong>
                {visible ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </OutlineRow>
              {visible && (
                <div className="sections">
                  {groups.get(c.code)!.map((item) => (
                    <OutlineRow
                      markKey={outlineMarkKey('lesson', c.code, item.path)}
                      badge={<LessonTag code={c.code} lesson={item.guide} />}
                      aria-current={item === current ? 'page' : undefined}
                      title={item.guide.title}
                      key={item.id}
                      className={item === current ? 'active' : ''}
                      onClick={() => jump(item)}
                    >
                      {state['done:' + item.id] ? <CheckCircle2 size={13} className="ok" /> : <i />}
                      <span>
                        <Inline text={item.guide.title} />
                      </span>
                    </OutlineRow>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </nav>
      <div className="side-footer">
        <div className="spread">
          <span>学习进度</span>
          <b>
            {done} <small>/ {items.length}</small>
          </b>
        </div>
        <div className="progress-track">
          <div style={{ width: (done / items.length) * 100 + '%' }} />
        </div>
        <button className="link-quiet" onClick={history}>
          <BookOpenCheck size={16} />
          复习错题与收藏
        </button>
      </div>
    </OutlineMarks>
  )
}

export function TermPane({
  current,
  jump,
  selected,
  previous,
  glossary,
}: { selected: string; previous?: () => void; glossary: () => void } & ListProps) {
  const { guide, terms, selectTerm, state, save } = useTeaching()
  const { links } = useCatalog()
  const t = terms.get(selected) || terms.get(guide.terms[0])
  const key = t ? starKey(t.name) : ''
  const starred = !!state[key]
  const see = t ? links.get(t.name)?.filter((v) => v !== current) : []
  return (
    <div className="term-scroll" key={t?.name}>
      <div className="term-selector">
        <div className="spread label-row">
          <h3>
            本讲术语 <span>{guide.terms.length}</span>
          </h3>
          <button className="link-quiet" onClick={glossary}>
            全部术语 <ArrowRight size={14} />
          </button>
        </div>
        <div className="term-chips">
          {guide.terms.map((name) => (
            <button key={name} aria-pressed={name === t?.name} onClick={() => selectTerm(name)}>
              <Inline text={name} />
            </button>
          ))}
        </div>
      </div>
      {t && (
        <section className="term-info">
          {previous && (
            <button className="link-quiet term-back" onClick={previous}>
              ← 上一个词条
            </button>
          )}
          <DefinitionText label={'术语 · ' + t.name}>
            <div className="spread term-title">
              <div>
                <h2>
                  <Inline text={t.name} />
                </h2>
                <span>
                  <Inline text={t.en} />
                </span>
              </div>
              <button
                className={'icon-btn' + (starred ? ' favorited' : '')}
                aria-label={starred ? '取消收藏术语' : '收藏术语'}
                aria-pressed={starred}
                onClick={() => save({ [key]: starred ? null : Date.now() })}
              >
                <Star size={18} fill={starred ? 'currentColor' : 'none'} />
              </button>
            </div>
            <p className="term-body">
              <Marked detectMath text={t.meaning} skip={t.name} />
            </p>
            {t.example && (
              <div className="example-box">
                <h4>
                  <Lightbulb size={16} />
                  举个例子
                </h4>
                <p>
                  <Marked detectMath text={t.example} skip={t.name} />
                </p>
              </div>
            )}
            {t.tip && (
              <div className="trap">
                <h4>
                  <CircleAlert size={15} />
                  易混点
                </h4>
                <p>
                  <Marked detectMath text={t.tip} skip={t.name} />
                </p>
              </div>
            )}
          </DefinitionText>
          {!!see?.length && (
            <div className="term-ref">
              <h4>
                <Link2 size={15} />
                相关讲解
              </h4>
              {see.map((item) => (
                <button className="link-quiet" key={item.id} onClick={() => jump(item, t.name)}>
                  <Inline text={item.guide.title} />
                  <ChevronRight size={14} />
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

export function Notes({ current, history, stored }: { history: () => void; current: Item; stored: boolean }) {
  const { state, save } = useTeaching()
  const key = noteKey(current)
  const [reading, preview] = useState(false)
  return (
    <div className="web-notes">
      <div className="spread note-heading">
        <h3>
          <Inline text={current.guide.title} />
        </h3>
        <button className="link-btn" aria-pressed={reading} onClick={() => preview(!reading)}>
          {reading ? '继续编辑' : '预览排版'}
        </button>
      </div>
      {reading ? (
        <div className="note-preview">
          <Markdown text={String(state[key] || '笔记为空')} />
        </div>
      ) : (
        <textarea
          aria-label="本讲笔记"
          placeholder="写下这一步为什么成立，或留一个问题下次再看…"
          value={String(state[key] || '')}
          onChange={(e) => save({ [key]: e.target.value })}
        />
      )}
      <small>{stored ? '已保存到本机，可在学习记录中导出。' : '暂未保存，请在关闭页面前导出。'}</small>
      <button className="outline-btn" onClick={history}>
        <NotebookPen size={16} />
        全部笔记
      </button>
    </div>
  )
}

export function Finder({
  jump,
  close,
  glossary,
  select,
}: { glossary: boolean; select: (name: string) => void; jump: Jump } & Close) {
  const { passages, course } = useCatalog()
  const { state } = useTeaching()
  const [input, change] = useState('')
  const [only, set] = useState(false)
  const query = norm(input)
  const words = course.terms.filter(
    (t) =>
      (!only || state[starKey(t.name)]) && (!query || termMatch(t, query) || norm(t.meaning).includes(query)),
  )
  const matches = glossary ? [] : searchPassages(passages, query)
  const [view, show] = useState<'lessons' | 'words'>(glossary ? 'words' : 'lessons')
  const exact =
    query && words.some((t) => [t.name, t.en, ...t.aliases].some((label) => norm(label) === query))
  const terms = view === 'words' || !matches.length
  function update(s: string) {
    change(s)
    if (!glossary)
      show(
        s && course.terms.some((t) => [t.name, t.en, ...t.aliases].some((label) => norm(label) === norm(s)))
          ? 'words'
          : 'lessons',
      )
  }
  return (
    <Modal close={close} className="web-dialog finder" title={glossary ? '术语库' : '搜索课程'}>
      <div className="web-filter">
        <div className="web-search row">
          <Search size={18} />
          <input
            type="search"
            data-focus
            aria-label="搜索"
            value={input}
            onChange={(e) => update(e.target.value)}
            placeholder={glossary ? '搜索中文名、别名、英文或释义' : '搜索考点、推演、补讲和术语'}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.key !== 'Enter') return
              // The selected passage moves focus to a summary. Don't toggle it shut with this Enter.
              e.preventDefault()
              if (terms && words.length)
                select(
                  (exact
                    ? words.find((t) => [t.name, t.en, ...t.aliases].some((label) => norm(label) === query))
                    : undefined
                  )?.name || words[0].name,
                )
              else if (matches.length) jump(matches[0].item, undefined, matches[0])
            }}
          />
        </div>
        <div className="segmented">
          {glossary ? (
            <>
              <button aria-pressed={!only} onClick={() => set(false)}>
                全部术语
              </button>
              <button aria-pressed={only} onClick={() => set(true)}>
                <Star size={14} />
                已收藏
              </button>
            </>
          ) : (
            <>
              <button aria-pressed={!terms} disabled={!matches.length} onClick={() => show('lessons')}>
                讲解 {matches.length}
              </button>
              <button aria-pressed={terms} onClick={() => show('words')}>
                术语 {words.length}
              </button>
            </>
          )}
        </div>
      </div>
      <div className="web-list" key={input + String(terms) + String(only)}>
        {terms ? (
          words.length ? (
            [...words]
              .sort((a, b) => {
                if (!query) return 0
                const rank = (t: typeof a) =>
                  [t.name, t.en, ...t.aliases].some((l) => norm(l) === query)
                    ? 0
                    : termMatch(t, query)
                      ? 1
                      : 2
                return rank(a) - rank(b)
              })
              .map((t) => (
                <button key={t.name} onClick={() => select(t.name)}>
                  <span>
                    <b>
                      <Inline text={t.name} />
                    </b>{' '}
                    <small>
                      <Inline text={t.en} />
                    </small>
                    <p>
                      <Prose detectMath text={t.meaning} terms={false} />
                    </p>
                  </span>
                  {!!state[starKey(t.name)] && <Star size={15} />}
                  <ChevronRight size={16} />
                </button>
              ))
          ) : (
            <p className="empty-list">
              {only && !query ? '点词条旁的星号，把要复习的词留在这里。' : '没有匹配的术语。'}
            </p>
          )
        ) : (
          matches.map((t) => (
            <button key={address(t)} onClick={() => jump(t.item, undefined, t)}>
              <span>
                <small>
                  {chapterLabel(t.item.chapter)} ·{' '}
                  {isPaper(t.summary)
                    ? '往年原题'
                    : t.summary === 'exam'
                      ? '考点精讲'
                      : t.extra?.sourcePage
                        ? '原题补讲 · 第 ' + t.extra.sourcePage + ' 页'
                        : t.extra
                          ? '补讲'
                          : t.item.chapter.title}
                </small>
                <b>
                  <Inline text={t.title} />
                </b>
                <p>
                  {t.extra && !norm(t.text).includes(query) && norm(t.extra.question).includes(query)
                    ? t.extra.question
                    : t.text}
                </p>
              </span>
              <ChevronRight size={16} />
            </button>
          ))
        )}
      </div>
    </Modal>
  )
}

export function Records({
  close,
  jump,
  start,
  select,
}: { start: 'wrong' | 'notes' | 'saved'; select: (name: string) => void; jump: Jump } & Close) {
  const { items, course } = useCatalog()
  const { state, save } = useTeaching()
  const [tab, set] = useState(start)
  const notes = items.filter((i) => String(state[noteKey(i)] || '').trim())
  const saved = items.filter((i) => state[pinKey(i)])
  const words = course.terms.filter((t) => state[starKey(t.name)])
  const wrong = items.filter((i) => state['wrong:' + i.id])
  const annotations = exportAnnotations(state, (key) => items.find((i) => i.id === key)?.guide.title)
  const list = tab === 'notes' ? notes : tab === 'saved' ? saved : wrong
  const empty =
    tab === 'notes'
      ? '打开一讲，点「笔记」记下自己的思路。'
      : tab === 'saved'
        ? '用书签收藏讲解，用星号收藏术语。'
        : '做错的随堂题会留在这里，重新答对后自动移出。'
  const output = () => {
    const lines = ['# ' + course.name + ' · 学习记录', '', '## 笔记']
    for (const i of notes) lines.push('### ' + i.guide.title, String(state[noteKey(i)]))
    if (annotations.length) lines.push('## 选文批注', ...annotations)
    lines.push(
      '## 收藏',
      ...saved.map((i) => '- ' + i.guide.title),
      ...words.map((t) => '- ' + t.name + '：' + t.meaning),
      '## 错题',
    )
    for (const i of wrong)
      lines.push(
        '### ' + i.guide.title,
        i.guide.quiz!.q,
        ...i.guide.quiz!.options.map((o, n) => 'ABC'[n] + '. ' + o),
        '答案：' + 'ABC'[i.guide.quiz!.answer] + '。' + i.guide.quiz!.why,
      )
    download(course.name + '-学习记录.md', lines.join('\n\n'))
  }
  return (
    <Modal
      title="学习记录"
      subtitle="进度、笔记和练习只保存在当前浏览器。"
      close={close}
      className="web-dialog records"
    >
      <div className="spread web-filter">
        <div className="segmented">
          <button aria-pressed={tab === 'wrong'} onClick={() => set('wrong')}>
            <Target size={14} />
            错题 {wrong.length}
          </button>
          <button aria-pressed={tab === 'saved'} onClick={() => set('saved')}>
            <Bookmark size={14} />
            收藏 {saved.length + words.length}
          </button>
          <button aria-pressed={tab === 'notes'} onClick={() => set('notes')}>
            <NotebookPen size={14} />
            笔记 {notes.length}
          </button>
        </div>
        <button
          className="link-btn"
          onClick={output}
          disabled={!wrong.length && !saved.length && !words.length && !notes.length && !annotations.length}
        >
          <Download size={16} />
          导出 Markdown
        </button>
      </div>
      <div className="web-list" key={tab}>
        {!list.length && (tab !== 'saved' || !words.length) && (
          <Blank
            title={tab === 'wrong' ? '当前没有错题' : '暂时没有记录'}
            icon={<BookOpen size={28} />}
            text={empty}
          />
        )}
        {list.map((i) => (
          <button
            key={i.id}
            onClick={() => {
              if (tab === 'wrong') save({ ['quiz:' + i.id]: null })
              jump(i)
              if (tab === 'wrong')
                requestAnimationFrame(() =>
                  document.querySelector('.checkpoint')?.scrollIntoView({ block: 'center' }),
                )
            }}
          >
            <span>
              <b>
                <Inline text={i.guide.title} />
              </b>
              <p>
                <Prose
                  terms={false}
                  text={
                    tab === 'wrong'
                      ? i.guide.quiz?.q || ''
                      : tab === 'notes'
                        ? String(state[noteKey(i)])
                        : i.guide.section
                  }
                />
              </p>
            </span>
            {tab === 'wrong' && <small>重新答题</small>}
            <ChevronRight size={16} />
          </button>
        ))}
        {tab === 'saved' &&
          words.map((t) => (
            <button key={t.name} onClick={() => select(t.name)}>
              <Star size={16} />
              <span>
                <b>
                  <Inline text={t.name} />
                </b>{' '}
                <small>
                  <Inline text={t.en} />
                </small>
                <p>
                  <Prose detectMath text={t.meaning} terms={false} />
                </p>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
      </div>
    </Modal>
  )
}

export function Practice({ jump, launch, close }: { jump: Jump; launch: (kind: Activity) => void } & Close) {
  const { groups } = useCatalog()
  const examples = [
    '把 (a∣b)*abb 变成最小 DFA，逐个字符验串。',
    '改一条产生式，看 FIRST、FOLLOW 和预测表怎样变。',
    '跟着移进与归约走一遍，对比四种分析方法。',
    '修改赋值、出口活跃变量与寄存器数，比较指令。',
  ]
  return (
    <Modal
      title="推演练习"
      subtitle="例题和输入都能改，计算在浏览器内完成。"
      close={close}
      className="web-dialog"
    >
      <div className="lab-picker">
        {routes.map((p, n) => (
          <section key={p.lab}>
            <button className="spread" onClick={() => launch(p.lab)}>
              <FlaskConical size={19} />
              <b>{p.title}</b>
              <ArrowRight size={17} />
            </button>
            <p>{examples[n]}</p>
            {groups.has('exam') && (
              <button className="link-quiet" onClick={() => jump(groups.get('exam')![n])}>
                复习「{p.name}」<ChevronRight size={15} />
              </button>
            )}
          </section>
        ))}
      </div>
    </Modal>
  )
}
