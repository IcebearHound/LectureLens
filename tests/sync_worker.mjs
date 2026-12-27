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
