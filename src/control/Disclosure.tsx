import type { ReactNode } from 'react'
import { ChevronDown, type LucideIcon } from 'lucide-react'
import './disclosure.css'

export function Disclosure({
  icon: Icon,
  title,
  hint,
  children,
  className = '',
  onClose,
}: {
  icon: LucideIcon
  title: string
  hint?: string
  children: ReactNode
  className?: string
  onClose?: () => void
}) {
  return (
    <details
      className={'disclosure ' + className}
      onInvalidCapture={(e) => {
        // Let native form validation focus the field even if the user folded it.
        e.currentTarget.open = true
      }}
      onToggle={(e) => {
        if (!e.currentTarget.open) onClose?.()
      }}
    >
      <summary>
        <Icon size={18} />
        <span>{title}</span>
        {hint && <small>{hint}</small>}
        <ChevronDown size={16} />
      </summary>
      {children}
    </details>
  )
}
