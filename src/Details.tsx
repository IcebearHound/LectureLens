import { DefinitionText } from './DefinitionText'
import { termEnglish, termTitle } from './termTokens'
import { ModelSwitch, modelLabel } from './studio/Connection'
import { reader } from './lens/portable'
import { needsLink } from './service'
import { useMemo, useState, useRef, useEffect, type RefObject } from 'react'
import {
  ArrowRight,
  ArrowUp,
  BookA,
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  Copy,
  FileText,
  ImagePlus,
  Lightbulb,
  NotebookPen,
  Pencil,
  Plus,
  Settings2,
  ScanText,
  Sparkles,
  Trash2,
  X,
  Link2,
  Bot,
  ArrowUpRight,
  TriangleAlert,
  BookmarkPlus,
  LibraryBig,
} from 'lucide-react'
import { placeKey, useRoom, type Term, type Panel, type Answer, refLabel } from './model'
import { Marked, NoteEditor, StarTerm, SourceLink, Spinner } from './common'
import { RegionDialog, RegionPreview, type RegionDraft } from './Region'
import { useAtlas, pathTo } from './atlas/model'
import { Prose, Inline, Markdown } from './Prose'

export function RichText({ answer, onReference }: { answer: Answer; onReference?: () => void }) {
  const { go } = useRoom()
  return (
    <div className="formatted">
      <Markdown
        text={answer.text}
        cite={(n) => {
          const ref = answer.refs[n - 1]
          return ref ? onReference || (() => go({ deck: ref.deck, n: ref.page, mode: 'page' })) : undefined
        }}
      />
    </div>
  )
}

