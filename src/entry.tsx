import { createRoot } from 'react-dom/client'

const root = createRoot(document.getElementById('root')!)
if (new URLSearchParams(location.search).has('lens')) {
  void import('./lens/Desk').then(({ default: Desk }) => root.render(<Desk local />))
} else {
  void import('./main').then(({ default: App }) => root.render(<App />))
}
