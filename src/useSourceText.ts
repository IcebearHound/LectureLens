import { useEffect, useState } from 'react'
import { api, useRoom, type Course } from './model'
import { readableLayer, type TextLayer } from './sourceText'

type Layer = { path: string; lines: TextLayer; error?: boolean }
// The formula hit targets and the drag surface share one read of the active page.
const recent = new WeakMap<Course, { path: string; request: Promise<TextLayer> }>()
function source(course: Course, path: string) {
  const entry = recent.get(course)
  if (entry?.path === path) return entry.request
  const request = api<TextLayer>(path).then(readableLayer)
  recent.set(course, { path, request })
  request.catch(() => {
    if (recent.get(course)?.request === request) recent.delete(course)
  })
  return request
}
const empty: TextLayer = []
export function useSourceText(src: string) {
  const { course } = useRoom()
  const path = src.replace(/^\/api\//, '').replace(/\.png(?:\?.*)?$/, '.lines.json')
  const [layer, set] = useState<Layer>()
  useEffect(() => {
    let active = true
    if (!path) return
    source(course, path).then(
      (lines) => {
        if (active) set({ path, lines })
      },
      () => {
        if (active) set({ path, lines: [], error: true })
      },
    )
    return () => {
      active = false
    }
  }, [path, course])
  if (layer?.path !== path) return { lines: empty, hint: '正在读取文字…' }
  return {
    lines: layer.lines,
    hint: layer.error ? '文字层不可用，请检查后端版本或重试' : '选区内未识别到文字',
  }
}

export async function copyText(text: string, notice: (s: string) => void) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    if (window.getSelection()?.toString() !== text || !document.execCommand('copy')) {
      notice('浏览器未允许复制，请按 Ctrl+C 或 ⌘C。')
      return false
    }
  }
  notice('已复制文字')
  return true
}
