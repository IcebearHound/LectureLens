import { useMemo, useState } from 'react'
import { Check, ChevronDown, Copy, Sigma } from 'lucide-react'
import { OriginalFormula } from '../ReadingLookup'
import { literal, useRoom, type Book, type Page } from '../model'
import { pathTo } from './model'

type Link = { deck: string; n: number; label: string; title: string }

// Compare a full expression or the complete RHS of a single production.
// Matching must work in both directions, including r=… ↔ S⇒⁺… .
function identity(line: string) {
  const full = literal(line)
  const rhs = full.replace(/^[A-Za-zΑ-ω][′₀-₉]*(?:=|→|⇒⁺?)/u, '')
  return rhs.length >= 5 && !/[=→⇒]/u.test(rhs) ? rhs : full
}

function matches(book: Book, did: string, page: Page) {
  const wanted = new Set(page.formulas?.map(identity).filter((s) => s.length >= 5))
  const out = new Map<string, Link[]>()
  if (!wanted.size) return out
  for (const d of book.decks) {
    if (d.kind !== 'lecture') continue
    for (const p of d.pages) {
      if (!p.formulas || (d.id === did && p.n === page.n)) continue
      const used = new Set<string>()
      for (const line of p.formulas) {
        const text = identity(line)
        if (!wanted.has(text) || used.has(text)) continue
        used.add(text)
        const links = out.get(text) || []
        links.push({
          deck: d.id,
          n: p.n,
          title: d.title + ' · ' + p.title,
          label: (d.code && !isNaN(Number(d.code)) ? Number(d.code) + ' 章' : d.title) + ' · P' + p.n,
        })
        out.set(text, links)
      }
    }
  }
  return out
}

function FormulaList({ did, page, atlas }: { did: string; page: Page; atlas: boolean }) {
  const { book, navigate, go, notice } = useRoom()
  const related = useMemo(() => matches(book, did, page), [book, did, page])
  const [filter, search] = useState('')
  const [copied, mark] = useState('')
  const visible = page.formulas!.filter((x) => literal(x).includes(literal(filter)))
  const copy = async (s: string) => {
    try {
      await navigator.clipboard.writeText(s)
      mark(s)
    } catch {
      notice('未能访问剪贴板。可选中公式复制。')
    }
  }
  return (
    <>
      <small>单击公式查看释义。由 PPTX 转写，分步内容可能并列，请对照原图。</small>
      {page.formulas!.length > 8 && (
        <input
          type="search"
          value={filter}
          aria-label="查找本页公式"
          placeholder="查符号或式子，区分大小写"
          onChange={(e) => search(e.target.value)}
        />
      )}
      <div className="expression-list">
        {visible.map((s) => {
          const id = identity(s)
          const links = related.get(id)
          return (
            <div key={s}>
              <div className="expression-line">
                <OriginalFormula source={s} context={[...page.formulas!, page.text].join('\n')} />
                <button
                  className="icon-btn"
                  aria-label={s === copied ? '公式已复制' : '复制公式'}
                  title="复制公式"
                  onClick={() => void copy(s)}
                >
                  {s === copied ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>
              {links && (
                <details className="expression-links">
                  <summary>
                    另有 {links.length} 页含{literal(s) === id ? '此式' : '相同右式'}
                  </summary>
                  <div>
                    {links.map((x) => (
                      <button
                        key={pathTo(x.deck, x.n)}
                        title={x.title}
                        onClick={() =>
                          atlas
                            ? navigate('map', pathTo(x.deck, x.n))
                            : go({ deck: x.deck, mode: 'page', n: x.n })
                        }
                      >
                        {x.label}
                      </button>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )
        })}
        {!visible.length && <small>本页没有匹配的公式。</small>}
      </div>
    </>
  )
}

export function FormulaShelf({ did, page, atlas = false }: { did: string; page: Page; atlas?: boolean }) {
  const [show, expand] = useState(false)
  if (!page.formulas?.length) return null
  return (
    <details className="formula-shelf" onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>
        <Sigma size={16} />
        原稿公式 · {page.formulas.length} 条<ChevronDown size={15} />
      </summary>
      {show && <FormulaList did={did} page={page} atlas={atlas} />}
    </details>
  )
}
