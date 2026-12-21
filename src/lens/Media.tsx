import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { useRoom, type Deck } from '../model'
import { reader, downloadBlob, imageBlob } from './portable'
import { linked, serviceFetch } from '../service'

type Props = ComponentProps<'img'> & { src: string }
export function PageImage(props: Props) {
  return reader || linked() ? <LocalImage key={props.src} {...props} /> : <img {...props} />
}

// A page can contain dozens of formula crops. Decode the page once and
// release its single object URL as soon as the last visible crop unmounts.
type SharedImage = { users: number; url: string; request: Promise<string>; controller: AbortController }
const images = new Map<string, SharedImage>()
function acquire(path: string) {
  let pending = images.get(path)
  if (!pending) {
    const controller = new AbortController()
    const record: SharedImage = {
      users: 0,
      url: '',
      controller,
      request: imageBlob(path, controller.signal).then((blob) => {
        if (controller.signal.aborted) return ''
        record.url = URL.createObjectURL(blob)
        return record.url
      }),
    }
    images.set(path, record)
    pending = record
  }
  const item = pending
  item.users++
  return {
    request: item.request,
    release() {
      if (--item.users) return
      images.delete(path)
      item.controller.abort()
      if (item.url) URL.revokeObjectURL(item.url)
    },
  }
}

function LocalImage({ src, alt, ...rest }: Props) {
  const node = useRef<HTMLImageElement>(null)
  const [url, show] = useState('')
  const [failed, fail] = useState(false)
  useEffect(() => {
    const target = node.current!
    let current: ReturnType<typeof acquire> | undefined
    let active = true
    function start() {
      if (current || !active) return
      current = acquire(src)
      current.request
        .then((url) => {
          if (active) show(url)
        })
        .catch(() => {
          if (active) {
            fail(true)
            target.dispatchEvent(new Event('error'))
          }
        })
    }
    let observer: IntersectionObserver | undefined
    if ((rest.loading === 'lazy' || src.endsWith('.webp')) && 'IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            observer?.disconnect()
            start()
          }
        },
        { rootMargin: '180px' },
      )
      observer.observe(target)
    } else start()
    return () => {
      observer?.disconnect()
      active = false
      current?.release()
    }
  }, [src, rest.loading])
  return (
    <img
      {...rest}
      ref={node}
      alt={failed ? '无法读取原稿，请检查课程包' : url ? alt : ''}
      aria-busy={!url && !failed}
      src={url || undefined}
    />
  )
}

export function ServiceDownload({
  href,
  download,
  children,
  ...props
}: ComponentProps<'a'> & { href: string; download: string }) {
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  if (!linked())
    return (
      <a {...props} href={href} download={download}>
        {children}
      </a>
    )
  const save = async () => {
    if (busy) return
    report('')
    wait(true)
    try {
      const res = await serviceFetch(href)
      if (!res.ok) throw Error()
      downloadBlob(await res.blob(), download)
    } catch {
      report('下载失败，请检查本机连接后重试。')
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={busy}
        className={props.className}
        title={props.title}
        aria-label={props['aria-label']}
        onClick={save}
      >
        {busy ? '正在读取…' : children}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  )
}

export function SourceLink({ deck, children, className, ...props }: ComponentProps<'a'> & { deck: Deck }) {
  const { notice } = useRoom()
  const [busy, wait] = useState(false)
  if (!reader)
    return (
      <ServiceDownload
        {...props}
        className={className}
        href={'/api/files/' + deck.id + '/source'}
        download={deck.filename}
      >
        {children}
      </ServiceDownload>
    )
  async function download() {
    if (busy) return
    wait(true)
    try {
      downloadBlob(await reader!.original(deck.id), deck.filename)
    } catch {
      notice('无法读取原文件，请检查课程包是否完整。')
    } finally {
      wait(false)
    }
  }
  return (
    <button
      type="button"
      aria-label={props['aria-label'] || '下载 ' + deck.filename}
      title={props.title || deck.filename}
      className={className}
      disabled={busy}
      onClick={() => void download()}
    >
      {busy ? '读取中…' : children}
    </button>
  )
}
