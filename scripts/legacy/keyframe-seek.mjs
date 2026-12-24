// Tizen 2.3 - 3.0 only seek safely to key frames. Plays the long test video in a modern Chromium that identifies itself
// as a Tizen 3.0 TV, seeks around, and checks that every position given to <video> is a key frame of the file
// (from ffprobe) and that skipping forward always moves forward.      node scripts/legacy/keyframe-seek.mjs
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { app, buildMockBundle, KEY, ROOT, serve, sleep, waitFor } from '../e2e-lib.mjs'

process.env.UA = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/3.0 TV Safari/538.1'
const { launch } = await import('../run-page.mjs')
if (!process.env.NO_BUILD) buildMockBundle()
const srv = await serve('dist-mock', 4185)
const { page, close } = await launch(9455)
const A = app(page)
const keys = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', path.join(ROOT, 'tests/media/long.mkv')], { encoding: 'utf8' }).split('\n').filter((l) => /,K/.test(l)).map((l) => parseFloat(l)).filter((x) => x >= 0)
console.log(`key frames: ${keys.length}, about every ${((keys[keys.length - 1] - keys[0]) / (keys.length - 1)).toFixed(1)} s`)
let bad = 0
const check = (ok, text) => (console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${text}`), ok || bad++)

await page.goto(srv.url)
await page.evaluate(() => {
  const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')
  window.__sets = []
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { get: d.get, set(v) { window.__sets.push(v); d.set.call(this, v) }, configurable: true })
})
await waitFor(() => page.evaluate(() => !!document.querySelector('.qr')), { what: 'QR' })
await A.mock('m.scan()')
await waitFor(async () => /Saved Messages/.test(await A.focused()), { what: 'chats' })
await A.key(KEY.Enter)
await waitFor(() => page.evaluate(() => !!document.querySelector('.screen:not([hidden]) .mcard.focused')), { what: 'grid' })
await A.key(KEY.Enter)
const playing = () => waitFor(async () => { const s = await A.player(); return s && s.status === 'playing' && s.time > 0 ? s : null }, { timeout: 30000, what: 'playing' })
console.log('  engine:', (await playing()).engine)
for (const [what, to] of [['forward in the buffer', 12.3], ['small skip forward', '+3'], ['far forward (not buffered)', 91.7], ['back (not buffered)', 33.3], ['back in the buffer', 21.4], ['near the end', 117.5]]) {
  await sleep(1200)
  const from = (await playing()).time
  const target = typeof to === 'string' ? from + Number(to) : to
  await page.evaluate((t) => { window.__sets.length = 0; window.__player.seek(t) }, target)
  await sleep(300)
  await waitFor(() => page.evaluate(() => window.__sets.length > 0), { what: 'a seek' })
  await waitFor(async () => { const s = await A.player(); return s.status === 'playing' || s.status === 'ended' ? s : null }, { timeout: 30000, what: 'playing after ' + what })
  const sets = await page.evaluate(() => window.__sets.slice())
  const land = sets[sets.length - 1]
  const onKey = sets.every((s) => keys.some((k) => Math.abs(k - s) < 0.06))
  const dir = target > from ? land > from : land < from
  check(onKey && dir, `${what}: ${from.toFixed(1)} -> ${target.toFixed(1)} s, landed ${sets.map((s) => s.toFixed(2)).join(', ')}`)
}
if (page.errors.length) console.log(page.errors.slice(0, 5).join('\n'))
close()
await srv.close()
console.log(bad ? `${bad} failed` : 'all seeks on key frames')
process.exit(bad ? 1 : 0)
