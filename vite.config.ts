import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { pdfAssets } from './scripts/pdf-assets.ts'

export default defineConfig({
  plugins: [react(), pdfAssets()],
  build: { license: { fileName: 'third-party.md' } },
  server: {
    fs: { deny: ['**/.local/**', '**/.git/**', '**/.venv/**', '**/.env*'] },
    proxy: { '/api': 'http://127.0.0.1:7315' },
  },
})
