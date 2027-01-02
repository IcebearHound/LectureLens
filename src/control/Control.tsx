import { DownloadLink } from '../lens/Download'
import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  CircleHelp,
  CircleAlert,
  Copy,
  Cpu,
  Download,
  FileArchive,
  FileUp,
  FolderOpen,
  HardDrive,
  KeyRound,
  Languages,
  LayoutDashboard,
  Link2,
  Monitor,
  Network,
  Power,
  RefreshCw,
  Server,
  Settings2,
  ShieldCheck,
  Sparkles,
  Unplug,
  Workflow,
} from 'lucide-react'
import { Modal, Spinner } from '../common'
import { ImportProgress } from '../ImportProgress'
import {
  api,
  errorText,
  isBusy,
  type Course,
  type DialogName,
  type Library,
  type ModelConfig,
  type Usage,
} from '../model'
import { downloadKit, linked, localPanel, probeLauncher, serviceAddress, unlink } from '../service'
import { Connection, modelLabel, validateConnection } from '../studio/Connection'
import { JobLine } from '../studio/Studio'
import { live, type JobInfo } from '../studio/types'
import { ModelProgress, OfflineModels, defaultOfflineEngine, type Model } from '../studio/OfflineModels'
import { preferences } from '../preferences'
import { PairForm } from './Connect'
import { BackendUpdate, type UpdateStatus } from './BackendUpdate'
import { BackendLink } from './Version'
import { Disclosure } from './Disclosure'
import './control.css'

const sections = [
  ['service', '服务总览', LayoutDashboard],
  ['courses', '课程与任务', FolderOpen],
  ['model', '模型连接', Bot],
  ['offline', '本机翻译', Languages],
  ['agent', 'Agent 编排', Workflow],
  ['access', '网页连接', Link2],
] as const
type Section = (typeof sections)[number][0]
type Overview = {
  version?: string
  update?: UpdateStatus
  documents: number
  pages: number
  lessons: number
  translated: number
  sourceBytes: number
  python: string
  office: string
  node: boolean
  free: number
  capacity: number
  uptime: number
  clients: number
  paired: boolean
  pending: boolean
  origin: string
  jobs: (JobInfo & { created: number })[]
  usage: Usage
  engines: Model[]
}
type Props = {
  lib?: Library
  course?: Course
  ready: boolean
  config: ModelConfig
  apply: (value: ModelConfig) => void
  open: (value: DialogName) => void
  switchCourse: (id: string) => void
  refresh: () => Promise<void>
  close: () => void
  unsaved: boolean
}
const size = (n: number) =>
  n > 1024 ** 3 ? (n / 1024 ** 3).toFixed(1) + ' GiB' : (n / 1024 ** 2).toFixed(1) + ' MiB'
function Offline({ info }: { info: Overview }) {
  const [engine, set] = useState(defaultOfflineEngine)
  const [ready, available] = useState(false)
  return (
    <>
      <p className="panel-note">
        英译中只用 CPU。选择模型后，点「下载模型」才会联网下载。切换引擎不会改动已有译文。
      </p>
      <OfflineModels engine={engine} choose={set} availability={available} />
      <Disclosure title="比较翻译引擎" icon={Cpu} hint={info.engines.length + ' 款引擎'}>
        <div className="control-engines">
          {info.engines.map((m) => (
            <button
              aria-pressed={engine === m.id}
              key={m.id}
              onClick={() => {
                preferences.set('ll:cpu-engine', m.id)
                set(m.id)
              }}
            >
              <Cpu size={22} />
              <strong>{m.label}</strong>
              <span>
                {size(m.bytes)} ·{' '}
                {m.ready
                  ? '已就绪'
                  : m.state === 'downloaded'
                    ? '还需依赖'
                    : m.state === 'downloading'
                      ? '下载中'
                      : '待下载'}
              </span>
            </button>
          ))}
        </div>
      </Disclosure>
      <p className="panel-note">
        {ready ? '打开精讲工坊，选「全文翻译」可预览本次范围。' : '模型和运行依赖只需准备一次。'}下载版后端及
        .lens 均不含模型权重。
      </p>
    </>
  )
}

