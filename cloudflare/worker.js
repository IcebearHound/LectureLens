import { DurableObject } from 'cloudflare:workers'
import { bookRequest, books, clearBooks, expireUpload } from './books.js'

// Never put credentials, account identifiers or course identifiers in a URL.
const limit = 1024 * 1024
const methods = ['GET', 'POST', 'PUT', 'DELETE']
const token = /^[a-zA-Z0-9_-]{43}$/
const random = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .slice(0, 43)
const digest = (value) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
const allowed = (origin) =>
  origin === 'https://icebearhound.github.io' ||
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin')
    const url = new URL(request.url)
    const legacy = url.pathname === '/v1/course'
    const action = /^\/v2\/(register|salt|login|logout|course|account|books)$/.exec(url.pathname)?.[1]
    if ((!legacy && !action) || url.search) return new Response(null, { status: 404 })
    if (origin && !allowed(origin)) return new Response(null, { status: 403 })
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      'Access-Control-Allow-Methods': methods.join(', '),
      'Access-Control-Allow-Headers':
        'Authorization, Content-Type, If-Match, If-None-Match, X-Course, X-Version, X-Part, X-Size',
      'Access-Control-Expose-Headers': 'ETag',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    })
    if (origin) headers.set('Access-Control-Allow-Origin', origin)
    const reply = (status, data = null, tag) => {
      if (tag) headers.set('ETag', tag)
      if (data && !(data instanceof ArrayBuffer)) return Response.json(data, { status, headers })
      if (data) headers.set('Content-Type', 'application/octet-stream')
      return new Response(data, { status, headers })
    }
    const { method } = request
    if (method === 'OPTIONS') return reply(204)
    if (!methods.includes(method)) return reply(405)
    const key = request.headers.get('CF-Connecting-IP') || 'local'
    if (!(await env.REQUESTS.limit({ key })).success) return reply(429)
    if (
      (action === 'register' || (legacy && method === 'POST')) &&
      !(await env.CREATIONS.limit({ key })).success
    )
      return reply(429)
    const size = Number(request.headers.get('Content-Length'))
    const authorization = request.headers.get('Authorization') || ''
    if (!legacy && action !== 'course' && action !== 'books') {
      if (method !== (action === 'account' ? 'DELETE' : 'POST')) return reply(405)
      if (request.headers.get('Content-Type') !== 'application/json') return reply(415)
      if (!size || size > 1024) return reply(413)
      const { id, proof, salt } = (await request.json().catch(() => null)) || {}
      if (typeof id !== 'string' || !token.test(id)) return reply(400)
      const account = env.ACCOUNTS.getByName(id)
      if (action === 'logout' || action === 'account') {
        const session = authorization.slice(7)
        if (!authorization.startsWith('Bearer ') || !token.test(session)) return reply(401)
        const result = await account.end(
          await digest(session),
          action === 'account' ? await digest(proof) : null,
        )
        return reply(result.status)
      }
      if (action === 'salt') {
        const value = await account.salt()
        return value ? reply(200, { salt: value }) : reply(401)
      }
      if (typeof proof !== 'string' || !token.test(proof)) return reply(400)
      if (action === 'register' && (typeof salt !== 'string' || !token.test(salt))) return reply(400)
      if (
        !(await env.LOGINS.limit({ key })).success ||
        !(await env.LOGINS.limit({ key: 'user:' + id })).success
      )
        return reply(429)
      const session = random()
      const result = await account.authenticate(action, salt, await digest(proof), await digest(session))
      return result.expires ? reply(200, { session, expires: result.expires }) : reply(result.status)
    }
    const auth = legacy
      ? /^Bearer ([\w-]{43})$/.exec(authorization)
      : /^Bearer ([\w-]{43})\.([\w-]{43})$/.exec(authorization)
    if (!auth) return reply(401)
    if (action === 'books') {
      const account = env.ACCOUNTS.getByName(auth[1])
      const result = await bookRequest(request, account, await digest(auth[2]))
      return reply(result.status, result.data)
    }
    const course = request.headers.get('X-Course')
    if (!legacy && !token.test(course)) return reply(400)
    const match = request.headers.get('If-Match')
    let data
    if (method === 'POST' || method === 'PUT') {
      if (request.headers.get('Content-Type') !== 'application/octet-stream') return reply(415)
      if (!Number.isInteger(size) || size < 29 || size > limit) return reply(413)
      data = await request.arrayBuffer()
      if (data.byteLength !== size) return reply(400)
    }
    const tag = method === 'GET' ? request.headers.get('If-None-Match') : match
    const result = legacy
      ? await env.COURSES.getByName(auth[1]).exchange(method, tag, data)
      : await env.ACCOUNTS.getByName(auth[1]).exchange(await digest(auth[2]), course, method, tag, data)
    return reply(result.status, result.data, result.tag)
  },
}

