import { useState, type RefObject } from 'react'
import { Copy, Image, LoaderCircle, Presentation } from 'lucide-react'
import { Floating, near, type Position } from './Floating'
import { Gateway } from './control/Connect'
import { reader } from './lens/portable'
import { errorText, useRoom, type Region, type Room } from './model'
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

export async function copyImage(notice: Room['notice'], image?: HTMLImageElement | null, region?: Region) {
  try {
    if (!image?.naturalWidth) throw Error('原页未加载，请稍后再试。')
    if (!navigator.clipboard?.write || !window.ClipboardItem)
      throw Error('当前浏览器不支持复制图片，请使用新版 Edge 或 Chrome。')
    const canvas = sourceCanvas(image, region)
    const png = new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('无法读取图片。'))), 'image/png'),
    )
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

export function usePptCopy(sheet: RefObject<HTMLDivElement | null>) {
  const { deck, page, notice } = useRoom()
  const [at, show] = useState<Position>()
  const [gateway, connect] = useState(false)
  const [busy, wait] = useState(false)
  const copyPage = () => copyImage(notice, sheet.current?.querySelector('.image-inner > img'))
  async function copySlide() {
    if (hosted) {
      connect(true)
      return
    }
    wait(true)
    try {
      const form = new FormData()
      if (reader) form.append('slide', await reader.original(deck.id), deck.filename)
      else form.append('deck', deck.id)
      const response = await serviceFetch('/api/clipboard/slides/' + page.n, {
        method: 'POST',
        headers: { 'X-LectureLens': '1' },
        body: form,
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || result.copied !== page.n)
        throw Error(result.error || '请更新本机版，或改用整页图片。')
      notice('已复制第 ' + page.n + ' 页，在 PowerPoint 左侧缩略图栏按 Ctrl+V 粘贴')
    } catch (e) {
      notice('未能复制 PPT 页：' + errorText(e))
    } finally {
      wait(false)
    }
  }
  const actions = (close: () => void) => (
    <>
      <button
        role="menuitem"
        type="button"
        tabIndex={-1}
        className="selection-action"
        onClick={() => {
          close()
          void copyPage()
        }}
      >
        <Image size={16} />
        复制整页图片
      </button>
      {/\.pptx?$/i.test(deck.filename) && (
        <button
          role="menuitem"
          type="button"
          tabIndex={-1}
          className="selection-action"
          disabled={busy}
          title="需要 Windows 桌面版 PowerPoint，保留原稿中的对象和备注"
          onClick={() => {
            close()
            void copySlide()
          }}
        >
          <Presentation size={16} />
          {hosted ? '在本机复制 PPT 页' : '复制为 PPT 页'}
        </button>
      )}
    </>
  )
  const close = () => show(undefined)
  const button = (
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
      {gateway && (
        <Gateway
          close={() => connect(false)}
          slideTarget={
            reader?.online && reader.shelfKey
              ? '?lens=' + reader.shelfKey + location.hash
              : reader
                ? '?lens'
                : location.hash
          }
        />
      )}
    </>
  )
  return { copyPage, actions, button }
}
