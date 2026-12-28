import assert from 'node:assert/strict'
import test from 'node:test'
import { compilerRecords, guidePosition, mergeRecords, studyRecords } from '../src/sync/records.ts'
import { guideRecords } from '../src/lens/compiler.ts'
import { openVault } from '../src/sync/vault.ts'

const a = { quote: '输入', kind: 'comment', body: '先读这里' }
const b = {
  quote: '输入',
  kind: 'highlight',
  body: '',
  anchor: { text: '输入', start: 8, before: '', after: '' },
}
const selection = 'selection:compiler-01:guide:2'
const note = 'note:compiler-01:guide:2'
const empty = { before: {}, after: {} }

test('only validated study fields and anchor details leave the reader', () => {
  const place = { deck: 'compiler-01', n: 2, mode: 'guide' }
  const quiz = { choice: 0, ok: true, at: 42 }
  assert.deepEqual(
    studyRecords({
      last: { ...place, prompt: 'private' },
      lastDeep: { deck: '../a', mode: 'lesson', n: -1 },
      pageMarks: { private: 'file' },
      work: 'code',
      model: 'secret',
      noMarks: true,
      'note:bad': { token: 'private' },
      [selection]: [{ ...b, anchor: { ...b.anchor, token: 'private' }, private: true }],
      'quiz:key': { ...quiz, url: 'private' },
      'wrong:key': null,
      'done:key': 40,
    }),
    { last: place, [selection]: [b], 'quiz:key': quiz, 'wrong:key': null, 'done:key': 40 },
  )
})

test('a definition rectangle keeps separate lines in both readers without exposing extra fields', () => {
  const key = 'selection:lookup:术语 · 文法'
  const line = { text: '开始符号', start: 20, before: '从', after: '生成' }
  const entry = {
    ...b,
    quote: '输入\n开始符号',
    anchor: { ...b.anchor, parts: [{ ...line, private: true }] },
  }
  const records = studyRecords({ [key]: [entry] })
  assert.deepEqual(records[key][0].anchor.parts, [line])
  assert.deepEqual(guideRecords(guideRecords(records, true), false), records)
})

test('an omitted slide syncs its mark, not a reader’s temporary confirmation', () => {
  const key = 'outline-mark:["slide","compiler-04",59]'
  assert.deepEqual(studyRecords({ [key]: 'omit', 'll:revealed:compiler': 'compiler-04:59' }), {
    [key]: 'omit',
  })
})

test('PPT page marks are projected and reconciled by id, independently from text anchors', () => {
  const key = 'ink:compiler-01:3'
  const at = { deck: 'compiler-01', mode: 'page', ppt: true, n: 3 }
  const line = { id: 'a', kind: 'pen', points: [0, 10000, 9, 5], color: 0 }
  const pin = { id: 'b', kind: 'comment', points: [44, 88], color: 2, quote: '', body: '说明' }
  const incoming = { id: 'c', kind: 'box', points: [1000, 100, 2300, 220], color: 1 }
  assert.deepEqual(
    studyRecords({
      last: at,
      [key]: [
        { ...pin, secret: 42 },
        line,
        { ...line, id: 'd', points: [-1, 8] },
        { ...pin, id: 'e', color: 9 },
      ],
      'ink:bad/path:3': [pin],
    }),
    { last: at, [key]: [pin, line] },
  )
  const region = { ...pin, region: [20, 40, 2000, 600] }
  assert.deepEqual(studyRecords({ [key]: [{ ...region, png: 'private' }] }), { [key]: [region] })
  assert.deepEqual(studyRecords({ [key]: [{ ...pin, region: [0, 0, 10001, 25] }] }), { [key]: [pin] })
  const edited = { ...pin, body: '修改' }
  assert.deepEqual(
    mergeRecords(
      { [key]: [pin, line, incoming] },
      { before: { [key]: [pin, line] }, after: { [key]: [edited] } },
    ),
    { [key]: [edited, incoming] },
  )
  assert.deepEqual(
    mergeRecords({ [key]: [pin, line] }, { before: { [key]: [line] }, after: { [key]: null } }),
    { [key]: [pin] },
  )
})

