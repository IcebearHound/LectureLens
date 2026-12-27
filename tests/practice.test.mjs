import test from 'node:test'
import assert from 'node:assert/strict'
import { withHomework } from '../src/homework.ts'
import { lex, predict, shiftReduce, automate } from '../src/sim.ts'
import { buildTable, initialStack, move, grammarFor } from '../src/practice/grammar.ts'
import { solveRegex, traceDfa } from '../src/practice/regex.ts'
import { solveBlock } from '../src/practice/block.ts'
import { courseExamples, forPage, fromItems } from '../src/practice/courseExamples.ts'
import { quickPractice, sourcePages } from '../src/focus.ts'
import { droppedFiles, folderPlan, folderOf, prepareFiles } from '../src/importPlan.ts'
import { importTotals, jobPercent } from '../src/importTotals.ts'
import { corrected, withReadings } from '../src/pageMarks.ts'
import { inlineTerms, termMatch } from '../src/termTokens.ts'
import { currentLesson, lessonPlace, placeKey, readRoute, resolvePlace, routeHash } from '../src/model.ts'
import { review, totals } from '../src/studio/review.ts'
import { lessonTerms } from '../src/studio/types.ts'

test('worked steps outrank mentions and ranges; one stable article keeps its notes across steps', () => {
  const article = {
    id: 'stable',
    pages: [1, 2, 3, 4],
    steps: [{ page: 3 }, { page: 1 }, { page: 4 }],
    terms: [{ name: '缓存', basis: 'inferred', page: 3 }],
    cited: [1, 3, 4],
    doubts: [],
  }
  const shorter = {
    ...article,
    id: 'short',
    pages: [1, 2],
    steps: [{ page: 2 }],
    terms: [{ name: '缓存', basis: 'named', page: 1 }],
    cited: [1, 2],
  }
  const deck = {
    id: 'slides',
    kind: 'lecture',
    count: article.pages.length,
    guides: [],
    pages: article.pages.map((n) => ({ n, terms: [] })),
    lessons: [shorter, article],
  }
  assert.equal(currentLesson(deck, 1), 2)
  assert.equal(currentLesson(deck, 2), 1)
  assert.equal(lessonTerms([deck])[0].article, 'short')
  assert.equal(lessonTerms([{ ...deck, lessons: [article, shorter] }])[0].article, 'short')
  const place = lessonPlace(deck, 2, 1)
  const hash = routeHash({ cid: 'sample', stage: 'study', place, term: '缓存/命中' })
  assert.ok(hash.includes('/lesson/stable~2/'))
  assert.equal(placeKey(place), placeKey(lessonPlace(deck, 2, 4)))
  const original = globalThis.location
  try {
    globalThis.location = { hash }
    const route = readRoute()
    assert.equal(route.term, '缓存/命中')
    const book = { decks: [deck] }
    assert.equal(resolvePlace(book, route.place).page.n, 1)
    assert.equal(resolvePlace(book, { ...route.place, step: 100 }).page.n, 3)
    const stale = { ...route.place, article: 'hidden' }
    assert.equal(resolvePlace(book, stale).place.mode, 'page')
    const withGuide = { ...deck, guides: [{ start: 1, end: 4, anchor: 2, terms: [] }] }
    assert.equal(resolvePlace({ decks: [withGuide] }, stale).place.mode, 'guide')
  } finally {
    if (original === undefined) delete globalThis.location
    else globalThis.location = original
  }
})

test('coverage counts actual step citations, labels term-only pages and flags unworked methods', () => {
  const deck = {
    id: 'd',
    kind: 'lecture',
    guides: [{ kind: 'extract', start: 1, end: 4 }],
    pages: [],
    lessons: [
      {
        pages: [1, 2, 3],
        steps: [{ page: 1 }],
        terms: [{ page: 2 }],
        cited: [1, 2],
        title: '例子',
        doubts: [],
      },
    ],
  }
  const pages = [1, 2, 3, 4].map((n) => ({
    n,
    guide: 1,
    cards: [],
    note: '',
    issues: [],
    targets: n === 2 ? [0] : [],
    metrics: { native: 40 },
    priority: 'key',
    role: 'method',
    coverage: n === 4 ? 'context' : 'source',
  }))
  const atlas = { course: 'sample', decks: [{ id: 'd', pages }], roles: {}, objectives: [{ label: '练习' }] }
  const rows = review({ id: 'sample', decks: [deck] }, atlas)
  assert.deepEqual(totals(rows), {
    total: 4,
    body: 3,
    raw: 1,
    baseline: 0,
    cited: 2,
    steps: 1,
    focus: 2,
    tasks: 1,
  })
  assert.ok(rows[1].term && !rows[1].step && rows[1].signal.includes('任务关联页未逐步引证'))
  assert.ok(rows[2].signal.includes('在分组内，但未被直接引用'))
  assert.deepEqual(review({ id: 'wrong', decks: [deck] }, atlas), [])
})