function ModelSettings({ value, apply }: { value: ModelConfig; apply: Props['apply'] }) {
  const [selected, change] = useState(value),
    [error, report] = useState(''),
    [status, set] = useState('')
  return (
    <>
      <p className="panel-note">
        精讲、翻译、问答、术语和核图共享这项设置。密钥只留在本次会话，开始任务前可以重新选模型。
      </p>
      <Connection
        value={selected}
        change={(v) => {
          change(v)
          set('')
          report('')
        }}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="panel-buttons">
        <button
          className="primary-btn"
          type="button"
          disabled={!selected.enabled}
          onClick={() => {
            try {
              validateConnection(selected)
              apply(selected)
              set('已应用到本次会话')
              report('')
            } catch (e) {
              report(errorText(e))
            }
          }}
        >
          <Check size={16} />
          应用设置
        </button>
        {value.enabled && (
          <button
            className="outline-btn"
            onClick={() => {
              const data = { ...value, key: '', enabled: false }
              change(data)
              apply(data)
              report('')
              set('已停用')
            }}
          >
            停用 AI
          </button>
        )}
        {status && <span role="status">{status}</span>}
      </div>
    </>
  )
}

function Access({ info, refresh, unsaved }: { info: Overview; refresh: () => void; unsaved: boolean }) {
  const [pin, show] = useState<{ code: string; until: number }>()
  const [time, tick] = useState(Date.now)
  const [copied, set] = useState(false)
  const [action, wait] = useState('')
  const busy = !!action
  const [alert, report] = useState('')
  useEffect(() => {
    if (!pin) return
    const id = window.setInterval(() => tick(Date.now()), 500)
    return () => clearInterval(id)
  }, [pin])
  const ttl = pin ? Math.max(0, Math.ceil((pin.until - time) / 1000)) : 0
  const change = async (action: 'issue' | 'revoke') => {
    wait(action)
    report('')
    set(false)
    try {
      const result = await api<{ code?: string; seconds: number }>('control/access', { action })
      tick(Date.now())
      show(result.code ? { code: result.code, until: Date.now() + 1000 * result.seconds } : undefined)
      refresh()
    } catch (e) {
      report(errorText(e))
    } finally {
      wait('')
    }
  }
  return (
    <>
      <div className="control-callout">
        <ShieldCheck size={24} />
        <div>
          <strong>{info.paired ? '此网页已连接到本机服务' : '授权指定的网页访问本机'}</strong>
          <p>
            授权后，{info.origin}{' '}
            的当前标签页可读写本机课程和笔记，运行生成、翻译、导入与导出任务。仅在自己的设备上使用。连接最长 8
            小时，重启服务后失效。
          </p>
        </div>
      </div>
      {info.paired ? (
        <div className="panel-buttons">
          <button
            className="outline-btn"
            disabled={busy || unsaved}
            onClick={async () => {
              wait('unlink')
              await unlink()
              location.replace(location.pathname)
            }}
          >
            {busy ? <Spinner /> : <Unplug size={16} />}
            断开并返回公开课
          </button>
          {unsaved && <span>请先重试保存学习记录。</span>}
        </div>
      ) : (
        <>
          <h3>一次性连接码</h3>
          <p className="panel-note">
            先打开
            <a
              className="link-btn"
              href={info.origin + '/LectureLens/?backend=pair'}
              target="_blank"
              rel="noopener noreferrer"
            >
              网页连接页
            </a>
            。在本机生成连接码后，只粘贴到该页；每个码 2 分钟内限用一次。
          </p>
          <div className="panel-buttons">
            {pin && ttl > 0 && info.pending && (
              <div className="control-code">
                <output aria-label="本机连接码">{pin.code}</output>
                <small>{ttl} 秒</small>
                <button
                  className="icon-btn"
                  aria-label="复制连接码"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(pin.code)
                      set(true)
                    } catch {
                      report('请选中连接码手动复制。')
                    }
                  }}
                >
                  {copied ? <Check size={17} /> : <Copy size={17} />}
                </button>
              </div>
            )}
            <button className="primary-btn" disabled={busy} onClick={() => void change('issue')}>
              {action === 'issue' ? <Spinner /> : <KeyRound size={16} />}
              {info.pending ? '重新生成' : '生成连接码'}
            </button>
          </div>
          <div className="control-clients">
            <Network size={20} />
            <div>
              <strong>有效授权 {info.clients} 个</strong>
              <p>撤销后网页将无法继续请求本机数据，已经启动的任务会继续。</p>
            </div>
            <button
              className="outline-btn"
              disabled={busy || (!info.clients && !info.pending)}
              onClick={() => void change('revoke')}
            >
              {action === 'revoke' && <Spinner />}撤销全部授权
            </button>
          </div>
        </>
      )}
      {alert && (
        <p role="alert" className="form-error">
          {alert}
        </p>
      )}
    </>
  )
}

