import type { Study } from '../model'
import { difference, mergeRecords, studyRecords, type Changes } from './records.ts'
import { newCode, openVault, validCode, type Snapshot } from './vault.ts'

export const storageKey = (scope: string) => 'lecturelens:sync:v1:' + scope
const empty = (): Changes => ({ before: {}, after: {} })
type Binding = Changes & { code: string }
type Reader = { current: () => Study; initial?: () => Promise<Study>; apply: (patch: Study) => void }
const storageError = '无法保存同步码或待同步的修改，请检查浏览器的存储权限和空间。'

// The reader's original store remains authoritative for offline use. Keep
// only unacknowledged user edits here, not a second copy of the whole course.
export class CourseSync {
  readonly key: string
  readonly course: string
  reader: Reader
  private update = () => {}
  private timer = 0
  private request?: AbortController
  private cache?: Snapshot
  private binding?: Binding
  private volatile = false
  error = ''
  time = 0

  constructor(scope: string, course: string, reader: Reader) {
    this.key = storageKey(scope)
    this.course = course
    this.reader = reader
  }
  get code() {
    return this.binding?.code
  }
  get busy() {
    return !!this.request
  }
  get pending() {
    return !!this.binding && Object.keys(this.binding.after).length > 0
  }
  get last() {
    return this.cache?.records.last
  }
  get canDelete() {
    return !!this.cache
  }

  private read() {
    if (this.volatile) return this.binding
    const data = localStorage.getItem(this.key)
    if (!data) return
    const { code, before, after } = JSON.parse(data)
    if (!validCode(code)) throw Error(storageError)
    return { code, before: studyRecords(before), after: studyRecords(after) }
  }
  private store(binding: Binding) {
    this.binding = binding
    try {
      localStorage.setItem(this.key, JSON.stringify(binding))
      this.volatile = false
    } catch {
      this.volatile = true
      this.error = storageError
    }
  }
  private schedule(delay = 1000) {
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.run('sync'), delay)
  }
  watch(update: () => void) {
    this.update = update
    const refresh = () => {
      if (!document.hidden && this.code) this.schedule(200)
    }
    const load = () => {
      try {
        const binding = this.read()
        if (this.code !== binding?.code) this.reset()
        this.binding = binding
        if (binding) this.schedule(this.pending ? 1200 : 100)
      } catch {
        this.error = storageError
      }
      update()
    }
    const changed = (event: StorageEvent) => {
      if (event.key === this.key || event.key === null) load()
    }
    load()
    const interval = window.setInterval(refresh, 60000)
    window.addEventListener('storage', changed)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(interval)
      clearTimeout(this.timer)
      this.request?.abort()
      this.request = undefined
      this.update = () => {}
      window.removeEventListener('storage', changed)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }

  // Called only for user actions, never for patches received from the Worker.
  record(patch: Study) {
    if (!this.code) return
    const after = studyRecords(patch)
    if (!Object.keys(after).length) return
    try {
      const queue = this.read()
      if (!queue || queue.code !== this.code) return
      const previous = this.reader.current()
      for (const key of Object.keys(after)) {
        if (!(key in queue.before)) queue.before[key] = previous[key] ?? null
        if (key.startsWith('selection:') && key in queue.after) {
          after[key] = mergeRecords(queue.after, { before: previous, after: { [key]: after[key] } })[key]
        }
      }
      this.store({ ...queue, after: { ...queue.after, ...after } })
      this.schedule()
    } catch {
      this.error = storageError
    }
    this.update()
  }

  private reset() {
    clearTimeout(this.timer)
    this.request?.abort()
    this.request = this.cache = this.binding = undefined
    this.time = 0
    this.error = ''
    this.volatile = false
  }
  disconnect() {
    try {
      localStorage.removeItem(this.key)
      this.reset()
    } catch {
      this.error = storageError
    }
    this.update()
  }

  async run(action: 'create' | 'join' | 'sync' | 'delete', input = '') {
    if (this.busy || (!this.code && (action === 'sync' || action === 'delete'))) return
    clearTimeout(this.timer)
    const controller = new AbortController()
    this.request = controller
    this.error = ''
    this.update()
    try {
      const joining = action === 'join' || action === 'create'
      const code = action === 'create' ? newCode() : action === 'join' ? input.trim() : this.code!
      const queue = this.read()
      if (joining ? !!queue : queue?.code !== code) throw Error('其他标签页已更改连接，请重新打开课程。')
      const changes = queue || {
        before: {},
        after: studyRecords({ ...(await this.reader.initial?.()), ...this.reader.current() }),
      }
      const vault = await openVault(code, this.course, controller.signal)
      if (action === 'delete') {
        if (!this.cache) return
        await vault.remove(this.cache.tag)
        if (!controller.signal.aborted) this.disconnect()
        return
      }
      const result =
        action === 'create'
          ? await vault.create(changes.after)
          : await vault.sync(changes, joining, this.cache)
      if (controller.signal.aborted) return
      const latest = this.read()
      if (joining ? !!latest : latest?.code !== code) return
      const pending = latest || { ...empty(), code }
      // Typing, annotation changes and page turns can happen mid-request.
      // Acknowledge only the versions actually sent; never roll back newer edits.
      const patch = difference(this.reader.current(), result.records)
      for (const [key, value] of Object.entries(pending.after)) {
        if (key in changes.after && JSON.stringify(changes.after[key]) === JSON.stringify(value)) {
          delete pending.before[key]
          delete pending.after[key]
        } else {
          if (key in changes.after) pending.before[key] = changes.after[key]
          delete patch[key]
        }
      }
      this.cache = result
      this.time = Date.now()
      this.store(pending)
      if (Object.keys(patch).length) this.reader.apply(patch)
      if (this.pending) this.schedule()
    } catch (error) {
      if (!controller.signal.aborted)
        this.error = error instanceof Error ? error.message : '同步失败，请稍后重试。'
    } finally {
      if (this.request === controller) {
        this.request = undefined
        this.update()
      }
    }
  }
}