test('literal formula aliases and code are distinct from tables or conceptual labels', () => {
  const words = new Map()
  for (const [name, ...aliases] of [
    ['语义动作', '{Action}'],
    ['ACTION'],
    ['集合', 'Set'],
    ['set 操作', 'set'],
    ['gen'],
    ['GEN 集', 'gen(B)'],
    ['GOTO'],
    ['goto 语句'],
    ['move 运算', 'move'],
    ['方括号', '[r]'],
    ['闭包式', '(a|b)*'],
    ['占位', '{1,3}'],
    ['LASTVT', '尾终结符集', 'LastV_T'],
  ])
    words.set(name, { name, aliases, en: '' })
  function read(text) {
    return [...inlineTerms(text, words)].map(({ name, s, at }) => {
      assert.equal(text.slice(at, at + s.length), s)
      return name
    })
  }
  assert.deepEqual(read('{Action} 和 ACTION[i,a]'), ['语义动作', 'ACTION'])
  assert.deepEqual(read('Set 和 set(pvar,int,4)'), ['集合', 'set 操作'])
  assert.deepEqual(read('gen(+,a,b,t) 和 gen(B)'), ['gen', 'GEN 集'])
  assert.deepEqual(read('GOTO 表和 goto L'), ['GOTO', 'goto 语句'])
  assert.deepEqual(read('MOVe,R3'), [])
  assert.deepEqual(read('move({0},a)'), ['move 运算'])
  assert.deepEqual(read('[r] (a|b)* {1,3}'), ['方括号', '闭包式', '占位'])
  assert.deepEqual(read('首尾终结符集构造'), [])
  assert.deepEqual(read('尾终结符集构造'), ['LASTVT'])
  assert.deepEqual(read('LastV_T(P)'), ['LASTVT'])
  assert(termMatch(words.get('LASTVT'), '首尾终结符集'))
  assert(!termMatch(words.get('LASTVT'), '首终结符集'))
})

test('ordinary English verbs and conjunctions are not upper-case acronyms', () => {
  const words = new Map([
    ['共享意向锁', { name: '共享意向锁', aliases: ['IS'], en: '' }],
    ['AND', { name: 'AND', aliases: [], en: '' }],
    ['CPU', { name: 'CPU', aliases: [], en: '' }],
  ])
  const text = 'Is this a cpu and is that an IS lock? AND'
  assert.deepEqual(
    [...inlineTerms(text, words)].map(({ s, name }) => [s, name]),
    [
      ['cpu', 'CPU'],
      ['IS', '共享意向锁'],
      ['AND', 'AND'],
    ],
  )
  assert(termMatch(words.get('共享意向锁'), 'is'))
})

test('a concatenation link belongs on strings, not borrowed phrases or connecting arrows', () => {
  const text = '连接主义，连接硬件，用 ε 弧连接到终态。串的连接'
  const term = { name: '连接', aliases: [], en: '', meaning: '把两个符号串拼接起来' }
  const terms = new Map([[term.name, term]])
  const [hit] = [...inlineTerms(text, terms)]
  assert.equal(hit.at, text.lastIndexOf('连接'))
  term.meaning = '设备之间的通信关系'
  assert.equal([...inlineTerms(text, terms)][0].at, 0)
})

test('package and local lessons use outline titles without changing their identity or questions', () => {
  const original = {
    id: 'a',
    title: '把 $i*i+i$ 归约到 E，为什么有时必须先停在 T？',
    question: '先归约哪一项？',
  }
  const older = { id: 'b', title: '怎样识别单词', terms: [{ name: '词法分析' }, { name: '单词识别' }] }
  const book = { decks: [{ kind: 'lecture', tasks: [], guides: [], lessons: [original, older] }] }
  const [a, b] = withReadings(book).decks[0].lessons
  assert.equal(a.title, '表达式 $i*i+i$ 的归约顺序')
  assert.equal(a.id, original.id)
  assert.equal(a.question, original.question)
  assert.equal(b.title, '词法分析与单词识别')
  assert.match(original.title, /为什么/)
})

test('unseen courses use their own explanations and retain the old prompts for practice', () => {
  const lesson = {
    title: '光线的折射',
    question: '为什么光线会偏折？',
    terms: [],
    takeaway: '光从空气斜射入水时，折射光线向法线偏折。',
    bridge: '光在两种介质中的传播速度不同。',
    trap: '入射角是相对于法线的角度。',
    figure: { caption: '原图标有“入射角是多少？”' },
    steps: [
      {
        title: '光的传播速度',
        mark: '速度随介质变化',
        body: '为什么速度不同？两种介质的折射率不同。',
        why: '水中的光速低于空气中的光速。',
        quote: '为什么速度不同？',
      },
      { title: '计算角度', mark: '$x=?$', body: '程序使用 `a ? b : c`。', why: '代入折射定律。' },
    ],
    thread: { gist: '光线会怎样偏折？', goals: [], joins: [{ step: 2, text: '接下来怎么计算？' }] },
    boards: [{ step: 1, title: '光速有多大？' }],
    quiz: { q: '哪条线是法线？' },
  }
  const book = { decks: [{ kind: 'lecture', tasks: [], guides: [], lessons: [lesson] }] }
  const [read] = withReadings(book).decks[0].lessons
  assert.equal(read.question, lesson.takeaway)
  assert.equal(read.steps[0].body, lesson.steps[0].body)
  assert.equal(read.thread.joins[0].text, lesson.steps[0].why)
  assert.equal(read.boards[0].title, lesson.steps[0].title)
  assert.ok(read.reviewPrompts.includes(lesson.question))
  assert.equal(read.steps[0].quote, lesson.steps[0].quote)
  assert.deepEqual(read.steps[1], lesson.steps[1])
  assert.deepEqual(read.figure, lesson.figure)
  assert.equal(read.quiz, lesson.quiz)
  assert.equal(lesson.question, '为什么光线会偏折？')
  lesson.question = '光速变了，光线就一定会偏折吗？'
  lesson.thread.gist = '光垂直入射时，传播方向不变。'
  lesson.thread.joins[0].text = '入射角为零，折射角还能大于零吗？'
  lesson.steps[1].body = '由折射定律可知，此时折射角也为零。'
  const [contrast] = withReadings(book).decks[0].lessons
  assert.equal(contrast.question, lesson.question)
  assert.equal(contrast.thread.joins[0].text, lesson.thread.joins[0].text)
  assert.ok(!contrast.reviewPrompts.includes(lesson.thread.joins[0].text))
})

