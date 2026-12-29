import { useId, useState } from 'react'
import { ChevronDown, ExternalLink, FileText, Search, Target } from 'lucide-react'
import { ExamAttachment, originalPdf } from '../../site/OriginalLinks'
import { norm, pptPlace, type Place } from '../model'
import { useExam } from './ExamLink'
import { papers, type PaperKey } from './paperIndex'
import { content, type Question } from './paperContent'
import './pastPapers.css'

function StateDiagram() {
  const arrow = useId()
  return (
    <figure className="past-graph">
      <svg
        viewBox="0 0 380 166"
        role="img"
        aria-label="初态 0 经 a 到 1，1 经 b 到终态 3。0 经 b 到 2，2 经 a 到 3。3 有 a 自环和一条回到 0 的 ε 边。"
      >
        <defs>
          <marker
            id={arrow}
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M0 0L8 4L0 8Z" fill="currentColor" />
          </marker>
        </defs>
        <g fill="none" stroke="currentColor" strokeWidth="1.8" markerEnd={'url(#' + arrow + ')'}>
          <path d="M8 83H39" />
          <path d="M77 74L156 34" />
          <path d="M194 34L273 74" />
          <path d="M77 92L156 132" />
          <path d="M194 132L273 92" />
          <path d="M270 83H81" />
          <path d="M305 68C349 5 376 156 305 98" />
        </g>
        <g fill="var(--surface)" stroke="currentColor" strokeWidth="1.8">
          <circle cx="60" cy="83" r="20" />
          <circle cx="175" cy="25" r="20" />
          <circle cx="175" cy="141" r="20" />
          <circle cx="290" cy="83" r="20" />
          <circle cx="290" cy="83" r="15" />
        </g>
        <g textAnchor="middle" fill="currentColor" fontSize="17">
          <text x="60" y="89">
            0
          </text>
          <text x="175" y="31">
            1
          </text>
          <text x="175" y="147">
            2
          </text>
          <text x="290" y="89">
            3
          </text>
          <text x="110" y="44">
            a
          </text>
          <text x="240" y="44">
            b
          </text>
          <text x="110" y="135">
            b
          </text>
          <text x="240" y="135">
            a
          </text>
          <text x="175" y="75">
            ε
          </text>
          <text x="363" y="88">
            a
          </text>
        </g>
      </svg>
      <figcaption>根据回忆版题图重绘</figcaption>
    </figure>
  )
}

function PaperPage({ n }: { n: number }) {
  const { room } = useExam()
  const label = '题型说明 P' + n
  return room ? (
    <button onClick={() => room.go(pptPlace('compiler-exam', n))}>{label}</button>
  ) : (
    <a href={originalPdf('exam') + '#page=' + n} target="_blank" rel="noopener noreferrer">
      {label}
      <ExternalLink size={13} />
    </a>
  )
}

