import type { Course, Study } from '../model'
import { linked, serviceFetch } from '../service.ts'

export type Summary = {
  course: Course & { groupName: string }
  createdAt: string
  personal: boolean
  counts: {
    terms: number
    guides: number
    lessons: number
    lessonSteps: number
    tables: number
    cards: number
    translatedPages: number
    timelines: number
    frames: number
  }
}
export type LensReader = {
  summary: Summary
  online: boolean
  compiler: boolean
  persistent: boolean
  shelfKey?: string
  request: (url: string, payload?: unknown) => Promise<unknown>
  image: (path: string, signal: AbortSignal) => Promise<Blob>
  original: (id: string) => Promise<Blob>
  copy: (study: Study, personal: boolean) => Promise<Blob>
}

// Selected once, before mounting the classroom. Only a document navigation
// can switch back to the local service; missing entries never fall through.
export let reader: LensReader | undefined
export function activatePackage(value: LensReader) {
  reader = value
}

export function downloadBlob(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_')
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

export async function imageBlob(path: string, signal: AbortSignal) {
  if (reader) return reader.image(path, signal)
  const res = await serviceFetch(path, { signal })
  if (!res.ok) throw Error('原图暂不可用。')
  return res.blob()
}

export function preload(path: string) {
  if (linked() || reader?.online) return
  if (!reader) {
    const img = new Image()
    img.src = path
    return
  }
  const controller = new AbortController()
  const timer = window.setTimeout(() => {
    void imageBlob(path, controller.signal).catch(() => {})
  }, 150)
  return () => {
    clearTimeout(timer)
    controller.abort()
  }
}

export function fileSize(bytes: number) {
  if (bytes < 1024 ** 2) return Math.max(1, Math.ceil(bytes / 1024)) + ' KiB'
  return (bytes / 1024 ** 2).toFixed(1) + ' MiB'
}
