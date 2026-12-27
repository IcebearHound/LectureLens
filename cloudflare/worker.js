import { DurableObject } from 'cloudflare:workers'

// One opaque, encrypted snapshot per capability. The capability is not the
// user's sync code. Never put either one in the request URL or a log.
const limit = 1024 * 1024
const methods = ['GET', 'POST', 'PUT', 'DELETE']
const allowed = (origin) =>
  origin === 'https://icebearhound.github.io' ||
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin')
    const url = new URL(request.url)
    if (url.pathname !== '/v1/course' || url.search) return new Response(null, { status: 404 })
    if (origin && !allowed(origin)) return new Response(null, { status: 403 })
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      'Access-Control-Allow-Methods': methods.join(', '),
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match, If-None-Match',
      'Access-Control-Expose-Headers': 'ETag',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    })
    if (origin) headers.set('Access-Control-Allow-Origin', origin)
    const reply = (status, data = null, tag) => {
      if (tag) headers.set('ETag', tag)
      if (data) headers.set('Content-Type', 'application/octet-stream')
      return new Response(data, { status, headers })
    }
    const { method } = request
    if (method === 'OPTIONS') return reply(204)
    if (!methods.includes(method)) return reply(405)
    const auth = /^Bearer ([a-zA-Z0-9_-]{43})$/.exec(request.headers.get('Authorization') || '')
    if (!auth) return reply(401)
    const key = request.headers.get('CF-Connecting-IP') || 'local'
    if (!(await env.REQUESTS.limit({ key })).success) return reply(429)
    if (method === 'POST' && !(await env.CREATIONS.limit({ key })).success) return reply(429)
    const vault = env.COURSES.getByName(auth[1])
    const match = request.headers.get('If-Match')
    let data
    if (method === 'POST' || method === 'PUT') {
      if (request.headers.get('Content-Type') !== 'application/octet-stream') return reply(415)
      const size = Number(request.headers.get('Content-Length'))
      if (!Number.isInteger(size) || size < 29 || size > limit) return reply(413)
      data = await request.arrayBuffer()
      if (data.byteLength !== size) return reply(400)
    }
    const result = await vault.exchange(
      method,
      method === 'GET' ? request.headers.get('If-None-Match') : match,
      data,
    )
    return reply(result.status, result.data, result.tag)
  },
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
