import test from 'node:test'
import assert from 'node:assert/strict'
import katex from 'katex'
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
import { boardText, graph } from '../src/studio/visuals.ts'
import {
  joinStep,
  matchingLine,
  sentence,
  nextQuestion,
  sourceParagraphs,
  sourceSentence,
} from '../src/summary/story.ts'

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
  const question = constraint(unit, 2, lessonNumbers(unit)).question
  assert.equal(
    stepText(unit).findIndex((lines) => lines.some((s) => s.includes(question))),
    2,
  )
  unit.hotspots = [{ step: 3, title: '位置', marks: [{ label: '左侧', reason: '看刻度线' }] }]
  const lines = stepText(unit)[2]
  assert.ok(lines.includes('看刻度线'))
  assert.ok(!lines.some((s) => s.includes(question)))
})
test('sentence links preserve formulas and stop when a topic changes', () => {
  const a = model(2)
  assert.equal(joinStep(a, 1), a.steps[0].why)
  a.steps[2].title = '利用总量求出剩余长度'
  assert.equal(nextQuestion(a, 2), '能不能用总量求出剩余长度？')
  a.steps[2].title = '选择地址还是内容'
  assert.equal(nextQuestion(a, 2), '选择地址还是内容')
  assert.equal(matchingLine('已经知道波长。', '线性分类器'), '')
  assert.equal(sentence('当 $a=3.14$ 时，$f(a)$ 不是整数。为什么？'), '当 $a=3.14$ 时，$f(a)$ 不是整数。')
  a.thread = { joins: [{ step: 2, text: '知道了系数，代回去会怎样？' }] }
  assert.equal(joinStep(a, 1), a.thread.joins[0].text)
})
