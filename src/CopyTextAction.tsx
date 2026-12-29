import { Copy } from 'lucide-react'
import { copyText } from './useSourceText'

export function CopyTextAction({
  text,
  notice,
  close,
}: {
  text: string
  notice: (message: string) => void
  close: () => void
}) {
  return (
    <button
      role="menuitem"
      type="button"
      tabIndex={-1}
      disabled={!text}
      className="selection-action selection-text"
      aria-label="复制文字"
      onMouseDown={(e) => e.preventDefault()}
      onClick={async () => {
        if (await copyText(text, notice)) close()
      }}
    >
      <Copy size={16} />
      复制文字
      {text && <kbd aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘C' : 'Ctrl+C'}</kbd>}
    </button>
  )
}
