// Exercise the real stdio transport and the local read-only HTTP projection.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const port = process.argv[2] || '7316'
const client = new Client({ name: 'lecture-atlas-check', version: '1.0.0' })
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [
    fileURLToPath(new URL('../scripts/lecture-mcp.mjs', import.meta.url)),
    '--course',
    'compiler',
    '--port',
    port,
  ],
})
try {
  await client.connect(transport)
  const tools = await client.listTools()
  assert.equal(tools.tools.length, 8)
  assert(tools.tools.every((t) => t.annotations.readOnlyHint && t.annotations.openWorldHint === false))
  async function read(name, args = {}, error = false) {
    const reply = await client.callTool({ name, arguments: args })
    assert.equal(Boolean(reply.isError), error, name + ' ' + reply.content[0].text.slice(0, 145))
    if (!error) return JSON.parse(reply.content[0].text)
  }
  const overview = await read('course_overview')
  assert.equal(overview.stats.pages, 1007)
  assert.equal(overview.decks.length, 8)
  assert.equal(overview.stats.manual, 0)
  const route = await read('study_route', { limit: 100 })
  assert.equal(route.items.filter((row) => row.kind === 'lesson').length, 92)
  assert(
    route.items.some((row) => row.kind === 'supplement' && row.deck === 'compiler-08' && row.page === 45),
  )
  assert(route.items.every((row) => !('source' in row) && !('ocr' in row) && !('quiz' in row)))
  const extra = await read('study_route', { deck: 'compiler-03', n: 106 })
  assert.equal(extra.total, 1)
  assert(extra.items[0].link.endsWith('/compiler/study/compiler-03/guide/9'))
  assert(extra.items[0].stops.some((s) => s.page === 106 && s.title.includes('S₀')))
  const first = await read('lookup_terms', { mode: 'first', deck: 'compiler-03' })
  assert(first.total > 0 && first.items.every((t) => t.firstLook.length && t.deck === 'compiler-03'))
  await read('study_route', { n: 4 }, true)
  await read('study_route', { deck: 'compiler-04', n: 173 }, true)
  await read('lookup_terms', { mode: 'private' }, true)
  const topics = await read('search_topics', { q: '四元式编号' })
  assert(topics.items.some((t) => t.deck === 'compiler-08' && t.page === 45))
  const p = await read('read_page', { deck: 'compiler-03', n: 106 })
  const rule = await read('read_page', { deck: 'compiler-04', n: 146 })
  assert.equal(rule.example.steps, 15)
  assert(rule.example.link.endsWith('/compiler-04/147/1'))
  assert(rule.example.compare.link.endsWith('/compiler-04/147/1/146'))
  const appliedSecond = await read('read_page', { deck: 'compiler-02', n: 70 })
  assert.equal(appliedSecond.example.page, 72)
  const typed = await read('read_page', { deck: 'compiler-07', n: 203 })
  assert.deepEqual(
    typed.methods.map((m) => m.page),
    [201],
  )
  const applied = await read('read_page', { deck: 'compiler-08', n: 11 })
  assert.deepEqual(
    applied.methods.map((m) => m.page),
    [9, 10],
  )
  assert(p.explanations.some((x) => x.title.includes('S₀')))
  assert.equal(p.link, 'http://127.0.0.1:' + port + '/#/compiler/map/compiler-03/106')
  assert.equal('edit' in p, false)
  const compare = await read('read_page', { deck: 'compiler-07', n: 16 })
  assert.deepEqual(
    compare.contrasts.map((r) => r.page),
    [16, 12, 30],
  )
  assert.match(compare.contrasts[0].quote, /不可能只有综合属性/)
  assert(compare.contrasts[2].link.endsWith('/compiler-07/30'))
  const variant = await read('read_page', { deck: 'compiler-07', n: 135 })
  assert.equal(variant.variant, '标识符拼写')
  assert.match(variant.contrasts[0].quote, /tureList/)
  assert.match(variant.contrasts[1].quote, /trueList/)
  const stack = await read('read_page', { deck: 'compiler-07', n: 71 })
  assert.deepEqual(stack.contrasts.map((r) => r.focus), ['top()', 'pop()', 'pop()'])
  assert(stack.contrasts[2].link.endsWith('/compiler-07/74/66'))
  const category = await read('read_page', { deck: 'compiler-07', n: 98 })
  assert.equal(category.contrasts[1].step, 48)
  assert.equal(category.contrasts[1].focus, 'category=variable;')
  assert(category.contrasts[1].link.endsWith('/compiler-07/100/48'))
  const scripts = await read('read_page', { deck: 'compiler-03', n: 89 })
  assert.match(scripts.contrasts[0].quote, /V\^T/)
  assert.match(scripts.contrasts[1].quote, /V_T/)
  assert.match((await read('read_page', { deck: 'compiler-03', n: 38 })).alignedSource, /2\^S/)
  const expression = '(a|b)*(aa|bb)(a|b)*'
  const notation = await read('read_page', { deck: 'compiler-03', n: 35 })
  for (const [code, n, yes, no] of [
    ['01', 107, 'goto 语句', 'GOTO'],
    ['03', 135, 'goto 语句', 'GOTO'],
    ['04', 151, 'GOTO', 'goto 语句'],
    ['07', 53, '语义动作', 'ACTION'],
    ['07', 56, 'ACTION', '语义动作'],
    ['07', 92, 'set 操作', '集合'],
    ['07', 102, 'gen', 'GEN 集'],
    ['08', 99, 'GEN 集', 'gen'],
    ['08', 146, 'GEN 集', 'gen'],
    ['08', 180, 'goto 语句', 'GOTO'],
    ['08', 201, 'gen', 'GEN 集'],
  ]) {
    const info = await read('read_page', { deck: 'compiler-' + code, n })
    assert(info.terms.includes(yes) && !info.terms.includes(no), code + ':' + n + ' ' + info.terms.join('/'))
  }
  const transition = await read('read_page', { deck: 'compiler-03', n: 22 })
  assert.deepEqual(transition.tables, [
    [
      ['状态', 'a', 'b'],
      ['0', '1', '2'],
      ['1', '3', '2'],
      ['2', '1', '3'],
      ['3', '3', '3'],
    ],
  ])
  const priority = await read('read_page', { deck: 'compiler-04', n: 75 })
  const constraints = (await read('read_page', { deck: 'compiler-04', n: 88 })).precedence[0]
  assert.equal(constraints.source, 75)
  assert.equal(constraints.defined, 43)
  assert.deepEqual(
    constraints.functions.map((v) => [v.n, v.failures.length]),
    [
      [88, 2],
      [96, 0],
    ],
  )
  assert.equal((await read('read_page', { deck: 'compiler-04', n: 89 })).precedence[0].sample, null)
  const graph = await read('read_page', { deck: 'compiler-04', n: 91 })
  assert.equal(graph.diagram.edges.length, 45)
  assert.equal(graph.diagram.proof.drawn.satisfied, 28)
  assert.equal(graph.diagram.proof.derived.satisfied, 43)
  assert.deepEqual(
    graph.diagram.proof.extra.map((e) => e.step),
    [78, 80, 82, 84, 86],
  )
  assert(graph.diagramLink.endsWith('/compiler-04/91/graph'))
  const rd = await read('read_page', { deck: 'compiler-08', n: 143 })
  assert.equal(rd.flow.ud.filter((v) => v.match).length, 15)
  assert.deepEqual(rd.flow.ud.find((v) => v.n === 106 && v.v === 'i').links, [103, 106])
  const second = await read('read_page', { deck: 'compiler-08', n: 111 })
  assert(second.flowLink.endsWith('/compiler-08/111/flow'))
  assert.equal(second.flowLink, second.link + '/flow')
  assert.equal(graph.diagramLink, graph.link + '/graph')
  assert.equal(second.flow.origin, 110)
  assert.equal(second.flow.checks[0].differences[0].substitution, '{a,b,$1,$2}')
  assert(second.flowCheck.includes('killed(B1)'))
  const mismatch = await read('read_steps', { deck: 'compiler-04', n: 91, offset: 77, limit: 1 })
  assert(mismatch.items[0].arrows.includes('g(#) → f(+)'))
  assert.equal(mismatch.rules[0].method, 90)
  const twoTables = await read('read_page', { deck: 'compiler-03', n: 77 })
  assert.deepEqual(twoTables.tablePlaces, ['右方', '右下方'])
  assert.equal(twoTables.tables[0][1][2], '{1,6}')
  assert.equal(twoTables.tables[1][1][2], '1')
  const dangling = await read('read_page', { deck: 'compiler-04', n: 52 })
  assert.deepEqual(dangling.tablePlaces, ['下方'])
  assert.equal(dangling.tables[0][2][3], 'A→else S')
  assert.deepEqual(priority.tables[0][5], ['(', '⋖', '⋖', '⋖', '⋖', '⋖', '≐', ''])
  const flow = await read('read_page', { deck: 'compiler-08', n: 156 })
  assert.equal(flow.tables[0][0][3], '反向流 / 问题')
  assert.deepEqual(flow.tables[0][4], ['全路径', '复写传播', '∅', '', ''])
  assert(notation.formulas.includes(expression))
  const sameMath = await read('search_topics', { q: expression })
  assert(sameMath.items.some((x) => x.formulas.includes(expression)))
  assert(!sameMath.items.some((x) => x.deck === 'compiler-04' && x.page === 173))
  const trace = await read('search_topics', { q: '(a|b)* (aa|bb) (a|b)*', mode: 'formulas' })
  assert.equal(trace.total, 10)
  assert(trace.items.some((x) => x.deck === 'compiler-03' && x.page === 118))
  assert(!trace.items.some((x) => x.deck === 'compiler-04' && x.page === 173))
  assert.equal((await read('search_topics', { q: expression.toUpperCase(), mode: 'formulas' })).total, 0)
  await read('search_topics', { q: expression, mode: 'private' }, true)
  await read('read_page', { deck: 'compiler-04', n: 173 }, true)
  const steps = await read('read_steps', { deck: 'compiler-04', n: 136, limit: 2 })
  assert.equal(steps.total, 81)
  assert.match(steps.items[0].changes[0].text, /Closure/)
  const items = await read('read_page', { deck: 'compiler-04', n: 157 })
  assert(items.itemLink.endsWith('/compiler-04/157/lr'))
  assert.deepEqual(items.itemSummary.accept, [1])
  assert.deepEqual(items.itemSummary.merges[0].states, [6, 9])
  assert.match(items.itemCheck, /I5 沿 e 到 I11/)
  const pinpoint = await read('read_steps', { deck: 'compiler-04', n: 157, offset: 11, limit: 1 })
  assert.match(pinpoint.items[0].itemCheck, /原稿标的是 d/)
  assert.match(pinpoint.items[0].itemCheck, /S→aB·e/)
  assert(pinpoint.items[0].itemLink.endsWith('/compiler-04/157/lr/11/5'))
  const loop = await read('read_steps', { deck: 'compiler-04', n: 117, offset: 8, limit: 1 })
  assert(loop.items[0].itemLink.endsWith('/compiler-04/117/lr/4/4'))
  assert.match(loop.items[0].itemCheck, /I4 沿 b 到 I4/)
  assert.equal(steps.items[1].changes[0].action, 'out')
  const cues = await read('read_steps', { deck: 'compiler-04', n: 136, mode: 'cues', limit: 100 })
  assert.equal(cues.steps, 81)
  const follow = cues.items.find((c) => c.step === 15)
  assert.match(follow.note, /FOLLOW/)
  assert(follow.link.endsWith('/compiler-04/136/15'))
  const reduction = await read('read_steps', { deck: 'compiler-04', n: 136, offset: 15, limit: 1 })
  assert.equal(reduction.cues.length, 1)
  assert.equal(reduction.cues[0].step, 15)
  assert.match(reduction.items[0].changes[0].text, /r6/)
  const specific = await read('read_steps', { deck: 'compiler-04', n: 150, offset: 28, limit: 1 })
  assert.equal(specific.rules.length, 1)
  assert.equal(specific.rules[0].method, 149)
  assert.match(specific.rules[0].title, /第 8 行/)
  assert.match(specific.rules[0].note, /r3/)
  assert(specific.rules[0].link.endsWith('/compiler-04/150/29/149'))
  assert.equal(
    (await read('read_steps', { deck: 'compiler-04', n: 150, offset: 38, limit: 1 })).rules.length,
    0,
  )
  const algorithm = await read('read_steps', {
    deck: 'compiler-08',
    n: 16,
    mode: 'cues',
    offset: 4,
    limit: 1,
  })
  assert.deepEqual(
    algorithm.items[0].rules.map((row) => row.step),
    [11, 12],
  )
  await read('read_steps', { deck: 'compiler-04', n: 136, mode: 'full' }, true)
  const entry = await read('lookup_terms', { q: 'FIRST' })
  assert(entry.items.some((t) => t.name === 'FIRST 集' && t.page === 27))
  const cross = (await read('lookup_terms', { q: '交叉编译' })).items[0].reading
  assert(cross.link.endsWith('/compiler-01/17/3'))
  assert.match(cross.reason, /运行/)
  const move = (await read('lookup_terms', { q: 'move 运算' })).items.find((t) => t.name === 'move 运算')
  assert(move.reading.link.endsWith('/compiler-03/42/3'))
  assert.match(move.reading.reason, /J=\{3,4\}/)
  for (const [code, n, unrelated] of [
    ['01', 9, '连接'],
    ['03', 81, '连接'],
    ['04', 67, 'FIRSTVT'],
    ['04', 72, 'FIRSTVT'],
    ['11', 40, 'move 运算'],
    ['03', 69, '状态消除法'],
    ['01', 73, '溢出保存'],
  ]) {
    const slide = await read('read_page', { deck: 'compiler-' + code, n })
    assert(!slide.terms.includes(unrelated), code + ':' + n + ' mislabeled as ' + unrelated)
  }
  const lastVT = await read('read_page', { deck: 'compiler-04', n: 67 })
  assert.equal(lastVT.terms[0], 'LASTVT')
  const pair = await read('lookup_terms', { q: '首尾终结符集' })
  assert.deepEqual(pair.items.map((t) => t.name), ['FIRSTVT', 'LASTVT'])
  const goals = await read('exam_goals', { limit: 3, offset: 1 })
  assert.equal(goals.total, 17)
  assert.equal(goals.items.length, 3)
  const queue = await read('review_queue')
  assert.equal(queue.total, overview.stats.pending + overview.stats.cautions)
  const cautions = [...queue.items]
  while (cautions.length < queue.total) {
    const next = await read('review_queue', { offset: cautions.length })
    assert.equal(next.offset, cautions.length)
    assert(next.items.length > 0)
    cautions.push(...next.items)
  }
  assert.equal(cautions.length, queue.total)
  assert.equal(new Set(cautions.map((row) => row.link)).size, queue.total)
  assert(
    cautions.some((row) => row.deck === 'compiler-03' && row.page === 106 && row.caution.includes('S₀')),
  )
  await read('read_page', { deck: 'compiler-01', n: 2 }, true)
  await read('read_page', { deck: 'compiler-03', n: 9999 }, true)
  await read('read_page', { deck: 'other-course', n: 1 }, true)
  await read('read_page', { deck: '../invalid', n: 1 }, true)
  await read('search_topics', { q: 'abcd', course: 'not-compiler' }, true)
  console.log(
    'MCP OK:',
    overview.stats.pages,
    'pages,',
    tools.tools.map((t) => t.name).join(', '),
    '; restricted routes rejected',
  )
} finally {
  await client.close()
}
