import { Fragment, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  FileArchive,
  FolderPlus,
  MousePointerClick,
  RotateCcw,
} from 'lucide-react'
import { Modal } from '../common'
import { preferences } from '../preferences'
import { solveRegex, traceDfa } from '../practice/regex'
import './tour.css'

const seen = 'll:intro:1'
export function firstVisit(existing = '') {
  const query = new URLSearchParams(location.search)
  if (query.has('tour')) return true
  if (location.hash || existing || preferences.get(seen)) return false
  return !['backend', 'draft', 'lens', 'setup', 'new'].some((k) => query.has(k))
}

function Trace({ word }: { word: string }) {
  const dfa = useMemo(() => solveRegex('ab*').minimal, [])
  const { path, accept, bad } = traceDfa(dfa, word)
  const chars = Array.from(word)
  return (
    <div className="tour-trace" aria-live="polite">
      <div className="tour-path" aria-label="状态轨迹">
        {path.map((q, i) => (
          <Fragment key={i}>
            {i > 0 && (
              <span>
                <code>{chars[i - 1]}</code>
                <ArrowRight size={19} />
              </span>
            )}
            <b className={dfa.final.has(q) ? 'target' : ''}>
              q<sub>{q}</sub>
            </b>
          </Fragment>
        ))}
      </div>
      <p className={accept ? 'ok' : ''}>
        {bad
          ? '读到「' + bad + '」就停了。这里的字母表只有 a 和 b。'
          : accept
            ? '匹配。读完后落在双圈里，这就是接受状态。'
            : !word
              ? '不匹配。还没有读到开头的 a。'
              : word[0] !== 'a'
                ? '不匹配。第一个字符就不是 a。'
                : '不匹配。第一个 a 之后只能读 b，又读到 a 就走不通了。'}
      </p>
    </div>
  )
}

const captions = [
  ['查术语', '看完解释，想知道它出自哪一页？在课程里点出处，就能回到原稿。章节总结里的重点也可以点。'],
  ['改例子', '把 abb 改成 a 或 aba，看看最后停在哪个圈。推演练习会按你的输入重新计算。'],
  ['做自测', '选一个答案，看看理由。回到课程后，错题能在复习时重做，没弄懂的地方也可以记下来，再问 AI。'],
]
export function Tour({ close, create }: { close: () => void; create: () => void }) {
  const [page, step] = useState(0)
  const [expanded, expand] = useState(false)
  const [word, type] = useState('abb')
  const [answer, respond] = useState<string>()
  const done = page >= captions.length
  const mark = () => {
    preferences.set(seen, '1')
    const url = new URL(location.href)
    if (url.searchParams.has('tour')) {
      url.searchParams.delete('tour')
      history.replaceState(null, '', url)
    }
  }
  const start = () => {
    mark()
    step(captions.length)
  }
  const leave = () => {
    mark()
    close()
  }
  const accepted = answer !== undefined && traceDfa(solveRegex('ab*').minimal, answer).accept
  if (done)
    return (
      <Modal title="开始使用" className="tour start" close={leave}>
        <div className="tour-choices">
          <button
            aria-label="新建课程"
            onClick={() => {
              mark()
              create()
            }}
          >
            <i>
              <FolderPlus />
            </i>
            <span>
              <strong>新建课程</strong>导入文件夹、课件、作业、实验或教材。连接本机服务后，可用 AI
              制作精讲、翻译和答疑。
            </span>
            <ChevronRight size={19} />
          </button>
          <a href="?lens" aria-label="导入 .lens 课程包" onClick={mark}>
            <i>
              <FileArchive />
            </i>
            <span>
              <strong>导入 .lens 课程包</strong>
              打开已经做好的课程，原稿、精讲和术语一起读。无需安装，也不用上传。
            </span>
            <ChevronRight size={19} />
          </a>
        </div>
        <footer>
          <button className="link-quiet" onClick={() => step(0)}>
            <RotateCcw size={15} />
            再看示例
          </button>
          <button className="link-btn" onClick={leave}>
            <BookOpen size={16} />
            先随便看看
          </button>
        </footer>
      </Modal>
    )
  return (
    <Modal
      title="使用导览"
      className="tour"
      close={start}
      actions={
        <button className="link-quiet" onClick={start}>
          跳过导览
        </button>
      }
    >
      <div className="tour-meter" aria-label={'第 ' + (page + 1) + ' 步，共 3 步'}>
        {captions.map(([name], i) => (
          <button key={name} onClick={() => step(i)} aria-current={page === i ? 'step' : undefined}>
            <i>{page > i ? <Check size={14} /> : i + 1}</i>
            {name}
          </button>
        ))}
      </div>
      <div className="tour-showcase">
        <div className="tour-paper">
          <small>编译原理 · 词法分析</small>
          <h3>
            {page === 2 ? (
              '换你来判断'
            ) : (
              <>
                读完 <code>a</code>，后面一定要跟 <code>b</code> 吗？
              </>
            )}
          </h3>
          {page === 0 && (
            <>
              <p>
                我们用{' '}
                <button
                  className="tour-term"
                  data-focus
                  aria-expanded={expanded}
                  onClick={() => expand(!expanded)}
                >
                  正则表达式
                </button>{' '}
                <code>ab*</code> 来判断。
              </p>
              {expanded ? (
                <div className="tour-definition" role="status">
                  <strong>正则表达式</strong>
                  <p>
                    用一条规则描述哪些字符串符合要求。这里的 <code>*</code> 只管前面的 <code>b</code>
                    ，表示它可以重复零次或多次。
                  </p>
                  <p>
                    既然可以是零次，那么只写一个 <code>a</code> 就够了。
                  </p>
                </div>
              ) : (
                <div className="tour-prompt">
                  <MousePointerClick size={20} />
                  点一下带下划线的词，看看星号是什么意思。
                </div>
              )}
            </>
          )}
          {page === 1 && (
            <>
              <label className="tour-input">
                用 <code>ab*</code> 匹配
                <input
                  value={word}
                  spellCheck={false}
                  onChange={(e) => type(e.target.value)}
                  aria-label="试试不同的字符串"
                />
              </label>
              <Trace word={word} />
            </>
          )}
          {page === 2 && (
            <>
              <p>
                下面哪个字符串能完整匹配 <code>ab*</code>？
              </p>
              <div className="tour-answers">
                {['aba', 'a', 'ba'].map((x) => (
                  <button key={x} aria-pressed={x === answer} onClick={() => respond(x)}>
                    {x}
                  </button>
                ))}
              </div>
              {answer && (
                <div role="status" className="tour-feedback">
                  <strong>{accepted ? '答对了。' : '再试一次。'}</strong>
                  {accepted
                    ? 'b 可以出现零次，所以只写 a 也匹配。'
                    : answer[0] !== 'a'
                      ? '开头必须是 a，而 ba 从 b 开始。'
                      : '最后多了一个 a。第一个 a 之后，能重复的只有 b。'}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      <p className="tour-tip">{captions[page][1]}</p>
      <footer>
        <button className="link-quiet" onClick={() => step(page - 1)} disabled={!page}>
          <ArrowLeft size={16} />
          上一步
        </button>
        <button className="primary-btn" onClick={() => (page === 2 ? start() : step(page + 1))}>
          {page === 2 ? '开始使用' : page === 0 ? '动手试试' : '做一道题'}
          <ArrowRight size={16} />
        </button>
      </footer>
    </Modal>
  )
}
