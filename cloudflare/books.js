// Private .lens snapshots. Titles and course IDs are inside encrypted metadata.
// One staged upload per account. Until its last part commits, readers get the old version.
const MiB = 1024 * 1024
const partSize = 4 * MiB
const opaque = /^[\w-]{43}$/
const ttl = 60 * 60 * 1000

export async function bookRequest(request, account, session) {
  const { method, headers } = request
  const course = headers.get('X-Course')
  const version = headers.get('X-Version')
  if (method === 'GET' && !course && !version) return account.books(session, { method: 'list' })
  if (!opaque.test(course) || !opaque.test(version)) return { status: 400 }
  const input = { method, course, version }
  if (method === 'POST') {
    input.previous = headers.get('If-Match')
    input.size = Number(headers.get('X-Size'))
    if (!Number.isInteger(input.size) || input.size < 1 || input.size > 256 * MiB) return { status: 413 }
  } else if (method !== 'DELETE') {
    const part = headers.get('X-Part')
    if (!part || !/^\d{1,2}$/.test(part) || Number(part) >= 64) return { status: 400 }
    input.part = Number(part)
  }
  if (method === 'PUT' || method === 'POST') {
    if (headers.get('Content-Type') !== 'application/octet-stream') return { status: 415 }
    const length = Number(headers.get('Content-Length'))
    if (length < 29 || length > (method === 'POST' ? 4096 : partSize + 28)) return { status: 413 }
    input.data = await request.arrayBuffer()
    if (input.data.byteLength !== length) return { status: 400 }
  }
  return account.books(session, input)
}

function discard({ kv, sql }) {
  const pending = kv.get('pending')
  if (pending) {
    sql.exec('DELETE FROM parts WHERE version=?', pending.version)
    kv.delete('pending')
  }
}

export function expireUpload(storage) {
  const pending = storage.kv.get('pending')
  if (!pending) return
  if (pending.until > Date.now()) return storage.setAlarm(pending.until)
  storage.transactionSync(() => discard(storage))
}

export function clearBooks(storage) {
  storage.sql.exec('DROP TABLE IF EXISTS books')
  storage.sql.exec('DROP TABLE IF EXISTS parts')
  storage.kv.delete('pending')
}

export function books(storage, input) {
  const { sql, kv } = storage
  const { course, method, version, size, part, data } = input
  sql.exec(
    'CREATE TABLE IF NOT EXISTS books (course TEXT PRIMARY KEY, version TEXT UNIQUE, size INTEGER, meta BLOB)',
  )
  sql.exec(
    'CREATE TABLE IF NOT EXISTS parts (version TEXT, part INTEGER, data BLOB, PRIMARY KEY(version,part))',
  )
  if (method === 'list') {
    const rows = sql.exec('SELECT * FROM books').toArray()
    return {
      status: 200,
      data: rows.map((row) => ({
        ...row,
        meta: btoa(String.fromCharCode(...new Uint8Array(row.meta))),
      })),
    }
  }
  const current = sql.exec('SELECT version FROM books WHERE course=?', course).toArray()[0]?.version
  if (method === 'GET') {
    if (current !== version) return { status: 412 }
    const row = sql.exec('SELECT data FROM parts WHERE version=? AND part=?', version, part).toArray()[0]
    return row ? { status: 200, data: row.data } : { status: 404 }
  }
  if (method === 'POST') {
    if (
      (current || null) !== input.previous ||
      sql.exec('SELECT 1 FROM books WHERE version=?', version).toArray().length
    )
      return { status: 412 }
    const used = sql.exec('SELECT COUNT(*) AS n, SUM(size) AS bytes FROM books WHERE course<>?', course).one()
    if (used.n >= 32 || used.bytes + size > 384 * MiB) return { status: 507 }
    const until = Date.now() + ttl
    storage.transactionSync(() => {
      discard(storage)
      kv.put('pending', { course, version, size, meta: data, until, next: 0 })
    })
    return storage.setAlarm(until).then(() => ({ status: 201 }))
  }
  const pending = kv.get('pending')
  if (method === 'DELETE') {
    if (current !== version && !(pending?.version === version && pending.course === course))
      return { status: 412 }
    storage.transactionSync(() => {
      if (pending?.course === course) discard(storage)
      if (current === version) {
        sql.exec('DELETE FROM books WHERE course=?', course)
        sql.exec('DELETE FROM parts WHERE version=?', version)
      }
    })
    return { status: 204 }
  }
  if (
    !pending ||
    pending.course !== course ||
    pending.version !== version ||
    pending.until <= Date.now() ||
    pending.next !== part
  )
    return { status: 412 }
  const remaining = pending.size - part * partSize
  if (data.byteLength !== Math.min(partSize, remaining) + 28) return { status: 413 }
  storage.transactionSync(() => {
    sql.exec('INSERT INTO parts VALUES (?,?,?)', version, part, data)
    if (remaining > partSize) kv.put('pending', { ...pending, next: part + 1 })
    else {
      sql.exec('INSERT OR REPLACE INTO books VALUES (?,?,?,?)', course, version, pending.size, pending.meta)
      if (current) sql.exec('DELETE FROM parts WHERE version=?', current)
      kv.delete('pending')
    }
  })
  return { status: 204 }
}