test('older course packages recover middle and final homework before manual corrections', () => {
  const pages = [
    '课程介绍\n平时作业占 20%\n作业、考试、论坛',
    '二分查找\n例题\n本周作业：完成教材第 7 题。',
    '作业调度算法\nAssignment Problem\nProof (see Problem Set 2)',
    '图像示例',
    '图形学\n今日小结\nHomework:\n- Render a cube\nin wireframe\n- Review the pipeline',
  ].map((text, i) => ({ n: i + 1, title: text.split('\n')[0], text }))
  pages[3].ocr = '课后练习：绘制一条直线'
  const d = { id: 'lecture', kind: 'lecture', pages, tasks: [] }
  const book = withHomework({
    decks: [
      d,
      { ...d, id: 'book', kind: 'textbook' },
      { ...d, id: 'upload', kind: 'homework', title: '作业一', count: 5 },
    ],
  })
  const [slides, textbook, upload] = book.decks
  assert.deepEqual(
    slides.tasks.map((t) => t.n),
    [2, 4, 5, 5],
  )
  assert.deepEqual(
    slides.tasks.map((t) => t.title),
    ['完成教材第 7 题。', '绘制一条直线', 'Render a cube in wireframe', 'Review the pipeline'],
  )
  assert.equal(textbook.tasks.length, 0)
  assert.equal(upload.tasks[0].end, 5)
  assert.equal(upload.tasks[0].label, '作业一')
  assert.equal(corrected(book, { lecture: { 2: { kind: 'skip' } } }).decks[0].tasks.length, 3)
  assert.equal(d.tasks.length, 0)
})

test('slide task corrections are local, reversible and leave the original lesson untouched', () => {
  const deck = {
    id: 'd',
    kind: 'lecture',
    pages: [
      { n: 1, title: 'Intro' },
      { n: 2, title: 'Methods' },
    ],
    tasks: [{ kind: 'homework', n: 1, label: '作业一', lessons: [['01', 1]] }],
  }
  const book = { decks: [deck] }
  const changed = corrected(book, {
    d: { 1: { kind: 'skip', title: '' }, 2: { kind: 'lab', title: 'My lab' } },
  })
  assert.equal(changed.decks[0].tasks.length, 1)
  assert.equal(changed.decks[0].tasks[0].title, 'My lab')
  assert.equal(changed.decks[0].tasks[0].n, 2)
  assert.equal(deck.tasks[0].kind, 'homework')
  assert.equal(corrected(book, {}), book)
})

test('local lesson suggestions require shared terms, skip the task page and respect curated links', () => {
  const t = { title: '解释高速缓存', kind: 'homework', n: 1, end: 1, lessons: [] }
  const page = { n: 1, terms: ['高速缓存'] }
  const guide = { title: '存储层次', kind: 'extract', anchor: 2, terms: ['高速缓存'] }
  const lecture = {
    id: 'lec',
    kind: 'lecture',
    tasks: [t],
    guides: [{ ...guide, anchor: 1 }, guide],
    pages: [page, { ...page, n: 2 }],
  }
  const hw = { id: 'hw', kind: 'homework', tasks: [t], pages: [page] }
  const other = { ...hw, id: 'hw2', pages: [{ n: 1, terms: ['分页'] }], tasks: [{ ...t, title: '解释分页' }] }
  const manual = { ...hw, id: 'manual', tasks: [{ ...t, lessons: [['01', 1]] }] }
  const book = { terms: [{ name: '高速缓存', deck: 'lec' }], decks: [lecture, hw, other, manual] }
  const result = withReadings(book)
  const topics = [{ deck: 'lec', n: 2, term: '高速缓存' }]
  assert.deepEqual(result.decks[0].tasks[0].matches, topics)
  assert.deepEqual(result.decks[1].tasks[0].matches, topics)
  assert.equal(result.decks[2].tasks[0].matches, undefined)
  assert.equal(result.decks[3].tasks[0], manual.tasks[0])
  assert.equal(t.matches, undefined)
})