export default function Control({
  close,
  course,
  lib,
  ready,
  open,
  switchCourse,
  config,
  apply,
  refresh,
  unsaved,
}: Props) {
  const [info, update] = useState<Overview>()
  const [section, choose] = useState<Section>(() =>
    new URLSearchParams(location.search).get('backend') === 'access' ? 'access' : 'service',
  )
  const [error, report] = useState('')
  const [actionError, warn] = useState('')
  const manager = localPanel(lib?.launcher)
  useEffect(() => {
    // Only a directly loaded, managed backend can resolve its own controller.
    if (manager && new URLSearchParams(location.search).get('backend') === 'updates')
      location.replace(manager + '/?updates')
  }, [manager])
  const [sleeping, sleep] = useState(false)
  const [epoch, reload] = useState(0)
  const [checking, checkingNow] = useState(false)
  const [reconnecting, reconnect] = useState(false)
  const phase = info?.update?.phase
  const active = lib?.courses.filter((c) => !c.archived) || []
  const jobs = info?.jobs || []
  const running = jobs.filter(live)
  const importing = lib?.jobs.filter(isBusy) || []
  const transfer = info?.engines.find((m) => m.state === 'downloading' || m.state === 'cancelling')
  const fast =
    !!transfer || section === 'access' || !!running.length || !!importing.length || section === 'offline'
  useEffect(() => {
    let current = true,
      timer = 0,
      lost = 0
    async function get() {
      try {
        if (timer && manager) {
          const status = await probeLauncher(manager)
          if (current && status && !status.ready) {
            sleep(true)
            timer = window.setTimeout(get, 10000)
            return
          }
        }
        const v = await api<Overview>(timer ? 'control?poll' : 'control')
        if (current) {
          lost = 0
          reconnect(false)
          sleep(false)
          update(v)
          report('')
        }
      } catch (e) {
        if (current) {
          lost ||= Date.now()
          if (phase && phase !== 'check' && Date.now() - lost < 120000) reconnect(true)
          else report(errorText(e))
        }
      } finally {
        if (current) checkingNow(false)
      }
      if (current) timer = window.setTimeout(get, phase ? 650 : fast ? 2200 : 10000)
    }
    void get()
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [epoch, fast, manager, phase])
  const check = () => {
    checkingNow(true)
    reload((x) => x + 1)
  }
  const stop = async (j: JobInfo) => {
    try {
      await api('course/' + j.course + '/studio/stop', { id: j.id })
      check()
    } catch (e) {
      warn(errorText(e))
    }
  }
  const jobsList = (items: Overview['jobs']) =>
    items.map((j) => (
      <div className="control-job" key={j.id}>
        <div className="spread">
          <strong>{active.find((c) => c.id === j.course)?.name}</strong>
          <small>{new Date(j.created * 1000).toLocaleString('zh-CN')}</small>
        </div>
        <JobLine job={j} stop={() => void stop(j)} />
      </div>
    ))
  const current = sections.find(([id]) => section === id)!
  const working = running.length + importing.length
  return (
    <Modal
      title="本机服务面板"
      close={close}
      className="control-panel"
      actions={
        <button
          title="刷新状态"
          aria-label="刷新状态"
          disabled={checking}
          className="icon-btn"
          onClick={() => {
            check()
            void refresh()
          }}
        >
          <RefreshCw size={17} className={checking ? 'spin' : undefined} />
        </button>
      }
    >
      <div className="control-grid">
        <aside>
          <nav aria-label="本机服务">
            {sections.map(([id, name, Icon]) => (
              <button
                key={id}
                aria-current={id === section ? 'page' : undefined}
                onClick={() => {
                  choose(id)
                  warn('')
                  if (sleeping) check()
                }}
              >
                <Icon size={17} />
                {name}
                {id === 'courses' && !!working && <b>{working}</b>}
              </button>
            ))}
          </nav>
          <div className="control-jumps">
            <button onClick={() => open('tour')}>
              <CircleHelp size={17} /> 使用导览
            </button>
            <button onClick={() => open('setup')}>
              <Settings2 size={17} /> AI 与翻译导览
            </button>
            {manager && (
              <a href={manager} target="_blank" rel="noopener">
                <Power size={17} /> 启停与更新
              </a>
            )}
            <a href="?public" target="_blank" rel="noopener">
              <BookOpen size={17} />
              公开课
            </a>
            <a href="?lens" target="_blank" rel="noopener">
              <FileArchive size={17} />
              课程书架
            </a>
          </div>
        </aside>
        <section className="control-body" key={section}>
          {checking && (sleeping || error) ? (
            <Spinner>正在重新连接…</Spinner>
          ) : sleeping && manager ? (
            <div className="control-callout">
              <Power size={23} />
              <div>
                <strong>本机服务已休息</strong>
                <p>继续处理课程时会按需启动。手动停止后，请先到启动器里开启服务。</p>
                <button className="link-btn" onClick={check}>
                  重新连接
                </button>
                <a href={manager} className="link-btn" target="_blank" rel="noopener">
                  打开启动器面板 <ArrowRight size={15} />
                </a>
              </div>
            </div>
          ) : error ? (
            <>
              <div className="control-callout problem">
                <CircleAlert size={23} />
                <div>
                  <strong>无法连接本机服务</strong>
                  <p>{error}</p>
                </div>
              </div>
              {linked() ? (
                <PairForm
                  onConnect={() => {
                    check()
                    void refresh()
                  }}
                />
              ) : (
                <button
                  className="outline-btn"
                  onClick={() => {
                    check()
                    void refresh()
                  }}
                >
                  重新检查
                </button>
              )}
            </>
          ) : !info ? (
            <Spinner>正在读取本机状态…</Spinner>
          ) : (
            <>
              {section !== 'service' && <h2>{current[1]}</h2>}
              {section === 'service' && (
                <>
                  <div className="control-hero">
                    <div className="control-status">
                      <i />
                      服务运行中
                    </div>
                    <code>{serviceAddress()}</code>
                    <p>
                      已运行{' '}
                      {info.uptime < 60
                        ? '不足 1 分钟'
                        : info.uptime < 3600
                          ? Math.floor(info.uptime / 60) + ' 分钟'
                          : Math.floor(info.uptime / 3600) +
                            ' 小时 ' +
                            Math.floor((info.uptime % 3600) / 60) +
                            ' 分钟'}{' '}
                      · {info.paired ? '网页已授权' : '本机直连'}
                    </p>
                    <button className="link-btn" onClick={() => choose('access')}>
                      {info.paired ? '管理网页连接' : '连接网页版'}
                      <ArrowRight size={15} />
                    </button>
                    <div className="control-network" aria-hidden>
                      <Monitor />
                      <span />
                      <Server />
                    </div>
                  </div>
                  {info.paired ? (
                    <BackendLink />
                  ) : (
                    <BackendUpdate
                      version={info.version}
                      status={info.update}
                      manager={manager}
                      blocked={
                        unsaved
                          ? '请先保存学习记录。'
                          : working || transfer
                            ? '请等当前任务完成后再升级。'
                            : ''
                      }
                      reconnecting={reconnecting}
                      refresh={check}
                    />
                  )}
                  <div className="control-metrics">
                    <button onClick={() => choose('courses')}>
                      <span>课程 / 资料</span>
                      <b>
                        {active.length} <em>/ {info.documents}</em>
                      </b>
                      <small>共 {info.pages.toLocaleString()} 页</small>
                    </button>
                    <button onClick={() => choose('courses')}>
                      <span>精讲 / 译文</span>
                      <b>
                        {info.lessons} <em>/ {info.translated} 页</em>
                      </b>
                      <small>{working ? working + ' 个任务处理中' : '查看任务记录'}</small>
                    </button>
                    <button onClick={() => choose('model')}>
                      <span>今日模型调用</span>
                      <b>
                        {info.usage.calls}{' '}
                        <em>{config.budget != null && config.enabled ? '/ ' + config.budget : '次'}</em>
                      </b>
                      <small>缓存命中 {info.usage.hits} 次</small>
                    </button>
                  </div>
                  <div className="panel-buttons">
                    <button className="outline-btn" disabled={!lib} onClick={() => open('new')}>
                      <FolderOpen size={16} />
                      新建课程
                    </button>
                    <button className="primary-btn" disabled={!lib} onClick={() => open('import')}>
                      <FileUp size={16} />
                      导入资料
                    </button>
                    {ready && (
                      <>
                        <button className="outline-btn" onClick={() => open('studio')}>
                          <Sparkles size={16} />
                          制作精讲
                        </button>
                        <button className="outline-btn" onClick={() => open('translate')}>
                          <Languages size={16} />
                          全文翻译
                        </button>
                      </>
                    )}
                    <button className="outline-btn" disabled={!lib} onClick={() => open('package')}>
                      <FileArchive size={16} />
                      课程包
                    </button>
                  </div>
                  {course && (
                    <button className="active-class" onClick={() => choose('courses')}>
                      当前课程 · {course.name}
                      <ArrowRight size={15} />
                    </button>
                  )}
                  <ImportProgress jobs={lib?.jobs || []} />
                  {transfer && <ModelProgress transfer={transfer} />}
                  {!!running.length && jobsList(running)}
                  {manager && (
                    <a className="active-class" href={manager} target="_blank" rel="noopener">
                      <Power size={16} />
                      管理启动器 · 登录自启、闲置退出、更新与卸载
                      <ArrowRight size={16} />
                    </a>
                  )}
                  <Disclosure title="运行环境" icon={Server} hint={'可用空间 ' + size(info.free)}>
                    <div className="control-tools">
                      <div>
                        <Power />
                        <span>运行时</span>
                        <strong>Python {info.python}</strong>
                      </div>
                      <div>
                        <BookOpen />
                        <span>文档转换</span>
                        <strong>{info.office || '未检测到 Office 或 LibreOffice'}</strong>
                      </div>
                      <div>
                        <Workflow />
                        <span>MCP 桥接</span>
                        <strong>{info.node ? '已检测到 Node.js' : '需要 Node.js 24'}</strong>
                      </div>
                      <button onClick={() => choose('model')}>
                        <Bot />
                        <span>生成模型</span>
                        <strong>{modelLabel(config)}</strong>
                        <ArrowRight />
                      </button>
                      <button onClick={() => choose('offline')}>
                        <Cpu />
                        <span>离线翻译</span>
                        <strong>
                          {info.engines.filter((m) => m.ready).length} / {info.engines.length} 已就绪
                        </strong>
                        <ArrowRight />
                      </button>
                      <div>
                        <HardDrive />
                        <span>磁盘空间</span>
                        <strong>
                          可用 {size(info.free)} / {size(info.capacity)}
                        </strong>
                      </div>
                    </div>
                  </Disclosure>
                  <div className="control-bottom">
                    <DownloadLink
                      className="link-quiet"
                      href={downloadKit}
                      download="LectureLens-Backend.zip"
                    >
                      <Download size={15} />
                      下载后端
                    </DownloadLink>
                    <button className="link-quiet" disabled={!lib} onClick={() => open('preferences')}>
                      <Settings2 size={16} />
                      学习设置
                    </button>
                  </div>
                </>
              )}
              {section === 'access' && <Access info={info} refresh={check} unsaved={unsaved} />}
              {section === 'model' && <ModelSettings value={config} apply={apply} />}
              {section === 'offline' && (
                <>
                  <Offline info={info} />
                  <button className="primary-btn" disabled={!ready} onClick={() => open('translate')}>
                    打开全文翻译
                    <ArrowRight size={16} />
                  </button>
                </>
              )}
              {section === 'agent' && (
                <>
                  <p className="panel-note">
                    让支持 MCP 的 Agent
                    读取指定课程、编排互动页面、校验引证和保存草稿。先选择课程，再复制对应配置。
                  </p>
                  {!info.node && <p className="form-error">请在本机安装 Node.js 24 后重启服务。</p>}
                  {course && (
                    <div className="control-callout">
                      <Workflow size={24} />
                      <div>
                        <strong>{course.name}</strong>
                        <p>当前课程 · 可单独授权原图与打包</p>
                      </div>
                    </div>
                  )}
                  <div className="panel-buttons">
                    <button className="primary-btn" disabled={!ready} onClick={() => open('agent')}>
                      配置 Agent 或预览草稿
                      <ArrowRight size={16} />
                    </button>
                    <button
                      className="outline-btn"
                      disabled={!lib}
                      onClick={() => open(active.length ? 'library' : 'import')}
                    >
                      {active.length ? '切换课程' : '导入资料'}
                    </button>
                  </div>
                </>
              )}
              {section === 'courses' && (
                <>
                  <div className="panel-buttons">
                    <button className="primary-btn" disabled={!lib} onClick={() => open('import')}>
                      <FileUp size={16} />
                      导入资料
                    </button>
                    <button className="outline-btn" disabled={!lib} onClick={() => open('library')}>
                      管理课程
                    </button>
                    <button className="outline-btn" disabled={!ready} onClick={() => open('manage')}>
                      管理当前资料
                    </button>
                  </div>
                  <div className="control-courses">
                    {active.map((c) => (
                      <button key={c.id} onClick={() => switchCourse(c.id)}>
                        <BookOpen size={17} />
                        <strong>{c.name}</strong>
                        {c.id === course?.id && <small>当前</small>}
                        <span>
                          {c.decks} 份 · {c.pages} 页
                        </span>
                        <ArrowRight size={15} />
                      </button>
                    ))}
                  </div>
                  {active.length > 0 && <p className="panel-note">原始资料共 {size(info.sourceBytes)}</p>}
                  <h3>
                    <Activity size={18} />
                    任务记录
                  </h3>
                  <ImportProgress jobs={lib?.jobs || []} latest />
                  {importing.map((j) => (
                    <button className="control-import" key={j.id} onClick={() => open('import')}>
                      {j.filename} · {j.message} <ArrowRight size={14} />
                    </button>
                  ))}
                  {!jobs.length && !importing.length && (
                    <p className="panel-note">
                      还没有生成任务。导入资料后，从「精讲工坊」或「全文翻译」开始。
                    </p>
                  )}
                  {jobsList(jobs)}
                </>
              )}
              {actionError && (
                <p className="form-error" role="alert">
                  {actionError}
                </p>
              )}
            </>
          )}
        </section>
      </div>
    </Modal>
  )
}
