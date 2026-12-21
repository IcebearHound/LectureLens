import { memo } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
export default memo(function Formula({ source, display }: { source: string; display: boolean }) {
  let html
  try {
    html = katex.renderToString(source, {
      throwOnError: true,
      strict: 'ignore',
      output: 'htmlAndMathml',
      displayMode: display,
      trust: false,
      maxExpand: 500,
      maxSize: 24,
    })
  } catch {
    return (
      <code className="math-fallback" title="公式无法解析，保留原式">
        {source}
      </code>
    )
  }
  return (
    <span className={display ? 'math display-equation' : 'math'} dangerouslySetInnerHTML={{ __html: html }} />
  )
})
