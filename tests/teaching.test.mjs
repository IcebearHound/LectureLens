import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { translatedHits, translatedLines } from '../src/translatedPage.ts'
import mlDefinitions from '../src/mlDefinitions.json' with { type: 'json' }
import { withMlGlossary } from '../src/mlGlossary.ts'
import { inlineTerms, termEnglish, termMatch, termMeaning, termTitle } from '../src/termTokens.ts'
import { solutions } from '../src/homeworkAnswers.ts'
import { buildTable, ruleText } from '../src/practice/grammar.ts'
import { readGoals } from '../src/exam/goals.ts'
import { mlReview } from '../src/exam/mlPriorities.ts'
import {
  exerciseTarget,
  levels,
  lessonPriorities,
  mainPriority,
  pagePriority,
  priorities,
  reviewCode,
} from '../src/exam/priorities.ts'
import { postfix, compareAnswer } from '../src/exam/expressionTrace.ts'
import katex from 'katex'
import { formulaRegions, plainFormulas, textLines } from '../src/formulaDetection.ts'
import { dragBox, readableLayer, readBox, textRows, textSweep } from '../src/sourceText.ts'
import { withOutlineTitles, sectionIdentity } from '../src/outlineTitles.ts'
import { openLayer } from '../src/lens/textLayer.ts'
import { gzipSync } from 'node:zlib'
import { formulaGloss } from '../src/formulaGloss.ts'
import { parseMarkup, mathSpans } from '../src/markup.ts'
import { inlineClips, regions, visualLines } from '../src/pdfRanges.ts'
import { compile, checkExperiment } from '../src/studio/scalar.ts'
import { withReasoning } from '../src/studio/reasoning.ts'
import {
  profiles,
  remember,
  saveTranslation,
  translationChoice,
  clearConnections,
} from '../src/studio/profiles.ts'
import {
  constraint,
  conclusion,
  experiment,
  lessonNumbers,
  fromStep,
  stepText,
} from '../src/studio/derive.ts'
import { boardText, graph, stepBoard } from '../src/studio/visuals.ts'
import { joinStep, matchingLine, sentence, sourceParagraphs, sourceSentence } from '../src/summary/story.ts'

import { turnRecap } from '../src/summary/outline.ts'
import { papers, mlCourseId, mlOverview, mlPapers } from '../src/exam/paperIndex.ts'
import { content } from '../src/exam/paperContent.ts'
import { readRoute, resolvePlace, routeHash } from '../src/model.ts'
import { determinize, solveRegex, traceDfa } from '../src/practice/regex.ts'

test('machine learning papers are scoped to the public course, including direct links and keyboard navigation', () => {
  const deck = {
    id: mlOverview,
    kind: 'lecture',
    pages: [{ n: 1, terms: [] }],
    guides: [
      {
        anchor: 1,
        terms: [],
        title: 'Overview',
        section: 'Overview',
        start: 1,
        end: 1,
        steps: [],
        summary: '',
      },
    ],
  }
  const book = { id: mlCourseId, decks: [deck] }
  const original = globalThis.location
  try {
    for (const [i, { key, article }] of mlPapers.entries()) {
      assert.equal(article, 110)
      const place = { deck: deck.id, mode: 'guide', n: 1, summary: key }
      globalThis.location = { hash: routeHash({ cid: book.id, stage: 'study', place }) }
      assert.deepEqual(readRoute().place, place)
      assert.deepEqual(resolvePlace(book, place).place, place)
      assert.equal(resolvePlace({ ...book, id: 'other' }, place).place.summary, undefined)
      for (const by of [1, -1])
        assert.equal(turnRecap(deck, place, new Map(), by).summary, mlPapers[i + by]?.key)
      assert.equal(resolvePlace(book, { ...place, summary: 'papers' }).place.summary, undefined)
    }
  } finally {
    if (original === undefined) delete globalThis.location
    else globalThis.location = original
  }
})

test('machine learning recollections keep missing data explicit and all formulas render', () => {
  assert.deepEqual(
    mlPapers.map(({ key }) => content[key].map((g) => g.questions.length)),
    [[8, 3], [7, 3, 6], [1]],
  )
  const july = content['papers-ml-jul']
  const january = content['papers-ml-jan']
  const extra = content['papers-ml-bayes'][0].questions[0]
  assert.deepEqual(
    july.map((g) => g.points),
    [46, 30],
  )
  assert.match(january[2].name, /改编/)
  for (const q of [extra, january[1].questions[0]]) assert.ok(q.example && q.missing)
  for (const { key } of mlPapers)
    for (const { questions } of content[key]) {
      assert.equal(new Set(questions.map((q) => q.title)).size, questions.length)
      for (const q of questions) {
        assert.ok(q.prompt && q.answer.length && !q.page)
        for (const s of [q.prompt, q.missing, ...q.answer]) {
          if (typeof s !== 'string') continue
          const spans = mathSpans(s)
          const tokens = parseMarkup(s, false) || []
          assert.equal(tokens.filter((t) => t.type.startsWith('math_')).length, spans.length)
          assert.ok(!tokens.some((t) => t.type === 'text' && t.content.includes('$')), s)
          for (const { source } of spans)
            katex.renderToString(source, { strict: 'ignore', throwOnError: true })
        }
      }
    }
})

test('recompute SVM support points and row-predicted macro and micro scores from the paper tables', () => {
  const [svm, metrics] = content['papers-ml-jul'][1].questions
  const [, x, y] = svm.table.map((row) => row.slice(1).map((v) => Number(v.replace('−', '-'))))
  const numerators = [0, 15, 0, 44, 29] // alpha times six
  const sum = (values) => values.reduce((a, b) => a + b, 0)
  assert.equal(sum(numerators.map((v, i) => v * y[i])), 0)
  const scores = x.map((t) => sum(numerators.map((v, i) => v * y[i] * (1 + t * x[i]) ** 2)) / 6 + 9)
  for (const [i, s] of scores.entries()) {
    assert.ok(Math.abs(s - (2 * x[i] ** 2 - 16 * x[i] + 27) / 3) < 1e-10)
    assert.ok(y[i] * s >= 1)
    assert.equal(y[i] * s === 1, numerators[i] > 0)
  }
  assert.match(svm.answer.join(''), /坐标 2、5、6/)
  const matrix = metrics.table.slice(1).map((row) => row.slice(1).map(Number))
  const perClass = matrix.map((row, i) => {
    const predicted = sum(row),
      actual = sum(matrix.map((r) => r[i]))
    return [row[i] / predicted, row[i] / actual, (2 * row[i]) / (actual + predicted)]
  })
  for (const j of [0, 1, 2]) {
    const macro = sum(perClass.map((row) => row[j])) / perClass.length
    assert.ok(metrics.answer.join('').includes((100 * macro).toFixed(2)))
  }
  const micro = sum(matrix.map((row, i) => row[i])) / sum(matrix.flat())
  assert.ok(metrics.answer.join('').includes(String(100 * micro) + '\\%'))
})

