import { isPaper } from './paperIndex'
import { useContext } from 'react'
import { ArrowRight, PencilLine, Pin, ChevronDown } from 'lucide-react'
import { compilerEdition } from '../lens/compiler'
import { RoomContext, useTeaching, type Place } from '../model'
import { originalPdf } from '../../site/OriginalLinks'
import { ExerciseLink } from './ReviewPriority'
import { chapterOne, chapterFocus } from './topics'
import './exam.css'

// Only the verified edition has stable chapter/page anchors. For other subjects
// the review is built exclusively from that course's checked lesson output.
export function useExam() {
  const room = useContext(RoomContext)
  const { place } = useTeaching()
  const code = !room || compilerEdition(room.book) ? place.deck.replace(/^compiler-/, '') : ''
  const lessons = room?.deck.lessons?.filter((unit) => unit.checks?.length) || []
  const compiler = ['01', '02', '03', '04', '07', '08', '11', 'exam'].includes(code)
  return { room, code, lessons, compiler, available: compiler || lessons.length > 0 }
}

export function ExamLink({ go, page }: { go: (p: Place) => void; page?: number }) {
  const { place } = useTeaching()
  const { code, compiler, lessons } = useExam()
  const n = page ? chapterFocus(page) : place.n
  const cue = code === '01' && chapterOne[n - 1]
  const checks = page && lessons.some((a) => a.checks?.some((c) => a.steps[c.step - 1].page === page))
  if (!cue && !(checks || (page && compiler && code !== '01'))) return null
  return (
    <button
      className="exam-link"
      onClick={() => go({ ...place, ppt: undefined, note: undefined, summary: 'exam' })}
    >
      <PencilLine size={17} />
      <span>{cue ? cue.cue : checks ? '查看这页的自查题、答案和易错点' : '对照本章题型和解题步骤'}</span>
      <strong>
        练一练 <ArrowRight size={15} />
      </strong>
    </button>
  )
}

export function ExamNotice({ place }: { place: Place }) {
  const { compiler, room, code } = useExam()
  if (!compiler || isPaper(place.summary) || (code !== 'exam' && place.summary !== 'exam')) return null
  return (
    <details className="exam-notice" open>
      <summary>
        <Pin size={16} />
        老师重要声明
        <span>期末复习 · 置顶</span>
        <ChevronDown size={16} />
      </summary>
      <ol>
        <li>
          大题基本按老师给的
          {room ? (
            <button type="button" onClick={() => room.go({ deck: 'compiler-exam', mode: 'page', n: 1 })}>
              《题型说明》
            </button>
          ) : (
            <a href={originalPdf('exam')} target="_blank" rel="noopener">
              《题型说明》
            </a>
          )}
          出。
        </li>
        <li>
          除<b>编译过程、词法分析过程和语法分析过程</b>外，不出文字题。其余都是有固定答案的计算大题。
        </li>
        <li>考题会比作业简单。有些作业题步骤太长，考试时间内很难写完。</li>
        {(code === '07' || code === '08' || code === 'exam') && (
          <li>
            <b>第 7、8 章先练两道作业，考试题型相近：</b>
            <ExerciseLink code="07" inline />
            （符号表与四元式回填）和
            <ExerciseLink code="08" inline />
            （DAG 优化与双寄存器目标代码）。
          </li>
        )}
        <li>
          <b>不用背诵，不考性质。</b>复习重点是按步骤算出答案。
        </li>
      </ol>
    </details>
  )
}
