import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

// the installed onnxruntime-web, so the WASM from the CDN matches the JS in the bundle
const ORT_VERSION = JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json', 'utf8')).version as string

// transformers.js loads the onnxruntime WASM from jsDelivr at runtime, so the copy that Vite
// emits is never used. It is also over the 25 MiB file limit of Cloudflare Pages: drop it.
const dropOrtWasm: Plugin = {
  name: 'drop-ort-wasm',
  apply: 'build',
  generateBundle(_, bundle) {
    for (const k of Object.keys(bundle)) if (/ort-wasm.*\.wasm$/.test(k)) delete bundle[k]
  },
}

// Two entry files at the root of dist: plugin.js (what the editor imports) and worker.js
// (the model). index.html is only the dev host, it is not built.
export default defineConfig({
  plugins: [dropOrtWasm],
  define: { __ORT_VERSION__: JSON.stringify(ORT_VERSION) },
  server: { port: 5174, strictPort: true, cors: true },
  preview: { port: 5174, strictPort: true, cors: true },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: { plugin: 'src/index.ts', worker: 'src/seg/worker.ts' },
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js', assetFileNames: '[name]-[hash][extname]' },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
} as never)
