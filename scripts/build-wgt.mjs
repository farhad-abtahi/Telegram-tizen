// Builds the app as an UNSIGNED .wgt for Apps2Samsung (the install route that works on the 2018 TV).
//   npm run build:wgt        -> build/telegram-tv-unsigned.wgt
// Your Telegram API key comes from config.json in the project folder (git-ignored) and is copied ONLY into the package:
//   { "apiId": 1234567, "apiHash": "0123456789abcdef0123456789abcdef" }
// (Without config.json the app asks for the key on the TV.) Your Telegram LOGIN is never in the package: you log in
// on the TV (QR code), and the session stays on the TV.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { zipDirectory } from './zip-write.mjs'

const ROOT = path.join(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'build')
const STAGE = path.join(OUT, 'app-stage')
const WGT = path.join(OUT, 'telegram-tv-unsigned.wgt')
const die = (m) => (console.error('\n✗ ' + m + '\n'), process.exit(1))

let cfg = null
const cfgPath = path.join(ROOT, 'config.json')
if (fs.existsSync(cfgPath)) {
  try {
    cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
  } catch (e) {
    die('config.json is not valid JSON (' + e.message + '). It should look like:\n  { "apiId": 1234567, "apiHash": "0123456789abcdef0123456789abcdef" }')
  }
  const id = Number(cfg.apiId ?? cfg.api_id)
  const hash = String(cfg.apiHash ?? cfg.api_hash ?? '').trim().toLowerCase()
  if (!(id > 0)) die('config.json: "apiId" must be the number from my.telegram.org (digits only, no quotes needed).')
  if (!/^[0-9a-f]{32}$/.test(hash)) die('config.json: "apiHash" must be the 32 letters/digits from my.telegram.org.')
  cfg = { apiId: id, apiHash: hash }
} else console.log('• no config.json: the TV will ask for api_id / api_hash on first start')

console.log('• building the app')
execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build', '--outDir', path.join(OUT, 'dist'), '--emptyOutDir', '--logLevel', 'error'], {
  cwd: ROOT,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  // the key is NEVER compiled into the bundle
  env: { ...process.env, VITE_MOCK: '', VITE_TG_API_ID: '', VITE_TG_API_HASH: '' },
})
fs.rmSync(STAGE, { recursive: true, force: true })
fs.cpSync(path.join(OUT, 'dist'), STAGE, { recursive: true })
if (cfg) fs.writeFileSync(path.join(STAGE, 'config.json'), JSON.stringify(cfg) + '\n')

// Safety: the api_hash must appear in config.json only, and the mock (fake Telegram) must not be in a TV build.
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
for (const f of walk(STAGE)) {
  if (path.basename(f) === 'config.json') continue
  const body = fs.readFileSync(f)
  if (cfg && body.includes(cfg.apiHash)) die(`your api_hash was found inside ${path.relative(STAGE, f)}; refusing to package`)
  if (/\.js$/.test(f) && body.includes('MOCK-')) die('the fake Telegram ended up in the TV build; refusing to package')
}
for (const need of ['index.html', 'config.xml', 'icon.png', 'vendor/hls.min.js']) if (!fs.existsSync(path.join(STAGE, need))) die('missing in the package: ' + need)
const html = fs.readFileSync(path.join(STAGE, 'index.html'), 'utf8')
if (/type="module"/.test(html)) die('index.html still has a module script (Tizen 4 / file:// would not run it)')

fs.rmSync(WGT, { force: true })
zipDirectory(STAGE, WGT)
fs.rmSync(STAGE, { recursive: true, force: true })
console.log(`✓ ${path.relative(ROOT, WGT)} (${Math.round(fs.statSync(WGT).size / 1024)} KB)${cfg ? ', API key only in config.json' : ''}`)
console.log('Next: install it with Apps2Samsung (INSTALL.md).')
