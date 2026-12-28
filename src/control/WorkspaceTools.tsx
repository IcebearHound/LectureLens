import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, CircleHelp, Settings, Sparkles } from 'lucide-react'
import { Modal, Toggle } from '../common'
import { AccountButton } from '../sync/Cloud'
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
