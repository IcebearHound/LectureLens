import type { Study } from './model'

export type TextAnchor = { text: string; start: number; before: string; after: string }
export type Annotation = {
  kind: 'comment' | 'definition' | 'highlight'
  quote: string
  body: string
  anchor?: TextAnchor
}
export const annotationLabel = { comment: '评论', definition: '释义', highlight: '高亮' }
const prefix = 'selection:'
export const annotationKey = (place: string) => prefix + place
export function annotations(value: unknown): Annotation[] {
  if (!Array.isArray(value)) return []
  const valid = value.filter(
    (a): a is Annotation =>
      !!a &&
      (a.kind === 'comment' || a.kind === 'definition' || a.kind === 'highlight') &&
      typeof a.quote === 'string' &&
      typeof a.body === 'string',
  )
  return valid.map((a) => {
    const anchor = a.anchor
    if (
      !anchor ||
      (Number.isSafeInteger(anchor.start) &&
        anchor.start >= 0 &&
        typeof anchor.text === 'string' &&
        typeof anchor.before === 'string' &&
        typeof anchor.after === 'string')
    )
      return a
    return { ...a, anchor: undefined }
  })
}
export function exportAnnotations(state: Study, label: (place: string) => string | undefined) {
  return Object.keys(state).flatMap((key) => {
    if (!key.startsWith(prefix)) return []
    const title = label(key.slice(prefix.length))
    if (!title) return []
    return annotations(state[key]).map(({ kind, quote, body }) =>
      [
        '### ' + title + ' · 选文' + annotationLabel[kind],
        quote
          .split('\n')
          .map((line) => '> ' + line)
          .join('\n'),
        body,
      ]
        .filter(Boolean)
        .join('\n\n'),
    )
  })
}
