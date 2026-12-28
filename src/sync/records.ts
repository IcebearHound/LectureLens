import type { Place, Study } from '../model'
import { annotations, type Annotation } from '../selectionRecords.ts'
import { slideInk, type Ink } from '../slideInk.ts'
import { guideRecords } from '../lens/compiler.ts'

export type Changes = { before: Study; after: Study }
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0

function place(value: Record<string, unknown>): Place | undefined {
  const { deck, mode, n, article, step, note } = value
  if (
    typeof deck !== 'string' ||
    !/^[a-z0-9-]+$/.test(deck) ||
    !integer(n) ||
    n < 1 ||
    (mode !== 'guide' && mode !== 'page' && mode !== 'lesson' && mode !== 'parallel')
  )
    return
  const result: Place = { deck, mode, n }
  if (mode === 'page' && value.ppt === true) result.ppt = true
  if (typeof article === 'string') result.article = article
  if (integer(step)) result.step = step
  if (typeof note === 'string') result.note = note
  return result
}

function selection(value: unknown) {
  const list = annotations(value).map(({ kind, quote, body, anchor }) => {
    const entry: Annotation = { kind, quote, body }
    if (anchor) {
      const { start, text, before, after } = anchor
      entry.anchor = { start, text, before, after }
      if (anchor.parts)
        entry.anchor.parts = anchor.parts.map(({ start, text, before, after }) => ({
          start,
          text,
          before,
          after,
        }))
    }
    return entry
  })
  return list.length ? list : null
}

// Allowlist both keys and nested fields. In particular, do not serialize the
// whole study store (page corrections, exercise inputs) or any app preferences.
export function studyRecords(state: Study): Study {
  const result: Study = {}
  for (const [key, value] of Object.entries(state)) {
    if (/^ink:[a-z0-9-]+:[1-9]\d*$/.test(key)) {
      if (value == null) result[key] = null
      else if (Array.isArray(value)) result[key] = slideInk(value)
      continue
    }
    if (
      !/^(?:last|lastLecture|lastDeep|trail)$|^(?:read|step|note|time:note|selection|bookmark|star|task|outline-mark|quiz|wrong|done|due):.+/.test(
        key,
      )
    )
      continue
    if (value == null) result[key] = null
    else if (key.startsWith('selection:')) {
      if (Array.isArray(value)) result[key] = selection(value)
    } else if (key.startsWith('note:')) {
      if (typeof value === 'string') result[key] = value.trim() ? value : null
    } else if (key.startsWith('outline-mark:')) {
      if (value === 'focus' || value === 'review' || value === 'skip' || value === 'omit') result[key] = value
    } else if (/^(last|read:|quiz:|due:)/.test(key)) {
      if (typeof value !== 'object') continue
      const item = value as Record<string, unknown>
      if (key.startsWith('quiz:')) {
        const { choice, ok, at } = item
        if (integer(choice) && typeof ok === 'boolean' && integer(at)) result[key] = { choice, ok, at }
      } else if (key.startsWith('due:')) {
        const { due, level, count, at } = item
        if ([due, level, count, at].every(integer)) result[key] = { due, level, count, at }
      } else {
        const at = place(item)
        if (at) result[key] = at
      }
    } else if (integer(value)) result[key] = value
  }
  return result
}

// The lightweight compiler reader and the full course use different names
// for the exact same lesson. Only the full course addresses travel on the wire.
export function compilerRecords(state: Study): Study {
  const out = guideRecords(state, true)
  const [code, number] = String(state.position || '').split('/')
  if (/^(\d\d|exam)$/.test(code) && Number(number) > 0) {
    const at: Place = { deck: 'compiler-' + code, mode: 'guide', n: Number(number) }
    out.last = out.lastLecture = at
    out['read:' + at.deck] = at
  }
  return out
}

export function guidePosition(at?: Place) {
  if (at?.mode === 'guide' && /^compiler-(\d\d|exam)$/.test(at.deck))
    return at.deck.slice('compiler-'.length) + '/' + at.n
}

function combine(remote: string, local: string) {
  if (remote.includes(local)) return remote
  if (local.includes(remote)) return local
  return remote + '\n\n' + local
}

// SelectionTools has one entry per kind and anchored range. Reconcile that
// range, not the whole array: deleting A must not erase another device's B.
function mergeAnnotations<T extends Ink | Annotation>(
  before: unknown,
  local: unknown,
  remote: unknown,
  parse: (value: unknown) => T[],
  key: (a: T) => string,
) {
  const index = (value: unknown) => new Map(parse(value).map((a) => [key(a), a]))
  const old = index(before),
    next = index(local),
    merged = index(remote)
  for (const id of old.keys()) if (!next.has(id)) merged.delete(id)
  for (const [id, entry] of next) {
    const previous = old.get(id)
    if (same(previous, entry)) continue
    const other = merged.get(id)
    merged.set(
      id,
      other && 'body' in other && 'body' in entry && !same(previous, other)
        ? { ...entry, body: combine(other.body, entry.body) }
        : entry,
    )
  }
  return merged.size ? [...merged.values()] : null
}

export function mergeRecords(remote: Study, { before, after }: Changes, joining = false) {
  const result = { ...remote }
  for (const [key, value] of Object.entries(after)) {
    const other = remote[key]
    // An existing cloud record (including an explicit deletion) takes
    // precedence over stale progress on a newly paired reader.
    if (joining && key in remote && (other == null || value == null)) continue
    if (key.startsWith('selection:'))
      result[key] = mergeAnnotations(before[key], value, other, annotations, (a) =>
        JSON.stringify([a.kind, a.quote, a.anchor?.start]),
      )
    else if (key.startsWith('ink:'))
      result[key] = mergeAnnotations(before[key], value, other, slideInk, (a) => a.id)
    else if (
      key.startsWith('note:') &&
      typeof value === 'string' &&
      typeof other === 'string' &&
      !same(before[key], other)
    )
      result[key] = combine(other, value)
    else if (!joining || !(key in remote)) result[key] = value
  }
  return result
}

export function difference(current: Study, incoming: Study) {
  return Object.fromEntries(Object.entries(incoming).filter(([key, value]) => !same(current[key], value)))
}
