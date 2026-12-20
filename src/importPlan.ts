import type { Library } from './model'

export type UploadFile = File & { project?: { file: File; path: string }[] }
const sources = [
  'c',
  'h',
  'cpp',
  'hpp',
  'cc',
  'cxx',
  'cs',
  'java',
  'py',
  'rs',
  'go',
  'js',
  'ts',
  'sql',
  'm',
  'r',
  'v',
  'sv',
  'scala',
  'kt',
  'asm',
]
const texts = [...sources, 'md', 'markdown', 'txt']
const images = ['png', 'jpg', 'jpeg', 'webp']
const formats = ['ppt', 'pptx', 'pdf', 'doc', 'docx', 'epub', 'zip', ...images, ...texts]
const bookFormats = ['epub', 'pdf', 'doc', 'docx', 'txt', 'md', 'markdown']
export const acceptFiles = formats.map((s) => '.' + s).join(',')
export const acceptBooks = bookFormats.map((s) => '.' + s).join(',')
const ignore =
  /^(?:\.|~\$|node_modules$|__pycache__$|__macosx$|vendor$|target$|dist$|build$|venv$|cmakefiles$|(?:credentials?|passwords?|secrets?|tokens?|id_rsa)(?:[.-]|$))/i
const labFolder =
  /(?:实验(?!室)|上机|实训|课程设计|(?:^|[^a-z])(?:labs?|laboratory|practicum|experiment|exp\d)(?![a-z]))/i
export function folderOf(f: File) {
  return (f.webkitRelativePath || '').replace(/\\/g, '/').split('/').slice(0, -1).join('/')
}

/** A lab folder becomes one read-only document. Never include executables,
 * build products or shell scripts. Nothing is read until the user submits. */
export function prepareFiles(inputs: File[], booksOnly = false) {
  const result: UploadFile[] = []
  const projects = new Map<string, { file: File; path: string }[]>()
  const archives = new Map<File, string>()
  let skipped = 0
  for (const file of inputs) {
    const folder = folderOf(file)
    const dirs = folder ? folder.split('/') : []
    const ext = file.name.toLowerCase().split('.').at(-1)!
    if (
      !file.name.includes('.') ||
      !(booksOnly ? bookFormats : formats).includes(ext) ||
      [...dirs, file.name].some((s) => ignore.test(s))
    ) {
      skipped++
      continue
    }
    if (booksOnly) {
      result.push(file)
      continue
    }
    const at = dirs.findLastIndex((x) => labFolder.test(x))
    const root = dirs.slice(0, at + 1).join('/')
    if (root && texts.includes(ext)) {
      const path = [...dirs.slice(at + 1), file.name].join('/')
      const files = projects.get(root) || []
      files.push({ path, file })
      projects.set(root, files)
    } else if (folder && ext === 'zip') {
      if (root || labFolder.test(file.name)) archives.set(file, root)
      else skipped++
    } else if (
      folder &&
      (sources.includes(ext) ||
        (images.includes(ext) &&
          dirs.some((s) => /^(?:assets|images?|img|icons?|static|figures?)$/i.test(s))))
    ) {
      skipped++
    } else result.push(file)
  }
  for (const [file, root] of archives) {
    // Prefer the live source over packaged copies of the same assignment.
    if (projects.has(root) && /^(?:answers?|solutions?|submit|提交|源码|lab\d*)\.zip$/i.test(file.name))
      skipped++
    else result.push(file)
  }
  for (const [root, project] of projects) {
    const dirs = root.split('/')
    const name = dirs.pop()! + '.zip'
    const file: UploadFile = new File([], name, { type: 'application/zip' })
    Object.defineProperty(file, 'webkitRelativePath', { value: [...dirs, name].join('/') })
    file.project = project.sort((a, b) => compare.compare(a.path, b.path))
    result.push(file)
  }
  return { files: result.sort(byFileName), skipped }
}

/** webkitRelativePath starts with the selected folder, never an absolute path.
 *  'semester' maps the root to a group; 'library' starts one level below it.
 *  Files outside this structure stay visible for a separate decision. */
export type FolderMode = 'single' | 'semester' | 'library'
type Folder = { group: string; course: string }
type Target = Folder & { id?: string; files: UploadFile[] }
export type Bucket = Folder & {
  key: string
  files: UploadFile[]
  status: '新建' | '追加' | '已归档'
  into?: Folder & { id: string }
}

const compare = new Intl.Collator('zh-CN', { numeric: true })
export const byFileName = (a: File, b: File) => compare.compare(a.name, b.name)
const fold = (s: string) => s.replace(/[A-Z]/g, (x) => x.toLowerCase())
const labels = (group: string, course: string) => JSON.stringify([fold(group), course])

export function folderPlan(
  files: UploadFile[],
  lib: Library,
  mode: FolderMode,
  choices: Record<string, string> = {},
) {
  const sections = new Map<string, Bucket>()
  const loose: UploadFile[] = []
  const groupsById = new Map(lib.groups.map((g) => [g.id, g.name]))
  const courses = lib.courses.map((c) => ({
    id: c.id,
    group: groupsById.get(c.gid) || '',
    course: c.name,
    archived: c.archived,
  }))
  const existing = new Map(courses.map((c) => [labels(c.group, c.course), c]))
  const byId = new Map(courses.map((c) => [c.id, c]))
  let depth = 0
  for (const file of files) {
    const parts = (file.webkitRelativePath || file.name).split(/[\\/]/).slice(0, -1)
    depth = Math.max(parts.length, depth)
    const offset = mode === 'library' ? 1 : 0
    const group = parts[offset]?.trim(),
      course = parts[offset + 1]?.trim()
    if (mode === 'single' || !group || !course) {
      loose.push(file)
      continue
    }
    const key = labels(group, course)
    let bucket = sections.get(key)
    if (!bucket) {
      const into = choices[key] ? byId.get(choices[key]) : undefined
      const parent = into || existing.get(key)
      bucket = {
        key,
        group,
        course,
        into,
        files: [],
        status: parent ? (parent.archived ? '已归档' : '追加') : '新建',
      }
      sections.set(key, bucket)
    }
    bucket.files.push(file)
  }
  const buckets = Array.from(sections.values()).sort(
    (a, b) => compare.compare(a.group, b.group) || compare.compare(a.course, b.course),
  )
  // Distinct source directories may point at one existing course. Upload in
  // one natural order and do not create a second destination for an alias.
  const merged = new Map<string, Target>()
  for (const bucket of buckets) {
    bucket.files.sort(byFileName)
    const { group, course } = bucket.into || bucket
    const key = labels(group, course)
    const previous = merged.get(key)
    if (previous) previous.files.push(...bucket.files)
    else merged.set(key, { group, course, id: existing.get(key)?.id, files: [...bucket.files] })
  }
  const targets = Array.from(merged.values())
  for (const target of targets) target.files.sort(byFileName)
  const groups = new Set(targets.map((b) => fold(b.group))).size
  const count = files.length - (mode === 'single' ? 0 : loose.length)
  return {
    depth,
    buckets,
    targets,
    groups,
    count,
    loose,
    blocked: buckets.some((b) => b.status === '已归档'),
  }
}
