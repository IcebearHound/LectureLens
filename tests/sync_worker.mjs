// Exercise the actual Worker, using only disposable, random test data.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

const url = new URL('/v1/course', process.argv[2] || 'http://127.0.0.1:8787')
const bearer = () => 'Bearer ' + randomBytes(32).toString('base64url')
const authorization = bearer()
const origin = 'https://icebearhound.github.io'
const send = (method, headers = {}, body) =>
  fetch(url, {
    method,
    headers: { origin, authorization, 'Content-Type': 'application/octet-stream', ...headers },
    body,
  })

const preflight = await send('OPTIONS')
assert.equal(preflight.status, 204)
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin)
assert.equal((await send('GET', { origin: 'https://example.org' })).status, 403)
assert.equal((await send('GET', { authorization: '' })).status, 401)
assert.equal((await send('GET')).status, 404)
const data = randomBytes(2376)
const created = await send('POST', {}, data)
assert.equal(created.status, 201)
const tag = created.headers.get('etag')
try {
  assert.equal((await send('POST', {}, data)).status, 409)
  assert.equal((await send('GET', { authorization: bearer() })).status, 404)
  const read = await send('GET')
  assert.equal(read.headers.get('etag'), tag)
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), data)
  assert.equal((await send('GET', { 'If-None-Match': tag })).status, 304)
  assert.equal((await send('PUT', { 'If-Match': tag }, randomBytes(2))).status, 413)
  const writes = await Promise.all([1, 2].map(() => send('PUT', { 'If-Match': tag }, randomBytes(769))))
  assert.deepEqual(writes.map((r) => r.status).sort(), [204, 412])
  assert.equal((await send('DELETE', { 'If-Match': tag })).status, 412)
} finally {
  const current = await send('GET')
  assert.equal((await send('DELETE', { 'If-Match': current.headers.get('etag') })).status, 204)
}
assert.equal((await send('GET')).status, 404)
assert.equal((await send('PUT', { 'If-Match': tag }, data)).status, 404)
console.log('Course vault: CORS, isolation, size, concurrent updates and deletion passed.')

import { authenticate, revoke } from '../src/sync/account.ts'
import { bookshelf } from '../src/sync/books.ts'
import { Expired, Removed, openVault } from '../src/sync/vault.ts'
const base = url.origin
const name = randomBytes(12).toString('hex')
const password = randomBytes(24).toString('hex')
const device = await authenticate('register', name, password, base)
const open = (account, course = 'demo') => openVault(account, course, new AbortController().signal, base)
const empty = { before: {}, after: {} }
const note = { 'note:1': '你好，来自设备 A' }
try {
  await assert.rejects(authenticate('register', name, password, base), /已注册/)
  await assert.rejects(authenticate('login', name, password + 'wrong', base), /不正确/)
  const phone = await authenticate('login', name.toUpperCase(), password, base)
  const shelf = (owner) => bookshelf(owner, new AbortController().signal, base)
  const writer = await shelf(device)
  const reader = await shelf(phone)
  const course = { id: 'demo', name: '加密课件', pages: 2 }
  const large = new Blob([randomBytes(4 * 1024 * 1024 + 562)])
  const progress = []
  await writer.upload(course, large, (n) => progress.push(n))
  assert.deepEqual(progress, [99, 100])
  const [book] = await reader.list()
  assert.equal(book.name, course.name)
  assert.deepEqual(await (await reader.download(book, () => {})).arrayBuffer(), await large.arrayBuffer())
  const stranger = await authenticate('register', randomBytes(12).toString('hex'), password, base)
  try {
    const other = await shelf(stranger)
    assert.deepEqual(await other.list(), [])
    await assert.rejects(
      other.download(book, () => {}),
      /已更改/,
    )
    await assert.rejects(other.remove(book), /已更改/)
  } finally {
    await revoke(stranger, password, base)
  }
  await assert.rejects(
    writer.upload(course, large, () => {}),
    /已更改/,
  )
  await assert.rejects(
    writer.upload(
      course,
      large,
      () => {
        throw Error('interrupt')
      },
      book.version,
    ),
    /interrupt/,
  )
  assert.deepEqual(await reader.list(), [book])
  await writer.upload(course, new Blob(['updated']), () => {}, book.version)
  await assert.rejects(reader.remove(book), /已更改/)
  const [newer] = await reader.list()
  assert.equal(await (await reader.download(newer, () => {})).text(), 'updated')
  await reader.remove(newer)
  assert.deepEqual(await writer.list(), [])
  console.log(
    'Private books: encrypted multipart, owner isolation, interruption, replacement and removal passed.',
  )
  const vault = await open(device)
  const other = await open(phone)
  const first = await vault.sync({ before: {}, after: note }, true)
  assert.deepEqual((await other.sync(empty, true)).records, note)
  assert.deepEqual((await (await open(phone, 'different')).sync(empty, true)).records, {})
  const results = await Promise.all([
    vault.sync({ before: {}, after: { 'star:test': 1 } }),
    other.sync({ before: {}, after: { 'done:2': 4 } }),
  ])
  const last = await other.sync(empty)
  assert.deepEqual(last.records, { ...note, 'star:test': 1, 'done:2': 4 })
  assert.notEqual(results[0].tag, results[1].tag)
  await assert.rejects(vault.remove(first.tag), /更新/)
  await vault.remove(last.tag)
  await assert.rejects(other.sync(empty, true), Removed)
  await other.sync(empty, true, undefined, true)
  await revoke(phone, undefined, base)
  await assert.rejects(reader.list(), /登录已过期/)
  await assert.rejects(other.sync(empty), Expired)
  await assert.rejects(revoke(device, password + 'wrong', base), /不正确/)
  assert.deepEqual((await vault.sync(empty)).records, {})
} finally {
  await revoke(device, password, base)
}
await assert.rejects(authenticate('login', name, password, base), /不正确/)
console.log(
  'Account: registration, wrong password, multi-device isolation, merge, deletion and revocation passed.',
)
