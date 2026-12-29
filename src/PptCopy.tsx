import { useRef, useState } from 'react'
import { Copy, Image, LoaderCircle, Presentation } from 'lucide-react'
import { Floating, near, type Position } from './Floating'
import { Gateway } from './control/Connect'
import { imageBlob, reader } from './lens/portable'
import { errorText, imgUrl, pptPlace, routeHash, useRoom, type Region, type Room } from './model'
import { hosted, serviceFetch } from './service'

// Read source pixels only. Neither overlays nor the reader's zoom affect the PNG.
export function sourceCanvas(image: HTMLImageElement, region?: Region, maxSide = Infinity) {
  const width = image.naturalWidth,
    height = image.naturalHeight
  const [l, t, r, b] = region || [0, 0, 10000, 10000]
  const x = Math.ceil((l * width) / 10000),
    y = Math.ceil((t * height) / 10000)
  const w = Math.floor((r * width) / 10000) - x,
    h = Math.floor((b * height) / 10000) - y
  if (w < 1 || h < 1) throw Error('选区太小，请重新框选。')
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, maxSide / Math.max(w, h))
  canvas.width = Math.max(1, Math.floor(w * scale))
  canvas.height = Math.max(1, Math.floor(h * scale))
  canvas.getContext('2d')!.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height)
  return canvas
}

export async function copyImage(
  notice: Room['notice'],
  image?: HTMLImageElement | string | null,
  region?: Region,
) {
  try {
    if (!navigator.clipboard?.write || !window.ClipboardItem)
      throw Error('当前浏览器不支持复制图片，请使用新版 Edge 或 Chrome。')
    // A thumbnail uses the full PNG, not its low-resolution preview. Fetch it
    // inside the clipboard promise to keep the original user gesture.
    const png =
      typeof image === 'string'
        ? imageBlob(image, new AbortController().signal)
        : new Promise<Blob>((resolve, reject) => {
            if (!image?.naturalWidth) throw Error('原页未加载，请稍后再试。')
            sourceCanvas(image, region).toBlob(
              (blob) => (blob ? resolve(blob) : reject(Error('无法读取图片。'))),
              'image/png',
            )
          })
    // Start the write during the gesture, before asynchronous PNG encoding finishes.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    notice(region ? '已复制选区图片' : '已复制整页图片')
  } catch (e) {
    notice(
      e instanceof DOMException && e.name === 'NotAllowedError'
        ? '无法写入剪贴板，请允许浏览器复制图片后重试。'
        : '未能复制图片：' + errorText(e),
    )
  }
}

export function usePptCopy() {
  const { course, deck, page, notice } = useRoom()
  const sheet = useRef<HTMLDivElement>(null)
  const [target, connect] = useState<string>()
  const [busy, wait] = useState(false)
  const copyPage = (n = page.n) => {
    const current = n === page.n && sheet.current?.querySelector<HTMLImageElement>('.image-inner > img')
    return copyImage(notice, current && current.naturalWidth ? current : imgUrl(deck.id, n))
  }
  const isPresentation = /\.pptx?$/i.test(deck.filename)
  const copyThumbnail = (n: number) => {
    if (busy) return
    if (isPresentation && !hosted && navigator.platform.startsWith('Win')) void copySlide(n, true)
    else void copyImage(notice, imgUrl(deck.id, n))
  }
  async function copySlide(n: number, shortcut = false) {
    if (hosted) {
      const hash = routeHash({ cid: course.id, stage: 'study', place: pptPlace(deck.id, n) })
      connect(reader?.online && reader.shelfKey ? '?lens=' + reader.shelfKey + hash : reader ? '?lens' : hash)
      return
    }
    wait(true)
    try {
      const form = new FormData()
      if (reader) form.append('slide', await reader.original(deck.id), deck.filename)
      else form.append('deck', deck.id)
      const response = await serviceFetch('/api/clipboard/slides/' + n, {
        method: 'POST',
        headers: { 'X-LectureLens': '1' },
        body: form,
      })
      const result = await response.json().catch(() => ({}))
      // Only the shortcut negotiates a second format. An explicit "copy
      // editable" action must never silently change the user's requested type.
      if (shortcut && response.status === 400 && result.error?.includes('改用整页图片')) {
        await copyImage(notice, imgUrl(deck.id, n))
        return
      }
      if (!response.ok || result.copied !== n) throw Error(result.error || '请更新本机版，或改用整页图片。')
      notice('已复制第 ' + n + ' 页，在 PowerPoint 左侧缩略图栏按 Ctrl+V 粘贴')
    } catch (e) {
      notice('未能复制 PPT 页：' + errorText(e))
    } finally {
      wait(false)
    }
  }
  const actions = (close: () => void, n = page.n) => (
    <>
      <button
        role="menuitem"
        type="button"
        tabIndex={-1}
        className="selection-action"
        onClick={() => {
          close()
          void copyPage(n)
        }}
      >
        <Image size={16} />
        复制整页图片
      </button>
      {isPresentation && (
        <button
          role="menuitem"
          type="button"
          tabIndex={-1}
          className="selection-action"
          disabled={busy}
          title="需要 Windows 桌面版 PowerPoint，保留原稿中的对象和备注"
          onClick={() => {
            close()
            void copySlide(n)
          }}
        >
          <Presentation size={16} />
          {hosted ? '在本机复制 PPT 页' : '复制为 PPT 页'}
        </button>
      )}
    </>
  )
  const gateway = target && <Gateway close={() => connect(undefined)} slideTarget={target} />
  return { copyPage, copyThumbnail, actions, gateway, busy, sheet }
}

export function CopyButton({ copy: { busy, actions } }: { copy: ReturnType<typeof usePptCopy> }) {
  const [at, show] = useState<Position>()
  const close = () => show(undefined)
  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={!!at}
        disabled={busy}
        aria-label="复制"
        title="复制整页图片 (Ctrl+C) 或原稿幻灯片"
        onClick={(e) => show(near(e.currentTarget))}
      >
        {busy ? <LoaderCircle size={17} className="spin" /> : <Copy size={17} />}
        <span>{busy ? '复制中' : '复制'}</span>
      </button>
      {at && (
        <Floating at={at} title="复制 PPT" menu close={close}>
          {actions(close)}
        </Floating>
      )}
    </>
  )
}