function Problem({
  q,
  number,
  open,
  toggle,
}: {
  q: Question
  number: number
  open: boolean
  toggle: () => void
}) {
  const id = useId()
  return (
    <li className="past-problem">
      <h3>
        <span>{String(number).padStart(2, '0')}</span>
        {q.title}
      </h3>
      <p>{q.prompt}</p>
      {q.borrowed && (
        <p className="past-context">
          <b>对照练习</b>
          {q.borrowed}
        </p>
      )}
      {q.graph && <StateDiagram />}
      {q.code && (
        <pre>
          <code>{q.code}</code>
        </pre>
      )}
      {q.example && (
        <p className="past-context">
          <b>补充例题</b>
          {q.example}
        </p>
      )}
      {q.missing && (
        <p className="past-context">
          <b>条件缺失</b>
          {q.missing}
        </p>
      )}
      <div className="past-actions">
        <button className="link-btn" aria-expanded={open} aria-controls={id} onClick={toggle}>
          {open ? '收起' : '查看'}参考答案
          <ChevronDown size={16} />
        </button>
        {q.page && <PaperPage n={q.page} />}
      </div>
      <div id={id} hidden={!open} className="past-answer">
        {q.answer.map((block, i) =>
          typeof block === 'string' ? (
            <p key={i}>{block}</p>
          ) : 'code' in block ? (
            <pre key={i}>
              <code>{block.code}</code>
            </pre>
          ) : (
            <div className="past-table" key={i}>
              <table>
                <thead>
                  <tr>
                    {block.table[0].map((v, j) => (
                      <th key={j} scope="col">
                        {v}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.table.slice(1).map((row, k) => (
                    <tr key={k}>
                      {row.map((v, j) => (
                        <td key={j}>{v}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        )}
      </div>
    </li>
  )
}

export default function PastPapers({
  selected,
  place,
  go,
}: {
  selected: PaperKey
  place: Place
  go: (p: Place) => void
}) {
  const { compiler } = useExam()
  const [query, search] = useState('')
  const [section, choose] = useState('')
  const [opened, show] = useState<Set<Question>>(new Set())
  if (!compiler) return null
  const paper = papers.find((p) => p.key === selected)!
  const groups = content[selected]
  const match = norm(query)
  const visible = groups
    .filter((g) => !section || section === g.name)
    .map((group) => ({
      ...group,
      items: group.questions
        .map((q, i) => ({ q, number: i + 1 }))
        .filter(({ q }) =>
          norm([q.title, q.prompt, q.code, q.example, q.borrowed].join(' ')).includes(match),
        ),
    }))
    .filter((g) => g.items.length)
  const rows = visible.flatMap((g) => g.items.map((item) => item.q))
  const expanded = rows.length > 0 && rows.every((q) => opened.has(q))
  function setAnswers(questions: Question[], open: boolean) {
    const next = new Set(opened)
    for (const q of questions) {
      if (open) next.add(q)
      else next.delete(q)
    }
    show(next)
  }
  return (
    <article className="exam-sheet past-papers">
      <header>
        <h1>往年原题</h1>
        <div className="past-tools">
          <a href={originalPdf('exam')} target="_blank" rel="noopener noreferrer">
            <FileText size={15} />
            题型说明 · 4 页
          </a>
          <ExamAttachment />
        </div>
      </header>
      <nav className="past-tabs" aria-label="选择回忆版">
        {papers.map((p) => (
          <button
            key={p.key}
            aria-pressed={selected === p.key}
            onClick={() => {
              if (p.key !== selected) go({ ...place, summary: p.key })
            }}
          >
            <span>{p.date}</span>
            <strong>{p.label}</strong>
          </button>
        ))}
      </nav>
      <div className="past-meta">
        <h2>{paper.title}（回忆版）</h2>
        <a href={'https://sharesdu.com/#/article/' + paper.article} target="_blank" rel="noopener noreferrer">
          ShareSDU · {paper.author}
          <ExternalLink size={13} />
        </a>
      </div>
      <p className="past-note">{paper.note} 参考答案由 LectureLens 整理，非官方答案。</p>
      <div className="past-filter">
        <label>
          <Search size={16} />
          <input
            type="search"
            placeholder="搜索本篇题目"
            aria-label="搜索本篇题目"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select value={section} aria-label="按题型筛选" onChange={(e) => choose(e.target.value)}>
          <option value="">全部题型</option>
          {groups.map((group) => (
            <option key={group.name}>{group.name}</option>
          ))}
        </select>
        <button className="link-btn" disabled={!rows.length} onClick={() => setAnswers(rows, !expanded)}>
          {expanded ? '收起' : '展开'}全部答案
        </button>
      </div>
      {visible.map((group) => (
        <section className="past-section" key={group.name}>
          <h2>
            {group.name}
            {group.points && <b>{group.points} 分</b>}
            <small>{group.items.length} 题</small>
          </h2>
          <ol>
            {group.items.map(({ q, number }) => (
              <Problem
                key={q.title}
                q={q}
                number={number}
                open={opened.has(q)}
                toggle={() => setAnswers([q], !opened.has(q))}
              />
            ))}
          </ol>
        </section>
      ))}
      {!rows.length && (
        <div className="past-empty" role="status">
          本篇没有匹配的题目。
          <button
            className="link-btn"
            onClick={() => {
              search('')
              choose('')
            }}
          >
            清除筛选
          </button>
        </div>
      )}
      <footer className="past-tools">
        <button
          className="link-btn"
          onClick={() => go({ deck: 'compiler-exam', mode: 'guide', n: 1, summary: 'exam' })}
        >
          <Target size={16} />
          编译原理综合复习
        </button>
        {selected === 'papers-8086' && (
          <>
            <a
              href="https://bitsavers.trailing-edge.com/components/intel/8086/9800722-03_The_8086_Family_Users_Manual_Oct79.pdf"
              target="_blank"
              rel="noopener noreferrer"
            >
              Intel 8086 手册
              <ExternalLink size={13} />
            </a>
            <a
              href="https://fd.lod.bz/rbil/interrup/dos_kernel/210a.html"
              target="_blank"
              rel="noopener noreferrer"
            >
              DOS 0AH 说明
              <ExternalLink size={13} />
            </a>
          </>
        )}
      </footer>
    </article>
  )
}
