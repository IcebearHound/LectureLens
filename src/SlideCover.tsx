import { useEffect, useMemo, useState } from 'react'
import { EyeOff } from 'lucide-react'
import { imgUrl, useRoom, type Book, type Study } from './model'
import { outlineMarkKey } from './OutlineMarks'
import { sectionIdentity } from './outlineTitles'
import { PageImage } from './lens/Media'
import { tab } from './preferences'

const label = /(?:^|[\s（(【\[·:：])(?:本节|本章|本页|本次|课堂)?不讲(?:内容)?(?=$|[\s）)】\]·:：])/
const pageId = (deck: string, n: number) => deck + ':' + n

function omittedPages(book: Book, state: Study) {
  const result = new Map<string, string>()
  for (const deck of book.decks) {
    if (deck.kind !== 'lecture') continue
    const { id, guides } = deck
    const chapter = label.test(deck.title) || state[outlineMarkKey('chapter', id)] === 'omit'
    for (const p of deck.pages) {
      if (
        chapter ||
        label.test(p.section) ||
        label.test(p.title) ||
        /^(?:本页|本节)?不讲(?:内容)?$/m.test(p.text) ||
        state[outlineMarkKey('slide', id, p.n)] === 'omit'
      )
        result.set(pageId(id, p.n), '第 ' + p.n + ' 页')
    }

    // A single section can span several guides, with divider slides in between.
    // Respect the actual endpoints, not the nearest guide or the next chapter.
    for (let i = 0; i < guides.length; i++) {
      const { section, start, end, title } = guides[i]
      const whole =
        section &&
        (label.test(section) || state[outlineMarkKey('section', id, sectionIdentity(id, section))] === 'omit')
      if (!whole && !label.test(title)) continue
      let last = end
      if (whole) {
        while (guides[i + 1]?.section === section) last = Math.max(last, guides[++i].end)
      }
      const name = (whole ? section : title)
        .replace(/[（(【\[]\s*(?:本节|本章|本页|本次|课堂)?不讲(?:内容)?\s*[）)】\]]/, '')
        .trim()
      const range = start === last ? start : start + '–' + last
      const detail = (name ? name + ' · ' : '') + '第 ' + range + ' 页'
      for (let n = Math.max(1, start); n <= Math.min(last, deck.count); n++) result.set(pageId(id, n), detail)
    }
  }
  return result
}

export function useSlideCover() {
  const { book, deck, page, state, place, rendered, notice } = useRoom()
  const pages = useMemo(() => omittedPages(book, state), [book, state])
  // StudyView is keyed by course. Confirmation belongs to this tab, never to
  // the course package, a cloud record or the author's original markings.
  const key = 'll:revealed:' + book.id
  const [shown, setShown] = useState(() => new Set(tab.get(key)?.split('\n') || []))
  useEffect(() => {
    const current = [...shown].filter((id) => pages.has(id))
    if (current.length !== shown.size) setShown(new Set(current))
    tab.set(key, current.length ? current.join('\n') : null)
  }, [key, shown, pages])
  const current = pageId(deck.id, page.n)
  const detail = rendered && !place.summary && pages.get(current)
  const hidden = (n: number) => {
    const id = pageId(deck.id, n)
    return pages.has(id) && !shown.has(id)
  }
  const reveal = (all: boolean) => {
    setShown(all ? new Set(pages.keys()) : new Set(shown).add(current))
    if (all) notice('本课程的 ' + pages.size + ' 页不讲内容已全部显示')
  }
  const cover = detail && hidden(page.n) && (
    <div className="original slide-cover" style={{ '--ratio': page.ratio } as React.CSSProperties}>
      <PageImage key={current} src={imgUrl(deck.id, page.n)} alt="" draggable={false} />
      <section aria-label="不讲内容">
        <EyeOff size={30} aria-hidden="true" />
        <h2>不讲内容</h2>
        <p>{detail}</p>
        <div>
          <button type="button" className="primary-btn" onClick={() => reveal(false)}>
            确认查看
          </button>
          <button
            type="button"
            className="outline-btn"
            title={'查看本课程全部 ' + pages.size + ' 页不讲内容'}
            onClick={() => reveal(true)}
          >
            全部确认查看
          </button>
        </div>
      </section>
    </div>
  )
  const restore = detail && shown.has(current) && (
    <div className="slide-revealed">
      <EyeOff size={15} />
      不讲内容
      <button type="button" className="link-quiet" onClick={() => setShown(new Set())}>
        {shown.size > 1 ? '恢复全部遮罩' : '恢复遮罩'}
      </button>
    </div>
  )
  return { cover, hidden, restore }
}