export function TermInfo({ item, full = false, close }: { item: Term; full?: boolean; close?: () => void }) {
  const { book, open, go, selectTerm, navigate, config, ask } = useRoom()
  const { data } = useAtlas()
  const first =
    full && Object.hasOwn(data?.firstLook || {}, item.name) ? data?.firstLook?.[item.name] : undefined
  const clue =
    item.source === 'course' && Object.hasOwn(data?.implicit || {}, item.name)
      ? data?.implicit?.[item.name]
      : undefined
  const src = book.decks.find((d) => d.id === item.deck)
  const formal =
    item.lesson &&
    book.terms.find((t) => t.name === item.name && ['course', 'user', 'assist'].includes(t.source))
  const origin = data?.decks.find((d) => d.id === item.deck)?.pages[item.page - 1]
  const related = useMemo(
    () =>
      book.decks.flatMap((d) =>
        d.pages
          .filter(
            (p) => !p.outline && p.terms.includes(item.name) && !(item.deck === d.id && p.n === item.page),
          )
          .map((p) => ({ d, p })),
      ),
    [book, item],
  )
  const [show, set] = useState(false)
  // Show one complementary source up front. A definition or a heading is
  // more useful than a passing mention on an early page of a long book.
  const paired = useMemo(() => {
    const other = src?.kind === 'textbook' ? 'lecture' : 'textbook'
    let best: (typeof related)[number] | undefined
    let score = -1
    for (const candidate of related) {
      const { d, p } = candidate
      if (d.kind !== other) continue
      const s = p.text || p.ocr || ''
      const at = s.indexOf(item.name)
      const def =
        at >= 0 &&
        /^(?:（.{1,35}）|\(.{1,35}\))?\s*(?:是指|是一种|就是|定义为|[:：])/.test(
          s.slice(at + item.name.length),
        )
      const points =
        (def ? 8 : 0) +
        (p.title.includes(item.name) ? 4 : 0) +
        Math.min(3, p.hits.filter((h) => h[0] === item.name).length)
      if (points > score) {
        score = points
        best = candidate
      }
    }
    return best
  }, [related, src, item])
  const choose = full ? (term: string) => navigate('terms', term) : selectTerm
  return (
    <section className="term-info">
      <DefinitionText label={'术语 · ' + item.name}>
        <div className="spread term-title">
          <div>
            <h2>
              <Inline text={termTitle(item)} />
            </h2>
            {termEnglish(item) && (
              <span lang="en">
                <Inline text={termEnglish(item)} />
              </span>
            )}
          </div>
          <div className="row">
            {!reader && !formal && (
              <button
                className="icon-btn edit-term"
                title="编辑术语"
                aria-label="编辑术语"
                onClick={() => open('custom', item)}
              >
                <Pencil size={15} />
              </button>
            )}
            {!item.lesson && <StarTerm name={item.name} />}
          </div>
        </div>
        {item.translation && <small className="origin">中文释义 · 根据课件整理</small>}
        {!item.translation && item.source !== 'course' && (
          <small className="origin">
            {item.lesson
              ? item.lesson.basis === 'inferred'
                ? '精讲补充 · 原文未命名'
                : '精讲释义 · 原文有此名称'
              : item.source === 'user'
                ? '我的词条'
                : item.source === 'assist'
                  ? 'AI 辅助 · 已确认'
                  : item.source === 'definition'
                    ? src?.kind === 'textbook'
                      ? '教材定义'
                      : '课件定义'
                    : item.source === 'scan'
                      ? '图片识字 · 请对照原稿'
                      : item.support === 'fragment'
                        ? '原文片段可能不完整 · 请核对原图'
                        : item.support === 'mention'
                          ? '课件仅提及 · 未找到独立定义'
                          : '相关原文 · 需结合上下文'}
            {item.aligned && ' · 对照 PPTX 原段落'}
          </small>
        )}
        <p className="term-body">
          {item.lesson ? (
            <Prose detectMath text={item.meaning} skip={item.name} choose={choose} />
          ) : (
            <Marked detectMath text={item.meaning} skip={item.name} choose={choose} />
          )}
        </p>
        {item.translation && (
          <details className="term-original">
            <summary>{item.source === 'scan' ? '英文识别片段 · 请对照原图' : '英文原文摘录'}</summary>
            <p lang="en">{item.translation.original}</p>
          </details>
        )}
        {item.lesson && (
          <>
            {item.lesson.quote && (
              <blockquote className="lesson-quote">
                P{item.page} · <Inline text={item.lesson.quote} />
              </blockquote>
            )}
            <div className="lesson-terms-actions">
              {full && item.article && (
                <button
                  className="link-btn"
                  onClick={() =>
                    go({ deck: item.deck, article: item.article, mode: 'lesson', n: 1 }, item.name)
                  }
                >
                  回到这节精讲 <ArrowRight size={14} />
                </button>
              )}
              {!reader && !formal && (
                <button className="link-btn" onClick={() => open('custom', item)}>
                  核对后加入术语库
                </button>
              )}
            </div>
          </>
        )}
        {origin?.contrasts?.length && (
          <button
            className="link-btn"
            onClick={() => {
              close?.()
              navigate('map', pathTo(item.deck, item.page))
            }}
          >
            <ScanText size={16} /> 对照原稿的{origin.variant || '限定词'} <ArrowRight size={15} />
          </button>
        )}
        {first?.length ? (
          <div className="first-look">
            <Lightbulb size={16} /> <b>建议先学</b> <span>{first.join(' · ')}</span>
          </div>
        ) : null}
        {clue && src && (
          <div className="term-clue">
            <h4>
              <ScanText size={16} />
              隐含概念 · {clue.kind}
            </h4>
            <p>
              <Marked text={clue.reason} skip={item.name} choose={choose} />
            </p>
            <button
              className="link-btn"
              onClick={() => {
                close?.()
                navigate('map', pathTo(clue.deck, clue.n) + (clue.step ? '/' + clue.step : ''))
              }}
            >
              对照第 {Number(src.code)} 章 · P{clue.n}
              {clue.step ? ' · 第 ' + clue.step + ' 步' : ''}
              <ArrowRight size={14} />
            </button>
            <details key={item.name}>
              <summary>
                <ChevronDown size={15} />
                <Inline text={clue.question} />
              </summary>
              <p>
                <Marked text={clue.answer} skip={item.name} choose={choose} />
              </p>
            </details>
          </div>
        )}
        {item.example && (
          <div className="example-box">
            <h4>
              <Lightbulb size={16} />
              举个例子
            </h4>
            <p>
              {item.lesson ? (
                <Prose detectMath text={item.example} skip={item.name} choose={choose} />
              ) : (
                <Marked detectMath text={item.example} skip={item.name} choose={choose} />
              )}
            </p>
          </div>
        )}
        {item.tip && (
          <div className="trap">
            <h4>
              <CircleHelp size={16} />
              易混点
            </h4>
            <p>
              <Marked detectMath text={item.tip} skip={item.name} choose={choose} />
            </p>
          </div>
        )}
      </DefinitionText>
      {(src || related.length > 0) && (
        <div className="term-ref">
          <div className="spread">
            <h4>
              <Link2 size={15} />
              关联资料
            </h4>
            {related.length > (paired ? 1 : 0) && (
              <button className="link-quiet" onClick={() => set(!show)}>
                {show ? '收起' : '另 ' + (related.length - (paired ? 1 : 0)) + ' 页'}
                <ChevronDown size={13} className={show ? 'up' : ''} />
              </button>
            )}
          </div>
          {src && <SourceLink deck={src} n={item.page} term={item.name} />}
          {paired && <SourceLink deck={paired.d} n={paired.p.n} term={item.name} />}
          {show && (
            <div className="term-locations">
              {related
                .filter((r) => r !== paired)
                .map(({ d, p }) => (
                  <SourceLink key={d.id + p.n} deck={d} n={p.n} term={item.name}>
                    {refLabel(d, p.n)} · <Inline text={p.title} />
                  </SourceLink>
                ))}
            </div>
          )}
        </div>
      )}
      {full && (
        <div className="row detail-actions">
          {src && (
            <button
              className="primary-btn"
              onClick={() => go({ deck: src.id, n: item.page, mode: 'page' }, item.name)}
            >
              <BookOpen size={16} />
              查看原页
            </button>
          )}
          <button className="outline-btn" onClick={() => navigate('review', item.name)}>
            <BookmarkPlus size={16} />
            复习这个词
          </button>
        </div>
      )}
      {(!reader || (!needsLink() && config.enabled)) && !full && !item.example && (
        <div className="model-action">
          <button className="outline-btn more-help" onClick={() => ask('请用例子解释' + item.name)}>
            <Sparkles size={15} />
            {config.enabled ? '请助教举例' : '查阅相关内容'}
          </button>
          {config.enabled && <ModelSwitch />}
        </div>
      )}
    </section>
  )
}

