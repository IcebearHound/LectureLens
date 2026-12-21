import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { useRoom, type Deck } from '../model'
import { reader, downloadBlob } from './portable'

type Props = ComponentProps<'img'> & { src: string }
export function PageImage(props: Props) {
  return reader ? <LocalImage key={props.src} {...props} /> : <img {...props} />
}

function LocalImage({ src, alt, ...rest }: Props) {
  const node = useRef<HTMLImageElement>(null)
  const [url, show] = useState('')
  const [failed, fail] = useState(false)
  useEffect(() => {
    const target = node.current!
    const abort = new AbortController()
    let url = ''
    function start() {
      reader!
        .image(src, abort.signal)
        .then((blob) => {
          if (!abort.signal.aborted) {
            url = URL.createObjectURL(blob)
            show(url)
          }
        })
        .catch(() => {
          if (!abort.signal.aborted) {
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
      abort.abort()
      if (url) URL.revokeObjectURL(url)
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

export function SourceLink({ deck, children, className, ...props }: ComponentProps<'a'> & { deck: Deck }) {
  const { notice } = useRoom()
  const [busy, wait] = useState(false)
  if (!reader)
    return (
      <a {...props} className={className} href={'/api/files/' + deck.id + '/source'} download>
        {children}
      </a>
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
