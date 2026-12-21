import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

// PDF.js resolves these by their original names. Keep CJK fonts and decoders
// alongside the app on both targets: no CDN and no document-dependent URL.
export function pdfAssets(): Plugin {
  const root = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url))
  const assets = [
    'LICENSE',
    ...['cmaps', 'standard_fonts', 'iccs', 'wasm'].flatMap((folder) =>
      readdirSync(root + folder)
        .filter((name) => !name.startsWith('quickjs'))
        .map((name) => folder + '/' + name),
    ),
  ]
  return {
    name: 'lens-pdf-assets',
    generateBundle() {
      for (const file of assets)
        this.emitFile({ type: 'asset', fileName: 'pdfjs/' + file, source: readFileSync(root + file) })
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.split('?')[0].replace(/^\/(?:LectureLens\/)?pdfjs\//, '')
        if (!file || !assets.includes(file)) return next()
        res.setHeader(
          'Content-Type',
          file.endsWith('.wasm')
            ? 'application/wasm'
            : file.endsWith('.js')
              ? 'text/javascript'
              : 'application/octet-stream',
        )
        res.end(readFileSync(root + file))
      })
    },
  }
}
