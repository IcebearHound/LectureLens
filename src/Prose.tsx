import { lazy, Suspense } from 'react'
import { Marked } from './common'
const Formula = lazy(() => import('./Formula'))

export function Prose({
  text,
  terms = true,
  skip,
  choose,
}: {
  text: string
  terms?: boolean
  skip?: string
  choose?: (name: string) => void
}) {
  return (
    <>
      {text.split(/(\$\$[\s\S]*?\$\$|\$[^\n$]+\$|\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((s, i) => {
        if (i % 2 === 0) return terms ? <Marked key={i} text={s} skip={skip} choose={choose} /> : s
        if (s.startsWith('$')) {
          const size = s.startsWith('$$') ? 2 : 1
          return (
            <Suspense key={i} fallback={s}>
              <Formula display={size === 2} source={s.slice(size, -size)} />
            </Suspense>
          )
        }
        if (s.startsWith('*')) return <b key={i}>{s.slice(2, -2)}</b>
        return <code key={i}>{s.slice(1, -1)}</code>
      })}
    </>
  )
}
