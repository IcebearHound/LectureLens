// Input is just the state families extracted by Python from the test PPTs.
// Rebuild each table independently, without assuming identical state numbers.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildTable, formatItem } from '../src/practice/grammar.ts'

const pages = JSON.parse(readFileSync(0, 'utf8'))
const core = (items) =>
  items
    .map((s) => s.replaceAll(/\s/g, ''))
    .sort()
    .join(';')
const splitLooks = (v) => {
  if (!v.startsWith('[')) return [v]
  const [body, look] = v.slice(1, -1).split(',')
  return look.split('|').map((x) => body + ',' + x)
}
const totals = { states: 0, edges: 0, cells: 0, marks: 0, off: 0 }
for (const { page, trace: t } of pages) {
  const table = buildTable(t.grammar, t.mode, 'items')
  const built = table.states.map((items) => core(items.map((i) => formatItem(i, table.grammar))))
  const printed = t.states.map((s) => core(s.items.flatMap(splitLooks)))
  assert.deepEqual([...built].sort(), [...printed].sort(), 'closure: ' + page)
  const id = printed.map((key) => built.indexOf(key))
  const source = (k) => id.indexOf(Number(k))
  for (const [n, s] of t.states.entries()) {
    const origin = page + ' · I' + n
    const edges = {},
      reductions = {},
      conflicts = {}
    let accept = false
    for (const [letter, actions] of table.rows.get(String(id[n]))) {
      const reasons = actions.map((a) => {
        if (a === 'acc') {
          accept = true
          assert.equal(letter, '#', origin)
          return '接受'
        }
        if (a.startsWith('r')) {
          const r = table.grammar.rules[Number(a.slice(1))]
          const rule = r.left + '→' + r.rhs.join('')
          ;(reductions[rule] ??= []).push(letter)
          return '归约 ' + rule
        }
        edges[letter] = source(a.replace(/^s/, ''))
        return '移进 I' + edges[letter]
      })
      if (reasons.length > 1) conflicts[letter] = reasons.sort()
      totals.cells++
    }
    for (const v of Object.values(s.conflicts)) v.sort()
    for (const v of Object.values(reductions)) v.sort()
    assert.deepEqual(
      { edges, reductions, conflicts, accept },
      { edges: s.edges, reductions: s.reductions, conflicts: s.conflicts, accept: s.accept },
      origin,
    )
    totals.states++
    totals.edges += Object.keys(edges).length
  }
  if (t.mode === 'LR(1)') {
    const combined = buildTable(t.grammar, 'LALR(1)', 'items')
    const additions = combined.origins
      .filter((g) => g.from.length > 1)
      .map((g) => [g.from.map(source).sort((a, b) => a - b), [...g.newConflicts].sort()])
      .sort()
    const recorded = t.merges.map((m) => [m.states, m.added.map((a) => a.letter).sort()]).sort()
    assert.deepEqual(additions, recorded, 'merge: ' + page)
  }
  for (const m of t.moves) {
    assert.equal(t.states[m.start].edges[m.symbol], m.end, page + ' step ' + m.step)
    totals.marks++
    if (m.symbol !== m.printed) totals.off++
  }
}
assert.equal(pages.length, 11)
assert.deepEqual(totals, { states: 140, edges: 218, cells: 437, marks: 215, off: 1 })
console.log('LR workshop vs. PPT items:', totals)
