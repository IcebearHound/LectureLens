// Served only by the local controller. No path, provider secret or command
// argument is supplied to the installer by this page.
const id = (name) => document.getElementById(name)
const dialog = document.querySelector('dialog')
const progress = document.querySelector('progress')
const providers = [...document.querySelectorAll('input[name=provider]')]
const headers = { 'X-LectureLens': '1', 'Content-Type': 'application/json' }
const preferred = { '/new': '?new', '/open': '' }[location.pathname]
let screen = 'loading',
  current,
  redirect,
  waiting = false,
  timer,
  displayedDrives
let wizard = false,
  done = false,
  first = true,
  request = 0
function show(name) {
  screen = name
  document.querySelectorAll('article section').forEach((el) => (el.hidden = el.id !== name))
  id('steps').hidden = !['ai', 'install'].includes(name)
  id('first').className = name === 'install' ? 'current' : 'complete'
  id('second').className = name === 'ai' ? 'current' : ''
}
function say(name, text) {
  id(name).textContent = text || ''
  id(name).hidden = !text
}
function busy(state) {
  const phase = state.operation
  const downloading = ['install', 'uninstall', 'update'].includes(phase)
  id('progress').hidden = !phase
  if (phase) {
    say('phase', state.label || '正在准备…')
    say('percent', downloading && state.percent ? state.percent + '%' : '')
    if (state.percent) progress.value = state.percent
    else progress.removeAttribute('value')
  }
  for (const el of document.querySelectorAll(
    '#manage button, #manage input, #manage select, #install button',
  ))
    el.disabled = !!phase
}
function destination() {
  const provider = providers.find((el) => el.checked).value
  return '?setup=ai&new&provider=' + provider + '&effort=' + id('effort').value
}
function visit(state, query) {
  if (state.site !== 'http://127.0.0.1:' + (Number(location.port) + 2)) throw Error('本机地址无效。')
  done = true
  location.replace(state.site + '/' + query)
}
function queue(key) {
  redirect = key
  id('pending').hidden = !key
  if (current.operation || !current.installed) return
  if (current.running) visit(current, key === 'skip' ? '?setup=translation&new' : destination())
  else void send('start')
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
    id('pending').hidden = true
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
  }
  if (s.running && !s.operation && redirect !== undefined && !s.error)
    return visit(
      s,
      redirect === 'skip' ? '?setup=translation&new' : redirect === 'next' ? destination() : redirect,
    )
  if (wizard && s.home && (s.installed || s.operation === 'install')) {
    show('ai')
    return
  }
  if (s.installed || (s.operation === 'uninstall' && screen === 'manage')) {
    show('manage')
    say('status', s.running ? '本机服务已启动' : s.paused ? '本机服务已停止' : '本机服务待命')
    say(
      'version',
      '版本 ' +
        s.version +
        '  ·  ' +
        (s.running ? '仅监听本机 ' + new URL(s.site).port : '打开课程时按需启动'),
    )
    say('power', s.running ? '停止服务' : '启动服务')
    say('busy', s.busy ? '正在' + s.busy + '，任务完成后才能停止或更新。' : '')
    id('power').disabled = !!s.operation || !!s.busy
    for (const action of ['update', 'remove', 'close']) id(action).disabled = !!s.operation || !!s.busy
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
    if (request === epoch) say('error', '无法连接启动器。请检查它是否已退出，然后重新打开。')
  } finally {
    if (!done && request === epoch) timer = setTimeout(poll, current?.operation ? 450 : 2000)
  }
}
async function send(action, values = {}) {
  if (waiting || done) return
  waiting = true
  ++request
  clearTimeout(timer)
  say('error', '')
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
    id('pending').hidden = true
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
id('skip').onclick = () => queue('skip')
id('continue').onclick = () => queue('next')
id('cancel').onclick = () => {
  redirect = undefined
  id('pending').hidden = true
}
id('open').onclick = () => enter('')
id('options').onclick = () => enter('?setup=ai')
id('power').onclick = () => send(current.running ? 'stop' : 'start')
id('update').onclick = () => send('update')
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