function TermPane() {
  const { book, names, terms, term, selectTerm, navigate, open, showPanel, page, rendered, guided } =
    useRoom()
  const scroll = useRef<HTMLDivElement>(null)
  const [expanded, show] = useState(false)
  const crowded = names.length > 8
  const list = expanded || !crowded ? names : names.slice(0, 6)
  if (crowded && !expanded && term && names.includes(term.name) && !list.includes(term.name))
    list.push(term.name)
  useEffect(() => {
    show(false)
    if (scroll.current) scroll.current.scrollTop = 0
  }, [term])
  return (
    <>
      <div className="term-scroll" ref={scroll}>
        <div className="term-selector">
          <div className="spread label-row">
            <h3>
              {rendered && guided && names.length > page.terms.length
                ? '本节术语'
                : rendered && names.length && !page.terms.length
                  ? '相关术语'
                  : '本页术语'}{' '}
              <span>{names.length}</span>
            </h3>
            <button className="link-quiet" onClick={() => navigate('terms', term?.name)}>
              全部术语 <ArrowRight size={14} />
            </button>
          </div>
          {names.length ? (
            <div className="term-chips">
              {list.map((n) => (
                <button
                  key={n}
                  title={terms.get(n)?.translation ? n : undefined}
                  aria-pressed={term?.name === n}
                  onClick={() => {
                    show(false)
                    selectTerm(n)
                  }}
                >
                  <Inline text={terms.get(n)?.translation?.name || n} />
                </button>
              ))}
              {crowded && (
                <button className="more-terms" aria-expanded={expanded} onClick={() => show(!expanded)}>
                  {expanded ? '收起' : '另 ' + (names.length - list.length) + ' 个'}
                  <ChevronDown size={13} className={expanded ? 'up' : ''} />
                </button>
              )}
            </div>
          ) : null}
        </div>
        {term ? (
          <TermInfo key={term.name} item={term} />
        ) : (
          <div className="no-terms">
            <BookA size={30} />
            <h3>本页还没有词条</h3>
            {reader ? (
              <button className="outline-btn" onClick={() => navigate('terms')}>
                浏览术语库
              </button>
            ) : (
              <>
                <p>可以手动补充术语，或从课程术语库里查找。</p>
                <button className="outline-btn" onClick={() => open('custom')}>
                  <Plus size={16} />
                  添加术语
                </button>
              </>
            )}
          </div>
        )}
        {!reader && book.terms.length > 0 && term && (
          <button className="add-word link-quiet" onClick={() => open('custom')}>
            <Plus size={15} />
            添加术语
          </button>
        )}
      </div>
      {!reader && (
        <button className="ask-entry" onClick={() => showPanel('chat')}>
          <Sparkles size={17} />
          <span>针对本页提问…</span>
          <b>
            <ArrowUp size={18} />
          </b>
        </button>
      )}
    </>
  )
}

