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

// One relocatable application, whether served at / or /LectureLens/.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  publicDir: resolve(root, 'public'),
  envDir: false,
  plugins: [
    react(),
    pdfAssets(),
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