test('background progress retains settled members across courses but excludes earlier history', () => {
  const batch = [
    { id: 'a', course: 'C1', batch: 'day', status: 'active', percent: 50, gpu: 'demo', gpuPages: 6 },
    { id: 'b', course: 'C2', batch: 'day', status: 'waiting', percent: 0 },
    { id: 'c', course: 'C1', batch: 'day', status: 'duplicate' },
    { id: 'd', course: 'C3', batch: 'day', status: 'done', gpu: 'demo', gpuPages: 14 },
    { id: 'e', course: 'C1', batch: 'day', status: 'error' },
    { id: 'f', course: 'C1', batch: 'yesterday', status: 'done' },
  ]
  const totals = importTotals(batch)
  assert.equal(totals.total, 5)
  assert.equal(totals.percent, 70)
  assert.equal(totals.gpuPages, 20)
  assert.equal(totals.gpu, 'demo')
  assert.equal(totals.failed, 1)
  assert.equal(totals.skipped, 1)
  assert.equal(totals.done, 1)
  assert.equal(totals.remaining, 2)
  assert.equal(importTotals([...batch, { id: 'g', batch: 'late', status: 'waiting' }]).total, 6)
  assert.equal(jobPercent({ status: 'staged', percent: 100 }), 99)
  assert.equal(jobPercent({ status: 'active', current: 10, total: 20 }), 45)
  batch[0].status = batch[1].status = 'done'
  assert.equal(importTotals(batch).percent, 100)
  assert.equal(importTotals(batch).total, 5)
  assert.equal(importTotals([]), null)
})

test('folder drops walk every batch and preserve relative locations, failures and lab projects', async () => {
  const doc = (name) => ({
    name,
    isFile: true,
    file: (ok) => ok(new File(['demo'], name)),
  })
  const dir = (name, ...pages) => ({
    name,
    isDirectory: true,
    createReader() {
      let next = 0
      return { readEntries: (ok) => ok(pages[next++] || []) }
    },
  })
  let opened = false
  const ignored = (name) => ({
    name,
    isDirectory: true,
    createReader() {
      opened = true
      throw Error()
    },
  })
  const home = dir(
    '大三',
    [
      dir(
        'A',
        Array.from({ length: 100 }, (_, i) => doc(i + '.pptx')),
        [
          dir('实验一', [doc('main.cpp'), ignored('node_modules'), ignored('.git')]),
          doc('credentials.txt'),
          doc('a.pdf'),
          { name: 'b.pdf', isFile: true, file: (_, fail) => fail() },
        ],
      ),
    ],
    [dir('B', [doc('a.pdf')])],
  )
  const transfer = {
    files: [],
    items: [home, dir('大四', [dir('C', [doc('a.pdf')])])].map((entry) => ({
      kind: 'file',
      getAsFile: () => null,
      webkitGetAsEntry: () => entry,
    })),
  }
  const signal = new AbortController().signal
  const result = await droppedFiles(transfer, signal, () => {})
  assert.deepEqual(result.errors, ['大三/A/b.pdf'])
  assert.equal(result.skipped, 3)
  assert.equal(opened, false)
  const { files } = prepareFiles(result.files)
  assert.equal(files.length, 104)
  assert.deepEqual(
    new Set(files.filter((f) => f.name === 'a.pdf').map(folderOf)),
    new Set(['大三/A', '大三/B', '大四/C']),
  )
  assert.equal(files.find((f) => f.name === '实验一.zip').project[0].path, 'main.cpp')
  const books = await droppedFiles(transfer, signal, () => {}, true)
  assert.deepEqual(
    books.files.map((f) => f.name),
    ['a.pdf', 'a.pdf', 'a.pdf'],
  )
  const controller = new AbortController()
  await assert.rejects(
    droppedFiles(transfer, controller.signal, () => controller.abort()),
    { name: 'AbortError' },
  )
  const single = { files: [doc('lecture.pdf')] }
  assert.deepEqual((await droppedFiles(single, signal, () => {})).files, single.files)
})

test('book picker keeps book formats without grouping unrelated sources as books', () => {
  const inputs = ['手册.PDF', 'reader.epub', 'lab1.zip', 'main.cpp', '课件.pptx', '讲义.md'].map((name) => ({
    name,
    webkitRelativePath: '实验教程/' + name,
  }))
  const prepared = prepareFiles(inputs, true)
  assert.equal(prepared.skipped, 3)
  assert.deepEqual(
    new Set(prepared.files.map((f) => f.name)),
    new Set(['手册.PDF', 'reader.epub', '讲义.md']),
  )
})

