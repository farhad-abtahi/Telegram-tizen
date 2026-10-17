// CPU cost on REAL Chromium 56 with the CPU slowed down (default 6x: rough guess for the 2018 TV's ARM cores).
//   node scripts/perf56.mjs [throttle]
import fs from 'node:fs'
import path from 'node:path'
import { Page } from './cdp.mjs'
const rate = Number(process.argv[2] || 6)
const dst = '/opt/bionic-root/tmp/smoke'
fs.rmSync(dst, { recursive: true, force: true })
fs.cpSync(path.join(import.meta.dirname, '..', 'dist-smoke'), dst, { recursive: true })
const page = await Page.connect(Number(process.env.CDP_PORT || 9333))
await page.send('Emulation.setCPUThrottlingRate', { rate }).catch((e) => console.log('throttle not supported:', e.message))
await page.goto('file:///tmp/smoke/perf.html')
let t = ''
for (let i = 0; i < 120 && !/DONE|FAIL/.test(t); i++) {
  await new Promise((r) => setTimeout(r, 500))
  t = await page.evaluate(() => (document.getElementById('out') || {}).textContent || '')
}
console.log(`CPU x${rate}:\n` + t)
await page.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => undefined)
await page.close()
