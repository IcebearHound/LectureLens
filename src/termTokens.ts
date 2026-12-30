import type { Term } from './model'
import senses from './term-context.json' with { type: 'json' }
import upper from './term-case.json' with { type: 'json' }

export const norm = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

export const termTitle = (t: Term) => t.translation?.name || t.name
export const termEnglish = (t: Term) => (t.translation ? [t.name, t.en].filter(Boolean).join(' · ') : t.en)

export function termMeaning(terms: Map<string, Term>, quote: string) {
  const direct = terms.get(quote)
  if (direct) return direct.meaning
  const key = norm(quote)
  if (key)
    for (const t of terms.values()) {
      if (t.translation && [t.name, ...t.aliases].some((name) => norm(name) === key)) return t.meaning
    }
}

// A collective heading can find its members without creating an ambiguous hitbox.
const groups = senses.flatMap(({ group }) =>
  group ? [{ title: norm(group.title), members: group.members.map(norm) }] : [],
)
export function termMatch(t: Term, query: string) {
  return [t.name, t.en, ...t.aliases].some((a) => {
    const label = norm(a)
    return label.includes(query) || groups.some((g) => query.includes(g.title) && g.members.includes(label))
  })
}

function tokenMap(terms: Map<string, Term>) {
  const lookup = new Map<string, string>()
  for (const t of terms.values()) lookup.set(norm(t.name), t.name)
  for (const t of terms.values())
    for (const alias of [...t.aliases, t.en]) {
      const key = norm(alias)
      if (key.length >= 2 && !lookup.has(key)) lookup.set(key, t.name)
    }
  const candidates = new Set(lookup.keys())
  const strict = new Set<string>()
  for (const t of terms.values())
    for (const name of [t.name, t.en, ...t.aliases]) {
      if (name.trim() && lookup.has(norm(name))) candidates.add(name.trim().toLowerCase())
      if (upper.includes(name) && lookup.get(norm(name)) === t.name) strict.add(norm(name))
    }
  const parts = Array.from(candidates)
    .filter((k) => k && k !== '遍' && k !== '项目')
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&').replace(/\s+/gu, '\\s+'))
  return { lookup, strict, pattern: new RegExp(parts.join('|') || '(?!)', 'giu') }
}
const tokenCache = new WeakMap<Map<string, Term>, ReturnType<typeof tokenMap>>()
const rules = new Map(
  senses.map((rule) => [
    rule.key,
    {
      ...rule,
      after: rule.after ? new RegExp(rule.after) : null,
      before: rule.before ? new RegExp(rule.before) : null,
      context: rule.context ? new RegExp(rule.context) : null,
      unless: rule.unless ? new RegExp(rule.unless) : null,
      except: rule.except ? new RegExp(rule.except) : null,
      when: rule.when ? new RegExp(rule.when) : null,
    },
  ]),
)

// Preserve the original string and offsets. A word's literal spelling may
// itself contain regular-expression operators, full-width text or braces.
export function* inlineTerms(text: string, terms: Map<string, Term>, skip?: string, only?: string[]) {
  let matcher = tokenCache.get(terms)
  if (!matcher) {
    matcher = tokenMap(terms)
    tokenCache.set(terms, matcher)
  }
  const seen = new Set<string>()
  for (const m of text.matchAll(matcher.pattern)) {
    const s = m[0],
      key = norm(s),
      at = m.index!
    if (matcher.strict.has(key) && s !== s.toUpperCase()) continue
    let name = matcher.lookup.get(key)
    const rule = rules.get(key)
    let notation = false
    if (
      rule &&
      name &&
      rule.names.includes(name) &&
      (!rule.when || rule.when.test(terms.get(name)?.meaning || ''))
    ) {
      const tail = norm(text.slice(at + s.length)).slice(0, 32)
      const suffix = Boolean(rule.after?.test(tail))
      if (
        !rule.unless?.test(tail) &&
        !rule.except?.test(norm(text)) &&
        (suffix || rule.before?.test(norm(text.slice(0, at)).slice(-32)) || rule.context?.test(norm(text)))
      ) {
        name = terms.has(rule.target) ? rule.target : rule.alternate
        notation = suffix
      } else if (rule.fallback) name = rule.fallback
    }
    if (!name || !terms.has(name) || skip === name || (only && !only.includes(name)) || seen.has(name))
      continue
    if (/^[a-z]/i.test(s) && /[a-z]/i.test(text[at - 1] || '')) continue
    if (!notation && /[a-z]$/i.test(s) && /[a-z]/i.test(text[at + s.length] || '')) continue
    yield { at, s, name }
    seen.add(name)
  }
}