test('public and full compiler readers use the same cloud addresses', () => {
  const local = { 'selection:01:guide:2': [a], 'pin:01:guide:2': 5, 'time:note:01:guide:2': 14 }
  const full = compilerRecords({ ...local, position: '01/2' })
  assert.deepEqual(full[selection], [a])
  assert.equal(full['bookmark:compiler-01:guide:2'], 5)
  assert.equal(guidePosition(full.last), '01/2')
  assert.deepEqual(guideRecords(full, false), local)
})

test('concurrent highlights and edits survive a same-page deletion, without resurrecting untouched entries', () => {
  const c = { ...b, anchor: { ...b.anchor, start: 17 } }
  const merged = mergeRecords(
    { [selection]: [a, b], 'done:elsewhere': 12 },
    { before: { [selection]: [a] }, after: { [selection]: [c] } },
  )
  assert.deepEqual(merged, { [selection]: [b, c], 'done:elsewhere': 12 })
  const edit = { ...a, body: '修改' }
  const result = mergeRecords(
    { [selection]: [a] },
    { before: { [selection]: [a, b] }, after: { [selection]: [edit, b] } },
  )
  assert.deepEqual(result[selection], [edit])
  assert.equal(mergeRecords(result, { before: result, after: { [selection]: null } })[selection], null)
})

test('pairing preserves separate records, conflicting text and explicit cloud deletions', () => {
  const remote = { [note]: '设备 A', [selection]: [a], 'done:1': null, 'star:x': 1 }
  const after = { [note]: '设备 B', [selection]: [{ ...a, body: '批注 B' }], 'done:1': 2, 'done:2': 2 }
  const result = mergeRecords(remote, { before: {}, after }, true)
  assert.equal(result[note], '设备 A\n\n设备 B')
  assert.equal(result[selection][0].body, '先读这里\n\n批注 B')
  assert.equal(result['done:1'], null)
  assert.equal(result['done:2'], 2)
  assert.equal(result['star:x'], 1)
  assert.deepEqual(mergeRecords(result, { before: {}, after }, true), result)
})

test('encrypted snapshots isolate courses, retry a stale write and reject damaged data', async (t) => {
  const account = async () => ({
    id: crypto.randomUUID(),
    session: crypto.randomUUID(),
    root: await crypto.subtle.importKey('raw', crypto.getRandomValues(new Uint8Array(32)), 'HKDF', false, [
      'deriveBits',
      'deriveKey',
    ]),
  })
  const code = await account()
  const other = await account()
  const data = new Map()
  let conflict = true
  let writes = 0
  t.mock.method(globalThis, 'fetch', async (url, { method, headers, body, credentials, redirect }) => {
    assert.ok(!url.includes(code.session))
    assert.equal(credentials, 'omit')
    assert.equal(redirect, 'error')
    const token = headers.get('Authorization') + headers.get('X-Course')
    assert.ok(token.startsWith('Bearer ') && headers.get('X-Course'))
    const current = data.get(token)
    if (method === 'GET')
      return current
        ? new Response(current, { headers: { ETag: '"1"' } })
        : new Response(null, { status: 404 })
    if (method === 'PUT') {
      assert.equal(headers.get('If-Match'), '"1"')
      if (conflict) {
        conflict = false
        return new Response(null, { status: 412 })
      }
    }
    writes++
    const bytes = new Uint8Array(await body.arrayBuffer())
    assert.ok(!Buffer.from(bytes).includes('秘密笔记'))
    data.set(token, bytes)
    return new Response(null, { headers: { ETag: '"1"' } })
  })
  const connect = (key, cid) => openVault(key, cid, new AbortController().signal)
  const vault = await connect(code, 'compiler')
  await vault.sync({ before: {}, after: { [note]: '秘密笔记', [selection]: [a] } }, true)
  await assert.rejects((await connect(code, 'another')).sync(empty), /已删除/)
  await assert.rejects((await connect(other, 'compiler')).sync(empty), /已删除/)
  const device = await connect(code, 'compiler')
  const next = await device.sync({ before: {}, after: { 'done:2': 5 } })
  assert.equal(next.records[note], '秘密笔记')
  assert.equal((await vault.sync(empty)).records['done:2'], 5)
  assert.equal(writes, 2)
  data.values().next().value[15] ^= 1
  await assert.rejects(device.sync({ before: {}, after: { [note]: '新笔记' } }), /无法解密/)
  await assert.rejects(
    (await connect(other, 'empty')).sync({ before: {}, after: { [note]: 'x'.repeat(1024 * 1024) } }, true),
    /1 MiB/,
  )
  assert.equal(writes, 2)
})
