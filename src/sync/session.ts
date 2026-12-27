import type { Study } from '../model'
import { difference, mergeRecords, studyRecords, type Changes } from './records'
import { Expired, Removed, openVault, previousRecords, type Snapshot } from './vault'
import type { Account } from './account'
import { currentAccount, signOut } from './identity'

export const storageKey = (scope: string) => 'lecturelens:sync:v2:' + scope
export const legacyKey = (scope: string) => 'lecturelens:sync:v1:' + scope
type Binding = Changes & {
  owner: string
  login?: number
  joining?: boolean
  paused?: boolean
  removed?: boolean
}
type Reader = { current: () => Study; initial?: () => Promise<Study>; apply: (patch: Study) => void }
const storageError = '无法保存待同步的修改，请检查浏览器的存储权限和空间。'

// The original offline store stays authoritative. Never automatically send
// another account's local records, pending edits or old vault to a new owner.
export class CourseSync {
  readonly key: string
  readonly legacy: string
  readonly course: string
  readonly account: Account
  reader: Reader
  private update = () => {}
  private timer = 0
  private request?: AbortController
  private cache?: Snapshot
  private binding?: Binding
  private volatile = false
  error = ''
  time = 0

  constructor(scope: string, course: string, reader: Reader, account: Account) {
    this.key = storageKey(scope)
    this.legacy = legacyKey(scope)
    this.course = course
    this.reader = reader
    this.account = account
  }
  get other() {
    return !!this.binding && this.binding.owner !== this.account.salt
  }
  get active() {
    return !!this.binding && !this.other && !this.binding.paused
  }
  get busy() {
    return !!this.request
  }
  get pending() {
    return this.active && (!!this.binding?.joining || Object.keys(this.binding!.after).length > 0)
  }
  get last() {
    return this.cache?.records.last
  }
  get canDelete() {
    return !!this.cache
  }

  private read(): Binding | undefined {
    if (this.volatile) return this.binding
    const data = localStorage.getItem(this.key)
    if (!data) return
    const binding = JSON.parse(data)
    if (typeof binding.owner !== 'string') throw Error(storageError)
    return { ...binding, before: studyRecords(binding.before), after: studyRecords(binding.after) }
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
  private reset() {
    clearTimeout(this.timer)
    this.request?.abort()
    this.request = this.cache = undefined
    this.time = 0
    this.error = ''
    this.volatile = false
  }
  enable(restore = false) {
    this.reset()
    this.store({ owner: this.account.salt, joining: true, before: {}, after: {}, removed: restore })
    this.schedule(100)
    this.update()
  }
  pause(removed = false) {
    this.reset()
    this.store({ owner: this.account.salt, paused: true, before: {}, after: {}, removed })
    this.update()
  }
  watch(update: () => void) {
    this.update = update
    const refresh = () => {
      if (!document.hidden && this.active) this.schedule(200)
    }
    const load = () => {
      try {
        this.binding = this.read()
        if (!this.binding) this.enable()
        else if (this.active) {
          // Merge offline work made after logging out on this device.
          if (!this.binding.joining && !this.pending && this.binding.login !== this.account.expires)
            this.enable()
          else this.schedule(this.pending ? 600 : 100)
        } else this.reset()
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
      this.reset()
      this.update = () => {}
      window.removeEventListener('storage', changed)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }

  record(patch: Study) {
    if (!this.active || currentAccount() !== this.account) return
    const after = studyRecords(patch)
    if (!Object.keys(after).length) return
    try {
      const queue = this.read()
      if (!queue || queue.paused || queue.owner !== this.account.salt) return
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

  private async initial(signal: AbortSignal) {
    const local = studyRecords({ ...(await this.reader.initial?.()), ...this.reader.current() })
    const data = localStorage.getItem(this.legacy)
    if (!data) return local
    const old = JSON.parse(data)
    const remote = await previousRecords(old.code, this.course, signal)
    const latest = mergeRecords(remote, { before: studyRecords(old.before), after: studyRecords(old.after) })
    return mergeRecords(latest, { before: {}, after: local }, true)
  }

  async run(action: 'sync' | 'delete') {
    if (this.busy || !this.active || currentAccount() !== this.account) return
    clearTimeout(this.timer)
    const controller = new AbortController()
    this.request = controller
    this.error = ''
    this.update()
    try {
      const queue = this.read()
      if (!queue || queue.paused || queue.owner !== this.account.salt) return
      const vault = await openVault(this.account, this.course, controller.signal)
      if (action === 'delete') {
        if (!this.cache) return
        await vault.remove(this.cache.tag)
        if (!controller.signal.aborted) this.pause(true)
        return
      }
      const changes = queue.joining ? { before: {}, after: await this.initial(controller.signal) } : queue
      const result = await vault.sync(changes, queue.joining, this.cache, queue.removed)
      if (controller.signal.aborted || currentAccount() !== this.account) return
      const pending = this.read()
      if (!pending || pending.owner !== this.account.salt || pending.paused) return
      // On the first pull keep edits made before the join as well: the cloud
      // wins stale progress, but a new edit during startup must still be sent.
      const patch = difference(this.reader.current(), result.records)
      for (const [key, value] of Object.entries(pending.after)) {
        if (
          !queue.joining &&
          key in changes.after &&
          JSON.stringify(changes.after[key]) === JSON.stringify(value)
        ) {
          delete pending.before[key]
          delete pending.after[key]
        } else {
          if (!queue.joining && key in changes.after) pending.before[key] = changes.after[key]
          delete patch[key]
        }
      }
      this.cache = result
      this.time = Date.now()
      this.store({
        owner: pending.owner,
        login: this.account.expires,
        before: pending.before,
        after: pending.after,
      })
      if (queue.joining && !this.volatile) localStorage.removeItem(this.legacy)
      if (Object.keys(patch).length) this.reader.apply(patch)
      if (this.pending) this.schedule()
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof Expired) await signOut(this.account, true)
      else if (error instanceof Removed) this.pause(true)
      this.error = error instanceof Error ? error.message : '同步失败，请稍后重试。'
    } finally {
      if (this.request === controller) {
        this.request = undefined
        this.update()
      }
    }
  }
}
