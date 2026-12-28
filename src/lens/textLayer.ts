import type { TextLayer } from '../sourceText'

// New books use one JSON row per page. Don't build a tree of every glyph of
// a long textbook to select a line on one page. Older exports are a JSON array.
async function inflate(blob: Blob) {
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'))
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = '',
    size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.length
    if (size > 96 * 1024 * 1024) {
      await reader.cancel()
      throw Error('课程文字层过大。')
    }
    text += decoder.decode(value, { stream: true })
  }
}

type Row = { n: number; lines: TextLayer; banner?: TextLayer }

export async function openLayer(raw: Blob, scan?: Blob) {
  const data = await inflate(raw)
  const indexed = /^\[\r?\n/.test(data) ? data.split(/\r?\n/) : undefined
  const pages: Row[] | undefined = indexed ? undefined : JSON.parse(data)
  const ocr: Record<string, TextLayer> = scan ? JSON.parse(await inflate(scan)) : {}
  return (n: number): TextLayer => {
    const page: Row = indexed ? JSON.parse(indexed[n].replace(/,$/, '')) : pages![n - 1]
    if (page.n !== n) throw Error('原稿文字层与页码不匹配。')
    return [...(page.banner || []), ...page.lines, ...(ocr[n] || [])]
  }
}
