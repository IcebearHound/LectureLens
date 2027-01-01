import { api, type Answer, type ReadingRequest, type Room } from './model'
import { reader } from './lens/portable'
import { lensSelection } from './lens/assistant'
import { needsLink } from './service'
import { modelLabel } from './studio/Connection'
import { termMeaning } from './termTokens'

export function readingAssistance(room: Room) {
  const { terms, open, config, course, deck, page, guided, article, place } = room
  return {
    definition: (quote: string) => termMeaning(terms, quote),
    unavailable:
      reader && needsLink()
        ? '询问 AI 需要本机服务。也可以直接引用课内释义或手动填写。'
        : '请先在本机服务设置中连接 AI 模型。',
    connect: () => open('settings'),
    ai: reader
      ? lensSelection(room)
      : config.enabled
        ? {
            label: modelLabel(config),
            request: (question: string, { wholePage, chatQuestion }: ReadingRequest = {}) =>
              room.readingAnswer(chatQuestion, () =>
                api<Answer>('course/' + course.id + '/ask', {
                  deck: deck.id,
                  page: page.n,
                  wholePage,
                  guided: guided && !article,
                  lesson: article?.id,
                  lessonStep: article ? place.step || 1 : undefined,
                  question,
                  model: { ...config, image: false },
                }),
              ),
          }
        : undefined,
  }
}
