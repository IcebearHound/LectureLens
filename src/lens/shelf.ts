import type { Study } from '../model'
import type { Summary } from './portable'

export type Entry = Summary & { key: string; size: number; added: number }
type ShelfStore = 'catalog' | 'books' | 'progress'
let instance: Promise<IDBDatabase> | undefined
function database() {
  return (instance ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('LectureLens.packages', 1)
    req.onupgradeneeded = () => {
      for (const name of ['catalog', 'books', 'progress']) req.result.createObjectStore(name)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}
async function get<T>(name: ShelfStore, id?: string) {
  const db = await database()
  const store = db.transaction(name).objectStore(name)
  return new Promise<T>((resolve, reject) => {
    const req = id ? store.get(id) : store.getAll()
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function change(names: ShelfStore[], apply: (t: IDBTransaction) => void) {
  const db = await database()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    try {
      apply(tx)
    } catch (e) {
      tx.abort()
      reject(e)
    }
  })
}
export const catalog = () => get<Entry[]>('catalog')
export const loadFile = (key: string) => get<Blob | undefined>('books', key)
export const loadProgress = (key: string) => get<Study | undefined>('progress', key)

export async function addFile(blob: Blob, summary: Summary) {
  const key = crypto.randomUUID()
  await change(['catalog', 'books'], (tx) => {
    tx.objectStore('catalog').add({ ...summary, key, size: blob.size, added: Date.now() }, key)
    tx.objectStore('books').add(blob, key)
  })
  return key
}

export function forget(key: string) {
  const all: ShelfStore[] = ['catalog', 'books', 'progress']
  return change(all, (tx) => {
    for (const name of all) tx.objectStore(name).delete(key)
  })
}

// Merge independent keys inside the transaction, even across two reader tabs.
// A record deleted on the shelf must not reappear when a stale tab saves.
export function updateProgress(key: string, patch: Study, published = false) {
  return change(['catalog', 'progress'], (tx) => {
    const merge = () => {
      const store = tx.objectStore('progress')
      const current = store.get(key)
      current.onsuccess = () => store.put({ ...current.result, ...patch }, key)
    }
    // Published courses have stable keys and no removable local shelf entry.
    if (published) {
      merge()
      return
    }
    const exists = tx.objectStore('catalog').getKey(key)
    exists.onsuccess = () => {
      if (!exists.result) {
        tx.abort()
        return
      }
      merge()
    }
  })
}
