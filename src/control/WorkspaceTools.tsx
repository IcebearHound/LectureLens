import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, CircleHelp, Monitor, Moon, Settings, Sparkles, Sun } from 'lucide-react'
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

export function Appearance() {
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
            <div className="modal-content">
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
                <button className="preference-link" onClick={() => enter(model)}>
                  <Sparkles size={18} />
                  AI 与模型连接
                  <ChevronRight size={16} />
                </button>
              )}
              {tour && (
                <button className="preference-link" onClick={() => enter(tour)}>
                  <CircleHelp size={18} />
                  使用导览
                  <ChevronRight size={16} />
                </button>
              )}
              <Versions />
            </div>
          </Modal>,
          document.body,
        )}
    </div>
  )
}
