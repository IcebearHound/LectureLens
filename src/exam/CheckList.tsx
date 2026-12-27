import { useRef } from 'react'
import { ArrowRight } from 'lucide-react'
import { Prose } from '../Prose'
import { reviewKinds, type Article } from '../studio/types'

export function CheckList({
  unit,
  jump,
  current,
  expanded,
}: {
  unit: Article
  jump: (index: number) => void
  current?: number
  expanded?: boolean
}) {
  const list = useRef<HTMLDetailsElement>(null)
  if (!unit.checks?.length) return null
  const match = unit.checks.find((c) => c.step === current)
  const checks = match ? [match, ...unit.checks.filter((c) => c !== match)] : unit.checks
  return (
    <details className="exam-checks" ref={list} open={expanded}>
      <summary>
        {expanded === undefined ? '本讲考点自查' : <Prose text={unit.title} inline terms={false} />} ·{' '}
        {checks.length} 题
        {expanded === undefined && (
          <span className="exam-lead">
            <Prose text={checks[0].question} terms={false} />
          </span>
        )}
      </summary>
      {checks.map((check) => (
        <details className="exam-question" key={check.question}>
          <summary>
            <small>
              {reviewKinds[check.kind]} · P{unit.steps[check.step - 1].page}
            </small>
            <Prose text={check.question} terms={false} />
          </summary>
          <div>
            <Prose text={check.answer} />
            <p className="exam-pitfall">
              <b>易错</b> <Prose text={check.mistake} />
            </p>
            <button
              className="link-btn"
              onClick={() => {
                if (list.current && expanded === undefined) list.current.open = false
                jump(check.step - 1)
              }}
            >
              回看第 {check.step} 步推导 <ArrowRight size={14} />
            </button>
          </div>
        </details>
      ))}
    </details>
  )
}
