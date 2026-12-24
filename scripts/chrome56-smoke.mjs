// Smoke test in REAL Chromium 56 (the engine of Tizen 4.0 / the 2018 TV). Needs the chroot browser:
//   sudo bash scripts/setup-chrome56.sh   (once)      sudo bash scripts/run-chrome56.sh &
//   npm run test:chrome56
// 1. GramJS (Telegram client) crypto + TL + client start on a file:// page, like the packaged app
// 2. MP4/MKV demux + fMP4 mux give the same frame counts as ffprobe
// 3. the app (fake Telegram): login, chats, chat media, player, settings, search, without script errors
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { Page } from './cdp.mjs'
import { app, buildMockBundle, createRunner, KEY, ROOT, sleep, waitFor } from './e2e-lib.mjs'
import { mockTelegram } from './mock-server.mjs'

const PORT = Number(process.env.CDP_PORT || 9333)
// the chroot browser, or an old Chromium running directly on this machine (scripts/legacy/setup-engines.sh)
const CHROOT = fs.existsSync('/opt/bionic-root/opt/chrome56') ? '/opt/bionic-root' : '/'
if (!process.env.NO_BUILD) {
  buildMockBundle()
  fs.rmSync(path.join(ROOT, 'dist-smoke'), { recursive: true, force: true })
  for (const p of ['gram', 'remux']) execFileSync('npx', ['vite', 'build', '--config', 'vite.smoke.config.ts', '--logLevel', 'error'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, SMOKE_PAGE: p } })
}
// static server: the mock app at /, smoke pages at /smoke/, test files at /mock/files/
const mock = mockTelegram()
const server = http.createServer((req, res) => {
  mock(req, res, () => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    let base = path.join(ROOT, 'dist-mock')
    if (p.indexOf('/smoke/') === 0) {
      base = path.join(ROOT, 'dist-smoke')
      p = p.slice(6)
    }
    if (p === '/') p = '/index.html'
    const f = path.join(base, p)
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      res.writeHead(404)
      return res.end()
    }
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' }[path.extname(f)] ?? 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type })
    fs.createReadStream(f).pipe(res)
  })
})
await new Promise((r) => server.listen(4190, '127.0.0.1', r))
const URL0 = 'http://127.0.0.1:4190'

const page = await Page.connect(PORT)
console.log('browser:', await page.evaluate(() => navigator.userAgent))
const A = app(page)
const T = createRunner(process.argv[2])
const outText = () => page.evaluate(() => (document.getElementById('out') || {}).textContent || '')

await T.test('GramJS on a file:// page: crypto, TL, client start', async () => {
  const dst = path.join(CHROOT, 'tmp', 'smoke')
  fs.rmSync(dst, { recursive: true, force: true })
  fs.cpSync(path.join(ROOT, 'dist-smoke'), dst, { recursive: true })
  await page.goto('file:///tmp/smoke/gram.html')
  const t = await waitFor(async () => {
    const x = await outText()
    return /DONE|FAIL/.test(x) ? x : null
  }, { timeout: 60000, what: 'gram smoke' })
  console.log('        ' + t.split('\n').join('\n        '))
  if (!/ige ok=true/.test(t) || !/sha256 ok=true/.test(t) || !/factorize ok=true/.test(t) || !/dc keys kept=true/.test(t) || /FAIL/.test(t)) throw new Error('gram smoke failed')
})

await T.test('demux + remux on Chromium 56 = ffprobe frame counts', async () => {
  const names = ['h264.mp4', 'vp9-moovend.mp4', 'h264.mkv', 'h264-ac3.mkv', 'long.mkv']
  const files = names.map((name) => ({ name, size: fs.statSync(path.join(ROOT, 'tests', 'media', name)).size }))
  await page.goto(URL0 + '/smoke/remux.html#' + encodeURIComponent(JSON.stringify(files)))
  const t = await waitFor(async () => {
    const x = await outText()
    return /DONE|FAIL/.test(x) ? x : null
  }, { timeout: 120000, what: 'remux smoke' })
  console.log('        ' + t.split('\n').join('\n        '))
  if (/FAIL|BAD-ORDER/.test(t)) throw new Error('remux failed')
  for (const name of names) {
    const line = t.split('\n').find((l) => l.indexOf(name + ' ') === 0) ?? ''
    for (const [kind, sel] of [['video', 'v:0'], ['audio', 'a:0']]) {
      const want = Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', sel, '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', path.join(ROOT, 'tests', 'media', name)], { encoding: 'utf8' }).trim().replace(/,$/, ''))
      const m = new RegExp(kind + ':[^:]*:(\\d+):').exec(line)
      const got = m ? Number(m[1]) : -1
      if (got !== want && got !== want - 1) throw new Error(`${name} ${kind}: ${got} frames, ffprobe ${want}`)
    }
  }
})

