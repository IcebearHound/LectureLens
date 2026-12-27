import { useSyncExternalStore } from 'react'
import { authenticate, revoke, type Account } from './account'

const listeners = new Set<() => void>()
let active: Account | undefined
let initialized = false
const change = 'lecturelens:account-change'
const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(change)
const notify = () => listeners.forEach((fn) => fn())

// Store the non-exportable CryptoKey with this origin's expiring session.
// Neither credentials nor encryption material go in a course or localStorage.
function transaction(next?: Account | null, previous?: string) {
  return new Promise<Account | undefined>((resolve, reject) => {
    const req = indexedDB.open('LectureLens.account', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('session')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('session', next === undefined ? 'readonly' : 'readwrite')
      const store = tx.objectStore('session')
      const read = store.get('current')
      let value: Account | undefined
      read.onsuccess = () => {
        value = read.result
        if (next === undefined || (previous && previous !== value?.session)) return
        if (next) store.put(next, 'current')
        else store.delete('current')
        value = next || undefined
      }
      tx.oncomplete = () => resolve(value)
      tx.onabort = () => reject(tx.error)
      db.close()
    }
  })
}
let timer = 0
function publish(value?: Account) {
  clearTimeout(timer)
  active = value && value.expires > Date.now() ? value : undefined
  if (active) timer = window.setTimeout(load, Math.min(86400000, active.expires - Date.now()))
  notify()
}
async function load() {
  const value = await transaction().catch(() => undefined)
  if (value?.session !== active?.session || (active && active.expires <= Date.now())) publish(value)
}
if (channel) channel.onmessage = load
function subscribe(fn: () => void) {
  listeners.add(fn)
  if (!initialized) {
    initialized = true
    void load()
    window.addEventListener('pageshow', load)
    window.addEventListener('focus', load)
    if (!channel)
      window.addEventListener('storage', (e) => {
        if (e.key === change) void load()
      })
  }
  return () => {
    listeners.delete(fn)
  }
}
export function useAccount() {
  return useSyncExternalStore(subscribe, () => active)
}
export const currentAccount = () => active
async function save(value: Account | null, previous?: Account) {
  try {
    publish(await transaction(value, previous?.session))
    if (channel) channel.postMessage('changed')
    else localStorage.setItem(change, String(Date.now()))
  } catch {
    throw Error('无法保存登录状态，请允许浏览器存储网站数据。')
  }
}
export async function login(mode: 'login' | 'register', name: string, password: string) {
  const account = await authenticate(mode, name, password)
  await save(account)
}
export async function signOut(account: Account, expired = false) {
  await save(null, account)
  if (!expired) void revoke(account).catch(() => {})
}
