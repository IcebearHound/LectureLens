import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { pdfAssets } from './scripts/pdf-assets.ts'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
const windows = process.platform === 'win32'
const venv = resolve(root, windows ? '.venv/Scripts/python.exe' : '.venv/bin/python')
const python = existsSync(venv) ? venv : windows ? 'py' : 'python3'
const data = 'virtual:teaching-texts'
// Use the same release id as the downloadable backend. A copied source
// directory without Git still builds, but isn't presented as a tagged release.
const revision =
  process.env.GITHUB_SHA ||
  (existsSync(resolve(root, '.git'))
    ? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
    : '')
const version = /^[a-f0-9]{12,40}$/.test(revision) ? revision.slice(0, 12) : 'dev'

// One relocatable application, whether served at / or /LectureLens/.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  publicDir: resolve(root, 'public'),
  envDir: false,
  plugins: [
    react(),
    pdfAssets(),
    {
      name: 'reader-release',
      transformIndexHtml(html) {
        // Vite regenerates the module tag on build. Keep the saved theme in
        // place before first paint without an inline script in the local CSP.
        return {
          html:
            command === 'build'
              ? html.replace('<script type="module"', '<script type="module" blocking="render"')
              : html,
          tags: [
            {
              tag: 'meta',
              attrs: {
                name: 'lecturelens-release',
                content: version,
                'data-build': process.env.GITHUB_RUN_NUMBER || '0',
              },
            },
          ],
        }
      },
    },
    {
      name: 'public-teaching-texts',
      resolveId(id) {
        if (id === data) return '\0' + data
      },
      load(id) {
        if (id !== '\0' + data) return
        const body = execFileSync(python, ['-X', 'utf8', '-m', 'server.web_course'], {
          cwd: root,
          encoding: 'utf8',
          maxBuffer: 4 * 1024 * 1024,
          env: { ...process.env, LECTURELENS_HOME: resolve(root, '.local/pages-build') },
        })
        return 'export default ' + body
      },
    },
  ],
  build: { license: { fileName: 'third-party.md' } },
  server: {
    watch: { ignored: ['**/.local/**', '**/.venv/**', '**/.generated/**', '**/dist-pages/**', '**/dist/**'] },
    proxy: { '/api': 'http://127.0.0.1:7315' },
    fs: {
      allow: [root],
      deny: ['**/.local/**', '**/.git/**', '**/.venv/**', '**/.env*'],
    },
  },
}))
