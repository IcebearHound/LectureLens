import { useEffect, useState } from 'react'
import { ArrowRight, Check, Cog, Copy, RefreshCw, ShieldCheck } from 'lucide-react'
import {
  api,
  errorText,
  imgUrl,
  lessonPlace,
  resolvePlace,
  RoomContext,
  useRoom,
  type Place,
  type Study,
} from '../model'
import { Modal, Spinner } from '../common'
import { PageImage } from '../lens/Media'
import { Inline, Prose } from '../Prose'
import { Checkpoint } from '../Teaching'
import { StudioLesson } from './Reader'
import { lessonTerm, ranges, type Article } from './types'
import './agent.css'

type Draft = { deck: string; lesson: Article; published: boolean; stale: boolean }
type Summary = {
  id: string
  title: string
  deck: string
  pages: number[]
  visuals: number
  steps: number
  terms: number
  stale: boolean
  created: number
}
type ConnectionInfo = { author: Record<string, { command: string; args: string[] }> }

export function CopyBlock({ title, text }: { title: string; text: string }) {
  const [status, set] = useState('复制')
  useEffect(() => set('复制'), [text])
  return (
    <section className="agent-code">
      <div className="spread">
        <h3>{title}</h3>
        <button
          type="button"
          className="link-btn"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text)
              set('已复制')
            } catch {
              set('请选中文本复制')
            }
          }}
        >
          <Copy size={15} />
          {status}
        </button>
      </div>
      <pre>{text}</pre>
    </section>
  )
}

function Setup({ info }: { info: ConnectionInfo }) {
  const [images, allow] = useState(false)
  const [pack, bundle] = useState(false)
  const [toml, toggle] = useState(false)
  const [name, entry] = Object.entries(info.author)[0]
  const value = {
    ...entry,
    args: [...entry.args, ...(images ? ['--images'] : []), ...(pack ? ['--export'] : [])],
  }
  const config = toml
    ? '[mcp_servers.' + name + ']\ncommand = "node"\nargs = ' + JSON.stringify(value.args)
    : JSON.stringify({ mcpServers: { [name]: value } }, null, 2)
  return (
    <section className="agent-config">
      <h3>
        <Cog size={17} />让 Agent 编排这门课
      </h3>
      <p>保持本机版运行。把配置合并到支持 stdio 的客户端并重新连接，需要 Node.js 24。每门课使用独立入口。</p>
      <div className="agent-choices">
        <label>
          <input type="checkbox" checked={images} onChange={(e) => allow(e.target.checked)} />
          允许读取教学页原图
        </label>
        <label>
          <input type="checkbox" checked={pack} onChange={(e) => bundle(e.target.checked)} />
          允许打包 .lens
        </label>
      </div>
      <p className="subtle">
        <ShieldCheck size={15} />{' '}
        默认可读课件文字、已公开到课程的精讲和草稿，可写新版本。不能修改原稿、代你发布或调用你的模型连接。
        {images ? '原图可能含私人信息，请只授予可信客户端。' : ''}
        {pack ? '课程包包含全部原文件（含教材、作业和实验），不含个人学习记录。' : ''}
      </p>
      <div className="agent-format">
        <button aria-pressed={!toml} onClick={() => toggle(false)}>
          通用 JSON
        </button>
        <button aria-pressed={toml} onClick={() => toggle(true)}>
          Codex TOML
        </button>
      </div>
      <CopyBlock title="MCP 配置" text={config} />
      <CopyBlock
        title="发给 Agent 的任务"
        text={
          '请通过 ' +
          name +
          ' 制作一节互动精讲。先调用 author_guide、course_overview 和 plan_sections，选一段尚未讲透的内容，按需读取原页。把关键过程做成能操作的分步推演，附带可追溯的引证、术语、完整算例和自测。校验后保存草稿、检查遗漏，并给我本机预览链接。'
        }
      />
      <p className="subtle">
        如用云端 Agent，请先核对客户端的数据发送设置。取消权限时请更新客户端配置并重连。
      </p>
    </section>
  )
}

