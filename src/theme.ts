import { useSyncExternalStore } from 'react'
import { preferences } from './preferences'
import './theme.css'

const key = 'll:theme'
const system = window.matchMedia('(prefers-color-scheme: dark)')
const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
const listeners = new Set<() => void>()

function themePreference() {
  const value = preferences.get(key)
  return value === 'dark' || value === 'light' ? value : 'system'
}

function applyTheme() {
  const mode = themePreference()
  const dark = mode === 'system' ? system.matches : mode === 'dark'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  if (themeColor) themeColor.content = dark ? '#1b1e2a' : '#ffffff'
  listeners.forEach((notify) => notify())
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

export function useTheme() {
  return useSyncExternalStore(subscribe, themePreference)
}

export function setTheme(mode: ReturnType<typeof themePreference>) {
  preferences.set(key, mode === 'system' ? null : mode)
  applyTheme()
}

applyTheme()
system.addEventListener('change', applyTheme)
window.addEventListener('storage', (event) => {
  if (event.key === key || event.key === null) applyTheme()
})
