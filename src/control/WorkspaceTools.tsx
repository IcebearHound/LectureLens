import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronRight,
  CircleHelp,
  Monitor,
  Moon,
  Settings,
  Sparkles,
  Sun,
  type LucideIcon,
} from 'lucide-react'
import { Modal, Toggle } from '../common'
import { AccountButton } from '../sync/Cloud'
import { setTheme, useTheme } from '../theme'
import { Versions } from './Version'
import './workspace-tools.css'

type Props = {
  account?: ReactNode
  service?: ReactNode
  settings?: () => void
  model?: () => void
  tour?: () => void
  marks?: { on: boolean; toggle: () => void }
}

const modes = [
  ['system', '跟随系统', Monitor],
  ['light', '浅色', Sun],
  ['dark', '深色', Moon],
] as const

function Appearance() {
  const theme = useTheme()
  return (
    <div className="preference-option appearance" role="radiogroup" aria-label="外观">
      <strong>外观</strong>
      <div className="theme-options">
        {modes.map(([mode, label, Icon]) => (
          <label key={mode}>
            <input
              type="radio"
              name="theme"
              value={mode}
              checked={theme === mode}
              onChange={() => setTheme(mode)}
            />
            <Icon size={16} />
            {label}
          </label>
        ))}
      </div>
    </div>
  )
}

export function PreferenceLink({
  icon: Icon,
  label,
  hint,
  onClick,
  focus,
}: {
  icon: LucideIcon
  label: string
  hint?: string
  onClick: () => void
  focus?: boolean
}) {
  return (
    <button
      type="button"
      className="preference-link"
      aria-label={label}
      aria-description={hint}
      onClick={onClick}
      data-focus={focus || undefined}
    >
      <Icon size={18} />
      <span>{label}</span>
      {hint && <small title={hint}>{hint}</small>}
      <ChevronRight size={16} />
    </button>
  )
}

export function Preferences({
  marks,
  model,
  modelName,
  focusModel,
  tour,
  launcher,
  children,
}: Pick<Props, 'marks' | 'model' | 'tour'> & {
  modelName?: string
  focusModel?: boolean
  launcher?: number
  children?: ReactNode
}) {
  return (
    <div className="modal-content preferences">
      <Appearance />
      {marks && (
        <div className="preference-option">
          <div>
            <strong>阅读</strong>
            <small>点按标注词查看释义</small>
          </div>
          <Toggle label="术语标注" on={marks.on} click={marks.toggle} />
        </div>
      )}
      {model && (
        <PreferenceLink
          icon={Sparkles}
          label="AI 与模型连接"
          hint={modelName}
          onClick={model}
          focus={focusModel}
        />
      )}
      {children}
      {tour && <PreferenceLink icon={CircleHelp} label="使用导览" onClick={tour} />}
      <Versions launcher={launcher} />
    </div>
  )
}

// Course actions stay with the course. These controls keep the same order
// and hit targets across the public reader, library and portable bookshelf.
export function WorkspaceTools({ account, service, settings, model, tour, marks }: Props) {
  const [open, show] = useState(false)
  function enter(next: () => void) {
    show(false)
    next()
  }
  return (
    <div className="workspace-tools" role="group" aria-label="服务、设置与账号">
      {service}
      <button
        className="workspace-settings"
        type="button"
        title="设置与更新"
        aria-label={settings ? '学习设置' : '设置'}
        aria-haspopup="dialog"
        onClick={settings || (() => show(true))}
      >
        <Settings size={18} />
        <span>设置</span>
      </button>
      {account || <AccountButton />}
      {open &&
        createPortal(
          <Modal title="设置" className="workspace-dialog" close={() => show(false)}>
            <Preferences
              marks={marks}
              model={model && (() => enter(model))}
              tour={tour && (() => enter(tour))}
            />
          </Modal>,
          document.body,
        )}
    </div>
  )
}
