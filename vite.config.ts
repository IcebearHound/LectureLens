import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    fs: { deny: ['**/.local/**', '**/.git/**', '**/.venv/**', '**/.env*'] },
    proxy: { '/api': 'http://127.0.0.1:7315' },
  },
})
