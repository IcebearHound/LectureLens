import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import { Check, CircleMinus, Clock3, Ellipsis, EyeOff, SkipForward, Star } from 'lucide-react'
import type { Study } from './model'
import './outline-marks.css'

const choices = [
  { value: 'focus', label: '重点', icon: Star },
  { value: 'review', label: '待复习', icon: Clock3 },
  { value: 'skip', label: '跳过', icon: SkipForward },
  { value: 'omit', label: '不讲', icon: EyeOff },
  { value: null, label: '无标记', icon: CircleMinus },
] as const
type Target = {
  page?: number
  canOmit?: boolean
  markKey: string
  title: string
  anchor: HTMLButtonElement
  point?: [number, number]
}

// Each entry is its own study-record field, so changing one never overwrites other rows.
export const outlineMarkKey = (
  kind: 'chapter' | 'section' | 'lesson' | 'toc' | 'slide',
  deck: string,
  ...entry: (string | number)[]
) => 'outline-mark:' + JSON.stringify([kind, deck, ...entry])

const Marks = createContext<{
  state: Study
  menuId: string
  active: string | undefined
  toggle: (target: Target) => void
} | null>(null)

export function OutlineMarks({
  state,
  save,
  pageActions,
  children,
}: {
  pageActions?: (close: () => void, page: number) => ReactNode
  state: Study
  save: (patch: Study) => void
  children: ReactNode
}) {
  const menuId = useId()
  const menu = useRef<HTMLDivElement>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const close = () => {
    setTarget(null)
    target?.anchor.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (!target || !menu.current) return
    const node = menu.current
    node.showPopover()
    const r = target.anchor.getBoundingClientRect()
    const [x, y] = target.point || [r.right - node.offsetWidth, r.bottom + 4]
    const inset = 8
    const maxX = document.documentElement.clientWidth - node.offsetWidth - inset
    const maxY = document.documentElement.clientHeight - node.offsetHeight - inset
    const above = target.point ? y - node.offsetHeight : r.top - node.offsetHeight - 4
    node.style.left = Math.max(inset, Math.min(x, maxX)) + 'px'
    node.style.top = Math.max(inset, y > maxY ? Math.min(above, maxY) : y) + 'px'
    const checked = node.querySelector<HTMLButtonElement>('[aria-checked=true]:not([data-mark="none"])')
    const first = checked || node.querySelector('button')
    first?.focus({ preventScroll: true })

    const outside = (event: Event) => {
      if (!node.contains(event.target as Node) && !target.anchor.contains(event.target as Node)) {
        setTarget(null)
      }
    }
    const moved = (event: Event) => {
      if (event.target instanceof Node && node.contains(event.target)) return
      if (event.type === 'scroll') {
        const current = target.anchor.getBoundingClientRect()
        if (current.left === r.left && current.top === r.top) return
      }
      setTarget(null)
      if (node.contains(document.activeElement)) target.anchor.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('scroll', moved, true)
    window.addEventListener('resize', moved)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('scroll', moved, true)
      window.removeEventListener('resize', moved)
      node.hidePopover()
    }
  }, [target])

  return (
    <Marks.Provider
      value={{
        state,
        menuId,
        active: target?.markKey,
        toggle: (next) => {
          if (target?.markKey === next.markKey && !next.point) close()
          else setTarget(next)
        },
      }}
    >
      {children}
      <div
        ref={menu}
        popover="manual"
        role="menu"
        id={menuId}
        className="outline-mark-menu"
        aria-label={'学习标记：' + (target?.title || '')}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape' || e.key === 'Tab') {
            if (e.key === 'Escape') e.preventDefault()
            close()
            return
          }
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
          e.preventDefault()
          const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
          const current = items.indexOf(document.activeElement as HTMLButtonElement)
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? items.length - 1
                : (current + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
          items[next]?.focus()
        }}
      >
        {target?.page && pageActions && (
          <div className="outline-page-actions">
            <div className="outline-mark-heading">第 {target.page} 页</div>
            {pageActions(close, target.page)}
          </div>
        )}
        <div className="outline-mark-heading" aria-hidden="true">
          学习标记
        </div>
        {choices.map(({ value, label, icon: Icon }) => {
          if (value === 'omit' && !target?.canOmit) return null
          const selected = (target && state[target.markKey] != null ? state[target.markKey] : null) === value
          return (
            <button
              key={value ?? 'none'}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              tabIndex={-1}
              data-mark={value ?? 'none'}
              onClick={() => {
                if (target) save({ [target.markKey]: value })
                close()
              }}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
              {selected && <Check size={15} className="outline-mark-check" aria-hidden="true" />}
            </button>
          )
        })}
      </div>
    </Marks.Provider>
  )
}

export function OutlineRow({
  markKey,
  page,
  canOmit,
  badge,
  title,
  children,
  ...button
}: ComponentPropsWithRef<'button'> & {
  markKey: string
  title: string
  canOmit?: boolean
  page?: number
  badge?: ReactNode
}) {
  const marks = useContext(Marks)!
  const mark = choices.find(({ value }) => value != null && value === marks.state[markKey])
  const Icon = mark?.icon || Ellipsis
  const actions = useRef<HTMLButtonElement>(null)
  const expanded = marks.active === markKey
  const open = (point?: [number, number]) => {
    if (actions.current) marks.toggle({ markKey, canOmit, page, title, anchor: actions.current, point })
  }
  const label = '学习标记：' + title + (mark ? '（' + mark.label + '）' : '')
  return (
    <div
      className="outline-row"
      onContextMenu={(e) => {
        e.preventDefault()
        open(e.clientX || e.clientY ? [e.clientX, e.clientY] : undefined)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
        e.preventDefault()
        open()
      }}
    >
      <button {...button} type="button" title={title}>
        {children}
      </button>
      {badge}
      <button
        ref={actions}
        type="button"
        className="outline-mark-trigger"
        aria-haspopup="menu"
        aria-expanded={expanded}
        aria-controls={expanded ? marks.menuId : undefined}
        aria-label={label}
        title={mark?.label || '学习标记'}
        data-mark={mark?.value}
        onClick={() => open()}
      >
        <Icon size={15} aria-hidden="true" />
      </button>
    </div>
  )
}
