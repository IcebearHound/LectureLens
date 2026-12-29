import { useEffect, useState } from 'react'
import { BookOpenText, Sparkles } from 'lucide-react'
import { near, type Position } from './Floating'
import { DefinitionCard } from './ReadingLookup'
import { SelectionEditor } from './SelectionTools'
import { readingAssistance } from './readingAssistance'
import { inkKey, slideInk, type Pin } from './slideInk'
import { pptPlace, resolvePlace, useRoom, type Region } from './model'

type Editor = { action: 'ask' | 'definition'; pin: Pin }
export type SlideSource = { did: string; n: number }

// Text commands belong to the source page, not the optional drawing toolbar.
// A magnified citation or map preview can show a different page from the reader.
export function useSlideText(source?: SlideSource, saveText?: (pin: Pin) => void) {
  const room = useRoom()
  const { did, n } = source ?? { did: room.deck.id, n: room.page.n }
  const key = inkKey(did, n)
  const [editor, edit] = useState<Editor>()
  const [card, show] = useState<{ at: Position; pin: Pin }>()
  useEffect(() => {
    edit(undefined)
    show(undefined)
  }, [key])
  const actions = (quote: string, region: Region, close: () => void) => {
    function start(action: Editor['action']) {
      if (quote.length > 2000) {
        room.notice('选文超过 2000 字，请缩小范围后再试')
        close()
        return
      }
      close()
      edit({
        action,
        pin: {
          id: crypto.randomUUID(),
          kind: 'definition',
          textOnly: true,
          color: 2,
          points: [region[2], region[1]],
          region,
          quote,
          body: '',
        },
      })
    }
    return (
      <>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="selection-action"
          onClick={() => start('definition')}
        >
          <BookOpenText size={16} />
          生成 AI 释义
        </button>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="selection-action"
          onClick={() => start('ask')}
        >
          <Sparkles size={16} />
          AI 讲解
        </button>
      </>
    )
  }

  // PPT mode already renders the pins and owns undo. Elsewhere show the same
  // saved definitions without mounting a second drawing surface.
  const marks = saveText ? [] : slideInk(room.state[key])
  const pins = marks.filter((m): m is Pin => 'body' in m)
  const overlay = pins.map(
    (pin, i) =>
      pin.textOnly && (
        <button
          type="button"
          key={pin.id}
          className="ppt-pin"
          data-kind="definition"
          style={{ left: pin.points[0] / 100 + '%', top: pin.points[1] / 100 + '%' }}
          aria-label={'查看释义 ' + (i + 1)}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => show({ pin, at: near(e.currentTarget) })}
        >
          {i + 1}
        </button>
      ),
  )
  const target = (editor || card) && resolvePlace(room.book, pptPlace(did, n))
  const dialogs = target && (
    <>
      {card && (
        <DefinitionCard
          at={card.at}
          quote={card.pin.quote}
          body={card.pin.body}
          identity={target.deck.title + ' · 第 ' + n + ' 页 · ' + card.pin.id}
          edit={() => {
            edit({ action: 'definition', pin: card.pin })
            show(undefined)
          }}
          close={() => show(undefined)}
        />
      )}
      {editor && (
        <SelectionEditor
          {...readingAssistance({ ...room, ...target })}
          editor={{ action: editor.action, quote: editor.pin.quote }}
          explainSelection={editor.action === 'ask'}
          lecture={editor.action === 'ask'}
          existing={editor.pin.body ? editor.pin : undefined}
          close={() => edit(undefined)}
          persist={(value) => {
            const pin = value && { ...editor.pin, body: value.body }
            if (saveText && pin) saveText(pin)
            else {
              const next = editor.pin.body
                ? marks.flatMap((m) => (m.id !== editor.pin.id ? [m] : pin ? [pin] : []))
                : pin
                  ? [...marks, pin]
                  : marks
              room.save({ [key]: next.length ? next : null })
            }
            room.notice(pin ? '已保存第 ' + n + ' 页的释义' : '已删除释义')
            edit(undefined)
          }}
        />
      )}
    </>
  )
  return { actions, overlay, dialogs }
}
