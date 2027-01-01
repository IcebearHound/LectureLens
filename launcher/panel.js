// Served only by the local controller. No path, provider secret or command
// argument is supplied to the installer by this page.
const id = (name) => document.getElementById(name)
const dialog = document.querySelector('dialog')
const progress = document.querySelector('progress')
const providers = [...document.querySelectorAll('input[name=provider]')]
const headers = { 'X-LectureLens': '1', 'Content-Type': 'application/json' }
function entry() {
  if (location.pathname === '/new')
    return new URLSearchParams(location.search).get('new') === 'ppt' ? '?new=ppt' : '?new'
  if (location.pathname !== '/open') return
  const query = new URLSearchParams(location.search)
  if (query.has('backend')) return query.get('backend') === 'updates' ? '?backend=updates' : '?backend'
  if (!query.has('ai') && !query.has('lens')) return location.hash.startsWith('#/') ? location.hash : ''
  const course = query.get('lens')
  const ai = query.has('ai') ? '&ai' : ''
  return course && /^public-[a-z0-9-]+$/.test(course) ? '?lens=' + course + ai + location.hash : '?lens' + ai
}
const preferred = entry()
let screen = 'loading',
  current,
  redirect,
  waiting = false,
  timer,
  displayedDrives
let wizard = false,
  connectAI = false,
  done = false,
  first = true,
  request = 0
