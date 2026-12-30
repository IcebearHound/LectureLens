import { FormulaHits } from '../PdfText'
import { useTermClick } from '../ReadingLookup'
import { useEffect, useState } from 'react'
import { api, useRoom, type Hit, type Page } from '../model'
import { framePath } from './model'
import { translatedHits, type TranslationPage } from '../translatedPage'

type Layer = { hits: Hit[]; revision: number }

export function SlideHits({
  did,
  page,
  translation,
  step = 0,
  current,
  choose,
}: {
  did: string
  page: Page
  translation?: TranslationPage
  step?: number
  current?: string
  choose: (word: string) => void
}) {
  const { course, marked, terms } = useRoom()
  const lookup = useTermClick(choose)
  const url = step ? framePath(course.id, did, page.n, step) + '.json' : ''
  const [layer, set] = useState<Layer & { path: string }>()
  useEffect(() => {
    if (!url || !marked) return
    let active = true
    // A slider may skip dozens of states: only index the one we stop at.
    const timer = window.setTimeout(() => {
      api<Layer>(url)
        .then((value) => {
          if (active) set({ ...value, path: url })
        })
        .catch(() => {
          if (active) set(undefined)
        })
    }, 100)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [url, marked, course.revision])
  if (!marked) return null
  const hits = !step ? page.hits : layer?.path === url && layer.revision === course.revision ? layer.hits : []
  return (
    <>
      {!step && <FormulaHits did={did} page={page} />}
      {(translation ? translatedHits(hits, translation) : hits).map(([name, x, y, w, h, light], i) => (
        <button
          key={i}
          className={'hit' + (name === current ? ' current' : '') + (light ? ' inverse' : '')}
          style={{
            left: x / 100 + '%',
            top: y / 100 + '%',
            width: w / 100 + '%',
            height: h / 100 + '%',
          }}
          onClick={(e) => lookup(name, e.currentTarget)}
          data-source-text={name}
          title={(terms.get(name)?.translation?.name || name) + ' · 单击查看解释'}
          aria-label={'解释：' + (terms.get(name)?.translation?.name || name)}
        />
      ))}
    </>
  )
}
