import { useContext } from 'react'
import { ArrowRight, PencilLine } from 'lucide-react'
import { compilerEdition } from '../lens/compiler'
import { RoomContext, useTeaching, type Place } from '../model'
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
