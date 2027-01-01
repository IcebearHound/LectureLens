export const endpoint = 'https://lecturelens-sync.campuslink-pairing.workers.dev'
export const utf8 = new TextEncoder()
export const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
export type Account = {
  name: string
  id: string
  salt: string
  root: CryptoKey
  session: string
  expires: number
}
const unavailable = '暂时连不上云端，请检查网络后重试。'
export async function cloudFetch(path: string, options: RequestInit, url = endpoint) {
  const timeout = AbortSignal.timeout(path === '/v2/books' ? 90000 : 15000)
  return fetch(url + path, {
    ...options,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  }).catch(() => {
    throw Error(unavailable)
  })
}

async function request(action: string, data: object, session?: string, url?: string) {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (session) headers.set('Authorization', 'Bearer ' + session)
  const res = await cloudFetch(
    '/v2/' + action,
    {
      headers,
      body: JSON.stringify(data),
      method: action === 'account' ? 'DELETE' : 'POST',
    },
    url,
  )
  if (res.status === 409) throw Error('这个用户名已注册，请登录或换一个名字。')
  if (res.status === 401) throw Error('用户名或密码不正确。')
  if (res.status === 429) throw Error('尝试次数过多，请稍等一分钟再试。')
  if (!res.ok) throw Error('账号服务暂不可用（' + res.status + '）。')
  return res.status === 204 ? {} : res.json()
}

// A random account salt and separate HKDF labels keep the login proof
// independent of every course key. Neither the password nor the root travels.
async function derive(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveBits'])
  const seed = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: utf8.encode('LectureLens/v2/' + salt),
      hash: 'SHA-256',
      iterations: 600000,
    },
    key,
    256,
  )
  const root = await crypto.subtle.importKey('raw', seed, 'HKDF', false, ['deriveBits', 'deriveKey'])
  const proof = encode(
    new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: utf8.encode(salt),
          info: utf8.encode('login'),
        },
        root,
        256,
      ),
    ),
  )
  return { root, proof }
}

export async function authenticate(
  action: 'login' | 'register',
  input: string,
  password: string,
  url?: string,
): Promise<Account> {
  if (!crypto.subtle) throw Error('请使用 HTTPS 或本机地址登录。')
  const name = input.trim().normalize('NFKC').toLowerCase()
  if (!/^[\p{L}\p{N}_.-]{3,32}$/u.test(name))
    throw Error('用户名用 3–32 个中英文、数字、点、下划线或短横线。')
  if (password.trim().length < 10 || password.length > 256) throw Error('密码需为 10–256 个字符。')
  const id = encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode('LectureLens/v2/' + name))),
  )
  const salt =
    action === 'register'
      ? encode(crypto.getRandomValues(new Uint8Array(32)))
      : (await request('salt', { id }, undefined, url)).salt
  const { root, proof } = await derive(password, salt)
  const { session, expires } = await request(action, { id, salt, proof }, undefined, url)
  if (!/^[\w-]{43}$/.test(session) || !Number.isFinite(expires)) throw Error('登录响应无效，请稍后重试。')
  return { name, id, salt, root, session, expires }
}

export async function revoke(account: Account, password?: string, url?: string) {
  const { id, salt, session } = account
  if (password !== undefined) {
    const { proof } = await derive(password, salt)
    return request('account', { id, proof }, session, url)
  }
  return request('logout', { id }, session, url)
}