test('mixing materials in several courses groups labs by path without running or reading files', () => {
  const input = [
    '大学/上/编译/lab1/README.md',
    '大学/上/编译/lab1/src/main.cpp',
    '大学/上/编译/lab1/answer.zip',
    '大学/上/编译/lab1/test.exe',
    '大学/上/编译/lab1/run.ps1',
    '大学/上/编译/lab1/build/generated.cpp',
    '大学/上/编译/lab1/.git/ignored.txt',
    '大学/上/编译/作业6.docx',
    '大学/上/编译/教材/原著.epub',
    '大学/上/编译/第一章.pptx',
    '大学/上/系统/lab1/main.c',
    '大学/上/系统/实验二/src/main.py',
    '大学/上/系统/实验二/说明.pdf',
    '大学/上/系统/lab1/secrets.txt',
    '大学/上/系统/lab1/node_modules/demo.ts',
    '大学/上/系统/~$作业6.docx',
  ].map((webkitRelativePath) => ({ webkitRelativePath, name: webkitRelativePath.split('/').at(-1) }))
  const result = prepareFiles(input)
  assert.equal(result.skipped, 8)
  assert.equal(result.files.length, 7)
  const projects = result.files.filter((f) => f.project)
  assert.equal(projects.length, 3)
  const zip = projects.find((p) => folderOf(p) === '大学/上/编译')
  assert.equal(zip.name, 'lab1.zip')
  assert.deepEqual(
    zip.project.map((p) => p.path),
    ['README.md', 'src/main.cpp'],
  )
  assert.equal(zip.project[1].file, input[1])
  const plan = folderPlan(result.files, { groups: [], courses: [] }, 'library')
  assert.equal(plan.targets.length, 2)
  assert.deepEqual(plan.targets.map((t) => t.files.length).sort(), [3, 4])
  const explicit = [
    { name: '解答.zip' },
    { name: 'main.py' },
    { name: '作业.jpg' },
    { name: '~$报告.docx' },
    { name: 'test.exe' },
  ]
  assert.equal(prepareFiles(explicit).files.length, 3)
})

test('directory previews respect the chosen level, sort decks and leave unmatched files out', () => {
  const input = [
    '大学/上/编译/10.ppt',
    '大学/下/编译/04.pdf',
    '大学/上/系统/03.pdf',
    '大学/上/编译/习题/2.pptx',
    '大学/须知.pdf',
    '单份.pdf',
  ].map((p) => ({ name: p.split('/').at(-1), webkitRelativePath: p.includes('/') ? p : '' }))
  const lib = {
    groups: [{ name: '上', id: 's' }],
    courses: [
      { gid: 's', name: '编译', id: 'compiler' },
      { gid: 's', name: '系统', id: 'os', archived: 1 },
    ],
  }
  const { groups, count, buckets, loose, blocked } = folderPlan(input, lib, 'library')
  assert.equal(groups, 2)
  assert.equal(count, 4)
  assert.equal(buckets.length, 3)
  assert.ok(blocked)
  assert.deepEqual(
    buckets.find((b) => b.status === '追加').files.map((f) => f.name),
    ['2.pptx', '10.ppt'],
  )
  assert.equal(buckets.find((b) => b.status === '新建').group, '下')
  assert.deepEqual(
    loose.map((f) => f.name),
    ['须知.pdf', '单份.pdf'],
  )
  assert.equal(folderPlan(input, lib, 'single').count, 6)
  assert.equal(folderPlan(input, lib, 'semester').buckets.length, 2)
  const remap = Object.fromEntries(buckets.filter((b) => b.status !== '追加').map((b) => [b.key, 'compiler']))
  const next = folderPlan(input, lib, 'library', remap)
  assert.equal(next.blocked, false)
  assert.equal(next.targets.length, 1)
  assert.equal(next.groups, 1)
  assert.equal(next.targets[0].id, 'compiler')
  assert.deepEqual(
    next.targets[0].files.map((f) => f.name),
    ['2.pptx', '03.pdf', '04.pdf', '10.ppt'],
  )
  assert.equal(next.loose.length, 2)
})

function* words(chars, n) {
  yield ''
  if (n > 0) for (const w of words(chars, n - 1)) for (const c of chars) yield w + c
}

test('quick reviews put due items first, interleave unseen content and avoid early repetition', () => {
  const deck = { id: 'd', pages: [{ terms: ['A', 'C'] }], guides: [{ terms: ['A'] }, { terms: ['B', 'C'] }] }
  const book = { decks: [deck] }
  const cards = ['A', 'B', 'C', 'D'].map((name) => ({ term: { name }, id: 't:' + name }))
  const place = (n) => ({ deck: 'd', mode: 'guide', n })
  for (let n = 1; n <= 2; n++) cards.push({ id: 'q:d:guide:' + n, deck, place: place(n), q: {} })
  const state = { last: place(2), 'due:t:C': { due: 1000 }, 'due:t:A': { due: 20 } }
  const run = (n, record = state) => quickPractice(book, record, cards, 100, n).map((c) => c.id)
  assert.deepEqual(run(4), ['t:A', 'q:d:guide:2', 't:B', 't:D'])
  assert.deepEqual(run(10), ['t:A', 'q:d:guide:2', 't:B', 't:D', 'q:d:guide:1'])
  assert.deepEqual(run(3, { ...state, 'wrong:d:guide:1': 12 }), ['q:d:guide:1', 't:A', 'q:d:guide:2'])
  const future = Object.fromEntries(cards.map((c, i) => ['due:' + c.id, { due: 300 - i }]))
  assert.deepEqual(run(2, future), ['q:d:guide:2', 'q:d:guide:1'])
  assert.deepEqual(quickPractice(book, state, [], 100, 10), [])
})

