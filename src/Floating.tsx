import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

export type Position = { x: number; y: number; above?: number; trigger?: HTMLElement }
export function near(trigger: HTMLElement): Position {
  const r = trigger.getBoundingClientRect()
  return { x: r.left, y: r.bottom + 7, above: r.top - 7, trigger }
}

// A point menu and a definition card share placement, light dismissal and focus
// handling. Keep them out of the reading DOM so text anchors do not move.
export function Floating({
  at,
  title,
  menu,
  copy,
  children,
  close,
}: {
  at: Position
  title: string
  menu?: boolean
  copy?: string
  children: ReactNode
  close: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const plain = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    node.showPopover()
    const place = () => {
      const { clientWidth, clientHeight } = document.documentElement
      const maxTop = clientHeight - node.offsetHeight - 8
      let top = at.y > maxTop ? (at.above ?? at.y) - node.offsetHeight : at.y
      let left = at.x
      if (!menu && top < 8 && at.trigger) {
        const r = (at.trigger.closest('.definition-card') || at.trigger).getBoundingClientRect()
        if (r.right + node.offsetWidth + 16 <= clientWidth) left = r.right + 8
        else if (r.left >= node.offsetWidth + 16) left = r.left - node.offsetWidth - 8
        if (left !== at.x) top = (r.top + r.bottom - node.offsetHeight) / 2
        else if (clientHeight - at.y >= (at.above || 0)) top = maxTop
      }
      node.style.left = Math.max(8, Math.min(left, clientWidth - node.offsetWidth - 8)) + 'px'
      node.style.top = Math.max(8, Math.min(top, maxTop)) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(node)
    // A display:contents wrapper has no box; track the first rendered block instead.
    const tracked = at.trigger?.getClientRects().length ? at.trigger : at.trigger?.firstElementChild
    const origin = tracked?.getBoundingClientRect()
    const dismiss = (e: Event) => {
      if (node.contains(e.target as Node)) return
      if (tracked && origin && e.type === 'scroll') {
        // A native scroll event can be delivered after the click that followed it.
        const current = tracked.getBoundingClientRect()
        if (current.left === origin.left && current.top === origin.top) return
      }
      // Right-clicking a term inside a selected rectangle can focus the term
      // before contextmenu fires. Keep the rectangle until that event.
      if (
        menu &&
        at.trigger?.contains(e.target as Node) &&
        (e.type === 'focusin' || (e instanceof PointerEvent && e.button === 2))
      )
        return
      close()
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    document.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', close)
    const focus = menu ? node.querySelector<HTMLButtonElement>('button:enabled') : node
    focus?.focus({ preventScroll: true })
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
      document.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', close)
      if (node.matches(':popover-open')) node.hidePopover()
    }
  }, [at, menu])
  useLayoutEffect(() => {
    // The selected text can span disjoint lines (or a rendered formula).
    // Give system Copy one plain-text range, outside the reading/annotation DOM.
    const node = plain.current
    const selection = window.getSelection()
    if (!node || !selection || !copy) return
    const range = document.createRange()
    range.selectNodeContents(node)
    selection.removeAllRanges()
    selection.addRange(range)
    return () => {
      if (node.contains(selection.anchorNode)) selection.removeAllRanges()
    }
  }, [at, copy])
  function finish() {
    close()
    at.trigger?.focus({ preventScroll: true })
  }
  return createPortal(
    <div
      ref={ref}
      popover="manual"
      role={menu ? 'menu' : 'dialog'}
      tabIndex={-1}
      className={menu ? 'outline-mark-menu selection-menu' : 'definition-card'}
      aria-label={title}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onCopy={(e) => {
        if (!copy) return
        e.stopPropagation()
        e.preventDefault()
        e.clipboardData.setData('text/plain', copy)
      }}
      onKeyDown={(e) => {
        if (e.currentTarget.contains((e.target as Element).closest('dialog'))) return
        if (!menu && e.key !== 'Escape') {
          // Leave the reader's shortcuts (search, term visibility, etc.) usable.
          if (['PageDown', 'PageUp'].includes(e.key)) e.stopPropagation()
          else if (['ArrowLeft', 'ArrowRight', 'f', 'h', 'g', 'b', '?', '/'].includes(e.key)) close()
          return
        }
        e.stopPropagation()
        if (e.key === 'Escape' || (menu && e.key === 'Tab')) {
          if (e.key === 'Escape') e.preventDefault()
          finish()
        } else if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          e.preventDefault()
          const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? buttons.length - 1
                : (index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
          buttons[next]?.focus()
        }
      }}
    >
      {!menu && (
        <header className="spread">
          <strong>{title}</strong>
          <button type="button" aria-label="关闭释义" className="icon-btn" onClick={finish}>
            <X size={17} />
          </button>
        </header>
      )}
      {copy && (
        <span className="source-copy" ref={plain} aria-hidden="true">
          {copy}
        </span>
      )}
      {children}
    </div>,
    // A formula opened from a definition belongs to that card: focusing or
    // scrolling the child must not dismiss its parent.
    at.trigger?.closest('.definition-card,dialog') || document.body,
  )
}
