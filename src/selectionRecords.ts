import type { Study } from './model'

export type Annotation = { kind: 'comment' | 'definition'; quote: string; body: string }
const prefix = 'selection:'
export const annotationKey = (place: string) => prefix + place
export function annotations(state: Study, key: string): Annotation[] {
  const value = state[key]
  if (!Array.isArray(value)) return []
  return value.filter(
    (a): a is Annotation =>
      !!a &&
      (a.kind === 'comment' || a.kind === 'definition') &&
      typeof a.quote === 'string' &&
      typeof a.body === 'string',
  )
}
export function exportAnnotations(state: Study, label: (place: string) => string | undefined) {
  return Object.keys(state).flatMap((key) => {
    if (!key.startsWith(prefix)) return []
    const title = label(key.slice(prefix.length))
    if (!title) return []
    return annotations(state, key).map(({ kind, quote, body }) =>
      [
        '### ' + title + ' · ' + (kind === 'comment' ? '选文评论' : '选文释义'),
        quote
          .split('\n')
          .map((line) => '> ' + line)
          .join('\n'),
        body,
      ].join('\n\n'),
    )
  })
}