test('first-pass terms break ties without displacing scheduled cards', () => {
  const cards = ['A', 'B', 'C'].map((name) => ({ id: 't:' + name, term: { name }, first: name === 'C' }))
  const pick = quickPractice({ decks: [] }, { 'due:t:B': { due: 1 } }, cards, 100, 3)
  assert.deepEqual(
    pick.map((c) => c.id),
    ['t:B', 't:C', 't:A'],
  )
  assert.equal(pick[1].why, '建议先学')
})

function parse(table, text) {
  let stack = initialStack(table)
  for (let i = 0; i < 300; i++) {
    const turn = move(table, stack, text)
    if (turn.status !== 'step') return turn.status
    stack = turn.next
  }
  throw Error('Non-terminating fixture')
}

test('guided reading retains the anchor and all pages while reducing duplicate frames', () => {
  const pages = Array.from({ length: 12 }, (_, i) => ({
    n: i + 1,
    title: 'Repeated',
    section: '概述',
    text: 'A',
    outline: i === 0,
    terms: ['A'],
  }))
  Object.assign(pages[6], { title: '例题', text: 'AB', terms: ['A', 'B'] })
  Object.assign(pages[10], { title: '复习', section: '结论', text: 'CD', terms: ['C', 'D'] })
  const view = sourcePages({ pages }, { start: 1, end: 12, anchor: 2, terms: ['A'] })
  const subset = view.filter((v) => v.chosen)
  assert.equal(view.length, 12)
  assert.equal(subset[0].page.n, 2)
  assert.ok(subset.length < view.length)
  assert.ok(!subset.some((v) => v.page.outline))
  assert.deepEqual(
    subset.flatMap((v) => v.extra),
    ['B', 'C', 'D'],
  )
})

test('single-slide examples evaluate input, including empty words', () => {
  assert.deepEqual(
    lex('if (ifx >= .5) n++; // ok').map((t) => t.value),
    ['if', '(', 'ifx', '>=', '.5', ')', 'n', '++', ';', '// ok'],
  )
  assert.equal(lex('ifx')[0].kind, '标识符')
  assert.deepEqual(automate('z', true), [])
  for (const text of words('ab', 6)) {
    const binary = text.replaceAll('a', '1').replaceAll('b', '0')
    assert.equal(automate(binary, false).at(-1) === 'E', (binary.match(/1/g) || []).length % 2 === 0)
    assert.equal(automate(text, true).at(-1) === 'C', text.endsWith('ab'))
    assert.equal(predict(text).at(-1).ok, /^a*b$/.test(text))
    assert.equal(shiftReduce(text).at(-1).ok, text === 'ab')
  }
})

test('FIRST, FOLLOW and SELECT propagate through nullable suffixes until stable', () => {
  const g = grammarFor('S→AB;A→a|ε;B→b|ε')
  const eq = (actual, expected) => assert.deepEqual(actual, new Set(expected))
  eq(g.first.get('S'), 'abε')
  eq(g.follow.get('A'), 'b#')
  eq(g.follow.get('B'), '#')
  eq(g.select[1], 'ab#')
  eq(g.select[3], 'b#')
  const long = grammarFor('S→A;A→B;B→C;C→D;D→x|ε')
  eq(long.first.get('S'), 'xε')
  eq(long.follow.get('D'), '#')
  assert.equal(grammarFor("E→E'; E'→i").rules[0].left, 'E′′')
  for (const bad of ['S = a', 'S→', 'a→a', 'S→AB;A→b', 'S→aε', 'S→#', 'S→a|']) {
    assert.throws(() => grammarFor(bad))
  }
})

test('LL and LR families agree on an unambiguous nullable grammar', () => {
  for (const method of ['LL(1)', 'SLR(1)', 'LR(1)', 'LALR(1)']) {
    const table = buildTable('S → Ab\nA → aA | ε', method)
    assert.equal(table.conflicts.length, 0)
    for (const text of words('ab', 6)) {
      assert.equal(parse(table, text), /^a*b$/.test(text) ? 'accept' : 'error')
    }
    assert.equal(parse(table, 'b#'), 'error')
  }
  const lr = buildTable('S → aA;A → b', 'LR(0)')
  assert.equal(lr.states.length, 5)
  assert.deepEqual(lr.rows.get('0').get('a'), ['s1'])
  assert.deepEqual(lr.rows.get('1').get('A'), ['4'])
  assert.equal(parse(lr, 'ab'), 'accept')
  assert.equal(parse(lr, 'aba'), 'error')
})

