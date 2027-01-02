import { reader } from './lens/portable'
import { importTotals } from './importTotals'
import { Gateway, ServiceButton } from './control/Connect'
import { WorkspaceTools } from './control/WorkspaceTools'
import { firstVisit, Tour } from './control/Tour'
import { Setup, setupRequest } from './control/Setup'
import { enableWake, hosted, linked, needsLink, serviceAddress } from './service'
import { useCloud } from './sync/Cloud'
import { askLens } from './lens/assistant'
import { withHomework } from './homework'
import { Contents, ExportDialog } from './lens/Package'
import { preferences } from './preferences'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  CloudOff,
  FileUp,
  FileArchive,
  LibraryBig,
  FolderOpen,
  Search,
  BookOpen,
  NotebookPen,
  GalleryVerticalEnd,
  BookA,
  Plus,
  AlertCircle,
  LoaderCircle,
  Map as MapIcon,
  Sparkles,
} from 'lucide-react'
import {
  type Book,
  type Course,
  type Library,
  type Place,
  type Stage,
  type Panel,
  type Route,
  type ModelConfig,
  type Term,
  type Study,
  type Answer,
  type Exchange,
  type Region,
  type AskOptions,
  type UserChat,
  type DialogName,
  RoomContext,
  api,
  errorText,
  readRoute,
  routeHash,
  resolvePlace,
  placeKey,
  isBusy,
  lessonPlace,
  resume,
  sequenceSize,
} from './model'
import { StudioDialog, useStudio } from './studio/Studio'
import { withReasoning } from './studio/reasoning'
import { clearConnections, remember, saveTranslation } from './studio/profiles'
import { live, lessonTerm, type Topic } from './studio/types'
import { Blank, Brand, Spinner } from './common'
import type { CourseExercise } from './practice/courseExamples'
import { Jump, StudyView, SourceShelf } from './Study'
import { isPaper } from './exam/paperIndex'
import { turnRecap } from './summary/outline'
import { Materials } from './Materials'
import { corrected, withReadings } from './pageMarks'
import { BrowseTerms, ReviewView, NotesView, SearchDialog } from './Explore'
import { CourseManager, ImportDialog, Settings, EditTerm, Shortcuts, ManageDecks } from './Dialogs'
import { StudyPaths } from './practice/Paths'
import { AtlasProvider } from './atlas/model'
import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-sc'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './styles.css'
import './slides.css'
import './explore.css'
import './responsive.css'
import './practice/workshop.css'
import './region.css'
import './materials.css'
import './atlas/atlas.css'
import './studio/studio.css'

const Workshop = lazy(() => import('./practice/Workshop'))
const CompilerReader = lazy(() => import('../site/main'))
const KnowledgeMap = lazy(() => import('./atlas/KnowledgeMap'))
const Control = lazy(() => import('./control/Control'))

const tabs = [
  { id: 'study', title: '课件学习', icon: BookOpen },
  { id: 'map', title: '知识地图', icon: MapIcon },
  { id: 'materials', title: '资料库', icon: FolderOpen },
  { id: 'terms', title: '术语库', icon: BookA },
  { id: 'review', title: '复习室', icon: GalleryVerticalEnd },
  { id: 'notes', title: '收藏与笔记', icon: NotebookPen },
] as const

let localModel: ModelConfig | undefined
function loadModel(): ModelConfig {
  const defaults = { url: '', name: '', key: '', budget: 15, enabled: false }
  try {
    if (localModel) return localModel
    if (hosted) return withReasoning(defaults)
    const options = JSON.parse(preferences.get('ll:model') || '{}')
    return withReasoning({ ...defaults, ...options, key: '', enabled: false })
  } catch {
    return withReasoning(defaults)
  }
}

function useNarrow(limit: number) {
  const [narrow, set] = useState(() => window.innerWidth <= limit)
  useEffect(() => {
    const query = matchMedia('(max-width: ' + limit + 'px)')
    const handler = () => set(query.matches)
    query.addEventListener('change', handler)
    handler()
    return () => query.removeEventListener('change', handler)
  }, [limit])
  return narrow
}

