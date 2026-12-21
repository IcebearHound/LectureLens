import { importTotals } from './importTotals'
import type { Job } from './model'

export function ImportProgress({ jobs, latest = false }: { jobs: Job[]; latest?: boolean }) {
  const batch = importTotals(jobs)
  if (!batch || (!batch.remaining && !latest)) return null
  const { total, percent, current, active, staged, done, failed, skipped, waiting, gpu, gpuPages } = batch
  const detail = [
    done && '已导入 ' + done + ' 份',
    active && '处理中 ' + active + ' 份',
    waiting && '排队 ' + waiting + ' 份',
    staged && '已转换 ' + staged + ' 份',
    skipped && '跳过重复 ' + skipped + ' 份',
    failed && '失败 ' + failed + ' 份',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <section className="import-progress" aria-label="导入总进度" data-failed={failed || undefined}>
      <div>
        <strong>
          {batch.remaining ? '导入总进度' : '本批处理结束'}
          <span>{total} 份资料</span>
        </strong>
        <b>{percent}%</b>
      </div>
      <progress aria-label="导入总进度" value={percent} max={100} />
      <div>{detail}</div>
      {current && (
        <small>
          {current.message}
          {current.status === 'active' && current.total > 0
            ? ' ' + current.current + ' / ' + current.total
            : ''}
          {current.status === 'active' && ' · ' + current.filename}
        </small>
      )}
      {!!gpuPages && (
        <small title={gpu || undefined}>
          GPU 已加速 {gpuPages} 页缩略图<span> · {gpu}</span>
        </small>
      )}
    </section>
  )
}
