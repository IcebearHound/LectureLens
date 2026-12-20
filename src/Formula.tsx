import katex from 'katex'
import 'katex/dist/katex.min.css'
export default function Formula({ source, display }: { source: string; display: boolean }) {
  const html = katex.renderToString(source, {
    throwOnError: false,
    displayMode: display,
    trust: false,
    maxExpand: 500,
    maxSize: 24,
  })
  return <span className="math" dangerouslySetInnerHTML={{ __html: html }} />
}
