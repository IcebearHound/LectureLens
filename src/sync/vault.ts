import type { Study } from '../model'
import { difference, mergeRecords, studyRecords, type Changes } from './records.ts'

import { type Account, cloudFetch, encode, utf8 } from './account.ts'

export class Expired extends Error {}
export class Removed extends Error {}
export type Snapshot = { tag: string; records: Study }
const tooLarge = '这门课的记录超过 1 MiB。请先导出备份，精简长笔记或批注后重试。'
const changed = '另一台设备刚更新了记录，请重新同步。'

export async function openVault(account: Account, course: string, signal: AbortSignal, url?: string) {
  return vault(account.root, course, signal, account.id + '.' + account.session, url)
}

// Read only a previously linked v1 snapshot, once, on the original device.
export async function previousRecords(code: string, course: string, signal: AbortSignal) {
  if (!/^LL1-[\w-]{43}$/.test(code)) throw Error('旧版连接已损坏，请检查本地备份。')
  const root = await crypto.subtle.importKey('raw', utf8.encode(code), 'HKDF', false, [
    'deriveBits',
    'deriveKey',
  ])
  return (await vault(root, course, signal)).previous()
}
async function vault(root: CryptoKey, course: string, signal: AbortSignal, session?: string, url?: string) {
  const params = (use: string) => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: utf8.encode((session ? 'LectureLens/v2/' : 'LectureLens/v1/') + course),
    info: utf8.encode(use),
  })
  const token = encode(new Uint8Array(await crypto.subtle.deriveBits(params('access'), root, 256)))
  const key = await crypto.subtle.deriveKey(
    params('records'),
    root,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  async function encrypt(records: Study) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const plain = utf8.encode(JSON.stringify({ version: 1, records: studyRecords(records) }))
    if (plain.length + 28 > 1024 * 1024) throw Error(tooLarge)
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)
    return new Blob([iv, data], { type: 'application/octet-stream' })
  }
  async function decrypt(data: ArrayBuffer) {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: data.slice(0, 12) },
        key,
        data.slice(12),
      )
      const doc = JSON.parse(new TextDecoder().decode(plain))
      if (doc.version === 1 && doc.records && typeof doc.records === 'object' && !Array.isArray(doc.records))
        return studyRecords(doc.records)
    } catch {
      // Never replace an unreadable snapshot with a new one.
    }
    throw Error('云端记录无法解密或版本不兼容，请更新阅读器。')
  }
  async function request(method: string, tag?: string, body?: Blob) {
    const headers = new Headers({ Authorization: 'Bearer ' + (session || token) })
    if (session) headers.set('X-Course', token)
    if (tag) headers.set(method === 'GET' ? 'If-None-Match' : 'If-Match', tag)
    const res = await cloudFetch(
      session ? '/v2/course' : '/v1/course',
      { method, headers, body, signal },
      url,
    )
    if (res.status === 401 && session) throw new Expired('登录已过期，请重新登录。')
    if (res.status === 507) throw Error('云端课程数量已达到上限。')
    if (res.status === 404 && method === 'GET') return res
    if (res.status === 410 && method === 'GET') return res
    if (res.status === 409 && method === 'POST') return res
    if (res.status === 413) throw Error(tooLarge)
    if (res.status === 429) throw Error('同步过于频繁，请稍等一分钟再试。')
    if (!res.ok && res.status !== 304 && res.status !== 412)
      throw Error('云同步失败（' + res.status + '），请稍后重试。')
    return res
  }
  const revision = (res: Response) => {
    const tag = res.headers.get('ETag')
    if (!tag || !/^"\d+"$/.test(tag)) throw Error('云端版本号无效，请稍后重试。')
    return tag
  }
  return {
    async previous() {
      const res = await request('GET')
      return res.status === 404 ? {} : decrypt(await res.arrayBuffer())
    },
    async sync(changes: Changes, joining = false, cache?: Snapshot, restore = false): Promise<Snapshot> {
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await request('GET', cache?.tag)
        if (res.status === 410 && !restore) throw new Removed('这门课的云端记录已删除。')
        if (res.status === 404 || res.status === 410) {
          if (!joining) throw new Removed('这门课的云端记录已删除。')
          const records = studyRecords(changes.after)
          const saved = await request(
            'POST',
            res.status === 410 ? revision(res) : undefined,
            await encrypt(records),
          )
          if (saved.status === 409 || saved.status === 412) continue
          return { tag: revision(saved), records }
        }
        const tag = revision(res)
        const current = res.status === 304 && cache ? cache.records : await decrypt(await res.arrayBuffer())
        const records = mergeRecords(current, changes, joining)
        if (!Object.keys(difference(current, records)).length) return { tag, records: current }
        const saved = await request('PUT', tag, await encrypt(records))
        if (saved.status !== 412) return { tag: revision(saved), records }
      }
      throw Error(changed)
    },
    async remove(tag: string) {
      const res = await request('DELETE', tag)
      if (res.status === 412) throw Error(changed)
    },
  }
}
