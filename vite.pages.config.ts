import { defineConfig } from 'vite'
import app from './vite.config.ts'

// Only the preview URL and the output directory change. No second HTML,
// entry module, page renderer or separately built desktop client.
export default defineConfig((env) => {
  const config = app(env)
  return {
    ...config,
    base: env.command === 'serve' ? '/LectureLens/' : config.base,
    server: { ...config.server, proxy: undefined },
    build: { ...config.build, outDir: 'dist-pages' },
  }
})
