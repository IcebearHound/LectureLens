import { Inline } from '../Prose'
import { Fragment, useState } from 'react'
import {
  ArrowRight,
  BookOpenCheck,
  Check,
  ChevronDown,
  ExternalLink,
  Map as MapIcon,
  MessageCircleQuestion,
  RotateCcw,
  ScanLine,
} from 'lucide-react'
import { Marked } from '../common'
import { reviewTime, useRoom, type Review } from '../model'
import {
  type AtlasDeck,
  type Note,
  type AtlasPage,
  useAtlas,
  useAddRecall,
  supplementId,
  personalNote,
  evidence,
  pathTo,
  span,
  isCaution,
} from './model'

type OnTerm = (name: string) => void

export function Recall({ d, card, choose }: { d: AtlasDeck; card: Note; choose?: OnTerm }) {
  const { state } = useRoom()
  const mark = useAddRecall()
  const [revealed, show] = useState(false)
  const [done, finish] = useState(false)
  const rating = state['due:' + supplementId(d.id, card)] as Review | undefined
  return (
    <div className="recall">
      <h4>
        <MessageCircleQuestion size={17} />
        想一想
      </h4>
      <p>
        <Inline text={card.question} />
      </p>
      {revealed ? (
        <div className="recall-answer">
          <p>
            <Marked text={card.answer} choose={choose} />
          </p>
          {done && rating ? (
            <div className="recall-done" role="status">
              <Check size={15} />
              下次复习：{reviewTime(rating)}
              <button
                className="link-quiet"
                onClick={() => {
                  finish(false)
                  show(false)
                }}
              >
                <RotateCcw size={14} />
                再想一次
              </button>
            </div>
          ) : (
            <div className="recall-rate">
              {(['没记住', '有点模糊', '掌握了'] as const).map((text, i) => (
                <button
                  key={text}
                  title="评价并安排下次复习"
                  onClick={() => {
                    mark(d, card, i as 0 | 1 | 2)
                    finish(true)
                  }}
                >
                  {text}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <button className="link-btn" onClick={() => show(true)}>
          查看答案 <ChevronDown size={15} />
        </button>
      )}
    </div>
  )
}

export function Supplement({ d, card, choose }: { d: AtlasDeck; card: Note; choose?: OnTerm }) {
  return (
    <div className="atlas-supplement">
      {!card.personal && (
        <>
          <span className="atlas-kicker">
            <BookOpenCheck size={16} />
            {card.standalone ? '独立例题' : '原稿补讲'} · {span(card)}
          </span>
          <h3>
            <Inline text={card.title} />
          </h3>
          <p>
            <Marked text={card.body} choose={choose} />
          </p>
        </>
      )}
      <Recall d={d} card={card} choose={choose} />
    </div>
  )
}

// Break dense slide code between statements and arguments before splitting an identifier.
function wrapCode(text: string) {
  return text.split(/(?<=[;,])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ))
}

function ContrastRows({ p, deck }: { p: AtlasPage; deck: string }) {
  const { navigate } = useRoom()
  const groups = new Map<string, NonNullable<AtlasPage['contrasts']>>()
  for (const ref of p.contrasts || []) {
    const key = pathTo(deck, ref.n) + (ref.step ? '/' + ref.step : '')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(ref)
  }
  return (
    <section className="claim-compare" aria-label="跨页原文对照">
      <b>对照原文 · 注意{p.variant || '限定词'}</b>
      {Array.from(groups, ([path, refs]) => {
        const { n, step } = refs[0]
        const detail = (
          <>
            <span>
              {n === p.n ? '本页' : '第 ' + n + ' 页'}
              {step && <small>第 {step} 步</small>}
            </span>
            <div className="claim-lines">
              {refs.map(({ quote, focus }) => {
                if (focus === undefined) return <div key={quote}>{quote}</div>
                const i = focus ? quote.indexOf(focus) : -1
                return (
                  <code key={quote}>
                    {i < 0 || !focus ? (
                      wrapCode(quote)
                    ) : (
                      <>
                        {wrapCode(quote.slice(0, i))}
                        <mark>{focus}</mark>
                        {wrapCode(quote.slice(i + focus.length))}
                      </>
                    )}
                  </code>
                )
              })}
            </div>
          </>
        )
        return n === p.n && !step ? (
          <div key={path}>{detail}</div>
        ) : (
          <button key={path} onClick={() => navigate('map', path)}>
            {detail}
            <ArrowRight size={15} />
          </button>
        )
      })}
    </section>
  )
}

export function PageInsight({ p, deck, choose }: { p: AtlasPage; deck: string; choose?: OnTerm }) {
  const note = evidence(p)
  return (
    <>
      {(isCaution(p) || (!p.edit?.note && p.note)) && (
        <p className={'atlas-insight' + (isCaution(p) ? ' caution' : '')}>
          <Marked text={p.note} choose={choose} />
        </p>
      )}
      {p.edit?.note && (
        <p className="atlas-insight personal">
          <b>我的校正</b> <Marked text={note} choose={choose} />
        </p>
      )}
      {!!p.references?.length && (
        <div className="source-evidence" aria-label="核读参考">
          {p.references
            .filter(({ url }) => /^https?:\/\//i.test(url))
            .map(({ title, url }) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noreferrer noopener"
                title="在新标签页打开外部参考资料"
              >
                {title} <ExternalLink size={13} />
              </a>
            ))}
        </div>
      )}
      {!!p.contrasts?.length && <ContrastRows p={p} deck={deck} />}
      {p.versionScope && (
        <section className="claim-compare" aria-label="版本差异">
          <b>
            适用哪个版本？{p.versionScope.before} 与 {p.versionScope.after}
          </b>
          <div>
            <span>原文</span>
            {p.versionScope.quote}
          </div>
        </section>
      )}
    </>
  )
}

export function StudyAtlas() {
  const { deck, page, guided, gid, navigate } = useRoom()
  const { data } = useAtlas()
  const d = data?.decks.find((item) => item.id === deck.id)
  const p = d?.pages[page.n - 1]
  if (!data || !d || !p) return null
  const authored = guided && !!deck.code
  const cards = authored ? d.cards.filter((c) => c.guide === gid) : p.cards.map((i) => d.cards[i])
  const own = personalNote(p)
  const open = (n: number) => navigate('map', pathTo(d.id, n))
  if (authored) {
    if (!cards.length) return null
    return (
      <details className="study-atlas study-supplements" open>
        <summary>
          <MapIcon size={17} />
          原稿补讲 <span>{cards.length}</span>
          <b>主线之外，还要会什么？</b>
          <ChevronDown size={16} />
        </summary>
        {cards.map((card, i) => (
          <details className="more-insight inline-supplement" key={supplementId(d.id, card)} open={i === 0}>
            <summary>
              <span>{card.standalone ? '独立例题' : span(card)}</span>
              <Inline text={card.title} />
              <ChevronDown size={16} />
            </summary>
            <Supplement d={d} card={card} />
            <button className="link-btn" onClick={() => open(card.start)}>
              对照原稿与分步讲解 <ArrowRight size={15} />
            </button>
          </details>
        ))}
      </details>
    )
  }
  return (
    <section className="study-atlas">
      <div className="study-insight">
        <h3>
          <ScanLine size={18} />
          <Inline text={p.label || data.roles[p.role]} />
        </h3>
        <button className="link-btn" onClick={() => open(p.n)}>
          <MapIcon size={15} />
          知识地图
        </button>
      </div>
      <PageInsight p={p} deck={d.id} />
      {!!p.issues.length && (
        <button className="pending-line" onClick={() => open(p.n)}>
          {p.issues.map((i) => data.issues[i]).join(' · ')} <ArrowRight size={14} />
        </button>
      )}
      {own && <Recall d={d} card={own} />}
      {cards.map((card) => (
        <details key={supplementId(d.id, card)} className="more-insight">
          <summary>
            <BookOpenCheck size={16} />
            补讲 · <Inline text={card.title} /> <ChevronDown size={15} />
          </summary>
          <Supplement d={d} card={card} />
        </details>
      ))}
    </section>
  )
}
