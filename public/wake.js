// Only the managed loopback reader registers this worker. It never stores
// documents or responses. The local controller is two ports below the app.
const controller = 'http://127.0.0.1:' + (Number(self.location.port) - 2)
const warming = () =>
  fetch(controller + '/wake', {
    method: 'POST',
    headers: { 'X-LectureLens': '1' },
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(25000),
  })
    .then((r) => r.ok)
    .catch(() => false)
let waking
function resume() {
  if (!waking)
    waking = warming().finally(() => {
      waking = undefined
    })
  return waking
}

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || self.location.hostname !== '127.0.0.1') return
  if (url.pathname === '/api/health' || url.searchParams.has('poll')) return
  event.respondWith(serve(req))
})

function unavailable(req) {
  const message = '本机服务未启动。请在启动器面板启动，再回到这里重试。'
  if (req.mode === 'navigate')
    return new Response(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="color-scheme" content="light dark"><meta name="viewport" content="width=device-width"><title>LectureLens</title><h2>LectureLens</h2><p>' +
        message +
        '</p><a href="' +
        controller +
        '/">打开本机面板</a></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    )
  return Response.json({ error: message }, { status: 503 })
}
async function serve(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    // Check before consuming the actual request stream. Never retry an upload,
    // save or model call that could already have been accepted by the server.
    const health = await fetch('/api/health', { cache: 'no-store' }).catch(() => null)
    if ((!health || health.headers.has('X-LectureLens-Idle')) && !(await resume())) return unavailable(req)
    return fetch(req)
  }
  const res = await fetch(req).catch(() => null)
  if (res && !res.headers.has('X-LectureLens-Idle')) return res
  if (!(await resume())) return unavailable(req)
  return fetch(req)
}