function Reply({ answer, q }: { answer: Answer; q: string }) {
  const { book, notice, selectTerm, save, state, place, go, navigate } = useRoom()
  const [copied, set] = useState(false)
  const key = 'note:' + placeKey(place)
  const saveNote = () => {
    const before = (state[key] as string) || ''
    save({ [key]: (before + '\n\n' + q + '\n' + answer.text).trim(), ['time:' + key]: Date.now() })
    notice('回答已添加到本页笔记')
  }
  return (
    <div className="reply">
      <div className="spread reply-label">
        <span>
          {answer.mode === 'local' ? <LibraryBig size={15} /> : <Sparkles size={15} />}
          {answer.mode === 'model' ? 'AI 助教' : answer.mode === 'local' ? '本地查阅' : '已缓存的回答'}
        </span>
        <div className="row">
          <button className="icon-btn" aria-label="存到笔记" title="存到笔记" onClick={saveNote}>
            <NotebookPen size={15} />
          </button>
          <button
            className="icon-btn"
            aria-label="复制回答"
            title="复制回答"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(answer.text)
                set(true)
                setTimeout(() => set(false), 1600)
              } catch {
                notice('复制失败，请手动选择文字复制')
              }
            }}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
        </div>
      </div>
      <RichText answer={answer} />
      {answer.terms.length > 0 && (
        <div className="reply-terms">
          {answer.terms.map((t) => (
            <button key={t} onClick={() => selectTerm(t)}>
              {t} <ArrowUpRight size={12} />
            </button>
          ))}
        </div>
      )}
      {answer.lessons?.map(
        (l) =>
          book.decks.find((d) => d.id === l.deck)?.guides[l.n - 1] && (
            <button
              className="reply-lesson"
              key={l.deck + ':' + l.n}
              onClick={() => go({ deck: l.deck, mode: 'guide', n: l.n })}
            >
              <BookOpen size={15} />
              <span>
                精讲 · <Inline text={l.title} />
              </span>
              <ArrowRight size={14} />
            </button>
          ),
      )}
      <div className="reply-refs">
        {answer.refs.map((r, i) => {
          const d = book.decks.find((d) => d.id === r.deck)
          if (!d) return null
          return r.step ? (
            <button
              className="source-link"
              key={d.id + ':' + r.page}
              onClick={() => navigate('map', pathTo(d.id, r.page) + '/' + r.step)}
            >
              <span>
                [{i + 1}] {refLabel(d, r.page)} · 第 {r.step} 步
              </span>
              <ArrowUpRight size={14} />
            </button>
          ) : (
            <SourceLink deck={d} n={r.page} key={d.id + r.page}>
              [{i + 1}] {refLabel(d, r.page)}
            </SourceLink>
          )
        })}
      </div>
    </div>
  )
}

// Only opening the assistant should take focus. A page change resets the
// conversation below, but leaves the keyboard with the reader.
export function ChatPane({ thread }: { thread?: string }) {
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (innerWidth > 980) field.current?.focus({ preventScroll: true })
  }, [])
  return <ChatThread key={thread} field={field} />
}

