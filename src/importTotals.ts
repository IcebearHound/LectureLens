import type { Job } from './model'

export const isBusy = (job: Job) =>
  job.status === 'waiting' || job.status === 'active' || job.status === 'staged'

export function jobPercent(job: Job) {
  if (!isBusy(job)) return 100
  if (job.percent != null) return Math.max(0, Math.min(99, job.percent))
  // Older backends have page counts but no cross-stage progress field.
  if (job.status === 'staged') return 94
  if (!job.total) return 0
  return Math.min(92, Math.floor((90 * job.current) / job.total))
}

export function importTotals(jobs: Job[]) {
  if (!jobs.length) return null
  const group = (j: Job) => j.batch || j.id
  const pending = jobs.filter(isBusy)
  const batches = new Set(pending.map(group))
  if (!pending.length) batches.add(group(jobs[0]))
  // Keep finished files of active submissions in the denominator. A previous
  // semester's history must not make a new folder start at e.g. 98%.
  const members = jobs.filter((j) => batches.has(group(j)))
  const count = (state: Job['status']) => members.filter((j) => j.status === state).length
  const percent = Math.floor(members.reduce((sum, job) => sum + jobPercent(job), 0) / members.length)
  const devices = new Set(members.filter((j) => j.gpuPages && j.gpu).map((j) => j.gpu))
  return {
    total: members.length,
    percent,
    remaining: pending.length,
    active: count('active'),
    staged: count('staged'),
    waiting: count('waiting'),
    done: count('done'),
    failed: count('error'),
    skipped: count('duplicate'),
    current:
      pending.find((j) => j.status === 'active') || pending.find((j) => j.status === 'staged') || pending[0],
    gpu: [...devices].join('、'),
    gpuPages: members.reduce((sum, j) => sum + (j.gpuPages || 0), 0),
  }
}
