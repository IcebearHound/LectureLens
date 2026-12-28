// Use the layout the reader sees, including wrapped lines and inline links.
// Math is one selectable unit: KaTeX lays out MathML and HTML for the same expression.
export const controls = 'button:not(.inline-term), a, input, textarea, select, summary, [contenteditable]'
export type Box = { left: number; top: number; width: number; height: number }

export function rectangle(x: number, y: number, endX: number, endY: number): Box {
  return {
    left: Math.min(x, endX),
    top: Math.min(y, endY),
    width: Math.abs(x - endX),
    height: Math.abs(y - endY),
  }
}

export function rangeText(range: Range) {
  const root = range.commonAncestorContainer
  const formula = (root instanceof Element ? root : root.parentElement)?.closest<HTMLElement>(
    '[data-equation]',
  )
  if (formula) return formula.dataset.equation!
  const fragment = range.cloneContents()
  for (const math of fragment.querySelectorAll<HTMLElement>('[data-equation]'))
    math.replaceWith(math.dataset.equation!)
  return fragment.textContent?.trim() || ''
}

export function definitionRanges(root: HTMLElement, box: Box) {
  const right = box.left + box.width,
    bottom = box.top + box.height
  const selected: Range[] = []
  const cursor = document.createRange()
  let line: Range | undefined
  let center = 0
  function include(r: DOMRect, formula = false) {
    const x = (r.left + r.right) / 2,
      y = (r.top + r.bottom) / 2
    const crosses = box.height < r.height && box.top < r.bottom && bottom > r.top
    const inRow = crosses || (y >= box.top && y <= bottom)
    const inColumn = formula ? r.left < right && r.right > box.left : x >= box.left && x <= right
    if (!inRow || !inColumn || !r.width || !r.height) {
      line = undefined
      return
    }
    if (!line || Math.abs(center - y) > r.height * 0.6) {
      line = cursor.cloneRange()
      selected.push(line)
      center = y
    } else line.setEnd(cursor.endContainer, cursor.endOffset)
  }
  function visit(node: Node) {
    if (node instanceof Element) {
      if (node.matches(controls + ',br,[hidden]')) {
        line = undefined
        return
      }
      if (node.hasAttribute('data-equation')) {
        cursor.selectNode(node)
        include(node.getBoundingClientRect(), true)
        return
      }
      for (const child of node.childNodes) visit(child)
    } else if (node instanceof Text && node.length) {
      cursor.selectNodeContents(node)
      const bounds = cursor.getBoundingClientRect()
      if (bounds.top > bottom || bounds.bottom < box.top || bounds.left > right || bounds.right < box.left) {
        line = undefined
        return
      }
      let pos = 0
      for (const char of node.data) {
        cursor.setStart(node, pos)
        pos += char.length
        cursor.setEnd(node, pos)
        include(cursor.getBoundingClientRect())
      }
    }
  }
  visit(root)
  return selected.filter((range) => range.toString().trim())
}

export function definitionTarget(root: HTMLElement, target: Element) {
  const element = target.closest(
    '[data-equation],.inline-term,p,h1,h2,h3,h4,h5,h6,dt,dd,li,td,th,blockquote,pre,code,.term-title span,.markdown,.md-p,.first-look span,.formula-assist small',
  )
  if (!element || !root.contains(element) || !element.textContent?.trim()) return
  const range = document.createRange()
  range.selectNodeContents(element)
  return range
}