function ChatThread({ field }: { field: RefObject<HTMLTextAreaElement | null> }) {
  const { config, term, chat, clearChat, ask, open, usage, deck, page, guided, guide, book } = useRoom()
  const [input, setInput] = useState('')
  const [image, attach] = useState(false)
  const [offline, local] = useState(false)
  const [draft, pick] = useState<RegionDraft>()
  const scroll = useRef<HTMLDivElement>(null)
  const sending = chat.some((c) => c.pending)
  const remote = config.enabled && !offline
  const vision = !reader && remote && config.provider !== 'mcp'
  const sendQuestion = (text: string) => {
    if (sending) return
    void ask(text, { image: image && vision, localOnly: !remote })
    setInput('')
    attach(false)
  }
  useEffect(() => {
    const feed = scroll.current
    if (!feed || !chat.length) return
    const latest = chat.at(-1)
    if (latest?.pending && latest.region) local(!latest.model && config.enabled)
    const answer = latest?.region ? feed.lastElementChild : feed.lastElementChild?.querySelector('.reply')
    if (answer) feed.scrollTop += answer.getBoundingClientRect().top - feed.getBoundingClientRect().top - 12
    else feed.scrollTop = feed.scrollHeight
  }, [chat])
  useEffect(() => {
    if (!vision) attach(false)
  }, [vision])
  const send = () => {
    if (!input.trim() || sending) return
    sendQuestion(input)
    if (field.current) field.current.style.height = 'auto'
  }
  const table = !guided && page.tables?.[0]
  const questions = [
    guided && guide.summary ? '总结本页要点' : '这页在讲什么？',
    term ? '举例解释' + term.name : '',
    !reader && !remote && table ? '查表：行 ' + table[1][0] + '，列 ' + table[0][1] : '',
    !reader && !remote && guide.quiz && guided ? '考考我，出一道题' : remote ? '一步步解释这里的推导' : '',
  ].filter(Boolean)
  return (
    <>
      <div className="chat-top spread">
        {config.enabled ? (
          <div className="chat-modes">
            <button aria-pressed={!remote} onClick={() => local(true)}>
              本地查阅
            </button>
            <button aria-pressed={remote} onClick={() => local(false)} title={modelLabel(config)}>
              AI 问答
            </button>
            <button aria-label="模型设置" onClick={() => open('settings')}>
              <Settings2 size={15} />
            </button>
          </div>
        ) : (
          <button onClick={() => open('settings')} aria-label="本地查阅 · 打开问答设置" title="打开问答设置">
            <i />
            本地查阅
            <Settings2 size={15} />
          </button>
        )}
        {chat.length > 0 ? (
          <button
            className="icon-btn"
            disabled={sending}
            title="清空本页对话"
            aria-label="清空本页对话"
            onClick={clearChat}
          >
            <Trash2 size={15} />
          </button>
        ) : (
          <small>
            今日调用 {usage.calls}
            {config.budget != null ? ' / ' + config.budget : ''}
          </small>
        )}
      </div>
      <div className="chat-feed" ref={scroll} aria-live="polite">
        {chat.length === 0 ? (
          <div className="chat-intro">
            <div>
              <Bot size={28} />
            </div>
            <h3>{remote ? '对这页还有疑问？' : '先查课件，再问 AI'}</h3>
            <p>
              {reader
                ? remote
                  ? '只发送问题、本页文字、相关讲义和最近两轮问答，不发送课程包、图片或个人批注。'
                  : '本地查阅会列出本页摘录和相关词条。接入模型后可继续追问。'
                : remote
                  ? '提问时只发送相关文字片段和最近两轮模型对话。原页图片需要单独勾选。'
                  : book.terms.length
                    ? '从本课的 ' + book.terms.length + ' 个术语、精讲和原稿中查找答案，不调用模型。'
                    : '在本课的原稿中查找答案，不调用模型。'}
            </p>
            {!config.enabled && (
              <button className="link-btn" onClick={() => open('settings')}>
                接入 AI 模型 <ArrowRight size={15} />
              </button>
            )}
            <div className="prompt-list">
              {questions.map((q) => (
                <button key={q} onClick={() => sendQuestion(q)}>
                  {q}
                  <ArrowUpRight size={16} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          chat.map((c, i) => (
            <div key={i} className="turn">
              <div className="query">
                {c.region && reader ? (
                  <RegionPreview region={c.region} />
                ) : c.region ? (
                  <button
                    className="open-crop"
                    onClick={() => pick({ q: c.q, region: c.region })}
                    title="查看或调整选区"
                  >
                    <RegionPreview region={c.region} />
                  </button>
                ) : (
                  c.image && <ImagePlus size={15} />
                )}{' '}
                <Markdown text={c.q} />
              </div>
              {c.pending ? (
                <Spinner>{c.model ? '助教正在思考…' : '检索本课内容…'}</Spinner>
              ) : c.answer ? (
                <>
                  <Reply q={c.q} answer={c.answer} />
                  {config.enabled &&
                    !c.model &&
                    (!c.region || config.provider !== 'mcp') &&
                    i === chat.length - 1 && (
                      <button
                        className="link-btn follow-ai"
                        onClick={() => {
                          if (c.region) {
                            pick({ q: c.q, region: c.region })
                            return
                          }
                          local(false)
                          setInput(c.q)
                          field.current?.focus()
                        }}
                      >
                        <Sparkles size={14} />用 AI 继续追问
                      </button>
                    )}
                </>
              ) : (
                <div className="chat-error">
                  <TriangleAlert size={17} />
                  {c.error}
                  <div>
                    {c.region && reader ? (
                      <span>请在原页重新框选后发送。</span>
                    ) : (
                      <button
                        className="link-btn"
                        disabled={sending}
                        onClick={() => {
                          if (c.region) {
                            pick({ q: c.q, region: c.region })
                            return
                          }
                          setInput(c.q)
                          attach(c.image && vision)
                          field.current?.focus()
                        }}
                      >
                        重新编辑
                      </button>
                    )}
                    <button className="link-btn" onClick={() => open('settings')}>
                      设置
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>
      <div className="composer">
        <div className="chat-context">
          <FileText size={14} />
          <span title={refLabel(deck, page.n)}>{refLabel(deck, page.n)}</span>
          {!reader && (
            <button
              title="选择原稿中的一部分查阅或提问"
              onClick={() => pick({ q: input })}
              disabled={sending}
            >
              <ScanText size={14} />
              框选
            </button>
          )}
          {vision && (
            <button
              title="将这张原稿图片一起发给模型（包含页内全部内容）"
              aria-pressed={image}
              onClick={() => attach(!image)}
            >
              <ImagePlus size={14} />
              {image ? '已附原页' : '附原页'}
            </button>
          )}
        </div>
        <div>
          <textarea
            ref={field}
            rows={2}
            aria-label="输入问题"
            value={input}
            placeholder={remote ? '向 AI 助教提问…' : '在本课中查找…'}
            onChange={(e) => {
              setInput(e.target.value)
              e.target.style.height = 'auto'
              e.target.style.height = Math.min(144, e.target.scrollHeight) + 'px'
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
          />
          <button
            className="send-btn"
            aria-label="发送问题"
            disabled={!input.trim() || sending}
            onClick={send}
          >
            <ArrowUp size={17} />
          </button>
        </div>
      </div>
      <div className="chat-meta">
        {remote ? (
          <>
            <ModelSwitch disabled={!!sending} />
            {image ? <span>将发送整张原页图片，请确认没有隐私内容</span> : <> · 今日 {usage.calls} 次</>}
          </>
        ) : (
          '本机检索 · 不调用 AI'
        )}
        {!remote && !config.enabled && <button onClick={() => open('settings')}>模型设置</button>}
      </div>
      {draft && (
        <RegionDialog
          initial={draft}
          close={() => pick(undefined)}
          submitted={(remote) => {
            local(!remote && config.enabled)
            setInput('')
            attach(false)
            if (field.current) field.current.style.height = 'auto'
          }}
        />
      )}
    </>
  )
}

export function Inspector() {
  const { place, guide, page, guided, panel, changePanel, showRight, toggleRight, navigate, open } = useRoom()
  const key = placeKey(place)
  return (
    <aside aria-label="学习助手" className={'inspector' + (showRight ? '' : ' hidden')}>
      <div className="pane-tabs">
        {(
          [
            ['terms', '术语解析', BookA],
            ['chat', 'AI 助教', Sparkles],
            ['notes', '笔记', NotebookPen],
          ] as const
        ).map(([key, title, Icon]) => (
          <button
            key={key}
            onClick={() =>
              key === 'chat' && reader && needsLink() ? open('settings') : changePanel(key as Panel)
            }
            aria-pressed={panel === key}
          >
            <Icon size={16} />
            {title}
          </button>
        ))}
        <button className="icon-btn drawer-close" aria-label="关闭学习助手" onClick={toggleRight}>
          <X size={18} />
        </button>
      </div>
      {panel === 'terms' ? (
        <TermPane key={key} />
      ) : panel === 'chat' ? (
        <ChatPane thread={key} />
      ) : (
        <div className="notes-pane">
          <NoteEditor key={key} place={place} title={guided ? guide.title : page.title} />
          <button className="link-btn" onClick={() => navigate('notes')}>
            全部笔记 <ArrowRight size={15} />
          </button>
        </div>
      )}
    </aside>
  )
}
