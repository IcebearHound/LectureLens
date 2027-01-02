import { useTermClick } from './ReadingLookup'
import { Fragment, Suspense, lazy, memo, createElement, useMemo, type ReactNode } from 'react'
import type { Token } from 'markdown-it'
import { useTeaching } from './model'
import { inlineTerms } from './termTokens'
import { normalizeScripts, plainFormulas } from './formulaDetection'
import { parseMarkup } from './markup'
import './prose.css'

// A missing typesetter must not take the lesson (or the reader) down with it.
const Formula = lazy(() =>
  import('./Formula').catch(() => ({
    default: memo(({ source }: { source: string }) => (
      <code className="math-fallback" title="公式组件未加载，显示原式">
        {source}
      </code>
    )),
  })),
)

export function PlainTerms({
  text,
  skip,
  only,
  choose,
  force = false,
}: {
  text: string
  skip?: string
  only?: string[]
  choose?: (term: string) => void
  force?: boolean
}) {
  const { terms, selectTerm, marked } = useTeaching()
  const lookup = useTermClick(selectTerm)
  if (!marked && !force) return <>{text}</>
  const pieces: ReactNode[] = []
  let pos = 0
  for (const { at, s, name } of inlineTerms(text, terms, skip, only)) {
    pieces.push(text.slice(pos, at))
    pieces.push(
      <button
        key={at}
        className="inline-term"
        onClick={(e) => (choose ? choose(name) : lookup(name, e.currentTarget))}
        title={'查看释义：' + name}
      >
        {s}
      </button>,
    )
    pos = at + s.length
  }
  pieces.push(text.slice(pos))
  return <>{pieces}</>
}

type Options = {
  text: string
  formulaContext?: string
  detectMath?: boolean
  terms?: boolean
  only?: string[]
  skip?: string
  choose?: (term: string) => void
  force?: boolean
  cite?: (number: number) => (() => void) | undefined
  // In headings, button labels and other phrasing-only fields.
  inline?: boolean
  // Flow fields, e.g. answers and notes, support links and native block elements.
  flow?: boolean
  decorate?: (text: string) => ReactNode
}
function words(text: string, opts: Options): ReactNode {
  const { skip, only, choose, force, cite, terms } = opts
  const prose = (s: string) =>
    opts.decorate ? (
      opts.decorate(s)
    ) : terms === false ? (
      s
    ) : (
      <PlainTerms text={s} skip={skip} only={only} choose={choose} force={force} />
    )
  const plain = (s: string) => {
    if (!opts.detectMath) return prose(s)
    const spans = plainFormulas(s)
    if (!spans.length) return prose(s)
    const nodes: ReactNode[] = []
    let pos = 0
    for (const { start, end, source } of spans) {
      if (start > pos) nodes.push(<Fragment key={'p' + pos}>{prose(s.slice(pos, start))}</Fragment>)
      const tex = normalizeScripts(source).replace(/(?<![_^])\{([^{}]*)\}/g, '\\{$1\\}')
      nodes.push(
        <Suspense key={start} fallback={source}>
          <Formula
            display={false}
            source={tex}
            context={opts.formulaContext || [skip, opts.text].join('\n')}
          />
        </Suspense>,
      )
      pos = end
    }
    if (pos < s.length) nodes.push(<Fragment key={'p' + pos}>{prose(s.slice(pos))}</Fragment>)
    return nodes
  }
  return !cite
    ? plain(text)
    : text.split(/(\[\d+\])/g).map((s, i) => {
        const open = i % 2 ? cite(Number(s.slice(1, -1))) : undefined
        return open ? (
          <button key={i} className="link-btn" onClick={open}>
            {s}
          </button>
        ) : (
          <Fragment key={i}>{plain(s)}</Fragment>
        )
      })
}

const tags: Record<string, string> = {
  paragraph: 'p',
  blockquote: 'blockquote',
  bullet_list: 'ul',
  ordered_list: 'ol',
  list_item: 'li',
  table: 'table',
  thead: 'thead',
  tbody: 'tbody',
  tr: 'tr',
  th: 'th',
  td: 'td',
  em: 'em',
  strong: 'strong',
  s: 's',
}
const role: Record<string, string> = {
  table: 'table',
  tr: 'row',
  th: 'columnheader',
  td: 'cell',
  ol: 'list',
  ul: 'list',
  li: 'listitem',
}