test('conflicts are visible, never silently resolved; LR(1) cores are not merged', () => {
  const ll = buildTable('S→a|ab', 'LL(1)')
  assert.equal(parse(ll, 'ab'), 'choose')
  assert.equal(move(ll, initialStack(ll), 'ab', 'p2').next.symbols.join(''), '#ba')
  const classic = 'S→L=R|R\nL→*R|i\nR→L'
  assert.ok(buildTable(classic, 'SLR(1)').conflicts.length)
  const lr1 = buildTable(classic, 'LR(1)')
  assert.equal(lr1.conflicts.length, 0)
  assert.equal(parse(lr1, '*i=i'), 'accept')
  const split = buildTable('S→aAd|bAe|aBe|bBd; A→c; B→c', 'LR(1)')
  assert.equal(split.states.length, 14)
  assert.equal(split.conflicts.length, 0)
  for (const word of ['acd', 'ace', 'bcd', 'bce']) assert.equal(parse(split, word), 'accept')
  assert.equal(parse(buildTable('E → E+E|E*E|i', 'LR(1)'), 'i+i*i'), 'choose')
})

test('LALR merges the cores, not their original lookahead constraints', () => {
  const source = 'S → aAd | bBd | bAe | aBe\nA → c\nB → c'
  const canonical = buildTable(source, 'LR(1)')
  const lalr = buildTable(source, 'LALR(1)')
  assert.equal(canonical.states.length, 14)
  assert.equal(lalr.states.length, 13)
  assert.equal(canonical.conflicts.length, 0)
  assert.deepEqual(lalr.conflicts.map(([, c]) => c).sort(), ['d', 'e'])
  const n = lalr.origins.findIndex((m) => m.from.length === 2)
  assert.ok(n > 0)
  assert.deepEqual(lalr.origins[n].from, [6, 9])
  assert.deepEqual(canonical.rows.get('5').get('e'), ['s11'])
  assert.equal(canonical.rows.get('5').has('d'), false)
  assert.deepEqual(lalr.origins[n].newConflicts.sort(), ['d', 'e'])
  assert.equal(lalr.origins[n].byItem.length, 4)
  for (const c of ['d', 'e']) assert.deepEqual(lalr.rows.get(String(n)).get(c).sort(), ['r5', 'r6'])
  for (const word of ['acd', 'ace', 'bcd', 'bce']) {
    assert.equal(parse(canonical, word), 'accept')
    assert.equal(parse(lalr, word), 'choose')
  }
  const pair = 'S→QQ; Q→oQ|p'
  const joined = buildTable(pair, 'LALR(1)')
  assert.equal(joined.conflicts.length, 0)
  assert.ok(joined.states.length < buildTable(pair, 'LR(1)').states.length)
  for (const w of words('op', 6)) assert.equal(parse(joined, w), /^o*po*p$/.test(w) ? 'accept' : 'error')
  const intrinsic = buildTable('S→SS|a', 'LALR(1)')
  assert.ok(intrinsic.conflicts.length > 0)
  assert.deepEqual(
    intrinsic.origins.flatMap((o) => o.newConflicts),
    [],
  )
})

test('Thompson NFA → complete reachable DFA → stable quotient, including ∅ and ε', () => {
  for (const [expr, pattern, size] of [
    ['(a|b)*abb', /^(a|b)*abb$/, 4],
    ['a(b|a)*', /^a(b|a)*$/, 3],
    ['a*', /^a*$/, 1],
    ['a+', /^a+$/, 2],
    ['(a|ε)·b', /^a?b$/, 4],
    ['(a?)*b+', /^(a?)*b+$/, 3],
    ['ε', /^$/, 1],
    ['∅', /^(?!)$/, 1],
    ['a|b*', /^(a|b*)$/, 4],
    ['∅a', /^(?!)$/, 1],
  ]) {
    const { nfa, dfa, minimal, subsets, rounds } = solveRegex(expr)
    assert.equal(minimal.rows.length, size, expr)
    assert.ok(subsets[0].includes(nfa.start))
    assert.equal(rounds.at(-1).flat().length, dfa.rows.length)
    for (const text of words('ab', 6)) {
      assert.equal(traceDfa(dfa, text).accept, pattern.test(text), expr + ' on ' + text)
      assert.equal(traceDfa(minimal, text).accept, pattern.test(text), expr + ' on ' + text)
    }
  }
  for (const malformed of ['', 'a|', 'a||b', '(a|b', 'a(b))', '(*a)', '()', 'a·', '[ab]']) {
    assert.throws(() => solveRegex(malformed))
  }
})

function verify(block) {
  const initial = { a: 2, b: 3, c: 5, d: 7, x: 11, y: 13, z: 17, t: 19, u: 23, v: 29 }
  const actual = { ...initial },
    expected = { ...initial }
  const calc = (op, a, b) =>
    op === '+' || op === 'ADD'
      ? a + b
      : op === '-' || op === 'SUB'
        ? a - b
        : op === '*' || op === 'MUL'
          ? a * b
          : b
  function read(state, operand) {
    const val = state[operand] ?? Number(operand)
    assert.ok(Number.isFinite(val), 'read before definition: ' + operand)
    return val
  }
  for (const r of block.original)
    expected[r.dest] = r.op
      ? calc(r.op, read(expected, r.left), read(expected, r.right))
      : read(expected, r.left)
  for (const code of block.compiled.flatMap((s) => s.assembly)) {
    const [op, dest, arg] = code.split(/,? /)
    actual[dest] = calc(op, actual[dest], read(actual, arg))
  }
  for (const name of block.outputs)
    assert.equal(actual[name], expected[name], name + ' after ' + JSON.stringify(block.original))
}