// One serialized database per account. Only salted proof digests, expiring
// session digests and encrypted snapshots are stored. No library access.
export class Account extends DurableObject {
  salt() {
    return this.ctx.storage.kv.get('identity')?.salt
  }
  authenticate(action, salt, proof, session) {
    const { kv, sql } = this.ctx.storage
    const identity = kv.get('identity')
    if (action === 'register') {
      if (identity) return { status: 409 }
      sql.exec('CREATE TABLE sessions (id BLOB PRIMARY KEY, expires INTEGER)')
      sql.exec('CREATE TABLE courses (id TEXT PRIMARY KEY, revision INTEGER, data BLOB)')
      kv.put('identity', { salt, proof })
    } else if (!identity || !crypto.subtle.timingSafeEqual(identity.proof, proof)) return { status: 401 }
    const expires = Date.now() + 30 * 86400000
    sql.exec('DELETE FROM sessions WHERE expires <= ?', Date.now())
    sql.exec(
      'DELETE FROM sessions WHERE id IN (SELECT id FROM sessions ORDER BY expires DESC LIMIT -1 OFFSET 19)',
    )
    sql.exec('INSERT INTO sessions VALUES (?, ?)', session, expires)
    return { expires }
  }
  authorized(session) {
    return (
      this.salt() &&
      this.ctx.storage.sql
        .exec('SELECT 1 FROM sessions WHERE id=? AND expires>?', session, Date.now())
        .toArray().length
    )
  }
  end(session, proof) {
    if (!this.authorized(session)) return { status: 401 }
    const { kv, sql } = this.ctx.storage
    if (proof) {
      if (!crypto.subtle.timingSafeEqual(kv.get('identity').proof, proof)) return { status: 401 }
      sql.exec('DROP TABLE sessions')
      sql.exec('DROP TABLE courses')
      clearBooks(this.ctx.storage)
      kv.delete('identity')
    } else sql.exec('DELETE FROM sessions WHERE id=?', session)
    return { status: 204 }
  }
  books(session, request) {
    if (!this.authorized(session)) return { status: 401 }
    return books(this.ctx.storage, request)
  }
  alarm() {
    return expireUpload(this.ctx.storage)
  }
  exchange(session, course, method, match, data) {
    if (!this.authorized(session)) return { status: 401 }
    const sql = this.ctx.storage.sql
    const row = sql
      .exec('SELECT revision, data IS NULL AS removed FROM courses WHERE id=?', course)
      .toArray()[0]
    const tag = row && '"' + row.revision + '"'
    if (method === 'POST') {
      if (row && (!row.removed || match !== tag)) return { status: 409 }
      if (!row && sql.exec('SELECT COUNT(*) AS n FROM courses').one().n >= 256) return { status: 507 }
      const revision = (row?.revision || 0) + 1
      sql.exec('INSERT OR REPLACE INTO courses VALUES (?, ?, ?)', course, revision, data)
      return { status: 201, tag: '"' + revision + '"' }
    }
    if (!row) return { status: 404 }
    // Keep a tombstone so a stale or offline reader cannot undo a deletion.
    if (row.removed) return { status: 410, tag }
    if (method === 'GET') {
      if (match === tag) return { status: 304, tag }
      return { status: 200, tag, data: sql.exec('SELECT data FROM courses WHERE id=?', course).one().data }
    }
    if (match !== tag) return { status: 412 }
    sql.exec(
      'UPDATE courses SET revision=revision+1, data=? WHERE id=?',
      method === 'DELETE' ? null : data,
      course,
    )
    return { status: 204, tag: '"' + (row.revision + 1) + '"' }
  }
}

export class CourseVault extends DurableObject {
  // No await between the version check and the write: a simultaneous editor
  // must re-read and merge, not silently replace the other device's changes.
  exchange(method, match, data) {
    const sql = this.ctx.storage.sql
    const exists = sql
      .exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='snapshot'")
      .toArray().length
    const row = exists && sql.exec('SELECT revision FROM snapshot').toArray()[0]
    if (method === 'POST') {
      if (row) return { status: 409 }
      if (!exists) sql.exec('CREATE TABLE snapshot (revision INTEGER, data BLOB)')
      sql.exec('INSERT INTO snapshot VALUES (1, ?)', data)
      return { status: 201, tag: '"1"' }
    }
    if (!row) return { status: 404 }
    const tag = '"' + row.revision + '"'
    if (method === 'GET') {
      if (match === tag) return { status: 304, tag }
      return { status: 200, tag, data: sql.exec('SELECT data FROM snapshot').one().data }
    }
    if (match !== tag) return { status: 412 }
    if (method === 'DELETE') {
      sql.exec('DELETE FROM snapshot')
      return { status: 204 }
    }
    sql.exec('UPDATE snapshot SET revision = revision + 1, data = ?', data)
    return { status: 204, tag: '"' + (row.revision + 1) + '"' }
  }
}
