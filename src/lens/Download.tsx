import { useState, type ComponentProps } from 'react'
import { LoaderCircle } from 'lucide-react'
import { linked, serviceFetch } from '../service'
import { downloadBlob } from './portable'

// Count decoded bytes without keeping a second copy of large course archives.
export async function receive(response: Response, report: (percent: number) => void, size?: number) {
  const total =
    size || (!response.headers.has('content-encoding') && Number(response.headers.get('content-length')))
  if (!response.body || !total || typeof TransformStream === 'undefined') return response.blob()
  let received = 0
  let last = -1
  const stream = response.body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength
        const percent = Math.min(100, Math.floor((received * 100) / total))
        if (percent !== last) {
          last = percent
          report(percent)
        }
        controller.enqueue(chunk)
      },
    }),
  )
  return new Response(stream, {
    headers: { 'Content-Type': response.headers.get('Content-Type') || 'application/octet-stream' },
  }).blob()
}

function Ring({ percent }: { percent: number }) {
  return percent <= 0 || percent === 100 ? (
    <LoaderCircle size={18} className="spin" />
  ) : (
    <svg
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      role="progressbar"
      aria-label="下载进度"
      aria-valuenow={percent}
    >
      <circle cx="10" cy="10" r="8" opacity=".24" />
      <circle
        cx="10"
        cy="10"
        r="8"
        transform="rotate(-90 10 10)"
        pathLength="100"
        strokeDasharray={percent + ' 100'}
      />
    </svg>
  )
}

type Props = ComponentProps<'a'> & {
  href: string
  download: string
  size?: number
  onSaved?: () => void
}

export function DownloadLink({ href, download, children, size, onSaved, ...props }: Props) {
  const [percent, report] = useState<number>()
  const [failed, fail] = useState(false)
  const busy = percent !== undefined
  const service = href.startsWith('/api/')
  const paired = service && linked()
  // The local backend deliberately blocks fetches to external origins.
  // Keep external Pages downloads in the browser's own download manager.
  if (new URL(href, location.href).origin !== location.origin)
    return (
      <a {...props} href={href} download={download}>
        {children}
      </a>
    )
  const label = busy ? '正在下载 ' + download + (percent ? ' · ' + percent + '%' : '') : props.title
  async function save() {
    if (busy) return
    fail(false)
    report(0)
    try {
      const response = await (service ? serviceFetch(href) : fetch(href))
      if (!response.ok) throw Error()
      const file = await receive(response, report, size)
      if (size && file.size !== size) throw Error()
      downloadBlob(file, download)
      onSaved?.()
    } catch {
      fail(true)
    } finally {
      report(undefined)
    }
  }
  const body = busy ? (
    <>
      <Ring percent={percent} />
      {!props.className?.includes('icon-btn') && (percent ? '正在下载 · ' + percent + '%' : '正在下载…')}
    </>
  ) : (
    children
  )
  return (
    <>
      {paired ? (
        <button
          type="button"
          className={props.className}
          title={label}
          aria-label={busy ? label : props['aria-label']}
          disabled={busy}
          onClick={save}
        >
          {body}
        </button>
      ) : (
        <a
          {...props}
          title={label}
          href={href}
          download={download}
          aria-busy={busy}
          aria-label={busy ? label : props['aria-label']}
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
            e.preventDefault()
            void save()
          }}
        >
          {body}
        </a>
      )}
      {failed && (
        <span role="alert" className="form-error">
          下载失败，请重试。
          {!paired && (
            <a href={href} download={download}>
              用浏览器下载
            </a>
          )}
        </span>
      )}
    </>
  )
}