function show(name) {
  if (name === screen) return
  screen = name
  document.querySelectorAll('article section').forEach((el) => (el.hidden = el.id !== name))
  const step = ['install', 'ai', 'translation', 'pending'].indexOf(name)
  id('steps').hidden = step < 0
  for (const [index, el] of [...id('steps').querySelectorAll('span')].entries()) {
    el.className = index === step ? 'current' : index < step ? 'complete' : ''
    el.querySelector('i').textContent = index < step ? '✓' : index + 1
    if (index === step) el.setAttribute('aria-current', 'step')
    else el.removeAttribute('aria-current')
  }
  if (step > 0) {
    const heading = id(name).querySelector('h1')
    heading.tabIndex = -1
    heading.focus({ preventScroll: true })
  }
}
function say(name, text) {
  if (id(name).textContent !== (text || '')) id(name).textContent = text || ''
  id(name).hidden = !text
}
function busy(state) {
  const phase = state.operation
  const stopping = state.alive && !state.running && !phase
  id('progress').hidden = !(phase || stopping)
  if (phase || stopping) {
    const label = stopping ? '正在停止本机服务' : state.label || '正在准备…'
    const percent = phase && state.percent
    say('phase', label)
    say('percent', percent ? percent + '%' : '')
    progress.setAttribute('aria-label', label)
    if (percent) progress.value = percent
    else progress.removeAttribute('value')
  }
  for (const el of document.querySelectorAll(
    '#manage button, #manage input, #manage select, #install button',
  ))
    el.disabled = !!phase || !!stopping
}
function translation(connect) {
  connectAI = connect
  show('translation')
}
function finish(skip) {
  const query = new URLSearchParams()
  if (connectAI || !skip) query.set('setup', 'ready')
  if (connectAI) {
    query.set('provider', providers.find((el) => el.checked).value)
    query.set('effort', id('effort').value)
  }
  if (!skip) {
    const ai = document.querySelector('input[name=translation]:checked').value === 'ai'
    query.set('translation', ai ? 'ai' : id('engine').value)
    if (!ai && id('models').checked) query.set('models', 'show')
  }
  const start = preferred === '?new=ppt' ? preferred : '?new'
  redirect = query.toString() ? start + '&' + query : start
  if (current.operation || !current.installed) show('pending')
  else enter(redirect)
}
function visit(state, query) {
  if (state.site !== 'http://127.0.0.1:' + (Number(location.port) + 2)) throw Error('本机地址无效。')
  done = true
  show('loading')
  id('progress').hidden = true
  say('notice', '')
  const reader = 'https://icebearhound.github.io/LectureLens/'
  const target = query && query.startsWith('?') ? query.split('#')[0] : '?backend'
  location.replace(reader + target + '#local=' + new URL(state.site).port)
}
function render(s) {
  current = s
  if (s.exiting) {
    done = true
    show('finished')
    id('progress').hidden = true
    say('notice', '')
    say('result', s.operation === 'uninstall' ? '已卸载' : '启动器已退出')
    say('details', s.notice || '下次需要时，可以从网页重新打开。')
    return
  }
  say('error', s.error)
  say('notice', s.error ? '' : s.notice)
  for (const el of document.querySelectorAll('.path')) {
    el.textContent = s.home || ''
    el.hidden = !s.home
  }
  busy(s)
  if (s.error) {
    redirect = undefined
    if (!s.installed) wizard = false
  }
  if (s.operation === 'install' && s.home) wizard = true
  if (first) {
    first = false
    if (preferred !== undefined && s.installed && !s.operation) {
      history.replaceState(null, '', '/')
      if (s.running) return visit(s, preferred)
      redirect = preferred
      void send('start')
      return
    }
    if (s.installed && !s.operation && !s.checking && (s.automatic || location.search === '?updates')) {
      void send(location.search === '?updates' ? 'check' : 'autoCheck')
      return
    }
  }
  if (s.installed && !s.operation && redirect !== undefined && !s.error) {
    if (s.running) return visit(s, redirect)
    if (!waiting && !s.alive) void send('start')
    return
  }
  if (wizard && s.home && (s.installed || s.operation === 'install')) {
    if (screen === 'pending' && s.error) show('translation')
    else if (!['translation', 'pending'].includes(screen)) show('ai')
    return
  }
  if (s.installed || (s.operation === 'uninstall' && screen === 'manage')) {
    show('manage')
    say('status', s.running ? '本机服务已启动' : s.paused ? '本机服务已停止' : '本机服务待命')
    say('connection', s.running ? '仅监听本机 ' + new URL(s.site).port : '打开课程时按需启动')
    say('version', '当前版本 ' + s.version)
    say('power', s.running ? '停止服务' : '启动服务')
    say('busy', s.busy ? '正在' + s.busy + '，任务完成后才能停止或更新。' : '')
    if (s.busy) for (const action of ['power', 'upgrade', 'remove', 'close']) id(action).disabled = true
    say('update-status', s.checking ? '正在检查更新…' : s.updateMessage || '本机后端与 Windows 启动器')
    say('update', s.canCancel ? '取消下载' : '检查更新')
    id('update').disabled = !s.canCancel && (id('update').disabled || !!s.checking)
    id('offer').hidden = !s.available || s.checking
    if (s.available) {
      say('available', '发现新版 ' + s.available + '  ·  后端 ' + (s.size / 1000000).toFixed(1) + ' MB')
      say('summary', s.summary)
    }
    id('automatic').checked = s.automatic
    id('startup').checked = s.startup
    if (document.activeElement !== id('idle')) id('idle').value = String(s.idle)
    return
  }
  show('install')
  id('places').hidden = !!s.home
  id('reuse').hidden = !s.home
  id('cleanup').hidden = !s.home
  if (!displayedDrives) {
    displayedDrives = true
    for (const drive of s.drives) {
      const button = id('disk').content.firstElementChild.cloneNode(true)
      button.querySelector('strong').textContent = drive.id
      button.querySelector('small').textContent = (drive.free / 2 ** 30).toFixed(1) + ' GB 可用'
      button.onclick = () => choose(drive.id)
      id('drives').append(button)
    }
  }
}
async function poll() {
  if (done || waiting) return
  const epoch = ++request
  try {
    const res = await fetch('/state', { headers, cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw Error()
    const s = await res.json()
    if (request === epoch) render(s)
  } catch {
    if (request === epoch) {
      busy({ operation: 'retry', label: '正在重新连接启动器…' })
      say('error', '无法连接启动器。正在重试，请检查启动器是否已退出。')
    }
  } finally {
    if (!done && request === epoch)
      timer = setTimeout(poll, current?.operation || current?.checking ? 450 : 2000)
  }
}
async function send(action, values = {}) {
  if (waiting || done) return
  waiting = true
  ++request
  clearTimeout(timer)
  say('error', '')
  busy({ operation: action, label: action === 'start' ? '正在启动本机服务' : '正在提交请求…' })
  try {
    const res = await fetch('/control', {
      method: 'POST',
      headers,
      body: JSON.stringify({ action, ...values }),
      signal: AbortSignal.timeout(9000),
    })
    const state = await res.json()
    if (!res.ok) throw Error(state.error || '提交失败。')
    render(state)
  } catch (e) {
    redirect = undefined
    if (screen === 'pending') show('translation')
    id('progress').hidden = true
    say('error', e.message || '未能连接启动器。')
  } finally {
    waiting = false
    if (!done) timer = setTimeout(poll, 330)
  }
}
function choose(drive) {
  if (waiting || current?.operation) return
  wizard = true
  void send('install', { drive })
}
function enter(path) {
  if (current.running) visit(current, path)
  else {
    redirect = path
    void send('start')
  }
}
id('browse').onclick = () => choose('folder')
id('local').onclick = () => choose('local')
id('reuse').onclick = () => choose('reuse')
id('skip').onclick = () => translation(false)
id('continue').onclick = () => translation(true)
id('previous').onclick = () => show('ai')
for (const option of document.querySelectorAll('input[name=translation]'))
  option.onchange = () => {
    id('offline').hidden = option.value !== 'local'
    id('charge').hidden = option.value !== 'ai'
  }
id('later').onclick = () => finish(true)
id('finish').onclick = () => finish(false)
id('cancel').onclick = () => {
  redirect = undefined
  show('translation')
}
id('open').onclick = () => enter('')
id('direct').onclick = () => enter('?new')
id('options').onclick = () => enter('?setup=ai')
id('power').onclick = () => (current.running ? send('stop') : enter(''))
id('update').onclick = () => send(current.canCancel ? 'cancel' : 'check')
id('upgrade').onclick = () => send('update', { version: current.available })
id('skip-update').onclick = () => send('skip', { version: current.available })
id('automatic').onchange = (e) => send('automatic', { enabled: e.target.checked })
id('close').onclick = id('quit').onclick = () => send('exit')
id('startup').onchange = (e) => send('startup', { enabled: e.target.checked })
id('idle').onchange = (e) => send('idle', { minutes: Number(e.target.value) })
function checkErase() {
  const erase = id('erase').checked
  id('challenge').hidden = !erase
  id('delete').textContent = erase ? '卸载并清除数据' : '卸载并保留数据'
  id('delete').disabled = erase && id('phrase').value !== '删除课程数据'
}
id('remove').onclick = id('cleanup').onclick = () => {
  id('erase').checked = false
  id('phrase').value = ''
  checkErase()
  dialog.showModal()
}
id('erase').onchange = checkErase
id('phrase').oninput = checkErase
id('back').onclick = () => dialog.close()
id('confirm').onsubmit = (event) => {
  event.preventDefault()
  if (id('delete').disabled) return
  dialog.close()
  void send('uninstall', { confirmation: id('erase').checked ? id('phrase').value : '保留课程数据' })
}
void poll()