function Preview({
  data,
  close,
  published,
}: {
  data: Draft
  close: () => void
  published: () => Promise<void>
}) {
  const room = useRoom()
  const { lesson: a, deck: did } = data
  const [place, move] = useState<Place>({ mode: 'lesson', n: 1, deck: did, article: a.id })
  const [term, select] = useState('')
  const [source, show] = useState(0)
  const [state, save] = useState<Study>({})
  const [busy, wait] = useState(false)
  const [err, report] = useState('')
  const deck = room.book.decks.find((d) => d.id === did)
  if (!deck) return <p>原课件已不在本课程中。</p>
  const book = { ...room.book, decks: [{ ...deck, lessons: [a] }] }
  const context = resolvePlace(book, place)
  const terms = new Map(room.terms)
  for (const t of a.terms) terms.set(t.name, lessonTerm(t, deck.id, a.id))
  const entry = terms.get(term)
  const commit = async () => {
    wait(true)
    try {
      if (!data.published)
        await api('course/' + room.course.id + '/author/draft/' + a.id + '/publish', { confirm: true })
      await published()
      room.go(lessonPlace({ ...deck, lessons: [a] }, 1))
    } catch (e) {
      report(errorText(e))
      wait(false)
    }
  }
  return (
    <Modal
      className="agent-preview"
      title="精讲预览"
      subtitle={deck.title}
      actions={
        <button className="primary-btn" type="button" disabled={busy || data.stale} onClick={commit}>
          {busy ? <Spinner /> : <Check size={15} />}
          {data.published ? '打开精讲' : '加入课程'}
        </button>
      }
      close={close}
    >
      {err && <p className="form-error">{err}</p>}
      <div className="preview-info">
        {data.stale
          ? '原课件有更新，请先重新核对。'
          : data.published
            ? '已加入课程。'
            : '草稿 · 试答不记进度，加入后保留已有精讲。'}
      </div>
      <RoomContext.Provider
        value={{
          ...room,
          ...context,
          book,
          state,
          terms,
          selectTerm: select,
          go: (p) => (p.mode === 'lesson' ? move(p) : show(p.n)),
          save: (patch) => save((prev) => ({ ...prev, ...patch })),
        }}
      >
        <div className="agent-stage">
          <StudioLesson unit={a} preview />
          <Checkpoint />
        </div>
        {entry && (
          <Modal title={term} close={() => select('')}>
            <div className="modal-content">
              <Prose text={entry.meaning} skip={term} />
              {entry.example && (
                <p>
                  <Prose text={entry.example} skip={term} />
                </p>
              )}
            </div>
          </Modal>
        )}
        {source > 0 && (
          <Modal title={'原稿 · P' + source} className="article-zoom" close={() => show(0)}>
            <PageImage src={imgUrl(did, source)} alt="原稿" />
          </Modal>
        )}
      </RoomContext.Provider>
    </Modal>
  )
}

export function AgentPanel({
  sync,
  initial,
}: {
  sync: (changed?: boolean) => Promise<void>
  initial?: string
}) {
  const { course, book } = useRoom()
  const [info, configure] = useState<ConnectionInfo>()
  const [drafts, update] = useState<Summary[]>()
  const [selected, select] = useState<Draft>()
  const [busy, wait] = useState('')
  const [err, report] = useState('')
  const base = 'course/' + course.id + '/'
  const list = async () => {
    const { drafts } = await api<{ drafts: Summary[] }>(base + 'author/drafts', {})
    update(drafts)
  }
  const open = async (id: string) => select(await api<Draft>(base + 'author/draft/' + id))
  const request = async (fn: () => Promise<unknown>) => {
    report('')
    wait('正在读取草稿…')
    try {
      await fn()
    } catch (e) {
      report(errorText(e))
    } finally {
      wait('')
    }
  }
  useEffect(() => {
    void request(() =>
      Promise.all([
        api<ConnectionInfo>(base + 'atlas/connect').then(configure),
        list(),
        initial && open(initial),
      ]),
    )
  }, [base, initial])
  return (
    <div className="authoring">
      <div className="spread studio-row">
        <h3>待预览的精讲 {drafts?.length ?? ''}</h3>
        <button className="link-btn" disabled={!!busy} onClick={() => void request(list)}>
          <RefreshCw size={15} />
          刷新草稿
        </button>
      </div>
      {err && (
        <p className="form-error" role="alert">
          {err}
        </p>
      )}
      {busy && <Spinner>{busy}</Spinner>}
      {drafts?.map((a) => (
        <button
          key={a.id}
          className="agent-draft"
          disabled={!!busy}
          onClick={() => void request(() => open(a.id))}
        >
          <span>
            <strong>
              <Inline text={a.title} />
            </strong>
            <small>
              {book.decks.find((d) => d.id === a.deck)?.title} · {ranges(a.pages)} · {a.steps} 步 ·{' '}
              {a.visuals} 幅互动图 · {a.terms} 个术语{a.stale ? ' · 需更新' : ''}
            </small>
          </span>
          <span>
            预览 <ArrowRight size={15} />
          </span>
        </button>
      ))}
      {!drafts?.length && !busy && (
        <p className="subtle">连接 Agent 后，保存的草稿会出现在这里。先试一讲，再决定是否加入课程。</p>
      )}
      {info?.author && <Setup info={info} />}
      {selected && <Preview data={selected} close={() => select(undefined)} published={() => sync(true)} />}
    </div>
  )
}
