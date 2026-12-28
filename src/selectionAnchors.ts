import type { Annotation, TextAnchor } from './selectionRecords'

const context = 32
const leftOf = (text: string, start: number) => text.slice(Math.max(0, start - context), start)
const rightOf = (text: string, end: number) => text.slice(end, end + context)

export function captureAnchor(root: HTMLElement, range: Range): TextAnchor {
  const selection = range.toString()
  const prefix = document.createRange()
  prefix.selectNodeContents(root)
  prefix.setEnd(range.startContainer, range.startOffset)
  const start = prefix.toString().length + (selection.length - selection.trimStart().length)
  const text = selection.trim()
  const content = root.textContent || ''
  return { text, start, before: leftOf(content, start), after: rightOf(content, start + text.length) }
}

/** Use surrounding text to recover a selection after rendering or a content edit. */
export function locate(text: string, entry: Pick<Annotation, 'quote' | 'anchor'>) {
  const anchor = entry.anchor
  const exact = anchor?.text || entry.quote
  if (!exact) return
  const found: number[] = []
  for (let i = text.indexOf(exact); i >= 0; i = text.indexOf(exact, i + 1)) found.push(i)
  if (found.length === 1) return { start: found[0], length: exact.length }
  if (!found.length || !anchor) return

  const rank = (start: number) => {
    let before = 0
    let after = 0
    for (let i = 1; i <= anchor.before.length && anchor.before.at(-i) === text[start - i]; i++) before++
    for (let i = 0; i < anchor.after.length && anchor.after[i] === text[start + exact.length + i]; i++)
      after++
    return before + after
  }
  const scored = found.map((start) => ({ start, score: rank(start) }))
  const best = Math.max(...scored.map(({ score }) => score))
  if (!best) return
  const winners = scored.filter(({ score }) => score === best)
  const chosen =
    winners.length === 1
      ? winners[0]
      : best === anchor.before.length + anchor.after.length &&
        winners.find(({ start }) => start === anchor.start)
  if (chosen) return { start: chosen.start, length: exact.length }
}

export function selectionRanges(root: HTMLElement, entries: Annotation[]) {
  const text = root.textContent || ''
  const nodes: { node: Text; start: number; end: number }[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let offset = 0
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!node.length) continue
    nodes.push({ node, start: offset, end: offset + node.length })
    offset += node.length
  }
  return entries.flatMap((entry) => {
    const { anchor } = entry
    return [anchor, ...(anchor?.parts || [])].flatMap((part) => {
      const match = locate(text, { quote: entry.quote, anchor: part })
      if (!match) return []
      const end = match.start + match.length
      const first = nodes.find((n) => n.end > match.start)
      const last = nodes.find((n) => n.end >= end)
      if (!first || !last) return []
      const range = document.createRange()
      range.setStart(first.node, match.start - first.start)
      range.setEnd(last.node, end - last.start)
      return [{ entry, range }]
    })
  })
}
