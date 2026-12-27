// Exercise the shipped MCP bridge, not a model, on an isolated course.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { readFileSync } from 'node:fs'

const { script, course, deck, port, lesson } = JSON.parse(readFileSync(0, 'utf8'))
async function session(options, fn) {
  const c = new Client({ name: 'lecture-author-check', version: '1.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [script, '--course', course, '--port', String(port), ...options],
  })
  try {
    await c.connect(transport)
    async function call(name, args = {}, error = false) {
      const result = await c.callTool({ name, arguments: args })
      const item = result.content[0]
      assert.equal(!!result.isError, error, name + ' ' + item.text?.slice(0, 180))
      if (error) return item.text
      return item.type === 'image' ? item : JSON.parse(item.text)
    }
    await fn(
      (await c.listTools()).tools.map((t) => t.name),
      call,
    )
  } finally {
    await c.close()
  }
}
await session([], async (names) => assert.equal(names.length, 8))
await session(['--author'], async (names) => {
  assert(
    names.includes('save_draft') && !names.includes('export_lens') && !names.includes('read_slide_image'),
  )
})
await session(['--author', '--images', '--export'], async (names, call) => {
  assert(names.includes('edit_screen') && !names.includes('publish'))
  const guide = await call('author_guide')
  assert(guide.lesson.experiments && guide.lesson.thread)
  const plan = await call('plan_sections', { deck })
  assert.equal(plan.totalPages, 6)
  await call('read_packet', { deck: 'other', pages: [3] }, true)
  const pages = [3, 4, 5]
  const packet = await call('read_packet', { deck, pages })
  assert.match(packet.pages[0].text, /Cache/)
  const input = { deck, pages, lesson, figures: [3] }
  await call('validate_lesson', input, true)
  const image = await call('read_slide_image', { deck, n: 3 })
  assert.equal(image.mimeType, 'image/png')
  assert.equal(Buffer.from(image.data, 'base64').subarray(1, 4).toString(), 'PNG')
  lesson.labs = [guide.examples.lab]
  lesson.hotspots = [
    {
      step: 2,
      page: 3,
      title: '原图中的数据副本',
      marks: [
        { box: [550, 2800, 8850, 3750], label: '缓存', reason: '这里存的是数据副本。' },
        { box: [550, 4150, 4650, 4880], label: '命中', reason: '副本仍有效才能复用。' },
      ],
    },
  ]
  lesson.thread = {
    gist: '**高速缓存**里有副本时，还得确认地址和有效性。两者都满足才能直接复用。',
    goals: [
      { step: 1, text: '判断两次读取的地址是否相同。' },
      { step: 3, text: '算出两次读取的耗时差。' },
    ],
    joins: [
      { step: 2, text: '两次读取的地址相同，还需要检查副本是否有效。' },
      { step: 3, text: '命中后可以直接使用副本，省去访问下一层存储的时间。' },
    ],
  }
  const bad = structuredClone(input)
  bad.lesson.steps[1].quote = '此处并没有这条引证'
  await call('save_draft', bad, true)
  const unreachable = structuredClone(input)
  unreachable.lesson.labs[0].states[0].actions = []
  await call('save_draft', unreachable, true)
  assert.deepEqual((await call('validate_lesson', input)).review.taught, pages)
  const spoken = structuredClone(input)
  spoken.lesson.steps[1].body =
    '如果副本已过期，缓存里的地址就算和请求完全一样，也只能重新读取，不能直接使用。'
  spoken.lesson.steps[1].why = '所以不能。'
  spoken.lesson.thread.joins[0].text = '只要地址相同，就能沿用这份副本吗？'
  await call('validate_lesson', spoken)
  const barrage = structuredClone(spoken)
  barrage.lesson.thread.joins[0].text = '地址相同就能复用吗？副本过期了怎么办？'
  await call('validate_lesson', barrage, true)
  spoken.lesson.steps[1].body = '看图就知道。'
  await call('validate_lesson', spoken, true)
  spoken.lesson.steps[1].why = '这里的两个条件存在一定的关联。'
  spoken.lesson.steps[1].body = '考虑两次读取的地址以及缓存中那份副本。'
  assert((await call('validate_lesson', spoken)).review.advice.some((t) => t.includes('第 2 步')))
  assert.equal((await call('list_drafts')).drafts.length, 0)
  const v1 = await call('save_draft', input)
  const args = { deck, parent: v1.draft, step: 3 }
  await call('edit_screen', args, true)
  const visual = {
    type: 'experiments',
    data: {
      title: '命中率对平均耗时的影响',
      equation: 't=h a+(1-h)b',
      axis: 'h',
      controls: [
        { symbol: 'h', label: '命中率', min: 0, max: 1, initial: 0.25 },
        { symbol: 'a', label: '命中耗时', min: 1, max: 4, initial: 2 },
        { symbol: 'b', label: '未命中耗时', min: 5, max: 20, initial: 10 },
      ],
      insight: '命中率从 $0.25$ 增到 $0.5$，平均耗时由 $8$ 降到 $6$，没有减半。',
    },
  }
  const invalid = structuredClone(visual)
  invalid.data.equation = 't=h/z'
  await call('edit_screen', { ...args, visual: invalid }, true)
  await call('edit_screen', { ...args, visual: { type: 'boards', data: {} } }, true)
  const v2 = await call('edit_screen', {
    ...args,
    visual,
    screen: { layout: 'stage', tone: 'teal', cue: '比较不同命中率下的平均耗时。' },
    content: {
      mark: '$t=h a+(1-h)b$',
      body: '设 $h$ 为命中率。命中和未命中的总耗时分别为 $a$ 和 $b$，两种情况按概率加权。',
    },
  })
  assert.notEqual(v1.draft, v2.draft)
  assert.equal((await call('read_lesson', { deck, draft: v1.draft })).lesson.experiments.length, 0)
  const v3 = await call('revise_draft', {
    deck,
    parent: v2.draft,
    changes: { trap: '比较平均耗时，要分清命中与未命中各用了多久。' },
  })
  const drafts = [v3.draft]
  const read = await call('read_lesson', { deck, draft: v3.draft })
  assert.equal(read.lesson.experiments[0].equation, visual.data.equation)
  assert.equal(read.lesson.labs.length, 1)
  assert.equal(read.lesson.hotspots.length, 1)
  assert(!('source' in read.lesson.steps[0]))
  await call('read_lesson', { deck, draft: v3.draft, lesson: v2.draft }, true)
  const check = await call('check_coverage', { deck, drafts })
  assert(!check.notTaught.some((n) => pages.includes(n)))
  assert(check.checkFirst.includes(4))
  assert(check.unchecked.some((row) => row.page === 4))
  assert.equal(check.lessons.length, 0)
  assert.deepEqual(
    (await call('list_drafts')).drafts.map((d) => d.id),
    drafts,
  )
  await call('export_lens', { drafts, confirm: false }, true)
  let status = await call('export_lens', { drafts, confirm: true })
  const end = Date.now() + 60000
  while (status.state === 'running' && Date.now() < end) {
    await pause(100)
    status = await call('export_status', { token: status.token })
  }
  assert.equal(status.state, 'ready', status.label)
  assert(!status.personal)
  console.log(JSON.stringify({ draft: v3.draft, preview: v3.preview, download: status.download }))
})
