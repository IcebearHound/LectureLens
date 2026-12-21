import { createRoot } from 'react-dom/client'

const root = createRoot(document.getElementById('root')!)
if (new URLSearchParams(location.search).has('lens')) {
  void import('../src/lens/Desk').then(({ default: Desk }) => root.render(<Desk />))
} else {
  void import('./main').then(({ default: App }) => root.render(<App />))
}