test('a new course can rehearse its own inferred grammar without a curated deck id', () => {
  const raw = { id: 'new-lecture', code: '', kind: 'lecture' }
  const trace = { mode: 'LR(1)', grammar: 'H → q', word: 'q' }
  const ref = fromItems(raw, 4, trace)
  assert.equal(ref.fromDeck, raw.id)
  assert.deepEqual(ref.pages, [4])
  assert.equal(forPage(raw, 4), undefined)
  assert.equal(fromItems(raw, 4), undefined)
  assert.equal(fromItems({ ...raw, kind: 'homework' }, 4, trace), undefined)
  const t = ref.task
  assert.equal(t.source, trace.grammar)
  assert.equal(t.mode, trace.mode)
  assert.equal(buildTable(t.source, t.mode, t.order).states.length, 3)
})

test('lecture exercises keep slide identity, grammar distinctions and computed outputs', () => {
  const covered = new Set()
  for (const row of courseExamples) {
    const { task: t, code, pages } = row
    for (const n of pages) {
      const ref = code + ':' + n
      assert.ok(!covered.has(ref), ref)
      covered.add(ref)
      assert.equal(forPage({ id: 'compiler-' + code, code, kind: 'lecture' }, n), row)
      assert.equal(forPage({ id: 'other', code, kind: 'lecture' }, n), undefined)
      assert.equal(forPage({ id: 'compiler-' + code, code, kind: 'lab' }, n), undefined)
    }
    if (t.kind === 'block') {
      const b = solveBlock(t.source, t.outputs, t.registers)
      verify(b)
      assert.equal(b.original.length, { 84: 10, 85: 12, 93: 9, 52: 8 }[pages[0]])
    } else if (t.kind === 'regex') {
      const { minimal } = solveRegex(t.source)
      assert.ok(traceDfa(minimal, t.word).accept)
      if (pages[0] === 35 || pages[0] === 50) {
        assert.equal(minimal.rows.length, 4)
        for (const w of words(pages[0] === 35 ? 'ab' : '01', 7)) {
          const ok =
            pages[0] === 35 ? /aa|bb/.test(w) : w.length % 2 === 0 && w.replaceAll('1', '').length % 2 === 0
          assert.equal(traceDfa(minimal, w).accept, ok)
        }
      }
    } else {
      const table = buildTable(t.source, t.mode, t.order)
      const count = {
        29: 6,
        34: 0,
        47: 1,
        122: 0,
        128: 3,
        135: 0,
        138: 1,
        147: 0,
        154: 0,
        157: 2,
        160: 1,
        165: 8,
      }[pages[0]]
      assert.equal(table.conflicts.length, count, row.label)
      if (!count) assert.equal(parse(table, t.word), 'accept', row.label)
      if (pages.includes(151)) {
        assert.equal(parse(table, 'aab'), 'accept')
        assert.deepEqual(table.rows.get('5').get('a'), ['r3'])
        assert.deepEqual(table.rows.get('5').get('b'), ['r4'])
      }
    }
  }
  assert.ok(covered.size >= 60)
})

test('value numbering respects reassignment, liveness, copies and ordered subtraction', () => {
  const g = solveBlock('x=a+b;y=b+a;t=a-b;v=b-a;z=x*y', 'z')
  assert.ok(g.events[1].shared)
  assert.equal(g.events[0].value, g.events[1].value)
  assert.notEqual(g.events[2].value, g.events[3].value)
  assert.equal(g.code.filter((r) => r.op).length, 2)
  assert.ok(!g.live.has(g.events[2].value))
  const changed = solveBlock('x=a+b;a=a+1;y=b+a;z=x-y', 'z')
  assert.notEqual(changed.events[0].value, changed.events[2].value)
  assert.equal(changed.after[0].get('a'), 2)
  for (const n of [1, 2, 3]) {
    verify(solveBlock('t=a;a=b;b=t', 'a,b', n))
    verify(solveBlock('a=a+b;b=a-b;c=a*b;z=c-a', 'a,b,c,z', n))
    verify(solveBlock('y=x;x=2;z=y+x', 'x y z', n))
  }
  assert.throws(() => solveBlock('x=a/b', 'x'))
  assert.throws(() => solveBlock('x=a', 'y'))
})

test('generated instructions preserve requested outputs across spills and aliasing', () => {
  let seed = 7043
  const choose = (array) => {
    seed = (seed * 16807) % 2147483647
    return array[seed % array.length]
  }
  const vars = 'abcdxyztuv'
  for (let run = 0; run < 200; run++) {
    const lines = Array.from({ length: 9 }, () => {
      const op = choose(['+', '-', '*', ''])
      return choose(vars) + '=' + choose(vars) + (op ? op + choose(vars + '12') : '')
    })
    const live = [...new Set(lines.map((l) => l[0]))].join(' ')
    for (const n of [1, 2, 3]) verify(solveBlock(lines.join('\n'), live, n))
  }
})
