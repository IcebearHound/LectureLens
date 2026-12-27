import { createRoot } from 'react-dom/client'
import { hosted } from './service'

const root = createRoot(document.getElementById('root')!)
function failed() {
  root.render(
    <main role="alert">
      学习界面加载失败。请检查连接后<button onClick={() => location.reload()}>重新加载</button>。
    </main>,
  )
}
const params = new URLSearchParams(location.search)
function library() {
  void import('./main').then(({ default: App }) => root.render(<App />), failed)
}
function shelf() {
  void import('./lens/Desk').then(({ default: Desk }) => root.render(<Desk local={!hosted} />), failed)
}
if (!hosted && !params.has('lens')) {
  // Stay in this JS context so a model just connected in the local panel
  // remains available in a book. Never persist or transfer its credentials.
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    if (!(e.target instanceof Element) || !e.target.closest('a[href="?lens"]')) return
    if (new URLSearchParams(location.search).has('lens')) return
    e.preventDefault()
    history.pushState(null, '', '?lens')
    window.addEventListener('popstate', () => {
      if (!new URLSearchParams(location.search).has('lens')) location.reload()
    })
    shelf()
  })
}
if (params.has('lens')) shelf()
else if (hosted || params.has('public')) {
  void import('../site/main').then(({ default: Course }) => root.render(<Course connect={library} />), failed)
} else library()
