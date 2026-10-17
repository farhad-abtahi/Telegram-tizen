// Shared helpers for the browser tests (modern Chromium e2e + the Chromium 56 smoke test).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { mockTelegram } from './mock-server.mjs'

export const ROOT = path.join(import.meta.dirname, '..')
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.xml': 'application/xml', '.json': 'application/json' }

export function buildMockBundle(outDir = 'dist-mock') {
  console.log('• building mock bundle →', outDir)
  execFileSync('npx', ['vite', 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT,
    env: { ...process.env, VITE_MOCK: '1', VITE_TG_API_ID: '1', VITE_TG_API_HASH: '0123456789abcdef0123456789abcdef' },
    stdio: 'inherit',
  })
}

/** Static server for the built bundle + the fake Telegram's file server. */
export function serve(dir, port = 4180) {
  const mock = mockTelegram()
  const server = http.createServer((req, res) => {
    mock(req, res, () => {
      const url = new URL(req.url, 'http://x')
      let p = decodeURIComponent(url.pathname)
      if (p === '/') p = '/index.html'
      const file = path.join(ROOT, dir, p)
      if (!file.startsWith(path.join(ROOT, dir)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404)
        return res.end('not found')
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
      fs.createReadStream(file).pipe(res)
    })
  })
  return new Promise((resolve) => server.listen(port, '0.0.0.0', () => resolve({ server, url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) })))
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Minimal test runner: sequential, prints PASS/FAIL, exits non-zero on any failure.
export function createRunner(only, onFail) {
  const results = []
  let started = !process.env.FROM
  return {
    results,
    async test(name, fn) {
      if (only && !name.toLowerCase().includes(only.toLowerCase())) return
      // FROM=<text>: skip the tests before the first one whose name contains it (the first test, login, always runs)
      if (process.env.FROM && results.length > 0 && !started) {
        if (!name.toLowerCase().includes(process.env.FROM.toLowerCase())) return
      }
      if (results.length > 0) started = true
      const t0 = Date.now()
      try {
        await fn()
        results.push({ name, ok: true })
        console.log(`  PASS  ${name} (${Date.now() - t0} ms)`)
      } catch (e) {
        results.push({ name, ok: false, error: e })
        console.log(`  FAIL  ${name}\n        ${String(e?.stack ?? e).split('\n').slice(0, 4).join('\n        ')}`)
        if (onFail) await onFail().catch(() => undefined)
      }
    },
    finish() {
      const failed = results.filter((r) => !r.ok)
      console.log(`\n${results.length - failed.length}/${results.length} passed`)
      return failed.length ? 1 : 0
    },
  }
}

export async function waitFor(fn, { timeout = 15000, interval = 150, what = 'condition' } = {}) {
  const t0 = Date.now()
  let last
  while (Date.now() - t0 < timeout) {
    try {
      const v = await fn()
      if (v) return v
      last = v
    } catch (e) {
      last = e
    }
    await sleep(interval)
  }
  throw new Error(`timed out waiting for ${what} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`)
}

// App-level helpers, run inside the page. Function bodies must stay ES5-ish: the same helpers drive Chromium 56.
export const app = (page) => ({
  key: async (code, n = 1, gap = 140) => {
    for (let i = 0; i < n; i++) {
      await page.evaluate((k) => {
        var mk = function (type) {
          var ev = document.createEvent('Event')
          ev.initEvent(type, true, true)
          Object.defineProperty(ev, 'keyCode', { get: function () { return k } })
          Object.defineProperty(ev, 'which', { get: function () { return k } })
          return ev
        }
        var target = document.activeElement || document.body
        target.dispatchEvent(mk('keydown'))
        target.dispatchEvent(mk('keyup'))
      }, code)
      await sleep(gap)
    }
  },
  player: () => page.evaluate(() => {
    var p = window.__player
    if (!p) return null
    var s = p.snapshot()
    return { status: s.status, time: s.time, duration: s.duration, engine: s.engine, error: s.error, note: s.note, audio: s.audio.length, audioId: s.audioId, text: s.text.length, textId: s.textId, cue: s.cue, ahead: s.ahead }
  }),
  top: () => page.evaluate(() => (window.__nav ? window.__nav.top() : null)),
  text: () => page.evaluate(() => document.body.innerText),
  focused: () => page.evaluate(() => {
    var el = document.querySelector('.focused')
    return el ? el.textContent : ''
  }),
  mock: (expr) => page.evaluate((e) => {
    // eslint-disable-next-line no-new-func
    return new Function('m', 'return (' + e + ')')(window.__mock)
  }, expr),
})

export const KEY = { Yellow: 405, Back: 10009, Enter: 13, Left: 37, Up: 38, Right: 39, Down: 40, Red: 403, Play: 415, Pause: 19, PlayPause: 10252, FF: 417, RW: 412, Next: 10233, Prev: 10232, Stop: 413 }
