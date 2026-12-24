import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { legacyTv } from './scripts/legacy/plugin.mjs'
import { mockTelegram } from './scripts/mock-server.mjs'

// Tizen 4.0 (2018 TVs) ships Chromium 56. The app loads from file:// inside the .wgt, so:
//  - every asset path is relative (base './');
//  - the bundle is ONE classic (non-module) script: Chromium blocks module scripts on file:// origins.
function classicScript(): Plugin {
  return {
    name: 'classic-script',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replace(/<script type="module" crossorigin/g, '<script defer')
        .replace(/<script type="module"/g, '<script defer')
        .replace(/<link rel="stylesheet" crossorigin/g, '<link rel="stylesheet"')
        .replace(/<link rel="modulepreload"[^>]*>/g, '')
    },
  }
}

// dev / tests: a fake Telegram (scripts/mock-server.mjs) that serves test videos as Telegram-style file chunks,
// with optional fault injection (timeouts, flood waits, expired file references, dropped connections).
function mockAssets(): Plugin {
  const mw = mockTelegram()
  return {
    name: 'mock-telegram',
    configureServer: (server) => void server.middlewares.use(mw),
    configurePreviewServer: (server) => void server.middlewares.use(mw),
  }
}

// GramJS's AES-CTR / AES-IGE modules are swapped for src/tg/gram/fastaes.ts (2-3x less CPU per byte on the TV).
function fastAes(): Plugin {
  const fast = fileURLToPath(new URL('./src/tg/gram/fastaes.ts', import.meta.url))
  return {
    name: 'fast-aes',
    enforce: 'pre',
    async resolveId(source, importer, opts) {
      if (!/(^|\/)(CTR|IGE)$/.test(source) || !importer || !/telegram[\\/]/.test(importer)) return null
      const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
      return r && /telegram[\\/]crypto[\\/](CTR|IGE)\.js$/.test(r.id) ? fast : null
    },
  }
}

// GramJS's key-exchange maths (factorizing pq, 2048-bit modExp) -> src/tg/gram/fastmath.ts: seconds instead of minutes
// on engines without BigInt, i.e. every TV this app is for.
function fastMath(): Plugin {
  const fast = fileURLToPath(new URL('./src/tg/gram/fastmath.ts', import.meta.url))
  return {
    name: 'fast-math',
    enforce: 'pre',
    async resolveId(source, importer, opts) {
      if (!/(^|\/)Factorizator$/.test(source) || !importer) return null
      const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
      return r && /telegram[\\/]crypto[\\/]Factorizator\.js$/.test(r.id) ? fast : null
    },
    transform(code, id) {
      if (!/telegram[\\/]Helpers\.js$/.test(id)) return null
      const head = 'function modExp(a, b, n) {'
      if (!code.includes(head)) throw new Error('GramJS changed: modExp not found in Helpers.js')
      return { code: code.replace(head, `${head}\n    return require(${JSON.stringify(fast)}).modExp(a, b, n);`), map: null }
    },
  }
}

// hls.js (for .m3u8 links) ships as its own classic script, loaded on first use: ./vendor/hls.min.js
function hlsVendor(): Plugin {
  const file = fileURLToPath(new URL('./node_modules/hls.js/dist/hls.min.js', import.meta.url))
  const serve = (server: { middlewares: { use: (p: string, f: (req: unknown, res: { setHeader: (k: string, v: string) => void; end: (b: Buffer) => void }) => void) => void } }) =>
    void server.middlewares.use('/vendor/hls.min.js', (_req, res) => {
      res.setHeader('Content-Type', 'text/javascript')
      res.end(fs.readFileSync(file))
    })
  return {
    name: 'hls-vendor',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'vendor/hls.min.js', source: fs.readFileSync(file) })
    },
    configureServer: serve,
    configurePreviewServer: serve,
  }
}

const shim = (name: string) => fileURLToPath(new URL(`./src/tg/gram/shims/${name}.ts`, import.meta.url))
const MOCK = !!process.env.VITE_MOCK

export default defineConfig({
  // legacyTv: ES5 + polyfills + prefixed CSS for Tizen 2.3 / 2.4 / 3.0 (scripts/legacy/plugin.mjs)
  plugins: [fastAes(), fastMath(), classicScript(), hlsVendor(), mockAssets(), legacyTv()],
  define: {
    // GramJS (CommonJS for Node) reads these; the browser has neither.
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.1.0'),
  },
  resolve: {
    alias: [
      // Preact (3 KB) instead of React (45 KB): much less to parse and run on a 2018 TV.
      { find: /^react-dom\/client$/, replacement: 'preact/compat/client' },
      { find: /^react-dom$/, replacement: 'preact/compat' },
      { find: /^react\/jsx-runtime$/, replacement: 'preact/jsx-runtime' },
      { find: /^react\/jsx-dev-runtime$/, replacement: 'preact/jsx-runtime' },
      { find: /^react$/, replacement: 'preact/compat' },
      // GramJS's Node-only modules, replaced for the TV (see src/tg/gram/shims/).
      { find: /^crypto$/, replacement: shim('crypto') },
      { find: /^os$/, replacement: shim('os') },
      { find: /^util$/, replacement: shim('util') },
      { find: /^(fs|net|socks|node-localstorage|constants|stream)$/, replacement: shim('empty') },
      { find: /^path$/, replacement: 'path-browserify' },
      // The mock build never contains the real Telegram client.
      ...(MOCK ? [{ find: /^\.\/gram\/client$/, replacement: fileURLToPath(new URL('./src/tg/mock/client.ts', import.meta.url)) }] : []),
    ],
  },
  base: './',
  build: {
    // SWC (legacyTv) takes the bundle down to ES5 and minifies it; cssTarget keeps the -webkit- forms
    target: 'es2020',
    minify: false,
    cssMinify: 'lightningcss',
    cssTarget: ['chrome47', 'safari7'],
    outDir: 'dist',
    assetsInlineLimit: 0,
    modulePreload: false,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 4000,
    rollupOptions: { output: { format: 'iife', inlineDynamicImports: true } },
  },
  server: { port: 5173 },
  preview: { port: 4173 },
})
