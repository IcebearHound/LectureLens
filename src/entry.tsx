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
if (params.has('lens')) {
  void import('./lens/Desk').then(({ default: Desk }) => root.render(<Desk local={!hosted} />), failed)
} else if (hosted || params.has('public')) {
  void import('../site/main').then(({ default: Course }) => root.render(<Course connect={library} />), failed)
} else library()