// Write small, independent keys in order. A failed write is retained for a manual retry.
function useRecords() {
  const [records, update] = useState<Record<string, Study>>({})
  const [unsaved, setError] = useState(false)
  const [markEpoch, markChanged] = useState<Record<string, number>>({})
  const queue = useRef<Record<string, Study>>({})
  const sending = useRef(false)
  const sync = useCallback(async () => {
    if (sending.current) return
    sending.current = true
    try {
      while (Object.keys(queue.current).length) {
        const id = Object.keys(queue.current)[0]
        const current = queue.current[id]
        delete queue.current[id]
        try {
          await api('course/' + id + '/study', current)
          if ('pageMarks' in current) markChanged((m) => ({ ...m, [id]: (m[id] || 0) + 1 }))
        } catch {
          queue.current[id] = { ...current, ...queue.current[id] }
          setError(true)
          return
        }
      }
      setError(false)
    } finally {
      sending.current = false
    }
  }, [])
  const write = useCallback(
    (cid: string, patch: Study) => {
      update((prev) => ({ ...prev, [cid]: { ...prev[cid], ...patch } }))
      queue.current[cid] = { ...queue.current[cid], ...patch }
      void sync()
    },
    [sync],
  )
  const init = useCallback(
    (cid: string, state: Study) => update((old) => ({ ...old, [cid]: old[cid] || state })),
    [],
  )
  useEffect(() => {
    if (!unsaved) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [unsaved])
  return { records, write, init, unsaved, sync, markEpoch }
}

export default function App() {
  const [lib, setLib] = useState<Library>()
  const [book, setBook] = useState<Book>()
  const [route, changeRoute] = useState<Route>(readRoute)
  const [revision, reload] = useState(0)
  const [error, setError] = useState('')
  const [message, say] = useState('')
  const timer = useRef(0)
  const [startup, resetRequest] = useState(setupRequest)
  const [aiEntry] = useState(() => !!reader && !needsLink() && new URLSearchParams(location.search).has('ai'))
  const [modal, setModal] = useState<DialogName>(() => {
    if (reader) return aiEntry ? 'settings' : ''
    if (new URLSearchParams(location.search).has('backend')) return 'backend'
    if (startup.setup) return 'setup'
    if (startup.newCourse) return 'new'
    if (!linked() && firstVisit(preferences.get('ll:course') || '')) return 'tour'
    return ''
  })
  useEffect(() => {
    if (reader || (!startup.setup && !startup.newCourse)) return
    const url = new URL(location.href)
    if (startup.engine) {
      preferences.set('ll:cpu-engine', startup.engine)
      saveTranslation()
    }
    for (const key of ['setup', 'new', 'provider', 'effort', 'translation', 'models'])
      url.searchParams.delete(key)
    history.replaceState(null, '', url)
  }, [startup])
  useEffect(() => {
    if (modal !== 'backend' && !reader) {
      const url = new URL(location.href)
      if (url.searchParams.has('backend')) {
        url.searchParams.delete('backend')
        history.replaceState(null, '', url)
      }
    }
  }, [modal])
  const [draftId, setDraftId] = useState(() => {
    if (reader) return
    const value = new URLSearchParams(location.search).get('draft')
    return value && /^[a-z0-9-]+$/.test(value) ? value : undefined
  })
  const [edit, setEdit] = useState<Term>()
  const [exercise, setExercise] = useState<{ source: CourseExercise; page: number }>()
  const [config, setConfig] = useState(loadModel)
  const [pending, prepare] = useState<{ ids: string[]; what: Topic; ready?: boolean }>()
  const [chats, setChats] = useState<UserChat>({})
  const [selected, select] = useState('')
  const [panel, setPanel] = useState<Panel>(aiEntry ? 'chat' : 'terms')
  const [marked, setMarked] = useState(() => !!reader || preferences.get('ll:mark') !== 'off')
  const [immersive, setImmersive] = useState(false)
  const [left, setLeft] = useState(true)
  const [right, setRight] = useState(true)
  const [drawer, setDrawer] = useState<'' | 'l' | 'r'>('')
  const mobile = useNarrow(980)
  const { records, write, init, unsaved, sync, markEpoch } = useRecords()
  const librarySeq = useRef(0)
  const refresh = useCallback(async (poll = false) => {
    const seq = ++librarySeq.current
    try {
      const response = await api<Library>(poll ? 'library?poll' : 'library')
      if (seq === librarySeq.current) setLib(response)
    } catch (e) {
      if (seq === librarySeq.current) setError(errorText(e))
    }
  }, [])
  useEffect(() => {
    void refresh()
  }, [refresh])
  const imports = useMemo(() => importTotals(lib?.jobs || []), [lib?.jobs])
  const busy = imports?.remaining || 0
  useEffect(() => {
    if (!busy) return
    const handle = setInterval(() => void refresh(true), 1250)
    return () => clearInterval(handle)
  }, [busy, refresh])
  useEffect(() => {
    if (lib?.launcher) void enableWake(lib.launcher)
  }, [lib?.launcher])
  const activeCourses = lib?.courses.filter((c) => !c.archived) || []
  const course =
    activeCourses.find((c) => c.id === route.cid) ||
    activeCourses.find((c) => !reader && c.id === preferences.get('ll:course')) ||
    activeCourses[0]
  const cid = course?.id || ''
  const loadStudioBook = useCallback(async () => {
    if (!cid) return
    const value = withHomework(await api<Book>('course/' + cid))
    setBook((old) => (old?.id === cid ? value : old))
  }, [cid])
  const { studio, syncStudio } = useStudio(reader ? '' : cid, loadStudioBook, refresh)
  const apply = (value: ModelConfig) => {
    if (value.enabled) remember(value)
    else clearConnections()
    setConfig(value)
    localModel = value.enabled ? value : undefined
    if (linked()) return
    preferences.set(
      'll:model',
      JSON.stringify({
        url: value.url,
        name: value.name,
        budget: value.budget,
        provider: value.provider,
        mcpModel: value.mcpModel,
        mcpRequired: value.mcpRequired,
        codexModel: value.codexModel,
        reasoningEffort: value.reasoningEffort,
        maxCompletionTokens: value.maxCompletionTokens,
        temperature: value.temperature,
        capabilities: value.capabilities,
      }),
    )
  }
  const state = records[cid] || {}
  const notice = useCallback((text: string) => {
    clearTimeout(timer.current)
    say(text)
    timer.current = window.setTimeout(() => say(''), 2800)
  }, [])
  useEffect(() => {
    if (!cid) {
      setBook(undefined)
      return
    }
    let stale = false
    if (!reader && !linked()) preferences.set('ll:course', cid)
    setError('')
    Promise.all([api<Book>('course/' + cid), api<Study>('course/' + cid + '/study')])
      .then(([b, info]) => {
        if (!stale) {
          init(cid, info)
          setBook(withHomework(b))
        }
      })
      .catch((e) => {
        if (!stale) setError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [cid, course?.revision, revision, init])
  const activeBook = useMemo(
    () => (book?.id === cid ? withReadings(corrected(book, state.pageMarks)) : undefined),
    [book, cid, state.pageMarks],
  )
  const here = activeBook?.decks.length
    ? resolvePlace(activeBook, (route.cid === cid ? route.place : undefined) || state.last)
    : undefined
  const classic =
    reader?.compiler && route.stage === 'study' && here?.place.mode === 'guide' && !!here.deck.code
  const terms = useMemo(() => {
    const base = new Map(activeBook?.terms.map((t) => [t.name, t]) || [])
    if (here?.place.summary || here?.place.ppt) {
      for (const a of here.deck.lessons || [])
        for (const t of a.terms) {
          if (here.place.ppt && t.page !== here.page.n) continue
          const prior = base.get(t.name)
          if (!prior || (!prior.lesson && ['definition', 'scan', 'excerpt'].includes(prior.source)))
            base.set(t.name, lessonTerm(t, here.deck.id, a.id))
        }
    }
    if (route.stage === 'study' && here?.article)
      for (const entry of here.article.terms) {
        const existing = base.get(entry.name)
        if (!existing || ['definition', 'scan', 'excerpt'].includes(existing.source))
          base.set(entry.name, lessonTerm(entry, here.deck.id, here.article.id))
      }
    return base
  }, [activeBook, here?.article, here?.deck, here?.place.summary, here?.place.ppt, here?.page.n, route.stage])
  const progress = useMemo(() => {
    let done = 0,
      total = 0
    for (const d of activeBook?.decks || []) {
      if (d.kind !== 'lecture') continue
      for (let i = 1; i <= d.guides.length; i++) {
        total++
        if (state['done:' + d.id + ':guide:' + i]) done++
      }
    }
    return { done, total }
  }, [state, activeBook])
  const key = here ? placeKey(here.place) : ''
  const cloud = useCloud({
    scope:
      !here || !records[cid]
        ? undefined
        : !reader
          ? 'local:' + serviceAddress() + ':' + cid
          : reader.online
            ? 'public:' + cid
            : reader.shelfKey
              ? 'shelf:' + reader.shelfKey
              : undefined,
    course: cid,
    name: course?.name || '',
    current: () => state,
    apply: (patch) => write(cid, patch),
    resume: (place) => {
      const deck = activeBook?.decks.find((d) => d.id === place.deck)
      if (
        !deck ||
        (key === placeKey(place) &&
          here?.place.step === place.step &&
          here?.place.ppt === place.ppt &&
          route.stage === 'study')
      )
        return
      const title =
        place.mode === 'lesson'
          ? deck.lessons?.find((a) => a.id === place.article)?.title
          : place.mode === 'guide'
            ? deck.guides[place.n - 1]?.title
            : deck.title + ' · 第 ' + place.n + ' 页'
      if (title) return { title, go: () => go(place) }
    },
  })
  const save = (patch: Study) => {
    if (!cid) return
    cloud.record(patch)
    write(cid, patch)
  }
  const openedCourse = useRef('')
  const sendRoute = useCallback((next: Route, replace = false) => {
    const url = routeHash(next)
    if (url !== location.hash) {
      if (replace) history.replaceState(null, '', url)
      else history.pushState(null, '', url)
    }
    changeRoute(next)
    setDraftId(undefined)
    setDrawer('')
    setModal('')
    select(next.term || '')
  }, [])
  useEffect(() => {
    const onBack = () => {
      const r = readRoute()
      changeRoute(r)
      select(r.term || '')
      setModal('')
      setDrawer('')
      setImmersive(false)
    }
    addEventListener('popstate', onBack)
    return () => removeEventListener('popstate', onBack)
  }, [])
  useEffect(() => {
    if (!here || !cid) return
    const opening = openedCourse.current !== cid
    openedCourse.current = cid
    if (draftId) {
      const clean = new URL(location.href)
      clean.searchParams.delete('draft')
      history.replaceState(null, '', clean)
      setModal('studio')
      return
    }
    if (route.stage === 'study') {
      if (
        route.cid !== cid ||
        !route.place ||
        placeKey(route.place) !== key ||
        route.place.step !== here.place.step ||
        route.place.ppt !== here.place.ppt ||
        route.place.summary !== here.place.summary
      ) {
        const next: Route = { cid, stage: 'study', place: here.place }
        history.replaceState(null, '', routeHash(next))
        changeRoute(next)
      }
      if (
        !here.place.summary &&
        (!state.last ||
          placeKey(state.last) !== key ||
          state.last.step !== here.place.step ||
          state.last.ppt !== here.place.ppt ||
          !state['read:' + here.deck.id])
      ) {
        const patch: Study = {
          last: here.place,
          ...(reader?.compiler && here.article ? { lastDeep: here.place } : {}),
          ['read:' + here.deck.id]: here.place,
          ...(here.deck.kind === 'lecture' ? { lastLecture: here.place } : {}),
        }
        // Opening a stale tab must not bump its position ahead of the
        // newer one on another device before the first pull.
        if (opening) write(cid, patch)
        else save(patch)
      }
      const tab = route.term
      select(tab || '')
      if (tab) {
        setPanel('terms')
        setRight(true)
      }
    }
    document.title =
      course.name +
      ' · ' +
      (here.place.summary === 'chapter'
        ? '本章总结'
        : here.place.summary === 'section'
          ? '本节总结'
          : isPaper(here.place.summary)
            ? '往年原题'
            : here.place.summary === 'exam'
              ? '考点精讲'
              : tabs.find((t) => t.id === route.stage)?.title || '课件学习') +
      ' | LectureLens'
  }, [
    key,
    here?.place.step,
    here?.place.ppt,
    here?.place.summary,
    cid,
    route.stage,
    route.term,
    course?.name,
  ])
  useEffect(() => {
    setImmersive(false)
    setDrawer('')
    if (!reader) setPanel('terms')
  }, [cid])
  useEffect(() => {
    setDrawer('')
  }, [mobile])
  const navigate = (stage: Stage, term?: string) => {
    if (!cid || !here) {
      setModal('import')
      return
    }
    setImmersive(false)
    const lectures = activeBook!.decks.filter((d) => d.kind === 'lecture')
    let place = here.place
    if (stage === 'study' && here.deck.kind !== 'lecture' && lectures.length) {
      place =
        state.lastLecture && lectures.some((d) => d.id === state.lastLecture?.deck)
          ? state.lastLecture
          : resume(lectures[0], state)
    }
    if (stage === 'materials' && !term) term = here.deck.kind
    sendRoute({ cid, stage, place: stage === 'study' ? place : undefined, term })
  }
  const switchCourse = (id: string, view: Omit<Route, 'cid'> = { stage: 'study' }) => {
    setImmersive(false)
    sendRoute({ cid: id, ...view })
  }
  // Import is still local. Once the worker has classified the actual files,
  // offer a per-course disclosure instead of sending a folder on upload.
  const batches = useMemo(() => {
    if (!lib || !pending) return []
    const bucket = new Map<string, string[]>()
    for (const job of lib.jobs) {
      if (
        !pending.ids.includes(job.id) ||
        job.status !== 'done' ||
        (pending.what === 'lessons' && job.kind !== 'lecture')
      )
        continue
      if (!bucket.has(job.course)) bucket.set(job.course, [])
      bucket.get(job.course)!.unshift(job.id)
    }
    return [...bucket.entries()].map(([id, ids]) => ({
      id,
      ids,
      name: lib.courses.find((c) => c.id === id)?.name || '课程',
    }))
  }, [lib, pending])
  const enterBatch = (id: string) => {
    if (cid !== id) switchCourse(id)
    setModal(pending?.what === 'translate' ? 'translate' : 'studio')
  }
  useEffect(() => {
    if (!lib || !pending || pending.ready || lib.jobs.some((j) => pending.ids.includes(j.id) && isBusy(j)))
      return
    if (!batches.length) {
      prepare(undefined)
      notice('没有新增的适用资料，可在精讲工坊选择已有课件。')
      return
    }
    prepare({ ...pending, ready: true })
    enterBatch(batches[0].id)
  }, [pending, lib, batches])
  const go = (place: Place, term?: string, replace = false) => {
    sendRoute({ cid, stage: 'study', place, term }, replace)
    if (term) {
      setPanel('terms')
      setRight(true)
    }
  }
  const open = (dialog: DialogName, editTerm?: Term) => {
    if (dialog === 'setup') resetRequest(setupRequest())
    setEdit(editTerm)
    setExercise(undefined)
    if (reader && (dialog === 'settings' || dialog === 'preferences')) {
      if (!needsLink()) {
        void api<Library['usage']>('lens/usage')
          .then((usage) => setLib((old) => old && { ...old, usage }))
          .catch(() => {})
      }
      return setModal(dialog)
    }
    if (
      reader &&
      [
        'library',
        'setup',
        'new',
        'manage',
        'studio',
        'agent',
        'translate',
        'import',
        'bookImport',
        'custom',
      ].includes(dialog)
    )
      return setModal('package')
    setModal(dialog)
  }
  const rehearse = (example: CourseExercise, n: number) => {
    setExercise({ source: example, page: n })
    setModal(example.task.kind)
  }
  const close = () => {
    if (aiEntry && modal === 'settings') {
      const url = new URL(location.href)
      if (url.searchParams.has('ai')) {
        url.searchParams.delete('ai')
        history.replaceState(null, '', url)
        if (mobile && !classic) setDrawer('r')
      }
    }
    if (modal === 'setup') resetRequest(setupRequest())
    setModal('')
    setDraftId(undefined)
  }
  const turn = (by: number) => {
    if (!activeBook || !here) return
    const { deck, place } = here
    const { mode, n } = place
    if (place.summary) {
      go(turnRecap(deck, place, terms, by))
      return
    }
    const count = sequenceSize(deck, mode)
    const target = n + by
    if (target > 0 && target <= count) {
      go(mode === 'lesson' ? lessonPlace(deck, target) : { ...place, n: target })
      return
    }
    const peers = activeBook.decks.filter(
      (d) =>
        d.kind === deck.kind &&
        (mode !== 'lesson' || d.lessons?.length) &&
        (mode !== 'parallel' || d.translation),
    )
    const next = peers[peers.indexOf(deck) + (by > 0 ? 1 : -1)]
    if (next) {
      const to = by > 0 ? 1 : sequenceSize(next, mode)
      go(mode === 'lesson' ? lessonPlace(next, to) : { deck: next.id, mode, n: to, ppt: place.ppt })
    }
  }
  const overlay = mobile || immersive
  const showLeft = overlay ? drawer === 'l' : left
  const showRight = overlay ? drawer === 'r' : right
  const toggleLeft = () => (overlay ? setDrawer(showLeft ? '' : 'l') : setLeft(!left))
  const toggleRight = () => (overlay ? setDrawer(showRight ? '' : 'r') : setRight(!right))
  const showPanel = (p: Panel) => {
    setPanel(p)
    if (overlay) setDrawer('r')
    else setRight(true)
  }
  const selectTerm = (name: string) => {
    select(name)
    if (route.stage === 'terms') sendRoute({ cid, stage: 'terms', term: name }, true)
    else showPanel('terms')
  }
  const expand = () => {
    setDrawer('')
    setImmersive(!immersive)
  }
  const toggleMarked = () => {
    if (!reader) preferences.set('ll:mark', marked ? 'off' : 'on')
    setMarked(!marked)
  }
  const marks = classic
    ? { on: !state.noMarks, toggle: () => save({ noMarks: !state.noMarks }) }
    : { on: marked, toggle: toggleMarked }
  const term = terms.get(selected) || terms.get(here?.names[0] || '')
  const thread = cid + ':' + key
  const chat = chats[thread] || []
  // The popup can close or a different page can open while a reply is pending.
  // Update only the originating turn, not a snapshot of the whole conversation.
  const beginExchange = ({ q, model, image, region }: Exchange) => {
    const provider = model
      ? JSON.stringify([
          config.provider,
          config.url,
          config.name,
          config.mcpModel,
          config.codexModel,
          config.reasoningEffort,
          config.maxCompletionTokens,
          config.temperature,
        ])
      : undefined
    const entry: Exchange = { q, pending: true, model, provider, image, region }
    setChats((all) => ({ ...all, [thread]: [...(all[thread] || []), entry] }))
    const finish = (result: { answer: Answer } | { error: string }) => {
      setChats((all) => ({
        ...all,
        [thread]: all[thread].map((item) =>
          item === entry ? { ...entry, ...result, pending: false } : item,
        ),
      }))
      if ('answer' in result) setLib((prev) => (prev ? { ...prev, usage: result.answer.usage } : prev))
      else void refresh()
    }
    return { provider, finish }
  }
  const readingAnswer = async (q: string | undefined, request: () => Promise<Answer>, region?: Region) => {
    // Draft definitions are edits, not questions. Never send a second request
    // or add a chat prompt/history to a selection-only or crop-only request.
    if (!q) return (await request()).text
    const { finish } = beginExchange({ q, model: true, image: !!region, region })
    try {
      const answer = await request()
      finish({ answer })
      return answer.text
    } catch (error) {
      finish({ error: errorText(error) })
      throw error
    }
  }
  const ask = async (question: string, { image = false, localOnly = false, region }: AskOptions = {}) => {
    if (!here || !question.trim() || chat.some((c) => c.pending)) return
    const q = question.trim()
    showPanel('chat')
    const model = config.enabled && !localOnly
    if (
      model &&
      here.deck.sourceCode &&
      !window.confirm(
        '本页包含实验源码。向所选模型发送问题和' +
          (region ? '选区图片' : image ? '相关原文及原页图片' : '相关原文') +
          '？取消后不会发送。',
      )
    )
      return
    const { provider, finish } = beginExchange({ q, model, image: model && image, region })
    const history = region
      ? []
      : chat
          .filter((c) => c.answer && c.model && !c.region && c.provider === provider)
          .slice(-2)
          .flatMap((c) => [
            { role: 'user', content: c.q },
            { role: 'assistant', content: c.answer?.text },
          ])
    try {
      const answer = reader
        ? await askLens(here, terms, q, lib!.usage, model ? config : undefined, history)
        : await api<Answer>('course/' + cid + '/ask', {
            deck: here.deck.id,
            page: here.page.n,
            guided: here.guided && !here.article,
            lesson: here.article?.id,
            lessonStep: here.article ? here.place.step || 1 : undefined,
            selected: term?.name,
            question: q,
            region,
            history,
            model: model ? { ...config, image } : undefined,
          })
      finish({ answer })
    } catch (e) {
      finish({ error: errorText(e) })
    }
  }
  useEffect(() => {
    if (classic) return
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || modal || document.querySelector('dialog[open]')) return
      const tag = (e.target as HTMLElement).tagName
      const writing =
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || (e.target as HTMLElement).isContentEditable
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (here) open('search')
        return
      }
      if (e.key === 'Escape') {
        if (drawer) setDrawer('')
        else if (immersive) setImmersive(false)
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey || writing || !here) return
      if (e.key === '/') {
        e.preventDefault()
        open('search')
      }
      if (e.key === '?') {
        e.preventDefault()
        open('keys')
      }
      if (route.stage !== 'study' || drawer) return
      if (['ArrowRight', 'PageDown', 'ArrowLeft', 'PageUp'].includes(e.key)) {
        e.preventDefault()
        turn(['ArrowRight', 'PageDown'].includes(e.key) ? 1 : -1)
      } else if (e.key.toLowerCase() === 'f') expand()
      else if (e.key.toLowerCase() === 'g') open('jump')
      else if (e.key.toLowerCase() === 'h') toggleMarked()
      else if (e.key.toLowerCase() === 'b') {
        const k = 'bookmark:' + key
        save({ [k]: state[k] ? null : Date.now() })
        notice(state[k] ? '已取消收藏' : '已收藏本页')
      }
    }
    addEventListener('keydown', keys)
    return () => removeEventListener('keydown', keys)
  })
  const ready = !!(lib && course && here && activeBook)
  // An in-flight course is not an empty course. Wait until its current
  // document is known before resolving tabs such as the textbook shelf.
  const loading = !lib || (!!course && !activeBook)
  const globals = {
    lib: lib!,
    course,
    book: activeBook,
    refresh,
    switchCourse,
    open,
    notice,
    close,
  }
  let content: ReactNode
  if (error && !ready) {
    content = (
      <Blank icon={<CloudOff />} title="暂时无法载入课程" text={error}>
        <button
          className="primary-btn"
          onClick={() => {
            setError('')
            void refresh()
            reload((n) => n + 1)
          }}
        >
          重新连接
        </button>
      </Blank>
    )
  } else if (loading) {
    content = (
      <div className="initial">
        <Brand />
        <Spinner>正在读取本地资料…</Spinner>
      </div>
    )
  } else if (ready) {
    const group = lib.groups.find((g) => g.id === course.gid)?.name || '我的课程'
    const room = {
      ...here!,
      book: activeBook!,
      course,
      group,
      route,
      terms,
      term,
      turn,
      go,
      selectTerm,
      navigate,
      panel,
      showPanel,
      changePanel: setPanel,
      marked,
      toggleMarked,
      immersive,
      expand,
      showLeft,
      toggleLeft,
      showRight,
      toggleRight,
      mobile,
      closeDrawers: () => setDrawer(''),
      open,
      rehearse,
      notice,
      state,
      save,
      progress,
      config,
      applyModel: apply,
      usage: lib.usage,
      chat,
      ask,
      readingAnswer,
      clearChat: () => setChats((all) => ({ ...all, [thread]: [] })),
    }
    content = (
      <RoomContext.Provider value={room}>
        <AtlasProvider key={cid} epoch={markEpoch[cid] || 0} refresh={refresh}>
          {classic ? (
            <Suspense fallback={<Spinner>打开编译原理讲义…</Spinner>}>
              <CompilerReader cloudButton={cloud.button} />
            </Suspense>
          ) : route.stage === 'study' ? (
            <StudyView key={cid} />
          ) : route.stage === 'map' ? (
            <Suspense
              fallback={
                <div className="initial">
                  <Spinner>打开知识地图…</Spinner>
                </div>
              }
            >
              <KnowledgeMap key={cid} />
            </Suspense>
          ) : route.stage === 'materials' ? (
            <Materials key={cid} />
          ) : route.stage === 'terms' ? (
            <BrowseTerms key={cid} refresh={refresh} />
          ) : route.stage === 'review' ? (
            <ReviewView key={cid} />
          ) : (
            <NotesView key={cid} />
          )}
          {reader && modal === 'package' && <Contents close={close} />}
          {modal === 'search' && <SearchDialog close={close} />}
          {modal === 'custom' && <EditTerm info={edit} close={close} refresh={refresh} />}
          {modal === 'keys' && <Shortcuts close={close} />}
          {modal === 'jump' && <Jump close={close} />}
          {modal === 'sources' && <SourceShelf close={close} />}
          {modal === 'paths' && <StudyPaths close={close} />}
          {(modal === 'studio' || modal === 'translate' || modal === 'agent') && (
            <StudioDialog
              agent={modal === 'agent'}
              key={cid}
              initialDraft={draftId}
              initial={modal === 'translate' ? 'translate' : 'lessons'}
              studio={studio}
              sync={syncStudio}
              apply={apply}
              close={close}
              batches={pending?.ready ? batches : []}
              changeCourse={enterBatch}
              clearBatch={() => prepare(undefined)}
            />
          )}
          {(modal === 'regex' || modal === 'll' || modal === 'lr' || modal === 'block') && (
            <Suspense
              fallback={
                <div className="toast">
                  <Spinner>打开本地推演…</Spinner>
                </div>
              }
            >
              <Workshop
                key={modal}
                kind={modal}
                original={exercise?.source}
                reference={exercise?.page}
                close={close}
              />
            </Suspense>
          )}
        </AtlasProvider>
      </RoomContext.Provider>
    )
  } else {
    content = (
      <Blank
        icon={busy ? <LoaderCircle className="spin" /> : <FolderOpen />}
        title={busy ? '资料正在本机处理' : course ? course.name : '从第一门课开始'}
        text={
          busy
            ? '共 ' +
              imports!.total +
              ' 份资料，导入进度 ' +
              imports!.percent +
              '%。完成后会自动显示资料和术语。'
            : course
              ? '导入课程 PPT、作业、实验或教材，开始阅读。'
              : '把同学期的课程放入一个分组，整门课的资料可以一次导入。'
        }
      >
        <div className="row">
          <button className="outline-btn" onClick={() => open(course ? 'manage' : 'library')}>
            {course ? '管理资料' : '课程分组'}
          </button>
          <button className="primary-btn" onClick={() => open('import')}>
            <FileUp size={17} />
            {busy ? '查看导入进度' : '导入资料'}
          </button>
        </div>
        {course && (
          <button className="link-btn" onClick={() => open('library')}>
            切换课程
          </button>
        )}
      </Blank>
    )
  }
  return (
    <div className={'app' + (immersive ? ' immersive' : '')}>
      {!immersive && !classic && (
        <header className="topbar">
          <button
            aria-label={reader ? '查看课程包目录' : '切换课程'}
            className="brand-zone"
            disabled={!lib}
            onClick={() => open('library')}
          >
            <Brand />
          </button>
          <nav className="main-tabs" aria-label="主导航">
            {tabs.map(({ id, icon: Icon, title }) => (
              <button
                key={id}
                aria-label={title}
                disabled={loading}
                aria-current={
                  id ===
                  (route.stage === 'study' && here && here.deck.kind !== 'lecture'
                    ? 'materials'
                    : route.stage)
                    ? 'page'
                    : undefined
                }
                onClick={() => navigate(id)}
              >
                <Icon size={18} />
                <span>{title}</span>
                <span className="short-tab" aria-hidden="true">
                  {
                    {
                      study: '学习',
                      materials: '资料',
                      map: '地图',
                      terms: '术语',
                      review: '复习',
                      notes: '笔记',
                    }[id]
                  }
                </span>
              </button>
            ))}
          </nav>
          <div className="top-actions">
            <button
              className="search-btn"
              aria-label="搜索课程内容"
              title="搜索课程内容 (Ctrl+K)"
              disabled={loading}
              onClick={() => (ready ? open('search') : open('library'))}
            >
              <Search size={17} />
              <span>搜索课程内容</span>
              <kbd>Ctrl K</kbd>
            </button>
            <a className="link-quiet lens-shelf-link" aria-label="课程书架" title="课程书架" href="?lens">
              <LibraryBig size={18} />
              <span>书架</span>
            </a>
            {reader ? (
              <button
                className="primary-btn lens-index-btn"
                aria-label="课程包目录"
                title="课程包目录"
                onClick={() => open('package')}
              >
                <FileArchive size={17} />
                <span>课程包目录</span>
              </button>
            ) : (
              <>
                <button
                  className="link-quiet lens-export-btn"
                  disabled={!lib}
                  onClick={() => open('package')}
                  title="打开书架或导出 .lens 课程包"
                  aria-label="课程包"
                >
                  <FileArchive size={19} />
                  <span>课程包</span>
                </button>
                {ready && (
                  <button
                    className="studio-entry"
                    type="button"
                    onClick={() => open('studio')}
                    aria-label="精讲工坊"
                    title="制作精讲、翻译全文或查看后台进度"
                  >
                    {live(studio?.jobs[0]) ? (
                      <LoaderCircle className="spin" size={17} />
                    ) : (
                      <Sparkles size={17} />
                    )}
                    <span>{live(studio?.jobs[0]) ? '处理中' : '精讲工坊'}</span>
                  </button>
                )}
                <button
                  className="primary-btn import-btn"
                  disabled={!lib}
                  onClick={() => open('import')}
                  aria-label="导入资料"
                  title={busy ? '查看导入总进度：' + imports!.percent + '%' : '导入资料'}
                >
                  {busy ? (
                    <>
                      <span>导入中</span>
                      <b className="import-percent">{imports!.percent}%</b>
                    </>
                  ) : (
                    <>
                      <Plus size={18} strokeWidth={2.4} />
                      <span>导入资料</span>
                    </>
                  )}
                </button>
                <button
                  className="icon-btn mobile-course"
                  disabled={!lib}
                  onClick={() => open('library')}
                  aria-label="课程列表"
                >
                  <LibraryBig size={21} />
                </button>
              </>
            )}
            <WorkspaceTools
              account={cloud.button}
              service={!reader && <ServiceButton onClick={() => open('backend')} online={!!lib && !error} />}
              settings={lib && !(reader && needsLink()) ? () => open('preferences') : undefined}
              model={reader && needsLink() ? () => open('settings') : undefined}
              marks={reader ? marks : undefined}
            />
          </div>
        </header>
      )}
      {unsaved && (
        <div className="sync-alert">
          <AlertCircle size={16} />
          {reader
            ? '无法保存学习记录，请检查浏览器存储空间或重新打开课程。'
            : '学习记录未同步到本机服务，请暂时保留此页面。'}
          <button onClick={sync}>重试</button>
        </div>
      )}
      {content}
      {!reader && modal === 'tour' && <Tour close={close} create={() => setModal('new')} />}
      {!reader && !lib && error && modal === 'new' && (
        <Gateway creating close={close} connect={() => void refresh()} />
      )}
      {!reader && modal === 'package' && (
        <ExportDialog key={cid} course={course} book={activeBook} close={close} />
      )}
      {lib && modal === 'library' && <CourseManager {...globals} />}
      {!reader && lib && modal === 'setup' && (
        <Setup
          config={config}
          request={startup}
          apply={apply}
          close={close}
          finish={() => {
            resetRequest(setupRequest())
            setModal(startup.newCourse ? 'new' : '')
          }}
        />
      )}
      {lib && (modal === 'import' || modal === 'bookImport' || modal === 'new') && (
        <ImportDialog
          {...globals}
          course={modal === 'new' ? undefined : course}
          book={modal === 'new' ? undefined : activeBook}
          preset={modal === 'bookImport' ? 'textbook' : ''}
          initialPpt={modal === 'new' && startup.ppt}
          queueStudio={(ids, what) => prepare({ ids, what })}
        />
      )}
      {lib && modal === 'manage' && activeBook && <ManageDecks {...globals} book={activeBook} />}
      {lib &&
        (modal === 'settings' || modal === 'preferences') &&
        (reader && needsLink() ? (
          <Gateway
            close={close}
            purpose="ai"
            connect={() => {
              setLib({ ...lib })
              setPanel('chat')
              if (mobile && !classic) setDrawer('r')
              open('settings')
            }}
          />
        ) : (
          <Settings {...globals} config={config} apply={apply} marks={marks} direct={modal === 'settings'} />
        ))}
      {!reader && modal === 'backend' && (
        <Suspense
          fallback={
            <div className="toast">
              <Spinner>打开本机服务…</Spinner>
            </div>
          }
        >
          <Control
            lib={lib}
            course={course}
            ready={ready}
            open={open}
            close={close}
            config={config}
            apply={apply}
            refresh={refresh}
            switchCourse={switchCourse}
            unsaved={unsaved}
          />
        </Suspense>
      )}
      {message && (
        <div role="status" className="toast">
          {message}
        </div>
      )}
    </div>
  )
}

export type GlobalProps = {
  lib: Library
  course?: Course
  book?: Book
  refresh: () => Promise<void>
  switchCourse: (id: string, view?: Omit<Route, 'cid'>) => void
  close: () => void
  open: (m: DialogName) => void
  notice: (s: string) => void
}