test('machine learning review covers each page once and stays tied to the annotated edition', () => {
  const dir = new URL('../src/ml/', import.meta.url)
  const decks = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({
      id: name.slice(0, -5),
      code: '',
      kind: 'lecture',
      count: JSON.parse(readFileSync(new URL(name, dir))).length,
    }))
  const book = { id: mlCourseId, decks }
  assert.deepEqual(Object.keys(mlReview).sort(), decks.map((d) => d.id).sort())
  for (const { id, count } of decks) {
    assert.equal(reviewCode(book, id), id)
    const chapter = mlReview[id]
    assert.ok(levels.includes(chapter.level))
    let n = 1
    for (const span of chapter.spans) {
      const [a, b, level, cue] = span
      assert.equal(a, n, chapter.title)
      assert.ok(a <= b && levels.includes(level) && cue.trim())
      for (; n <= b; n++) assert.equal(pagePriority(id, { n }), span)
    }
    assert.equal(n - 1, count, chapter.title)
  }
  assert.equal(reviewCode({ ...book, id: 'another' }, mlOverview), '')
  assert.equal(reviewCode(undefined, mlOverview), '')
  const changed = decks.find((d) => d.id === mlOverview)
  changed.count++
  assert.equal(reviewCode(book, mlOverview), '')
  changed.count--
  changed.kind = 'textbook'
  assert.equal(reviewCode(book, mlOverview), '')
})

test('machine learning ranks exam skills separately from introductions, extensions and other classes', () => {
  const at = (number, n) => {
    const [id] = Object.entries(mlReview).find(([, c]) => c.number === number && !c.title.endsWith('笔记'))
    return pagePriority(id, { n, outline: false })
  }
  for (const [chapter, page] of [
    ['01', 36],
    ['02', 21],
    ['03', 12],
    ['04', 7],
    ['04', 22],
    ['05', 62],
    ['06', 62],
    ['08', 12],
    ['09', 47],
  ])
    assert.equal(at(chapter, page)[2], '核心')
  assert.match(at('01', 36)[3], /混淆矩阵 10 分/)
  assert.match(at('07', 8)[3], /计科回忆/)
  assert.match(at('09', 42)[3], /判断题线索/)
  assert.equal(at('10', 14)[2], '重点')
  assert.equal(at('06', 78)[2], '可跳过')
  const overview = {
    id: 'c6fa92e24a4149589af4',
    start: 34,
    end: 39,
    pages: [35, 36, 39],
    steps: [{ page: 35 }, { page: 36 }, { page: 36 }],
  }
  assert.equal(mainPriority(lessonPriorities(mlOverview, overview), overview), at('01', 35))
})