function render(tokens: Token[], opts: Options): ReactNode[] {
  let pos = 0
  function group(interactive: boolean): ReactNode[] {
    const nodes: ReactNode[] = []
    while (pos < tokens.length) {
      const key = pos
      const t = tokens[pos++],
        s = t.content
      if (t.nesting === -1) break
      if (t.nesting === 1) {
        const link = t.type === 'link_open'
        const url = link && String(t.attrGet('href') || '')
        const kids = group(interactive && !link)
        if (link) {
          nodes.push(
            url && /^https?:\/\//i.test(url) && interactive && opts.flow ? (
              <a key={key} href={url} target="_blank" rel="noreferrer noopener">
                {kids}
              </a>
            ) : (
              <Fragment key={key}>{kids}</Fragment>
            ),
          )
          continue
        }
        const name = t.type.replace(/_open$/, '')
        const tag = name === 'heading' && /^h[1-6]$/.test(t.tag) ? t.tag : tags[name]
        if (!tag || t.hidden) {
          nodes.push(<Fragment key={key}>{kids}</Fragment>)
          continue
        }
        const compact = t.block && !opts.flow
        const el = createElement(
          compact ? 'span' : tag,
          {
            key,
            className: 'md-' + tag,
            role: compact ? role[tag] : undefined,
            start: tag === 'ol' && !compact ? Number(t.attrGet('start')) || 1 : undefined,
          },
          kids,
        )
        nodes.push(
          tag === 'table' ? (
            <span key={key} className="md-scroll" tabIndex={0}>
              {el}
            </span>
          ) : (
            el
          ),
        )
        continue
      }
      if (t.type === 'inline' && t.children)
        nodes.push(<Fragment key={key}>{render(t.children, opts)}</Fragment>)
      else if (
        t.type === 'math_block' ||
        t.type === 'math_inline' ||
        (t.type === 'fence' && /^(?:math|latex|tex)$/i.test(t.info.trim()))
      ) {
        const formula = (
          <Suspense key={key} fallback={s}>
            <Formula
              display={t.type !== 'math_inline'}
              source={s.trim()}
              context={opts.formulaContext || opts.text}
            />
          </Suspense>
        )
        const next = tokens[pos]
        const punctuation =
          t.type === 'math_inline' && next?.type === 'text'
            ? /^[，。！？；：、）]+/u.exec(next.content)?.[0]
            : undefined
        if (punctuation && next) {
          nodes.push(
            <span key={key} className="math-end">
              {formula}
              {punctuation}
            </span>,
          )
          pos++
          const rest = next.content.slice(punctuation.length)
          if (rest) nodes.push(<Fragment key={pos - 1}>{interactive ? words(rest, opts) : rest}</Fragment>)
        } else nodes.push(formula)
      } else if (t.type === 'fence' || t.type === 'code_block') {
        const Tag = opts.flow ? 'pre' : 'span'
        nodes.push(
          <Tag key={key} className="md-pre">
            <code>{s.replace(/\n$/, '')}</code>
          </Tag>,
        )
      } else if (t.type === 'code_inline')
        nodes.push(
          <code className="md-code" key={key}>
            {s}
          </code>,
        )
      else if (t.type === 'hardbreak' || t.type === 'softbreak') nodes.push(<br key={key} />)
      else if (t.type === 'hr') nodes.push(<span className="md-rule" role="separator" key={key} />)
      else if (t.type === 'image') nodes.push(<span key={key}>{s}</span>)
      else if (s) nodes.push(<Fragment key={key}>{interactive ? words(s, opts) : s}</Fragment>)
    }
    return nodes
  }
  return group(true)
}

export function Prose(opts: Options) {
  const { text, inline } = opts
  const parsed = useMemo(() => parseMarkup(text, !inline), [text, inline])
  return <>{parsed ? render(parsed, opts) : words(text, opts)}</>
}
export const Marked = Prose
export function Inline(props: Options) {
  return <Prose terms={false} inline {...props} />
}
export function Markdown(props: Options) {
  return (
    <div className="markdown">
      <Prose terms={false} flow {...props} />
    </div>
  )
}
