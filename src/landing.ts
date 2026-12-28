import { officialSite, publicBase } from './service'

function release(doc: Document) {
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="lecturelens-release"]')
  return { version: meta?.content || 'dev', build: Number(meta?.dataset.build || 0) }
}
export const installed = release(document)

// Use the actual browser network and HTTPS policy. A captive portal returning
// status 200, a missing JS asset, or a stalled response is not a usable reader.
export async function checkReader(signal: AbortSignal) {
  const base = new URL(publicBase, location.href)
  const options = {
    signal,
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  } as const
  const response = await fetch(new URL('index.html', base), { ...options, cache: 'no-store' })
  if (!response.ok) throw Error('无法连接 GitHub Pages。')
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
  const entry = doc.querySelector('script[type="module"][src]')?.getAttribute('src')
  const current = release(doc)
  if (
    !doc.title.startsWith('LectureLens') ||
    !entry ||
    !/^\.\/assets\/index-[\w-]+\.js$/.test(entry) ||
    !/^[a-f0-9]{12}$/.test(current.version) ||
    !Number.isSafeInteger(current.build)
  )
    throw Error('未能确认网页版版本。')
  const script = await fetch(new URL(entry, base), options)
  if (
    !script.ok ||
    !/javascript/.test(script.headers.get('content-type') || '') ||
    !(await script.blob()).size
  )
    throw Error('网页版资源暂不可用。')
  return current
}

export async function launch(cancel: AbortSignal) {
  if (!navigator.onLine) return
  try {
    await checkReader(AbortSignal.any([cancel, AbortSignal.timeout(5500)]))
    return officialSite + '#local=' + (location.port || '80')
  } catch {
    return
  }
}
