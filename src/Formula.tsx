import { Floating, near, type Position } from './Floating'
import { DefinitionText } from './DefinitionText'
import { FormulaNotes } from './ReadingLookup'
import { memo, useState } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
type Props = { source: string; display: boolean; context: string }
const Equation = memo(function Equation({ source, display }: Omit<Props, 'context'>) {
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

// A formula can also occur in an answer choice, a navigation button or a link.
// Do not create a second, competing action inside an existing control.
function activate(node: HTMLSpanElement | null, source: string) {
  if (!node || node.parentElement?.closest('button,a,summary,[role=button],.formula-notes,[contenteditable]'))
    return
  node.tabIndex = 0
  node.role = 'button'
  node.setAttribute('aria-haspopup', 'dialog')
  node.title = '查看公式释义'
  node.setAttribute('aria-label', '公式释义：' + source)
}

export default memo(function Formula({ source, display, context }: Props) {
  const [at, open] = useState<Position>()
  const close = () => open(undefined)
  return (
    <>
      <span
        data-equation={source}
        ref={(node) => activate(node, source)}
        className={'formula-link' + (display ? ' block' : '')}
        onClick={(e) => {
          if (e.currentTarget.role === 'button' && (!e.detail || window.getSelection()?.isCollapsed))
            open(near(e.currentTarget))
        }}
        onKeyDown={(e) => {
          if (e.currentTarget.role === 'button' && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            open(near(e.currentTarget))
          }
        }}
      >
        <Equation display={display} source={source} />
      </span>
      {at && (
        <Floating at={at} title="公式释义" close={close}>
          <DefinitionText label={'公式 · ' + source}>
            <div className="formula-original" data-equation={source}>
              <Equation display={false} source={source} />
            </div>
            <FormulaNotes source={source} context={context} close={close} />
          </DefinitionText>
        </Floating>
      )}
    </>
  )
})
