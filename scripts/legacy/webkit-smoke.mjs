// Smoke test on a 2013/14 WebKit (PhantomJS 2.1.1 = WebKit 538.1), the closest runnable stand-in for the engine of
// Tizen 2.3 (2015) and 2.4 (2016): no Promise / Map / Symbol, only -webkit- flexbox and transforms, no object-fit,
// no WOFF2, no TextDecoder. It has no <video>, so playback itself can only be tested on a TV.
//   sudo bash scripts/legacy/setup-engines.sh   (once)      npm run test:webkit   [SHOTS=dir for screenshots]
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { mockTelegram } from '../mock-server.mjs'
import { buildMockBundle, ROOT } from '../e2e-lib.mjs'

const BIN = process.env.PHANTOMJS || '/opt/legacy-engines/phantomjs/bin/phantomjs'
if (!fs.existsSync(BIN)) {
  console.error('PhantomJS not found at ' + BIN + ': run  sudo bash scripts/legacy/setup-engines.sh  or set PHANTOMJS')
  process.exit(1)
}
if (!process.env.NO_BUILD) {
  buildMockBundle()
  fs.rmSync(path.join(ROOT, 'dist-smoke'), { recursive: true, force: true })
  for (const p of ['gram', 'remux']) execFileSync('npx', ['vite', 'build', '--config', 'vite.smoke.config.ts', '--logLevel', 'error'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, SMOKE_PAGE: p } })
}
const mock = mockTelegram()
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2' }
const server = http.createServer((req, res) =>
  mock(req, res, () => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    let base = path.join(ROOT, 'dist-mock')
    if (p.startsWith('/smoke/')) [base, p] = [path.join(ROOT, 'dist-smoke'), p.slice(6)]
    const f = path.join(base, p === '/' ? '/index.html' : p)
    if (!f.startsWith(base) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
    fs.createReadStream(f).pipe(res)
  }),
)
await new Promise((r) => server.listen(4191, '127.0.0.1', r))
const shots = process.env.SHOTS ? path.resolve(process.env.SHOTS) : ''
if (shots) fs.mkdirSync(shots, { recursive: true })
const media = ['h264.mp4', 'h264.mkv', 'h264-ac3.mkv'].map((name) => ({ name, size: fs.statSync(path.join(ROOT, 'tests/media', name)).size }))
const child = spawn(BIN, [path.join(ROOT, 'scripts/legacy/webkit-page.js'), 'http://127.0.0.1:4191', 'file://' + path.join(ROOT, 'dist-smoke/gram.html'), encodeURIComponent(JSON.stringify(media)), shots], {
  env: { ...process.env, OPENSSL_CONF: '/dev/null' },
})
let buf = ''
let pass = 0
let fail = 0
child.stdout.on('data', (d) => {
  buf += d
  const lines = buf.split('\n')
  buf = lines.pop()
  for (const l of lines) {
    let r
    try {
      r = JSON.parse(l)
    } catch {
      console.log('   ', l)
      continue
    }
    r.ok ? pass++ : fail++
    console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? '\n        ' + String(r.info).split('\n').join('\n        ') : ''}`)
  }
})
child.stderr.pipe(process.stderr)
child.on('exit', () => {
  server.close()
  console.log(`\n${pass}/${pass + fail} passed (old WebKit)`)
  process.exit(fail || pass < 11 ? 1 : 0)
})
