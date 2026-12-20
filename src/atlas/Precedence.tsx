import { useState } from 'react'
import { ArrowUpRight, Calculator, RotateCcw } from 'lucide-react'
import { Modal } from '../common'
import { useRoom, type Deck, type Precedence } from '../model'
import { pathTo } from './model'

// Resolve symbols by name. In the lecture, the function columns are in
// a different order from those of the relation matrix shown above them.
function preset(deck: Deck, rule: Precedence, idx: number, columns: string[]) {
  const pick = rule.functions[idx]
  if (!pick) return rule.sample ?? ['f', 'g'].map((k) => [k, ...columns.map(() => '0')])
  const fg = deck.pages[pick.n - 1].tables![pick.table - 1]
  return ['f', 'g'].map((side) => {
    const row = fg.slice(1).find((c) => c[0] === side)!
    return [side, ...columns.map((s) => row[fg[0].indexOf(s, 1)])]
  })
}
function compare(f: string, g: string) {
  if (!/^\d{1,15}$/.test(f) || !/^\d{1,15}$/.test(g)) return '?'
  return Number(f) === Number(g) ? '≐' : Number(f) < Number(g) ? '⋖' : '⋗'
}

type Props = { rule: Precedence; deck: Deck; n: number }
function Lab({ rule, deck, n, close }: { close: () => void } & Props) {
  const { navigate } = useRoom()
  const table = deck.pages[rule.source - 1].tables![rule.relation - 1]
  const symbols = table[0].slice(1)
  const rowNames = table.slice(1).map((row) => row[0])
  const own = rule.functions.findIndex((x) => x.n === n)
  const [active, choose] = useState(own < 0 && rule.functions.length ? 0 : own)
  const [data, edit] = useState(() => preset(deck, rule, active, symbols))
  const [selected, point] = useState<[number, number] | null>(null)
  const [changed, mark] = useState(false)
  const use = (index: number) => {
    choose(index)
    edit(preset(deck, rule, index, symbols))
    mark(false)
    point(null)
  }
  const [f, g] = data
  const pos = new Map(symbols.map((s, i) => [s, i + 1]))
  const mismatches: [number, number][] = []
  const read = (i: number, j: number) => compare(f[pos.get(table[i][0])!], g[j])
  let first: [number, number] | undefined
  table.slice(1).forEach((row, i) =>
    row.slice(1).forEach((v, j) => {
      if (!v) return
      first ??= [i + 1, j + 1]
      if (v !== read(i + 1, j + 1)) mismatches.push([i + 1, j + 1])
    }),
  )
  const [y, x] = selected ?? mismatches[0] ?? first!
  const left = rowNames[y - 1],
    right = symbols[x - 1]
  const real = read(y, x),
    want = table[y][x]
  const ok = rule.defined - mismatches.length
  const invalid = data.some((row) => row.slice(1).some((v) => !/^\d{1,15}$/.test(v)))
  const example = rule.sample ? '构造一组' : '从零开始'
  return (
    <Modal
      title="优先函数验算"
      subtitle={'按 P' + rule.source + ' 的关系表逐格比较 · 行查 f，列查 g'}
      close={close}
      className="grid-dialog precedence-dialog"
    >
      <div className="modal-content">
        <div className="fg-sources">
          {rule.functions.map((v, i) => (
            <button key={v.n + ':' + v.table} aria-pressed={active === i} onClick={() => use(i)}>
              P{v.n}
              {rule.functions.filter((other) => other.n === v.n).length > 1 ? ' 表 ' + v.table : ''} 原值
            </button>
          ))}
          <button aria-pressed={active === -1} onClick={() => use(-1)}>
            {example}
          </button>
          <button className="link-quiet" disabled={!changed} onClick={() => use(active)}>
            <RotateCcw size={14} />
            还原
          </button>
        </div>
        <div className="grid-scroll">
          <table className="native-grid fg-values" aria-label="栈内与输入的优先函数">
            <thead>
              <tr>
                <th>函数</th>
                {symbols.map((s) => (
                  <th key={s}>{s}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((values, k) => (
                <tr key={k}>
                  <th scope="row">{values[0]}</th>
                  {values.slice(1).map((v, j) => (
                    <td key={j}>
                      <input
                        value={v}
                        aria-label={values[0] + '(' + symbols[j] + ')'}
                        inputMode="numeric"
                        aria-invalid={!/^\d{1,15}$/.test(v)}
                        data-lit={(k === 0 ? symbols[j] === left : j + 1 === x) || undefined}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const latest = data.map((r) => r.slice())
                          latest[k][j + 1] = e.target.value
                          mark(true)
                          point(null)
                          edit(latest)
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="fg-status spread">
          <strong role="status" data-bad={!!mismatches.length || undefined}>
            {invalid ? '请填入不超过 15 位的非负整数' : ok + ' / ' + rule.defined + ' 格符合'}
          </strong>
          {mismatches.length > 0 && !invalid ? (
            <button
              className="link-btn"
              onClick={() => {
                const now = mismatches.findIndex(([i, j]) => i === y && j === x)
                point(mismatches[(now + 1) % mismatches.length])
              }}
            >
              {mismatches.length === 1 ? '定位差异' : '下一处差异'}
            </button>
          ) : (
            <small>空白格不参与比较</small>
          )}
        </div>
        <div className="fg-rule" aria-live="polite">
          <code>
            f({left}) = {f[pos.get(left)!] || '?'}　g({right}) = {g[x] || '?'}
          </code>
          <span>
            原表{' '}
            <b>
              {left} {want} {right}
            </b>
            ，当前{' '}
            <b>
              {left} {real} {right}
            </b>
          </span>
        </div>
        <div className="grid-scroll">
          <table className="native-grid fg-check" aria-label="逐格核对优先关系">
            <thead>
              <tr>
                <th>f / g</th>
                {symbols.map((s) => (
                  <th key={s} data-lit={s === right || undefined}>
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.slice(1).map((row, i) => (
                <tr key={i}>
                  <th scope="row" data-lit={row[0] === left || undefined}>
                    {row[0]}
                  </th>
                  {row.slice(1).map((value, j) => {
                    const equal = value === read(i + 1, j + 1)
                    return value ? (
                      <td key={j}>
                        <button
                          aria-label={row[0] + ' ' + value + ' ' + symbols[j] + (equal ? '，符合' : '，不符')}
                          aria-pressed={i + 1 === y && j + 1 === x}
                          data-bad={!equal || undefined}
                          onClick={() => point([i + 1, j + 1])}
                        >
                          {value}
                        </button>
                      </td>
                    ) : (
                      <td key={j} className="unfilled" aria-label="无优先关系" />
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="fg-guide">
          {!rule.sample
            ? '这组约束无解。把相等的结点合并后，严格不等式形成了环，再调数值也不能全部满足。'
            : active === -1
              ? '构造方法：合并相等的结点，从较小值向较大值连边。无入边结点从 0 开始，取最长路径长度作为一组可行值。'
              : '点关系格可看两项数值。试着修改上方的 f 或 g，把不符的格子调到一致。只改本次试算，原稿不变。'}
        </p>
        <div className="fg-jumps">
          {[...new Set([rule.source, ...rule.functions.map((o) => o.n)])]
            .filter((i) => i !== n)
            .map((i) => (
              <button
                className="link-btn"
                key={i}
                onClick={() => {
                  close()
                  navigate('map', pathTo(deck.id, i))
                }}
              >
                查看 P{i} 原稿
                <ArrowUpRight size={14} />
              </button>
            ))}
        </div>
      </div>
    </Modal>
  )
}

export function Verify({
  rule,
  did,
  n,
  compact = false,
}: {
  rule: Precedence
  did: string
  n: number
  compact?: boolean
}) {
  const { book } = useRoom()
  const [open, show] = useState(false)
  const deck = book.decks.find((d) => d.id === did)!
  const own = rule.functions.find((x) => x.n === n)
  const label = own
    ? rule.defined - own.failures.length + ' / ' + rule.defined + ' 格符合'
    : rule.sample
      ? rule.defined + ' 个约束'
      : '无可行解'
  return (
    <>
      <button className={compact ? 'link-btn' : 'outline-btn'} onClick={() => show(true)}>
        {compact ? (
          '逐格验算'
        ) : (
          <>
            <Calculator size={16} />
            验算优先函数<span data-bad={!!own?.failures.length || undefined}>{label}</span>
          </>
        )}
      </button>
      {open && <Lab rule={rule} deck={deck} n={n} close={() => show(false)} />}
    </>
  )
}