test('machine learning has a bounded Chinese overlay for every published page', () => {
  const dir = new URL('../src/ml/', import.meta.url)
  const files = readdirSync(dir).filter((name) => name.endsWith('.json'))
  const catalog = JSON.parse(readFileSync(new URL('../site/published-courses.json', import.meta.url)))
  const { course } = catalog.courses.find((item) => item.slug === 'machine-learning')
  assert.equal(course.id, mlCourseId)
  assert.equal(course.revision, 4)
  assert.equal(files.length, course.decks)
  const overview = JSON.parse(readFileSync(new URL(mlOverview + '.json', dir)))
  assert.ok(overview[1].some((line) => line[6] === '机器学习的分类'))
  let count = 0
  for (const name of files) {
    for (const page of JSON.parse(readFileSync(new URL(name, dir)))) {
      count++
      assert.ok(page.some((line) => /\p{Script=Han}/u.test(line[6])))
      for (const [x, y, w, h, left, span, text, ink, background] of page) {
        assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 10000 && y + h <= 10000)
        assert.ok(left >= 0 && left + span <= 10000 && (!text.trim() || span > 0))
        assert.match(ink, /^#[a-f0-9]{6}$/)
        assert.match(background, /^(gradient|#[a-f0-9]{6})$/)
        assert.notEqual(ink, background)
        assert.doesNotMatch(text, /[\ufffd|]/)
      }
    }
  }
  assert.equal(count, course.pages)
})

test('machine learning glossary covers the published vocabulary and keeps original lookup keys', () => {
  const catalog = JSON.parse(readFileSync(new URL('../site/published-courses.json', import.meta.url)))
  const { counts } = catalog.courses.find((item) => item.slug === 'machine-learning')
  const names = Object.keys(mlDefinitions)
  assert.equal(names.length, counts.terms)
  const term = (name) => ({ name, en: '', meaning: 'Source text', source: 'excerpt', aliases: [] })
  const book = {
    id: mlCourseId,
    decks: [{ id: mlOverview, kind: 'lecture' }],
    terms: names.map(term),
  }
  const localized = withMlGlossary(book)
  assert.deepEqual(
    localized.terms.map((t) => t.name),
    names,
  )
  for (const t of localized.terms) {
    assert.match(termTitle(t), /\p{Script=Han}/u, t.name)
    assert.match(t.meaning, /\p{Script=Han}.{18}/u, t.name)
    assert.equal(t.translation.original, 'Source text')
    assert.equal(
      t.meaning
        .replace(/\$([^$]+)\$/g, (_, math) => {
          katex.renderToString(math, { throwOnError: true, strict: 'error' })
          return ''
        })
        .includes('$'),
      false,
      t.name,
    )
  }
  const terms = new Map(localized.terms.map((t) => [t.name, t]))
  const svm = terms.get('SVM')
  assert.equal(termTitle(svm), '支持向量机')
  assert.equal(termEnglish(svm), 'SVM')
  assert.ok(termMatch(svm, '支持向量机') && termMatch(svm, 'svm'))
  assert.match(termMeaning(terms, '支持向量机'), /超平面/)
  assert.equal(termMeaning(terms, 'SVM'), svm.meaning)
  assert.equal([...inlineTerms('支持向量机', terms)][0].name, 'SVM')
  assert.equal(book.terms[0].meaning, 'Source text')
  assert.deepEqual(withMlGlossary(localized), localized)
  const own = ['user', 'assist', 'course'].map((source) => ({ ...term('SVM'), source }))
  own.push({ ...term('SVM'), meaning: '本地已译' }, term('Unknown'))
  assert.deepEqual(withMlGlossary({ ...book, terms: own }).terms, own)
  assert.equal(withMlGlossary({ ...book, id: 'other' }).terms, book.terms)
  assert.equal(withMlGlossary({ ...book, decks: [] }).terms, book.terms)
})

test('Chinese slide labels open the same term as the original abbreviation', () => {
  const hit = ['SVM', 12, 10, 75, 20, 1]
  const row = (text) => [[10, 10, 100, 20, 12, 60, text, '#000000', '#ffffff']]
  for (const caption of ['支持向量机', 'SVM'])
    assert.deepEqual(translatedHits([hit], row(caption)), [['SVM', 12, 10, 60, 20, 1]])
  assert.deepEqual(translatedHits([hit], row('无对应词')), [])
})

test('selection replaces English glyphs while retaining math and relocating term links', () => {
  const page = [[10, 10, 100, 20, 12, 60, '梯度', '#000000', '#ffffff']]
  const source = [
    [
      'abθ',
      [
        [12, 10, 40, 30],
        [40, 10, 88, 30],
        [115, 10, 129, 30],
      ],
    ],
  ]
  const result = translatedLines(source, page)
  assert.deepEqual(
    result.map(([text]) => text),
    ['梯度', 'θ'],
  )
  assert.deepEqual(result[0][1], [
    [12, 10, 42, 30],
    [42, 10, 72, 30],
  ])
  assert.deepEqual(
    translatedHits(
      [
        ['Gradient', 12, 10, 75, 20, 1],
        ['θ', 115, 10, 14, 20, 0],
      ],
      page,
    ),
    [
      ['Gradient', 12, 10, 60, 20, 1],
      ['θ', 115, 10, 14, 20, 0],
    ],
  )
  assert.equal(source[0][0], 'abθ')
})

test('recalled papers preserve source groupings, answered prompts and references to the four-page brief', () => {
  assert.deepEqual(
    papers.map(({ article }) => article),
    [124, 83, 119],
  )
  assert.deepEqual(
    papers.map(({ key }) => content[key].map((group) => group.questions.length)),
    [
      [7, 5],
      [6, 5],
      [10, 10, 4, 3, 1],
    ],
  )
  assert.deepEqual(
    content['papers-june'].map((group) => group.points),
    [35, 65],
  )
  for (const { key } of papers) {
    for (const { questions } of content[key]) {
      assert.equal(new Set(questions.map((q) => q.title)).size, questions.length)
      for (const q of questions) {
        assert.ok(q.prompt && q.answer.length && q.answer.every(Boolean), q.title)
        if (key === 'papers-8086') assert.equal(q.page, undefined)
        else assert.ok(q.page >= 1 && q.page <= 4)
        for (const { table } of q.answer)
          if (table) assert.ok(table.every((row) => row.length === table[0].length))
      }
    }
  }
})

test('past paper URLs round-trip in the compiler package but never activate in unrelated courses', () => {
  const decks = Object.entries({
    '01': 10,
    '02': 9,
    '03': 11,
    '04': 18,
    '07': 17,
    '08': 15,
    11: 8,
    exam: 4,
  }).map(([code, n]) => ({
    code,
    id: 'compiler-' + code,
    kind: 'lecture',
    pages: [{ n: 1, terms: [] }],
    guides: Array(n).fill({ anchor: 1, terms: [] }),
  }))
  const original = globalThis.location
  try {
    for (const { key } of papers) {
      const place = { deck: 'compiler-exam', mode: 'guide', n: 1, summary: key }
      globalThis.location = { hash: routeHash({ cid: 'compiler', stage: 'study', place }) }
      assert.deepEqual(readRoute().place, place)
      assert.deepEqual(resolvePlace({ id: 'compiler', decks }, place).place, place)
      assert.equal(resolvePlace({ id: 'other', decks }, place).place.summary, undefined)
    }
  } finally {
    if (original === undefined) delete globalThis.location
    else globalThis.location = original
  }
})

test('recalled state diagram and worked parser tables agree with the practice engines', () => {
  const entry = content.papers[0].questions.find((q) => q.graph)
  const expression = entry.answer[0].match(/[()ab|*]+/u)[0]
  const { dfa } = determinize({
    start: 0,
    end: 3,
    count: 4,
    letters: ['a', 'b'],
    edges: [
      [0, 'a', 1],
      [0, 'b', 2],
      [1, 'b', 3],
      [2, 'a', 3],
      [3, 'ε', 0],
      [3, 'a', 3],
    ].map(([from, label, to]) => ({ from, label, to })),
  })
  const solution = solveRegex(expression).minimal
  // Compare every reachable pair, including the empty input and repeated epsilon returns.
  const pairs = new Set([dfa.start + ',' + solution.start])
  for (const pair of pairs) {
    const [x, y] = pair.split(',').map(Number)
    assert.equal(dfa.final.has(x), solution.final.has(y))
    for (const c of ['a', 'b']) pairs.add(dfa.rows[x].get(c) + ',' + solution.rows[y].get(c))
  }
  assert.equal(traceDfa(solution, 'abb').accept, false)
  assert.equal(traceDfa(solution, 'abba').accept, true)
  for (const [i, grammar, mode] of [
    [1, 'S → aA\nA → b | ε', 'LL(1)'],
    [2, 'S → Aa\nA → b', 'LR(1)'],
  ]) {
    const { table } = content.papers[1].questions[i].answer.find((block) => block.table)
    const built = buildTable(grammar, mode)
    assert.deepEqual(table[0].slice(1), built.columns)
    assert.equal(table.length - 1, built.rows.size)
    for (const [state, ...row] of table.slice(1)) {
      assert.deepEqual(
        row,
        built.columns.map((col) => {
          const [action] = built.rows.get(state).get(col) || ['—']
          return action.startsWith('p') ? ruleText(built.grammar.rules[Number(action.slice(1))]) : action
        }),
      )
    }
  }
})

test('compiler revision labels cover the teaching guides and key exercises but never replace omitted sections', () => {
  const refs = JSON.parse(readFileSync(new URL('../site/compiler-originals.json', import.meta.url), 'utf8'))
  const decks = Object.entries(refs).map(([code, { pages }]) => {
    const text = readFileSync(new URL('../materials/' + code + '.guide', import.meta.url), 'utf8')
    const guides = text
      .split(/^# /m)
      .slice(1)
      .flatMap((block) => {
        const section = block.split(/\r?\n/, 1)[0]
        return [...block.matchAll(/^(\d+)-(\d+):(\d+):/gm)].map(([, a, b, anchor]) => ({
          section,
          start: +a,
          end: +b,
          anchor: +anchor,
        }))
      })
    return { id: 'compiler-' + code, kind: 'lecture', code, count: pages, guides }
  })
  const book = { id: 'compiler', decks }
  const at = (code, n) => pagePriority(code, { n, outline: false })?.[2]
  for (const { code, count, guides } of decks) {
    if (code === 'exam') continue
    assert.equal(reviewCode(book, code), code)
    let last = 0
    for (const [a, b, , cue] of priorities[code]) {
      assert.ok(last < a && a <= b && b <= count && cue.length > 0, code + ':' + a)
      last = b
    }
    for (const guide of guides) {
      const omit = guide.section.endsWith('（不讲）')
      assert.equal(!!mainPriority(lessonPriorities(code, guide)), !omit, code + ':' + guide.start)
    }
  }
  for (const [code, pages] of Object.entries({
    '01': [99, 112, 117, 127],
    '02': [31, 39, 61, 63],
    '03': [4, 40, 78, 82, 87],
    '04': [2, 12, 25, 57, 116, 143, 151, 160, 173],
    '07': [46, 53, 61, 137, 145],
    '08': [70, 87, 93],
    11: [19, 25, 44],
  }))
    for (const n of pages) assert.equal(at(code, n), '重点', code + ':' + n)
  for (const [code, pages] of Object.entries({
    '07': [63, 66, 102, 103, 104, 132, 135, 139, 140, 142, 144, 146],
    '08': [73, 75, 77, 82, 83, 84, 85],
    11: [52],
  }))
    for (const n of pages) assert.equal(at(code, n), '核心', code + ':' + n)
  const coreGuides = (code) =>
    book.decks
      .find((d) => d.code === code)
      .guides.filter((g) => mainPriority(lessonPriorities(code, g), g)?.[2] === '核心')
      .map((g) => g.anchor)
  assert.deepEqual(coreGuides('07'), [63, 102, 135, 142])
  assert.deepEqual(coreGuides('08'), [73])
  assert.deepEqual(coreGuides('11'), [])
  assert.equal(at('07', 208), '了解')
  assert.equal(at('07', 95), '可跳过')
  assert.equal(at('08', 91), '可跳过')
  assert.equal(at('08', 80), '了解')
  assert.equal(at('08', 98), '可跳过')
  assert.equal(at('07', 112), '了解')
  assert.equal(at('04', 153), '可跳过')
  const slr = { start: 128, end: 141, anchor: 134 }
  assert.equal(mainPriority(lessonPriorities('04', slr), slr)[2], '可跳过')
  assert.equal(at('11', 51), '可跳过')
  assert.equal(mainPriority(lessonPriorities('11', { start: 48, end: 52 }))[2], '可跳过')
  assert.equal(mainPriority(lessonPriorities('04', { start: 128, end: 158, pages: [134, 154] }))[2], '可跳过')
  assert.equal(pagePriority('04', { n: 148, outline: true }), undefined)
  assert.equal(reviewCode({ ...book, id: 'other' }, '04'), '')
  assert.equal(reviewCode(book, 'exam'), '')
  assert.equal(exerciseTarget('07', book), undefined)
  const task = { label: '作业6', title: '翻译模式：符号表与中间代码' }
  book.decks.push({ id: 'upload', kind: 'homework', count: 1, tasks: [task] })
  assert.deepEqual(exerciseTarget('07', book), { deck: 'upload', n: 1 })
  assert.equal(at(reviewCode(book, 'upload'), 1), '核心')
  assert.deepEqual(exerciseTarget('08', book), { deck: 'compiler-11', n: 52 })
  assert.equal(exerciseTarget('07', { ...book, id: 'other' }), undefined)
  task.title = '同名作业'
  assert.equal(reviewCode(book, 'upload'), '')
  assert.equal(exerciseTarget('07', book), undefined)
  book.decks.find((d) => d.code === '11').count--
  assert.equal(exerciseTarget('08', book), undefined)
  book.decks.find((d) => d.code === '04').count--
  assert.equal(reviewCode(book, '04'), '')
})

test('every published exam objective has a worked problem, criterion and valid evidence pages', () => {
  const source = readFileSync(new URL('../materials/compiler-goals.tsv', import.meta.url), 'utf8')
  const refs = JSON.parse(readFileSync(new URL('../site/compiler-originals.json', import.meta.url), 'utf8'))
  const goals = readGoals(source)
  assert.equal(goals.length, 17)
  assert.equal(new Set(goals.map((g) => g.title)).size, goals.length)
  for (const g of goals) {
    assert.ok(g.question && g.steps?.length >= 3 && g.mistake && g.goal, g.title)
    assert.ok(g.anchors.length > 0 && g.sheet >= 1 && g.sheet <= refs.exam.pages)
    for (const a of g.anchors) assert.ok(a.page >= 1 && a.page <= refs[a.code].pages, g.title)
  }
})

test('postfix trace works all four P101 cases, the P127 exercise, unary minus and noncommutative operands', () => {
  for (const [input, answer] of [
    ['a*b+c*d', 'a b * c d * +'],
    ['(a+b)*(c*d+e)', 'a b + c d * e + *'],
    ['(a+b)^(c*d)^e', 'a b + c d * e ^ ^'],
    ['a ≤ b + c ∧ a > d ∨ a + b ≠ e', 'a b c + ≤ a d > ∧ a b + e ≠ ∨'],
    ['a ∨ b ≠ c + d ∧ a * b < f', 'a b c d + ≠ a b * f < ∧ ∨'],
    ['a=b*-c+b*-c', 'a b c @ * b c @ * + ='],
    ['a-b-c', 'a b - c -'],
    ['x/(y/z)', 'x y z / /'],
    ['x=y=2**-k', 'x y 2 k @ ^ = ='],
    ['!flag && total >= 2.5', 'flag ¬ total 2.5 ≥ ∧'],
    ['not x and y or z', 'x ¬ y ∧ z ∨'],
    ['x = a ? b : c ? d : e', 'x a b c d e ?: ?: ='],
    ['a ? b ? c : d : e', 'a b c d ?: e ?:'],
    ['(a > b ? a : b) + 1', 'a b > a b ?: 1 +'],
  ]) {
    const result = postfix(input)
    assert.equal(result.answer, answer)
    assert.deepEqual(result.frames.at(-1).stack, [])
    assert.equal(compareAnswer(answer, answer), '正确。')
  }
  const result = postfix('(a+b)^(c*d)^e')
  assert.match(result.frames.filter((f) => f.read === '^')[1].reason, /右结合/)
  assert.equal(compareAnswer('ab+cd*e^^', result.answer), '正确。')
  assert.match(compareAnswer('ab+cd*^e^', result.answer), /第 7 个/)
  assert.equal(result.grouping, '((a + b) ^ ((c * d) ^ e))')
  for (const bad of [
    '',
    '(a+b',
    'a< b < c',
    'x+(y*)',
    'a)',
    'ab c',
    '2/',
    'a?b',
    'a?:c',
    'a:b',
    '(a?b):c',
    'a?b:',
  ]) {
    assert.throws(() => postfix(bad), Error, bad)
  }
})

test('new connections prefer high without overriding an explicit setting or unsupported schema', () => {
  const effort = (config) => withReasoning(config).reasoningEffort
  assert.equal(effort({}), 'high')
  assert.equal(effort({ provider: 'api', reasoningEffort: '' }), '')
  assert.equal(effort({ provider: 'api', reasoningEffort: 'none' }), 'none')
  const codex = { provider: 'codex', codexModels: [{ name: 'small', levels: ['low', 'medium'] }] }
  assert.equal(effort(codex), 'high')
  const small = withReasoning({ ...codex, codexModel: 'small' })
  assert.equal(small.reasoningEffort, undefined)
  assert.equal(effort({ ...small, codexModel: 'another' }), 'high')
  assert.equal(effort({ ...small, reasoningEffort: 'medium' }), 'medium')
  const mcp = { provider: 'mcp', capabilities: { effort: 'reasoning', levels: ['low', 'high'] } }
  assert.equal(effort(mcp), 'high')
  assert.equal(effort({ ...mcp, reasoningEffort: 'low' }), 'low')
  assert.equal(effort({ ...mcp, capabilities: { effort: 'effort', levels: [] } }), 'high')
  assert.equal(effort({ ...mcp, capabilities: { effort: '', levels: [] } }), undefined)
  assert.equal(effort({ ...mcp, capabilities: { effort: 'effort', levels: ['medium'] } }), undefined)
})

test('translation uses the chosen session connection without reusing credentials after disconnect', () => {
  const api = {
    enabled: true,
    url: 'https://example.invalid/v1',
    name: 'a',
    provider: 'api',
    key: 'fixture-only',
    reasoningEffort: 'low',
  }
  const mcp = {
    enabled: true,
    url: 'http://127.0.0.1:9000/mcp',
    name: 'explain',
    provider: 'mcp',
    mcpModel: 'model',
  }
  const codex = { enabled: true, url: '', name: 'Codex', provider: 'codex', codexModel: 'class' }
  for (const value of [api, mcp, codex, api]) remember(value)
  assert.equal(profiles().length, 3)
  saveTranslation(mcp)
  assert.equal(translationChoice().model.mcpModel, 'model')
  remember({ ...api, reasoningEffort: 'high' })
  assert.deepEqual(translationChoice().model, {
    ...mcp,
    reasoningEffort: undefined,
    temperature: undefined,
    maxCompletionTokens: undefined,
  })
  saveTranslation({ ...api, temperature: 0, maxCompletionTokens: 32768 })
  remember({ ...api, key: 'renewed', reasoningEffort: 'high', temperature: 1, budget: 5 })
  const selected = translationChoice().model
  assert.equal(selected.reasoningEffort, 'low')
  assert.equal(selected.temperature, 0)
  assert.equal(selected.maxCompletionTokens, 32768)
  assert.equal(selected.key, 'renewed')
  assert.equal(selected.budget, 5)
  clearConnections()
  assert.equal(profiles().length, 0)
  assert.equal(translationChoice(), undefined)
  saveTranslation()
  assert.equal(translationChoice().local, true)
})

test('compiler omissions apply to old packages without renaming personal marks or adding review tags', () => {
  for (const [code, section, start, end] of [
    ['02', '2.4 文法的等价变换', 65, 82],
    ['03', '3.3 正规文法', 89, 128],
    ['03', '3.4 单词的识别', 130, 143],
    ['04', '4.2 算符优先分析法', 59, 96],
  ]) {
    const updated = section + '（不讲）'
    const guide = { section, title: '示例', start, end }
    const deck = { id: 'compiler-' + code, kind: 'lecture', guides: [guide] }
    const book = { id: 'compiler', decks: [deck] }
    const fixed = withOutlineTitles(book)
    assert.equal(fixed.decks[0].guides[0].section, updated)
    assert.equal(guide.section, section)
    assert.equal(sectionIdentity(deck.id, updated), code === '04' ? updated : section)
    assert.deepEqual(withOutlineTitles(fixed), fixed)
    assert.equal(withOutlineTitles({ ...book, id: 'other' }).decks[0].guides[0].section, section)
    const source = readFileSync(new URL('../materials/' + code + '.guide', import.meta.url), 'utf8')
    assert.ok(source.split(/\r?\n/).includes('# ' + updated))
    assert.deepEqual(lessonPriorities(code, guide), [])
  }
})

test('dragging horizontally selects real Unicode glyphs and isolates rows, including local OCR', async () => {
  const row = (y) => ['甲𝑏 + 乙', [...'甲𝑏 + 乙'].map((_, i) => [i * 200, y, 200 + i * 200, y + 280]), 0, 0]
  const blob = (data) => new Blob([gzipSync(data)])
  const first = { n: 1, lines: [] }
  const second = { n: 2, lines: [row(900), row(900)] }
  for (const gap of ['', '\r\n']) {
    const layer = await openLayer(
      blob('[' + gap + JSON.stringify(first) + ',' + gap + JSON.stringify(second) + gap + ']'),
      blob(JSON.stringify({ 2: [row(1500)] })),
    )
    assert.deepEqual(layer(1), [])
    const data = readableLayer(layer(2))
    const box = dragBox([1000, 920], [215, 920], data)
    assert.deepEqual(box, [215, 900, 1000, 1180])
    assert.equal(readBox(data, box).text, '𝑏 +')
    assert.equal(readBox(data, [0, 800, 1300, 1800]).text, '甲𝑏 + 乙\n甲𝑏 + 乙')
    assert.equal(readBox(data, [0, 2000, 1300, 3000]).text, '')
  }
  assert.deepEqual(readableLayer([['X', [[0, 0, NaN, 4]]], null]), [])
})

test('a PDF sweep copies from one caret to the next, in either direction and visual order', () => {
  const line = (s, y) => [s, [...s].map((_, i) => [i * 100, y, i * 100 + 100, y + 180])]
  const rows = textRows([line('第三行', 800), line('甲𝑏丙', 100), line('甲𝑏丙', 100), line('中间行', 450)])
  const from = [102, 170],
    to = [205, 840]
  const forward = textSweep(rows, from, to)
  assert.equal(forward.text, '𝑏丙\n中间行\n第三')
  assert.deepEqual(forward.highlights, [
    [100, 100, 300, 280],
    [0, 450, 300, 630],
    [0, 800, 200, 980],
  ])
  assert.deepEqual(forward.box, [0, 100, 300, 980])
  assert.deepEqual(textSweep(rows, to, from), forward)
  assert.equal(textSweep(rows, [700, 170], to), undefined)
})

test('formula definitions preserve indices and case without turning TeX commands into variables', () => {
  const formula = String.raw`S=\frac{1}{n}\sum_{i=1}^{n} x_i + \alpha_{0}\sin A + a + x_i \text{ points}`
  const { rows, summary } = formulaGloss(
    formula,
    String.raw`其中 $n$ 表示样本量，$x$ 是观测值，$\alpha_0$ 为初始系数，$A$ 代表夹角，$a$ 为修正项。`,
  )
  assert.deepEqual(
    rows.map((r) => r.name),
    ['S', 'n', 'i', 'x_i', 'α_0', 'A', 'a'],
  )
  assert.deepEqual(
    rows.slice(3).map((r) => r.description),
    ['观测值，下标为 i', '初始系数', '夹角', '修正项'],
  )
  assert.match(summary, /从 1 取到 n/)
  assert.match(rows[2].description, /求和/)
  assert.equal(formulaGloss('x', 'exp(x) is useful.').rows[0].source, '待确认')
  assert.deepEqual(
    formulaGloss('F=ma', 'F、m 和 a 分别表示合力、质量和加速度。').rows.map((r) => r.description),
    ['合力', '质量', '加速度'],
  )
  assert.match(formulaGloss('(a|b)*', '正规式').rows[1].description, /匹配输入里的一个 b/)
  const overridden = formulaGloss('F=ma', 'F 表示费用，m 代表月数，a 表示月费。')
  assert.equal(overridden.summary, '')
  assert.deepEqual(
    overridden.rows.map((r) => r.description),
    ['费用', '月数', '月费'],
  )
  assert.deepEqual(
    formulaGloss('E=mc^2', '').rows.map((r) => r.name),
    ['E', 'm', 'c'],
  )
  assert.match(formulaGloss('E=mc^2', '').rows.at(-1).description, /光速/)
  assert.equal(
    formulaGloss('f(x)', '', (n) => (n === 'x' ? '输入信号' : undefined)).rows[1].description,
    '输入信号',
  )
})

test('plain terms and original PPT math map to the same grammar symbols, including subscripts', () => {
  const plain = plainFormulas('通常记为 G=(Vₙ,Vₜ,P,S)。S→aS 或 S→b 可以生成 b、ab、aab 等。')
  assert.deepEqual(
    plain.map((s) => s.source),
    ['G=(Vₙ,Vₜ,P,S)', 'S→aS', 'S→b'],
  )
  assert.deepEqual(plainFormulas('请打开 HTTP 链接或使用 Ctrl+C，代价为 50 元。'), [])
  const tuple = 'G₁=(V_N, V_T,P,S),'
  const lines = textLines(
    [
      { text: '有文法', x: 10, y: 30, width: 30, height: 10 },
      { text: '𝐺', x: 40, y: 30, width: 8, height: 10 },
      { text: '1', x: 48, y: 32, width: 5, height: 7 },
      { text: '=(𝑉𝑁,𝑉𝑇,𝑃,𝑆)', x: 53, y: 30, width: 67, height: 10 },
      { text: '其中', x: 120, y: 30, width: 20, height: 10 },
      { text: 'S→aS', x: 40, y: 52, width: 32, height: 10 },
    ],
    200,
    100,
  )
  const hits = formulaRegions(lines, [tuple])
  assert.equal(hits.length, 2)
  assert.equal(hits[0].source, tuple.slice(0, -1))
  assert.equal(hits[0].box[0], 2000)
  assert.equal(hits[0].box[2], 6000)
  const context = '文法\nV_N={<数字串>,<数字>};V_T={0,1,2};\nS=<数字串>'
  const { rows, summary } = formulaGloss(hits[0].source, context)
  assert.match(summary, /四元组/)
  assert.deepEqual(
    rows.map((r) => r.name),
    ['G_1', 'V_N', 'N', 'V_T', 'T', 'P', 'S'],
  )
  assert.match(rows.at(-1).description, /开始符号.*数字串/)
  assert.match(rows[3].description, /终结符集合.*0,1,2/)
  assert.match(formulaGloss(plain[0].source, '文法').summary, /四元组/)
  assert.match(formulaGloss(hits[1].source, '文法').summary, /右递归/)
  assert.match(formulaGloss('L(G₁)', '文法').rows[0].description, /语言/)
})

test('lecture notation distinguishes a transpose, indexed samples and a grammar alphabet', () => {
  const context = '分类超平面，特征向量是 $x^{(i)}$，类别标签是 $y^{(i)}$。'
  const { rows } = formulaGloss(String.raw`y^{(i)}(\omega^Tx^{(i)}+b)-1\geq0`, context)
  assert.deepEqual(
    rows.map((r) => r.name),
    ['y', 'i', 'ω', 'T', 'x', 'b'],
  )
  assert.match(rows[3].description, /转置/)
  assert.match(rows[4].description, /特征向量/)
  assert.match(rows[5].description, /偏置/)
  assert.match(formulaGloss('Σ={a,b}', '本节讲字母表').rows[0].description, /字母表/)
  assert.deepEqual(
    formulaGloss('q₀=K_{ij}', '').rows.map((r) => r.name),
    ['q_0', 'K_{ij}', 'i', 'j'],
  )
})
const tokens = (s) => (parseMarkup(s) || []).flatMap((t) => t.children || [t])
test('summary quotes finish a wrapped sentence but do not cross a display or a bullet', () => {
  const lead = 'If there is a leak in the'
  const lines = sourceParagraphs([
    lead,
    'pipe, the pressure drops.',
    lead,
    '',
    'check the valve.',
    lead,
    '• shut the valve.',
  ])
  assert.equal(sourceSentence(lines[0]), lead + ' pipe, the pressure drops.')
  assert.equal(sourceSentence(lines[1]), '')
  assert.equal(sourceSentence(lines[4]), '')
  assert.equal(lines[5], '• shut the valve.')
})
const math = (s) =>
  tokens(s)
    .filter((t) => t.type.startsWith('math_'))
    .map((t) => {
      assert.doesNotThrow(() =>
        katex.renderToString(t.content, { displayMode: t.type === 'math_block', trust: false }),
      )
      return t.content
    })
test('Markdown preserves arithmetic, escaped delimiters and actual table separators', () => {
  const tex = String.raw`y_1\alpha_1+y_2\alpha_2=\zeta`
  for (const enclosing of [
    (s) => '$' + s + '$',
    (s) => '$$' + s + '$$',
    (s) => '\\(' + s + '\\)',
    (s) => '\\\\(' + s + '\\\\)',
    (s) => '\\[' + s + '\\]',
  ]) {
    const input = '已知 **条件** ' + enclosing(tex) + '，能分别调整吗？'
    assert.deepEqual(math(input), [tex])
    assert.equal(mathSpans(input)[0].source, tex)
    assert(tokens(input).some((t) => t.type === 'strong_open'))
  }
  assert.deepEqual(math('---\n$|x|$'), ['|x|'])
  for (const divider of ['|---|:---:|', '|-|-|']) {
    const t = '|变量|长度|\n' + divider + '\n|$x$|$|x|$|'
    assert.deepEqual(math(t), ['x', '|x|'])
    assert.equal(tokens(t).filter((t) => t.type === 'td_open').length, 2)
  }
  assert.deepEqual(math(String.raw`\begin{align} y&=x+1\\z&=y^2\end{align}`), [
    String.raw`\begin{align} y&=x+1\\z&=y^2\end{align}`,
  ])
  assert.deepEqual(math('\x60$x$\x60 and $v$'), ['v'])
  assert.deepEqual(math('\x60\x60\x60python\nx="$1"\n\x60\x60\x60'), [])
  assert.deepEqual(math('价格 $20 和 $35；动作 $1=x，$2=y。'), [])
  assert.equal(parseMarkup('i*(i+i*i)*i'), null)
  assert(
    !tokens('<img src=x> [link](javascript:alert)').some(
      (t) => t.type.startsWith('html') || t.type === 'link_open',
    ),
  )
  assert.equal(boardText('$$x=y$$'), '$$x=y$$')
  assert.equal(mathSpans(boardText('得到 $' + tex + '+' + tex + '$，因此'))[0].display, true)
})
test('PDF positioning keeps evidence outside the display and ignores invalid spans', () => {
  const box = [50, 30, 2200, 990, 5.8]
  const lines = ['known', 'x', '2', 'y', 'tail']
  assert.deepEqual(
    regions(lines, [
      [1, 3, box],
      [2, 5, box],
      [3, 4, null],
      [4, 9, box],
    ]),
    [{ parts: ['known'] }, { parts: ['x', '2'], box }, { parts: ['y'], box: null }, { parts: ['tail'] }],
  )
  assert.deepEqual(
    inlineClips('A x1 B x1.', [
      ['x1', box],
      ['x1', box],
    ]).map((o) => o.from),
    [2, 7],
  )
  assert.deepEqual(inlineClips('a', ['a', ['a', [5, 1, 3, 2, 8]]]), [])
  const lines2 = visualLines('x+1 costs more\nLet x+\n1 and x+\n2', [2, 3])
  assert.deepEqual(lines2, ['x+1 costs more', 'Let x+1 and x+2'])
  assert.deepEqual(
    inlineClips(lines2.join('\n'), [['x+1', box, 1]], 0).map((r) => r.from),
    [19],
  )
  assert.deepEqual(inlineClips('x+1', [['x+1', box, 4]], 1), [])
})
test('safe scalar calculator uses actual parameters and rejects unknown syntax and singularities', () => {
  const f = compile(String.raw`g(z)=-\frac{a}{2}z^2+b z+c`)
  assert.equal(f.argument, 'z')
  const vals = new Map([
    ['a', 4],
    ['z', 2],
    ['b', 3],
    ['c', 5],
  ])
  assert.equal(f.evaluate(vals), 3)
  vals.set('b', -2)
  assert.equal(f.evaluate(vals), -7)
  assert(Number.isNaN(compile('r=1/(1/z)').evaluate(new Map([['z', 0]]))))
  assert(Number.isNaN(compile('r=\\sqrt{x}').evaluate(new Map([['x', -1]]))))
  assert.throws(() => compile('q=1/2x'))
  assert.throws(() => compile('q=Math.exp(x)'))
  assert.throws(() => compile('q=rate*x'))
  assert.throws(() => compile('F(x)=\\int f(x)'))
  assert.throws(() => compile('z=\\vec{a}\\cdot\\vec{b}'))
  assert.throws(() =>
    checkExperiment({
      equation: 'z=a+b',
      axis: 'b',
      controls: [{ symbol: 'b', initial: 0, min: -1, max: 1 }],
    }),
  )
  assert.equal(
    graph({
      kind: 'quadratic',
      points: [
        { x: -1, y: 2 },
        { x: 0, y: 1 },
        { x: 2, y: 5 },
      ],
    }).value(1),
    2,
  )
})
// No course IDs, fixed slide numbers, or cached plot values in this fixture.
function model(h) {
  return {
    title: '弹簧',
    question: '能量怎么变？',
    bridge: '',
    example: { given: '$k=' + h + '$，$d=2$。', work: [] },
    steps: [
      { title: '换算', body: '$q=2k$。', why: '求到了比例系数 $q$。', mark: '$q$' },
      { title: '能量', body: '能量为 $E=q d^2$。', why: '能量随位移变化。', mark: '$E=q d^2$' },
      { title: '约束', body: '固定右边。$a_1d_1+a_2d_2=B$。', why: '系数固定。', mark: '$B$' },
    ],
  }
}
test('unseen lesson and revised examples build different live experiments; no implicit sign assumptions', () => {
  for (const k of [5, 12]) {
    const unit = model(k),
      facts = lessonNumbers(unit)
    assert.equal(facts.get('q'), 2 * k)
    const e = experiment(unit, 1, facts)
    const { fn, values } = checkExperiment(e)
    assert.equal(fn.evaluate(values), 8 * k)
    assert.equal(constraint(unit, 2, facts).binary, false)
    assert.equal(fromStep(unit, 1), undefined)
    unit.steps[2].body += ' $a_i^2=1$。'
    assert.equal(constraint(unit, 2, facts).binary, true)
    unit.steps[2].body = '固定右边。$a_1d_1-a_2d_2=B$。'
    assert.equal(constraint(unit, 2, facts), undefined)
  }
})
test('binary coefficients are only switches; no inferred continuous graph for a remainder', () => {
  const a = model(2)
  a.steps[0].body = '已知 $a_i^2=1$。'
  a.steps[1].body = a.steps[1].mark = '$u=p+a_2(r_1-r_2)$。'
  const e = experiment(a, 1, lessonNumbers(a))
  assert.deepEqual(e.binary, ['a_2'])
  assert.equal(e.axis, 'r_1')
  a.steps[1].body = a.steps[1].mark = '给定余数，$x=4k+r$。'
  assert.equal(experiment(a, 1, lessonNumbers(a)), undefined)
  a.takeaway = '要区分力和位移的关系。'
  assert.equal(conclusion(a), a.takeaway)
})
test('search reaches the actual worked step or an authored replacement', () => {
  const unit = model(2)
  const { lead } = constraint(unit, 2, lessonNumbers(unit))
  assert.match(lead, /不能独立调整。$/)
  assert.equal(
    stepText(unit).findIndex((lines) => lines.some((s) => s.includes(lead))),
    2,
  )
  unit.hotspots = [{ step: 3, title: '位置', marks: [{ label: '左侧', reason: '看刻度线' }] }]
  const lines = stepText(unit)[2]
  assert.ok(lines.includes('看刻度线'))
  assert.ok(!lines.some((s) => s.includes(lead)))
  unit.checks = [
    { step: 2, question: '有哪些约束？', answer: '两个量必须满足约束。', mistake: '不能把变量当常数。' },
  ]
  assert.ok(stepText(unit)[1].includes('不能把变量当常数。'))
  assert.ok(!stepText(unit)[0].includes('不能把变量当常数。'))
})
test('sentence links preserve formulas and stop when a topic changes', () => {
  const a = model(2)
  assert.equal(joinStep(a, 1), a.steps[0].why)
  assert.equal(stepBoard({ ...a, kind: 'trace' }, 1).title, '状态变化')
  assert.equal(matchingLine('已经知道波长。', '线性分类器'), '')
  assert.equal(sentence('当 $a=3.14$ 时，$f(a)$ 不是整数。为什么？'), '当 $a=3.14$ 时，$f(a)$ 不是整数。')
  a.thread = { joins: [{ step: 2, text: '知道了系数，代回去会怎样？' }] }
  assert.equal(joinStep(a, 1), a.thread.joins[0].text)
})

test('homework reuses the exact original, not a neighbouring question or another chapter', () => {
  const first = { n: 1, end: 1, label: '作业1-1', title: '求值' }
  const second = { ...first, label: '作业1-2' }
  const d = {
    id: 'other',
    kind: 'lecture',
    title: '原课',
    filename: '原课.pdf',
    tasks: [first, second],
    pages: [
      { n: 1, text: '【作业1-1】求值\n【答案】42\n【作业1-2】求和' },
      { n: 2, text: '参考答案：不是第一问' },
    ],
  }
  const b = { id: 'other', decks: [d] }
  assert.equal(solutions(b, d, first).originals[0].text, '42')
  assert.equal(solutions(b, d, second).gaps[0].question, '【作业1-2】求和')
  assert.equal(solutions(b, d, { ...second, answer: '教师的原解' }).originals[0].text, '教师的原解')
  assert.equal(solutions(b, d, second).prepared.length, 0)
  const solo = {
    ...d,
    tasks: [first],
    pages: [
      { n: 1, text: '求值' },
      { n: 2, text: '参考答案：42' },
    ],
  }
  assert.equal(solutions({ decks: [solo] }, solo, first).originals[0].n, 2)
})

test('separate solution keys: exact exercise ids, continuation pages and missing items', () => {
  const t = { n: 1, end: 1, label: 'Exercises', title: '习题' }
  const d = {
    id: 'db',
    title: '数据库',
    filename: '数据库.pdf',
    kind: 'lecture',
    tasks: [t],
    pages: [{ n: 1, text: '11.83\nExercises\nPractice Exercises: 11.1 11.10\nExercises: 11.2' }],
  }
  const key = {
    ...d,
    id: 'key',
    title: '作业答案汇总',
    kind: 'homework',
    pages: [
      { n: 1, text: '11.1 第一题\n甲' },
      { n: 2, text: '乙\n11.10 第十题\n丙' },
    ],
  }
  const result = solutions({ decks: [d, key] }, d, t)
  assert.deepEqual(
    result.originals.map((a) => a.n),
    [1, 2],
  )
  assert.match(result.originals[0].text, /甲\n乙/)
  assert.doesNotMatch(result.originals[0].text, /丙/)
  assert.deepEqual(result.gaps[0].numbers, ['11.2'])
  const sameName = { ...key, title: '数据库参考答案' }
  assert.equal(solutions({ decks: [d, sameName] }, { ...d, kind: 'homework' }, t).originals[0].d, sameName)
})

test('compiler exercises use the original chapter workshop and an independently replayable LR(1) table', () => {
  const answer = (code, n, label) => {
    const d = {
      id: 'compiler-' + code,
      title: '编译',
      filename: '编译.pdf',
      kind: 'lecture',
      pages: [],
      tasks: [],
    }
    d.pages[n - 1] = { n, text: label }
    return solutions({ id: 'compiler', decks: [d] }, d, { n, end: n, label })
  }
  assert.equal(answer('01', 127, '作业1-2').topic, 6)
  const s = answer('04', 173, '作业4-2').prepared[0]
  const table = buildTable('E→E∨E|EE|E*|(E)|i', 'LR(1)')
  const blocks = s.split('~~~')
  const data = blocks[5]
    .trim()
    .split('\n')
    .slice(1)
    .map((x) => x.trim().split(/\s+/).slice(1))
  assert.equal(data.length, table.states.length)
  for (const [i, row] of data.entries()) {
    assert.equal(row.length, table.columns.length)
    row.forEach((op, j) => {
      const options = table.rows.get(String(i)).get(table.columns[j]) ?? ['-']
      assert.ok(options.includes(op), i + ':' + table.columns[j] + ' ' + op)
    })
  }
  const stack = [0],
    input = [...'(i∨i)*(ii∨ii)(i∨i)*#']
  const next = (c) => data[stack.at(-1)][table.columns.indexOf(c)]
  for (const op of blocks[7].trim().split(/\s+/)) {
    assert.equal(op, next(input[0]))
    if (op === 'acc') break
    if (op[0] === 's') {
      stack.push(Number(op.slice(1)))
      input.shift()
    } else {
      stack.length -= table.grammar.rules[Number(op.slice(1))].rhs.length
      stack.push(Number(next('E')))
    }
  }
  assert.deepEqual(input, ['#'])
  assert.equal(next('#'), 'acc')
})
