import { useState } from 'react'
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react'
import { Modal, Spinner } from '../common'
import { PageImage } from '../lens/Media'
import { imgUrl } from '../model'
import type { TaskPreview } from './types'

type Choice = TaskPreview['figureChoices'][number]
export function FigureReview({
  task,
  busy,
  error,
  apply,
  close,
}: {
  task: TaskPreview
  busy: boolean
  error: string
  apply?: (choices: Record<number, boolean>) => void
  close: () => void
}) {
  const [edits, set] = useState<Record<number, boolean>>({})
  const [expanded, view] = useState<number>()
  const choices = task.figureChoices
  const item = expanded !== undefined ? choices[expanded] : undefined
  const changed = Object.keys(edits).length > 0
  const count = choices.filter((f) => edits[f.page] ?? f.attached).length
  function all(checked: boolean) {
    set(Object.fromEntries(choices.filter((f) => f.attached !== checked).map((f) => [f.page, checked])))
  }
  function control(f: Choice, detail = false) {
    return (
      <label className="figure-toggle">
        {apply && (
          <input
            type="checkbox"
            aria-label={detail ? '附上本页原图' : '附上第 ' + f.page + ' 页原图'}
            checked={edits[f.page] ?? f.attached}
            disabled={busy}
            onChange={(event) => {
              const checked = event.currentTarget.checked
              set((prev) => {
                const next = { ...prev }
                if (checked === f.attached) delete next[f.page]
                else next[f.page] = checked
                return next
              })
            }}
          />
        )}
        <b>{detail && apply ? '附上本页原图' : '第 ' + f.page + ' 页'}</b>
      </label>
    )
  }
  return (
    <Modal
      title={apply ? '核对附图' : '查看原图'}
      subtitle={task.title}
      close={close}
      className="studio-peek figure-modal"
    >
      <div className="modal-content figure-review">
        <div className="spread">
          {apply ? (
            <>
              <strong aria-live="polite">
                已选 {count} / {choices.length} 页
              </strong>
              <div className="row">
                <button
                  className="link-btn"
                  disabled={busy || count === choices.length}
                  onClick={() => all(true)}
                >
                  全选
                </button>
                <button className="link-quiet" disabled={busy || !count} onClick={() => all(false)}>
                  清空
                </button>
              </div>
            </>
          ) : (
            <strong>仅在本机查看，原图不会发给模型。</strong>
          )}
        </div>
        <div className="figure-options">
          {choices.map((f, i) => (
            <article className="figure-option" key={f.page}>
              <button
                className="figure-thumb"
                title="放大原图"
                aria-label={'查看第 ' + f.page + ' 页原图'}
                onClick={() => view(i)}
              >
                <PageImage
                  src={imgUrl(task.deck, f.page, true)}
                  alt={'第 ' + f.page + ' 页原稿'}
                  loading="lazy"
                />
                <Maximize2 size={14} />
              </button>
              {control(f)}
              <small>
                {edits[f.page] === false ? '手动取消 · ' : edits[f.page] === true ? '手动补选 · ' : ''}
                {f.reason}
              </small>
            </article>
          ))}
        </div>
        {error && (
          <p className="warn" role="alert">
            {error}
          </p>
        )}
      </div>
      {apply && (
        <footer className="spread figure-bar">
          <small>{changed ? '已选 ' + count + ' 张 · 还没发送' : '点缩略图查看原页'}</small>
          <button className="primary-btn" disabled={busy || !changed} onClick={() => apply(edits)}>
            {busy ? <Spinner>正在更新…</Spinner> : '更新附图预览'}
          </button>
        </footer>
      )}
      {item && expanded !== undefined && (
        <Modal
          title={'第 ' + item.page + ' 页原图'}
          close={() => view(undefined)}
          className="studio-peek figure-detail"
        >
          <PageImage src={imgUrl(task.deck, item.page)} alt={'第 ' + item.page + ' 页原图'} />
          <footer className="spread figure-bar">
            <button
              className="icon-btn"
              aria-label="上一张原图"
              disabled={expanded === 0}
              onClick={() => view(expanded - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            {control(item, true)}
            <button
              className="icon-btn"
              aria-label="下一张原图"
              disabled={expanded === choices.length - 1}
              onClick={() => view(expanded + 1)}
            >
              <ChevronRight size={18} />
            </button>
          </footer>
        </Modal>
      )}
    </Modal>
  )
}
