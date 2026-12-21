// Both origins run the same bundle. Only the local origin can issue a link.
// Access is tab-scoped: no query-string credentials, cookies or storage.
export const hosted =
  typeof location !== 'undefined' &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ||
    location.pathname.startsWith('/LectureLens/'))
export const downloadKit = hosted
  ? './LectureLens-Backend.zip'
  : 'https://icebearhound.github.io/LectureLens/LectureLens-Backend.zip'
let link: { base: string; key: string } | undefined
export function address(port: string) {
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return ''
  return 'http://127.0.0.1:' + Number(port)
}
export const linked = () => Boolean(link)
export const serviceAddress = () => link?.base || (!hosted ? location.origin : '')

export async function pair(port: string, code: string) {
  const base = address(port)
  if (!base) throw Error('端口应在 1–65535 之间。')
  if (!/^\d{8}$/.test(code)) throw Error('请填写本机面板生成的 8 位连接码。')
  let res: Response
  try {
    res = await fetch(base + '/api/control/join', {
      method: 'POST',
      mode: 'cors',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', 'X-LectureLens': '1' },
      body: JSON.stringify({ code }),
    })
  } catch {
    throw Error('无法连接。请检查本机服务和端口，允许浏览器访问本地网络，或直接在本机面板使用。')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok || typeof body.token !== 'string' || !body.token)
    throw Error(body.error || '请使用新版后端重新连接。')
  link = { base, key: body.token }
}

export function serviceFetch(path: string, options: RequestInit = {}) {
  if (!path.startsWith('/api/')) throw Error('无效的服务地址。')
  if (!link) {
    if (hosted) throw Error('请先连接本机服务。')
    return fetch(path, options)
  }
  const headers = new Headers(options.headers)
  headers.set('X-LectureLens-Link', link.key)
  return fetch(link.base + path, {
    ...options,
    headers,
    mode: 'cors',
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
  })
}

export async function unlink() {
  if (!link) return
  try {
    await serviceFetch('/api/control/leave', {
      method: 'POST',
      headers: { 'X-LectureLens': '1' },
      signal: AbortSignal.timeout(3000),
    })
  } catch {
    // Always remove the browser's capability, even after a server restart.
  } finally {
    link = undefined
  }
}
