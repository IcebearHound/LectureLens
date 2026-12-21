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

export default defineConfig({
  root: resolve(root, 'site'),
  base: '/LectureLens/',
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
  build: { outDir: resolve(root, 'dist-pages'), emptyOutDir: true, license: { fileName: 'third-party.md' } },
  server: {
    fs: {
      allow: [resolve(root, 'src'), resolve(root, 'site'), resolve(root, 'node_modules')],
      deny: ['**/.local/**', '**/.git/**', '**/.venv/**', '**/.env*'],
    },
  },
})
