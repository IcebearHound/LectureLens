import { Inline } from '../Prose'
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Eye, RotateCcw, Table2 } from 'lucide-react'
import { Modal } from '../common'
import { Verify } from './Precedence'
import { useAtlas } from './model'
import type { Page } from '../model'

type Grid = string[][]
type Recall = {
  pending: number[]
  revealed: boolean
  pick: (id: number) => void
}

// Use physical positions, not labels: merged/duplicate row headers can occur
// in the original. Empty strings are unfilled cells, not the symbol ∅.
function positions(grid: Grid) {
  return grid.flatMap((row, i) => row.flatMap((s, j) => (i && j && s ? [i * row.length + j] : [])))
}
function prompt(grid: Grid, i: number, j: number) {
  const row = grid[i][0]
  const repeated = grid.slice(1).some((r, k) => k + 1 !== i && r[0] === row)
  return '行 ' + row + (repeated ? '（第 ' + i + ' 行）' : '') + ' · 列 ' + grid[0][j]
}

function NativeTable({ grid, recall }: { grid: Grid; recall?: Recall }) {
  const cursor = useRef<HTMLButtonElement>(null)
  const active = recall?.pending[0]
  const pending = new Set(recall?.pending)
  const width = grid[0].length
  const row = active ? Math.floor(active / width) : -1
  const col = active ? active % width : -1
  useEffect(() => {
    const button = cursor.current
    if (!button) return
    const frame = button.closest('.grid-scroll')!
    const rect = frame.getBoundingClientRect()
    const cell = button.getBoundingClientRect()
    const header = frame.querySelector('th')!.getBoundingClientRect()
    if (cell.right > rect.right || cell.left < rect.left + header.width)
      frame.scrollLeft += cell.left - rect.left - (rect.width + header.width - cell.width) / 2
    if (cell.bottom > rect.bottom || cell.top < rect.top + header.height)
      frame.scrollTop += cell.top - rect.top - (rect.height + header.height - cell.height) / 2
  }, [active])
  return (
    <div className="grid-scroll" tabIndex={0} role="region" aria-label="原稿表格">
      <table className="native-grid">
        <thead>
          <tr>
            {grid[0].map((value, j) => (
              <th key={j} scope="col" data-lit={col === j || undefined}>
                <Inline text={value} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.slice(1).map((values, k) => {
            const i = k + 1
            return (
              <tr key={i}>
                <th scope="row" data-lit={row === i || undefined}>
                  <Inline text={values[0]} />
                </th>
                {values.slice(1).map((value, index) => {
                  const j = index + 1
                  const id = width * i + j
                  const on = id === active
                  if (!value) return <td key={j} className="unfilled" aria-label="原表空白" />
                  if (!recall || !pending.has(id))
                    return (
                      <td key={j} className={recall ? 'known' : undefined}>
                        <Inline text={value} />
                      </td>
                    )
                  const show = on && recall.revealed
                  return (
                    <td key={j} className="test-cell" data-guide={i === row || j === col || undefined}>
                      <button
                        aria-label={prompt(grid, i, j) + (show ? '，原值 ' + value : '，待回忆')}
                        aria-pressed={on}
                        ref={on ? cursor : null}
                        onClick={() => recall.pick(id)}
                      >
                        <span style={{ visibility: show ? 'visible' : 'hidden' }}>
                          <Inline text={value} />
                        </span>
                        {!show && <b aria-hidden="true">{on ? '?' : '·'}</b>}
                      </button>
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function RecallDialog({ grid, label, close }: { grid: Grid; label: string; close: () => void }) {
  const [all] = useState(() => positions(grid))
  const [pending, queue] = useState(all)
  const [revealed, reveal] = useState(false)
  const current = pending[0]
  const action = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    action.current?.focus({ preventScroll: true })
  }, [current, revealed])
  const row = Math.floor(current / grid[0].length)
  const col = current % grid[0].length
  const pick = (id: number) => {
    if (id === current) reveal(!revealed)
    else {
      reveal(false)
      queue([id, ...pending.filter((v) => v !== id)])
    }
  }
  const rate = (known: boolean) => {
    queue(known ? pending.slice(1) : [...pending.slice(1), current])
    reveal(false)
  }
  return (
    <Modal title="原表自测" subtitle={label} close={close} className="grid-dialog">
      <div className="modal-content">
        <div className="grid-progress">
          <span>
            已记住 {all.length - pending.length} / {all.length}
          </span>
          <progress value={all.length - pending.length} max={all.length} />
          <button
            className="link-quiet"
            onClick={() => {
              queue(all)
              reveal(false)
            }}
          >
            <RotateCcw size={15} />
            重练
          </button>
        </div>
        <NativeTable grid={grid} recall={{ pending, revealed, pick }} />
        <div className="grid-recall" aria-live="polite">
          {current ? (
            <>
              <div>
                <strong>{prompt(grid, row, col)}</strong>
                {revealed ? <code>{grid[row][col]}</code> : <small>先回忆原值，也可以点选其他格子。</small>}
              </div>
              {revealed ? (
                <div className="row">
                  <button className="outline-btn" ref={action} onClick={() => rate(false)}>
                    再练一次
                  </button>
                  <button className="primary-btn" onClick={() => rate(true)}>
                    <Check size={16} />
                    记住了
                  </button>
                </div>
              ) : (
                <button className="primary-btn" ref={action} data-focus onClick={() => reveal(true)}>
                  <Eye size={16} />
                  查看原值
                </button>
              )}
            </>
          ) : (
            <>
              <strong>已完成这张表的 {all.length} 格练习</strong>
              <button className="primary-btn" ref={action} onClick={close}>
                返回原页
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

function tableName(page: Page, i: number) {
  return [(page.tables?.length || 0) > 1 ? '表 ' + (i + 1) : '', page.tablePlaces?.[i]]
    .filter(Boolean)
    .join(' · ')
}

function Drill({ page, i, compact = false }: { page: Page; i: number; compact?: boolean }) {
  const [active, open] = useState(false)
  const grid = page.tables![i]
  const label = [tableName(page, i), positions(grid).length + ' 格'].filter(Boolean).join(' · ')
  return (
    <>
      <button className={compact ? 'link-btn' : 'outline-btn'} onClick={() => open(true)}>
        {compact ? (
          '遮住自测'
        ) : (
          <>
            <Table2 size={16} />
            原表自测<span>{label}</span>
          </>
        )}
      </button>
      {active && <RecallDialog label={'P' + page.n + ' · ' + label} grid={grid} close={() => open(false)} />}
    </>
  )
}

function disputed(page: Page, index: number) {
  return page.precedence?.find((rule) =>
    rule.functions.some((c) => c.n === page.n && c.table === index + 1 && c.failures.length),
  )
}

export function TablePractice({ page, did }: { page: Page; did: string }) {
  const row = useAtlas().data?.decks.find((d) => d.id === did)?.pages[page.n - 1]
  if (!page.tables?.length) return null
  return (
    <div className="table-launch">
      {page.precedence?.map((rule, i) => (
        <Verify key={'rules' + i} did={did} n={page.n} rule={rule} />
      ))}
      {row &&
        page.tables.map((_, i) =>
          row.avoidTables?.includes(i + 1) || disputed(page, i) ? null : <Drill key={i} page={page} i={i} />,
        )}
    </div>
  )
}

export function TableShelf({ page, did }: { page: Page; did: string }) {
  const row = useAtlas().data?.decks.find((d) => d.id === did)?.pages[page.n - 1]
  const tables = page.tables
  if (!tables?.length) return null
  return (
    <details className="formula-shelf table-shelf">
      <summary>
        <Table2 size={16} />
        原稿表格 · {tables.length} 张<ChevronDown size={15} />
      </summary>
      <small>只列有数据的原生表格。斜纹表示原表空白，另加的文字和动画请对照原图。</small>
      {tables.map((grid, i) => {
        const problem = disputed(page, i)
        const avoid = row?.avoidTables?.includes(i + 1)
        return (
          <div key={i}>
            <div className="spread">
              <small>
                {tableName(page, i)} ·{' '}
                {problem || avoid
                  ? '原值有疑点，不作背诵题'
                  : row
                    ? '可练 ' + positions(grid).length + ' 格'
                    : '原表'}
              </small>
              {problem ? (
                <Verify compact rule={problem} did={did} n={page.n} />
              ) : avoid ? (
                <small>见「复算数据流」</small>
              ) : (
                row && <Drill compact page={page} i={i} />
              )}
            </div>
            <NativeTable grid={grid} />
          </div>
        )
      })}
    </details>
  )
}
