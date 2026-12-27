// Keep MCP optional at runtime. The downloaded backend needs only the Node
// executable for these bridges, not npm, a global SDK or a module registry.
import { rolldown } from 'rolldown'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { relative, join } from 'node:path'
import { ZipWriter, Uint8ArrayWriter, Uint8ArrayReader } from '@zip.js/zip.js/index-native.js'

const archive = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 6 })
const root = 'LectureLens/'
const encode = new TextEncoder()
const inventory = []
async function add(name, bytes) {
  inventory.push(name)
  await archive.add(
    root + name,
    new Uint8ArrayReader(typeof bytes === 'string' ? encode.encode(bytes) : bytes),
  )
}

// Never zip the working tree. Only tracked backend files and the fresh,
// isolated Vite client build can enter the download.
const sources = execFileSync(
  'git',
  [
    'ls-files',
    '-z',
    '--',
    'server/*.py',
    'server/ocr.ps1',
    'materials/*.guide',
    'materials/*.terms',
    'materials/*.tsv',
  ],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter((name) =>
    /^(server\/[a-z_0-9]+\.py|server\/ocr\.ps1|materials\/(\d\d|exam)\.(guide|terms)|materials\/(translation|compiler-(context|cues|goals|implicit|notes|rules|sources|visual))\.tsv)$/.test(
      name,
    ),
  )
for (const required of [
  'server/api.py',
  'server/lens.py',
  'server/lens_routes.py',
  'server/control.py',
  'server/updates.py',
  'server/portable.py',
  'server/author.py',
  'server/author_routes.py',
  'server/llama_translate.py',
  'server/pdf_layout.py',
  'server/narrative.py',
  'server/ocr.ps1',
  'materials/translation.tsv',
]) {
  if (!sources.includes(required)) throw Error('Missing tracked file: ' + required)
}
for (const path of [
  ...sources,
  'start.py',
  'requirements.txt',
  'requirements-mt.txt',
  'server/runtime.lock.json',
  '启动学习平台.cmd',
  '安装离线英译中.cmd',
  'src/term-context.json',
  'src/term-case.json',
  'src/homework-rules.json',
  'docs/本机使用.md',
  'docs/Windows部署.md',
  'docs/Agent编排.md',
  'docs/课程包.md',
]) {
  const bytes = await readFile(path)
  await add(path, path.endsWith('.cmd') ? bytes.toString('utf8').replace(/\r?\n/g, '\r\n') : bytes)
}
await add('PREBUILT', 'LectureLens · prebuilt web client\n')
await add('先读我.txt', '\ufeff' + (await readFile('docs/后端启动.txt', 'utf8')))
// The reader and local service share one UI. The course's large static reference
// files live on Pages; they are not needed to install the local service.
const ui = 'dist-pages/'
const files = (await readdir(ui, { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile())
  .map((f) => relative(ui, join(f.parentPath, f.name)).replaceAll('\\', '/'))
for (const name of ['index.html', 'mark.svg', 'wake.js', 'third-party.md', 'pdfjs/LICENSE']) {
  if (!files.includes(name)) throw Error('Missing client asset: ' + name)
}
for (const path of files.sort()) {
  if (path.startsWith('compiler-originals/')) continue
  if (
    !/^(index\.html|mark\.svg|wake\.js|third-party\.md|assets\/[\w.-]+\.(?:css|m?js|woff2?|ttf|svg|png)|pdfjs\/(?:LICENSE|(?:iccs|cmaps|wasm|standard_fonts)\/[\w.-]+))$/.test(
      path,
    )
  )
    throw Error('Unexpected client asset: ' + path)
  await add('dist/' + path, await readFile(ui + path))
}
const build = await rolldown({
  input: ['scripts/model-client.mjs', 'scripts/lecture-mcp.mjs'],
  platform: 'node',
  onLog(level, log, forward) {
    if (log.code === 'UNRESOLVED_IMPORT') throw Error(log.message)
    forward(level, log)
  },
})
try {
  const { output: files } = await build.generate({
    format: 'esm',
    entryFileNames: '[name].mjs',
    chunkFileNames: 'shared-[name].mjs',
  })
  const packages = new Set()
  for (const file of files)
    if (file.type === 'chunk') {
      await add('scripts/' + file.fileName, file.code)
      for (const id of Object.keys(file.modules)) {
        const match = id.replaceAll('\\', '/').match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)/)
        if (match) packages.add(match[1])
      }
    }
  const notices = []
  for (const path of [...packages].sort()) {
    const pkg = JSON.parse(await readFile(path + '/package.json', 'utf8'))
    const license = (await readdir(path)).filter((n) => /^(?:licen[cs]e|notice|copying)(?:[-.].*)?$/i.test(n))
    if (!license.length) throw Error('Missing license for ' + pkg.name)
    const texts = await Promise.all(license.map((name) => readFile(path + '/' + name, 'utf8')))
    notices.push(pkg.name + ' ' + pkg.version + ' (' + pkg.license + ')\n\n' + texts.join('\n'))
  }
  await add('scripts/THIRD-PARTY.txt', notices.join('\n\n--------------------\n\n'))
} finally {
  await build.close()
}
// The updater owns only files listed by this exact build, never the whole
// installation directory. Commit ids identify builds but cannot order them.
const version = (
  process.env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' })
).slice(0, 12)
const buildNumber = Number(process.env.GITHUB_RUN_NUMBER || 0)
await add('release.json', JSON.stringify({ version, build: buildNumber, files: inventory }))
const bundle = await archive.close()
await writeFile('dist-pages/LectureLens-Backend.zip', bundle)
console.log('Backend ZIP:', (bundle.byteLength / 1024 ** 2).toFixed(1), 'MiB')
