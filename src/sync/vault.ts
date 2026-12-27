import type { Study } from '../model'
import { difference, mergeRecords, studyRecords, type Changes } from './records.ts'

export const endpoint = 'https://lecturelens-sync.campuslink-pairing.workers.dev/v1/course'
const utf8 = new TextEncoder()
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
export const newCode = () => 'LL1-' + encode(crypto.getRandomValues(new Uint8Array(32)))
export const validCode = (code: string) => /^LL1-[A-Za-z0-9_-]{43}$/.test(code)
export type Snapshot = { tag: string; records: Study }
const tooLarge = '这门课的记录超过 1 MiB。请先导出备份，精简长笔记或批注后重试。'
const changed = '另一台设备刚更新了记录，请重新同步。'

// Independent course-scoped keys: the Worker sees only the access capability
// and ciphertext, never the code, course id or content key.
export async function openVault(code: string, course: string, signal: AbortSignal, url = endpoint) {
  if (!crypto.subtle) throw Error('请在 HTTPS 或本机地址打开课程，以使用加密同步。')
  if (!validCode(code)) throw Error('请粘贴以 LL1- 开头的完整同步码。')
  const root = await crypto.subtle.importKey('raw', utf8.encode(code), 'HKDF', false, [
    'deriveBits',
    'deriveKey',
  ])
  const params = (use: string) => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: utf8.encode('LectureLens/v1/' + course),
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
    throw Error('云端记录无法解密或版本不兼容，请核对同步码并更新阅读器。')
  }
  async function request(method: string, tag?: string, body?: Blob) {
    const headers = new Headers({ Authorization: 'Bearer ' + token })
    if (tag) headers.set(method === 'GET' ? 'If-None-Match' : 'If-Match', tag)
    const res = await fetch(url, {
      method,
      headers,
      body,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    }).catch(() => {
      throw Error('暂时连不上 Cloudflare，请检查网络后重试。')
    })
    if (res.status === 404) throw Error('找不到这门课的云端记录。请核对课程和同步码，或确认记录是否已删除。')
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
    async create(state: Study): Promise<Snapshot> {
      const records = studyRecords(state)
      const res = await request('POST', undefined, await encrypt(records))
      return { tag: revision(res), records }
    },
    async sync(changes: Changes, joining = false, cache?: Snapshot): Promise<Snapshot> {
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await request('GET', cache?.tag)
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
