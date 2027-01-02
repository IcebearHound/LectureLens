import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, X, LoaderCircle, ChevronRight, Star, FileSymlink } from 'lucide-react'
import { type Deck, useRoom, refLabel, type Place, placeKey } from './model'
import { Inline, Markdown } from './Prose'
export { Marked } from './Prose'

export function Brand() {
  return (
    <div className="brand">
      <img src={import.meta.env.BASE_URL + 'mark.svg'} alt="" width="36" height="36" />
      <span>LectureLens</span>
    </div>
  )
}
export function Spinner({ children }: { children?: ReactNode }) {
  return (
    <span className="spinner" role="status">
      <LoaderCircle className="spin" size={19} />
      {children}
    </span>
  )
}
export function Modal({
  title,
  close,
  children,
  className = '',
  subtitle,
  actions,
}: {
  title: string
  close: () => void
  children: ReactNode
  className?: string
  subtitle?: string
  actions?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  // Close while the dialog is still mounted so the browser restores its opener's focus.
  useLayoutEffect(() => {
    const node = ref.current!
    node.showModal()
    const field = node.querySelector<HTMLElement>('[data-focus]')
    if (field) field.focus()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={'modal ' + className}
      aria-label={title}
      onCancel={(e) => {
        // React bubbles cancel events through nested dialogs. Escape should
        // dismiss a question without closing the underlying step reader.
        e.stopPropagation()
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const r = ref.current!.getBoundingClientRect()
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
        }
      }}
    >
      <header>
        <div>
          <h2>
            <Inline text={title} />
          </h2>
          {subtitle && (
            <p>
              <Inline text={subtitle} />
            </p>
          )}
        </div>
        {actions}
        <button className="icon-btn" aria-label="关闭" onClick={close}>
          <X size={20} />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function Blank({
  icon,
  title,
  text,
  children,
}: {
  icon: ReactNode
  title: string
  text: string
  children?: ReactNode
}) {
  return (
    <section className="blank">
      <div>{icon}</div>
      <h2>{title}</h2>
      <p>{text}</p>
      {children}
    </section>
  )
}
export function Toggle({ on, label, click }: { on: boolean; label: string; click: () => void }) {
  return (
    <button role="switch" aria-checked={on} className="toggle" onClick={click}>
      <i />
      {label}
    </button>
  )
}
export function StarTerm({ name, label = false }: { name: string; label?: boolean }) {
  const { state, save, notice } = useRoom(),
    key = 'star:' + name
  const isSaved = !!state[key]
  const text = isSaved ? '取消收藏术语' : '收藏术语'
  return (
    <button
      className={(label ? 'outline-btn' : 'icon-btn') + (isSaved ? ' favorited' : '')}
      title={text}
      aria-label={text}
      aria-pressed={isSaved}
      onClick={() => {
        save({ [key]: isSaved ? null : Date.now() })
        notice(isSaved ? '已取消收藏' : '已收藏「' + name + '」')
      }}
    >
      <Star size={18} fill={isSaved ? 'currentColor' : 'none'} />
      {label && (isSaved ? '已收藏' : '收藏')}
    </button>
  )
}
export function SourceLink({
  deck,
  n,
  children,
  term,
}: {
  deck: Deck
  n: number
  children?: ReactNode
  term?: string
}) {
  const { go } = useRoom()
  return (
    <button
      className="source-link"
      onClick={() => go({ deck: deck.id, n, mode: 'page' }, term)}
      title={deck.title + ' · 第 ' + n + ' 页'}
    >
      <FileSymlink size={15} />
      <span>{children || refLabel(deck, n)}</span>
      <ChevronRight size={15} />
    </button>
  )
}

export function NoteEditor({ place, title }: { place: Place; title: string }) {
  const { state, save } = useRoom()
  const key = 'note:' + placeKey(place)
  const [preview, setPreview] = useState(false)
  const [draft, setDraft] = useState((state[key] as string) || '')
  const prev = useRef(draft)
  useEffect(() => {
    // A cloud pull may change the open note. Never replace an unsaved draft.
    if (draft !== prev.current) return
    const saved = (state[key] as string) || ''
    prev.current = saved
    setDraft(saved)
  }, [state[key]])
  const persist = () => {
    if (prev.current !== draft) {
      prev.current = draft
      save({ [key]: draft.trim() ? draft : null, ['time:' + key]: draft.trim() ? Date.now() : null })
    }
  }
  const latest = useRef(persist)
  latest.current = persist
  useEffect(() => {
    const handle = setTimeout(persist, 450)
    return () => clearTimeout(handle)
  }, [draft])
  useEffect(() => {
    const flush = () => latest.current()
    addEventListener('pagehide', flush)
    return () => {
      removeEventListener('pagehide', flush)
      flush()
    }
  }, [])
  const text = (state[key] || '') === draft
  return (
    <div className="note-editor">
      <div className="spread note-heading">
        <h3>
          <Inline text={title} />
        </h3>
        <button className="link-btn" aria-pressed={preview} onClick={() => setPreview(!preview)}>
          {preview ? '继续编辑' : '预览排版'}
        </button>
      </div>
      {preview ? (
        <div className="note-preview">
          <Markdown text={draft || '笔记为空'} />
        </div>
      ) : (
        <textarea
          value={draft}
          placeholder="记下你的理解、疑问或解题步骤…"
          aria-label="本页笔记"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={persist}
        />
      )}
      <small>
        {draft && !text ? (
          <Spinner>正在保存…</Spinner>
        ) : (
          <>
            <Check size={14} /> {draft ? '已记入本页笔记' : '自动保存到本机'}
          </>
        )}
      </small>
    </div>
  )
}
