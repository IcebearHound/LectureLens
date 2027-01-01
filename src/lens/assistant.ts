import {
  api,
  readingText,
  type Answer,
  type ModelConfig,
  type ReadingRequest,
  type Room,
  type Usage,
} from '../model'
import { needsLink } from '../service'
import { modelLabel } from '../studio/Connection'

type Context = Pick<Room, 'page' | 'guide' | 'deck' | 'guided' | 'article' | 'place'>
type Turn = { role: string; content?: string }

// Build references from the open package only. Never send the archive, its
// study store, quiz answers, raw HTML or a course ID to the library backend.
export async function askLens(
  { page, guide, deck, guided, article, place }: Context,
  terms: Room['terms'],
  question: string,
  usage: Usage,
  model?: ModelConfig,
  history: Turn[] = [],
): Promise<Answer> {
  if (needsLink()) throw Error('请先连接本机服务。')
  // A scanned table may only have its title in the native text. Preserve
  // the actual content and distinguish it from verified Office readings.
  const labels = new Map(page.diagram?.nodes.map((node) => [node.id, node.label]))
  const arrows = page.diagram?.edges.map((edge) => labels.get(edge.start) + ' → ' + labels.get(edge.end))
  const pageText =
    page.source?.text ||
    [
      readingText(page),
      page.formulas?.length && 'PPTX 公式转写：' + page.formulas.join('；'),
      arrows?.length && 'PPTX 中明确连接的图元：\n' + arrows.join('\n'),
      page.ocr && '图片识字（符号需核对）：' + page.ocr,
    ]
      .filter(Boolean)
      .join('\n')
  const excerpt = pageText.length > 4000 ? pageText.slice(0, 3990) + '…（后文未附）' : pageText
  const step = article?.steps[(place.step || 1) - 1]
  const matches = [...terms.values()]
    .filter((t) => t.name && question.includes(t.name))
    .sort((a, b) => b.name.length - a.name.length)
    .slice(0, 3)
  const glossary = matches.map((t) => t.name + '：' + t.meaning).join('\n')
  const lesson = [
    glossary,
    ...(place.ppt
      ? (deck.lessons || []).flatMap((a) =>
          a.steps.filter((s) => s.page === page.n).map((s) => [s.title, s.body, s.why].join('\n')),
        )
      : []),
    guided && guide.title,
    step && [step.title, step.body, step.why].join('\n'),
    guided && guide.summary,
    guided && guide.steps.map((row) => row.join(' ')).join('\n'),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 5000)
  const refs = [{ deck: deck.id, page: page.n, title: deck.title }]
  if (!model)
    return {
      mode: 'local',
      text: glossary || lesson || excerpt || '这页没有可提取的文字，请选中文本或写下具体问题。',
      usage,
      refs,
      terms: matches.map((t) => t.name),
    }
  const answer = await api<Answer>('lens/ask', {
    title: deck.title.slice(0, 200),
    page: page.n,
    question,
    excerpt,
    lesson,
    history: history.slice(-4).map(({ role, content }) => ({ role, content: content?.slice(0, 520) })),
    model: { ...model, image: false },
  })
  return { ...answer, refs }
}

export function lensSelection(room: Room) {
  if (needsLink() || !room.config.enabled) return
  return {
    label: modelLabel(room.config),
    request: async (question: string, { chatQuestion }: ReadingRequest = {}) => {
      if (room.deck.sourceCode && !confirm('将选文和本页实验源码发给所选模型？')) throw Error('已取消发送。')
      return room.readingAnswer(chatQuestion, () =>
        askLens(room, room.terms, question, room.usage, room.config),
      )
    },
  }
}
