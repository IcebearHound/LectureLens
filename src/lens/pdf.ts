import {
  getDocument,
  GlobalWorkerOptions,
  PDFDataRangeTransport,
  PDFWorker,
  type PDFDocumentLoadingTask,
  type PDFPageProxy,
} from 'pdfjs-dist'
import { textLines } from '../formulaDetection'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = worker

const base = new URL(import.meta.env.BASE_URL + 'pdfjs/', location.href).href
class LocalRange extends PDFDataRangeTransport {
  private blob: Blob
  private stopped = false
  constructor(blob: Blob) {
    super(blob.size, null, true)
    this.blob = blob
  }
  requestDataRange(begin: number, end: number) {
    this.blob
      .slice(begin, end)
      .arrayBuffer()
      .then(
        (bytes) => {
          if (!this.stopped) this.onDataRange(begin, new Uint8Array(bytes))
        },
        () => {
          if (!this.stopped) this.onDataRange(begin, null)
        },
      )
  }
  abort() {
    this.stopped = true
  }
}

function asBlob(canvas: HTMLCanvasElement, small: boolean) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error('无法绘制原稿'))),
      small ? 'image/webp' : 'image/png',
      0.86,
    ),
  )
}

// One worker per open book. Only decompress the current document and its
// immediate neighbour; big textbooks are read from the Blob in ranges.
export function renderer(read: (path: string) => Promise<Blob>, onlineBase?: string) {
  const worker = new PDFWorker()
  const documents = new Map<string, { task: Promise<PDFDocumentLoadingTask>; uses: number }>()
  const images = new Map<string, Blob>()
  const queue: (() => void)[] = []
  let busy = 0,
    bytes = 0

  async function sourceFor(path: string) {
    if (onlineBase)
      return {
        url: new URL(onlineBase + '/' + path, location.href).href,
        rangeChunkSize: 256 * 1024,
        disableStream: true,
        disableAutoFetch: true,
      }
    const blob = await read(path)
    return blob.size > 8 * 1024 * 1024
      ? {
          range: new LocalRange(blob),
          rangeChunkSize: 512 * 1024,
          disableStream: true,
          disableAutoFetch: true,
        }
      : { data: new Uint8Array(await blob.arrayBuffer()) }
  }
  async function load(path: string) {
    const source = await sourceFor(path)
    const task = getDocument({
      ...source,
      worker,
      cMapUrl: base + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      iccUrl: base + 'iccs/',
      wasmUrl: base + 'wasm/',
      enableXfa: false,
      useWorkerFetch: true,
      maxImageSize: 64 * 1024 * 1024,
    })
    task.onPassword = () => {
      void task.destroy()
    }
    return task
  }
  function prune() {
    for (const [key, d] of documents) {
      if (documents.size <= 2) break
      if (!d.uses) {
        documents.delete(key)
        void d.task.then((task) => task.destroy()).catch(() => {})
      }
    }
  }
  async function withPage<T>(
    path: string,
    n: number,
    run: (page: PDFPageProxy) => Promise<T>,
    signal?: AbortSignal,
  ) {
    if (busy >= 2) await new Promise<void>((resolve) => queue.push(resolve))
    busy++
    let current = documents.get(path)
    try {
      signal?.throwIfAborted()
      if (!current) current = { task: load(path), uses: 0 }
      current.uses++
      documents.delete(path)
      documents.set(path, current)
      prune()
      try {
        const doc = await current.task
          .then((task) => task.promise)
          .catch((error) => {
            if (documents.get(path) === current) documents.delete(path)
            throw error
          })
        signal?.throwIfAborted()
        const page = await doc.getPage(n)
        try {
          signal?.throwIfAborted()
          return await run(page)
        } finally {
          page.cleanup()
        }
      } finally {
        current.uses--
        prune()
      }
    } finally {
      busy--
      queue.shift()?.()
    }
  }

  // Ask for glyph positions only on original slides with notation. Share the
  // already opened PDF and worker; a portable package needs no extra files.
  function lines(path: string, n: number) {
    return withPage(path, n, async (page) => {
      const viewport = page.getViewport({ scale: 1 })
      const { items } = await page.getTextContent()
      return textLines(
        items.flatMap((item) => {
          if (!('str' in item) || !item.str.trim() || !item.width || !item.height) return []
          const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
          return [{ text: item.str, x, y, width: item.width, height: item.height }]
        }),
        viewport.width,
        viewport.height,
      )
    })
  }
  async function image(path: string, n: number, small: boolean, signal: AbortSignal) {
    const key = [path, n, small].join(':')
    signal.throwIfAborted()
    const cached = images.get(key)
    if (cached) return cached
    return withPage(
      path,
      n,
      async (page) => {
        const size = page.getViewport({ scale: 1 })
        const zoom = (small ? 360 : 2000) / Math.max(size.width, size.height)
        const viewport = page.getViewport({ scale: zoom })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        const render = page.render({ canvas, viewport })
        const abort = () => render.cancel()
        signal.addEventListener('abort', abort, { once: true })
        try {
          await render.promise
          const result = await asBlob(canvas, small)
          if (!images.has(key)) {
            images.set(key, result)
            bytes += result.size
          }
          while (images.size > 90 || bytes > 32 * 1024 * 1024) {
            const [old, blob] = images.entries().next().value!
            images.delete(old)
            bytes -= blob.size
          }
          return result
        } finally {
          signal.removeEventListener('abort', abort)
          canvas.width = canvas.height = 0
        }
      },
      signal,
    )
  }
  return { image, lines }
}
