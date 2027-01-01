import { cloudFetch, encode, utf8, type Account } from './account.ts'

const partSize = 4 * 1024 * 1024
export const maxPackage = 256 * 1024 * 1024
type Metadata = { id: string; name: string; pages: number; updated: number }
type Ref = { course: string; version: string; size: number }
export type CloudBook = Metadata & Ref
type Progress = (percent: number) => void

// Independent of the study-record vault. Authenticate the version, course,
// total length, and position as well as the contents of every encrypted part.
export async function bookshelf(account: Account, signal: AbortSignal, url?: string) {
  const params = { name: 'HKDF', hash: 'SHA-256', salt: utf8.encode('LectureLens/v2/books') }
  const key = await crypto.subtle.deriveKey(
    { ...params, info: utf8.encode('archive') },
    account.root,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  async function courseKey(id: string) {
    return encode(
      new Uint8Array(
        await crypto.subtle.deriveBits({ ...params, info: utf8.encode('course:' + id) }, account.root, 256),
      ),
    )
  }
  const context = (ref: Ref, part: number) => utf8.encode([ref.course, ref.version, ref.size, part].join(':'))
  async function seal(ref: Ref, part: number, plain: ArrayBuffer) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const data = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: context(ref, part) },
      key,
      plain,
    )
    return new Blob([iv, data], { type: 'application/octet-stream' })
  }
  async function open(ref: Ref, part: number, data: ArrayBuffer) {
    try {
      return await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: data.slice(0, 12), additionalData: context(ref, part) },
        key,
        data.slice(12),
      )
    } catch {
      throw Error('云端课程校验失败，请刷新书架后重试。')
    }
  }
  async function request(method: string, ref?: Ref, part?: number, body?: Blob, previous?: string) {
    const headers = new Headers({ Authorization: 'Bearer ' + account.id + '.' + account.session })
    if (ref) {
      headers.set('X-Course', ref.course)
      headers.set('X-Version', ref.version)
      if (method === 'POST') headers.set('X-Size', String(ref.size))
    }
    if (part !== undefined) headers.set('X-Part', String(part))
    if (previous) headers.set('If-Match', previous)
    const res = await cloudFetch('/v2/books', { method, headers, body, signal }, url)
    if (res.status === 401) throw Error('登录已过期，请重新登录。')
    if (res.status === 507) throw Error('云书架空间不足。每个账号最多 32 门课，共 384 MiB。')
    if (res.status === 412) throw Error('云端课程已更改或传输已过期，请刷新后重试。')
    if (res.status === 429) throw Error('同步频繁，请稍等一分钟再试。')
    if (!res.ok) throw Error('云书架暂时不可用（' + res.status + '）。')
    return res
  }
  return {
    async list(): Promise<CloudBook[]> {
      const items: (Ref & { meta: string })[] = await (await request('GET')).json()
      const books = await Promise.all(
        items.map(async ({ meta, ...ref }) => {
          const data = Uint8Array.from(atob(meta), (c) => c.charCodeAt(0))
          const value: Metadata = JSON.parse(new TextDecoder().decode(await open(ref, -1, data.buffer)))
          if ((await courseKey(value.id)) !== ref.course || ref.size > maxPackage)
            throw Error('云书架目录无效。')
          return { ...value, ...ref }
        }),
      )
      return books.sort((a, b) => b.updated - a.updated)
    },
    async upload(
      course: Pick<Metadata, 'id' | 'name' | 'pages'>,
      file: Blob,
      progress: Progress,
      previous?: string,
    ) {
      if (!file.size || file.size > maxPackage)
        throw Error('单份课程包不能超过 256 MiB。请拆成多门课或在本机下载。')
      const { id, name, pages } = course
      const ref = {
        course: await courseKey(id),
        version: encode(crypto.getRandomValues(new Uint8Array(32))),
        size: file.size,
      }
      const meta = utf8.encode(JSON.stringify({ id, name, pages, updated: Date.now() }))
      await request('POST', ref, undefined, await seal(ref, -1, meta.buffer), previous)
      for (let i = 0; i * partSize < file.size; i++) {
        const chunk = await file.slice(i * partSize, (i + 1) * partSize).arrayBuffer()
        await request('PUT', ref, i, await seal(ref, i, chunk))
        progress(Math.min(100, Math.floor(((i + 1) * partSize * 100) / file.size)))
      }
    },
    async download(book: CloudBook, progress: Progress) {
      const parts: ArrayBuffer[] = []
      for (let i = 0; i * partSize < book.size; i++) {
        const res = await request('GET', book, i)
        parts.push(await open(book, i, await res.arrayBuffer()))
        progress(Math.min(100, Math.floor(((i + 1) * partSize * 100) / book.size)))
      }
      const blob = new Blob(parts, { type: 'application/octet-stream' })
      if (blob.size !== book.size) throw Error('课程包不完整，请重试。')
      return blob
    },
    async remove(book: CloudBook) {
      await request('DELETE', book)
    },
  }
}
