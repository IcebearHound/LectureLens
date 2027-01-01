import './theme'
import { createRoot } from 'react-dom/client'
import { hosted, launchPort, linked } from './service'
import { launch } from './landing'

const root = createRoot(document.getElementById('root')!)
function failed() {
  root.render(
    <main role="alert">
      学习界面加载失败。请检查连接后<button onClick={() => location.reload()}>重新加载</button>。
    </main>,
  )
}
const params = new URLSearchParams(location.search)
if (launchPort) history.replaceState(null, '', location.pathname + location.search)
async function startReader() {
  params.delete('launch')
  const local = new URL(location.href)
  local.search = params.toString()
  history.replaceState(null, '', local)
  const skip = new AbortController()
  // The local client is already available; don't block its use on slow networks.
  root.render(
    <main
      className="launch-reader"
      style={{ margin: '34vh auto', textAlign: 'center', font: '15px system-ui' }}
    >
      <img src="./mark.svg" width={42} height={42} alt="LectureLens" />
      <p role="status">正在连接网页版…</p>
      <button
        style={{
          border: 'none',
          background: 'none',
          color: 'var(--accent-ink)',
          cursor: 'pointer',
          font: 'inherit',
        }}
        onClick={() => skip.abort()}
      >
        直接打开本机版
      </button>
    </main>,
  )
  const destination = await launch(skip.signal)
  if (destination) location.replace(destination)
  else library()
}
function library() {
  void import('./main').then(({ default: App }) => root.render(<App />), failed)
}
function shelf() {
  void import('./lens/Desk').then(({ default: Desk }) => root.render(<Desk local={!hosted} />), failed)
}
function connect(target?: string) {
  // Keep the tab's grant in memory across the change of view.
  if (target) {
    history.replaceState(null, '', target)
    shelf()
  } else library()
}
if (!params.has('lens')) {
  // Stay in this JS context so a model just connected in the local panel
  // remains available in a book. Never persist or transfer its credentials.
  document.addEventListener('click', (e) => {
    if (
      (hosted && !linked()) ||
      e.defaultPrevented ||
      e.button ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.altKey
    )
      return
    if (!(e.target instanceof Element) || !e.target.closest('a[href="?lens"]:not([target])')) return
    if (new URLSearchParams(location.search).has('lens')) return
    e.preventDefault()
    history.pushState(null, '', '?lens')
    window.addEventListener('popstate', () => {
      if (!new URLSearchParams(location.search).has('lens')) location.reload()
    })
    shelf()
  })
}
if (
  !hosted &&
  params.has('launch') &&
  !params.has('lens') &&
  !params.has('new') &&
  !params.has('setup') &&
  !location.hash
)
  void startReader()
else if (params.has('lens')) shelf()
else if (hosted || params.has('public')) {
  void import('../site/main').then(({ default: Course }) => root.render(<Course connect={connect} />), failed)
} else library()