await T.test('app: QR login -> chats -> chat media -> player -> back', async () => {
  await page.goto(URL0 + '/')
  await page.evaluate(() => localStorage.clear())
  await page.goto(URL0 + '/')
  await waitFor(() => page.evaluate(() => !!document.querySelector('.qr')), { timeout: 30000, what: 'QR code' })
  await A.mock('m.scan()')
  await waitFor(() => page.evaluate(() => document.querySelectorAll('.chat-row').length > 2), { what: 'chat list' })
  await waitFor(async () => /Saved Messages/.test(await A.focused()), { what: 'focus' })
  await A.key(KEY.Enter)
  await waitFor(() => page.evaluate(() => {
    var el = document.querySelector('.screen:not([hidden]) .mcard.focused')
    return !!el
  }), { what: 'media grid focus' })
  await A.key(KEY.Enter)
  await waitFor(() => A.player(), { what: 'player' })
  // Chromium 56 desktop has no H.264 and no VP9-in-MP4 for MSE: playing or a clear error are both fine; a hang is not
  const p = await waitFor(async () => {
    const s = await A.player()
    return s && (s.status === 'playing' || s.status === 'error') ? s : null
  }, { timeout: 40000, what: 'player outcome' })
  console.log('        player: ' + JSON.stringify(p))
  for (let i = 0; i < 4 && (await A.top()) === 'player'; i++) await A.key(KEY.Back, 1, 300)
  await waitFor(async () => (await A.top()) === 'chat', { what: 'back to chat' })
})

await T.test('app: settings, search keyboard, log overlay', async () => {
  await page.evaluate(() => window.__nav.navigate('settings'))
  await waitFor(() => page.evaluate(() => /Diagnostics/.test(document.body.innerText)), { what: 'settings' })
  const diag = await page.evaluate(() => (document.querySelector('.diag') || {}).textContent)
  console.log('        ' + String(diag).split('\n').slice(1, 3).join('\n        '))
  // the remote scrolls the page down to Diagnostics (focusable since round 2)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.opt.focused')), { what: 'option focused' })
  for (let i = 0; i < 12; i++) await A.key(KEY.Down)
  const r = await page.evaluate(() => {
    var d = document.querySelector('.screen:not([hidden]) .diag-block')
    return { focused: /focused/.test(d.className), bottom: d.getBoundingClientRect().bottom, h: window.innerHeight }
  })
  if (!r.focused || r.bottom > r.h + 2) throw new Error('Diagnostics not reached: ' + JSON.stringify(r))
  await page.evaluate(() => window.__nav.navigate('search'))
  await waitFor(() => page.evaluate(() => document.querySelectorAll('.key').length > 20), { what: 'keyboard' })
  await A.key(KEY.Red)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.log-overlay')), { what: 'log overlay' })
  await A.key(KEY.Red)
})

await T.test('Continue watching row: Right reaches every card one by one (Chromium 56)', async () => {
  await page.evaluate(() => window.__tg.dialogs().then(function (d) {
    var c = d.items.filter(function (x) { return x.title === 'Big channel' })[0]
    return window.__tg.media(c, 'video').then(function (p) {
      var list = p.items.slice(0, 6).map(function (it, i) { return [it.key, { item: it, time: 25 + i, duration: 120, at: Date.now() - i * 1000 }] })
      localStorage.setItem('tv.resume', JSON.stringify(list.reverse()))
    })
  }))
  await page.goto(URL0 + '/')
  const name = () => page.evaluate(() => { var e = document.querySelector('.screen:not([hidden]) .mcard.focused .mcard-name'); return e ? e.textContent : '' })
  await waitFor(async () => /Episode 70/.test(await name()), { timeout: 30000, what: 'first card focused' })
  const seen = []
  for (let i = 0; i < 6; i++) {
    seen.push(await name())
    await A.key(KEY.Right, 1, 250)
  }
  console.log('        ' + seen.join(', '))
  if (seen.join(',') !== 'Episode 70,Episode 69,Episode 68,Episode 67,Episode 66,Episode 65') throw new Error('order: ' + seen.join(','))
  await A.key(KEY.Left, 6, 250)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.screen:not([hidden]) .rail.open')), { what: 'Left of the first card opens the menu' })
})

const errs = page.errors.filter((e) => !/config\.json|webapis/.test(e))
if (errs.length) console.log('page errors:\n  ' + errs.join('\n  '))
await T.test('no script errors on Chromium 56', async () => {
  if (errs.some((e) => /pageerror|SyntaxError|TypeError|ReferenceError/.test(e))) throw new Error(errs.join(' | '))
})
await page.close()
server.close()
process.exit(T.finish())
