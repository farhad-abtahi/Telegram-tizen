// Runs a smoke page from dist-smoke/ in REAL Chromium 56 (scripts/run-chrome56.sh) as a file:// page, like the TV.
//   node scripts/smoke56.mjs gram.html
import fs from 'node:fs'
import path from 'node:path'
import { Page } from './cdp.mjs'

const name = process.argv[2] || 'gram.html'
const ROOT = '/opt/bionic-root'
const dst = path.join(ROOT, 'tmp', 'smoke')
fs.rmSync(dst, { recursive: true, force: true })
fs.cpSync(path.join(import.meta.dirname, '..', 'dist-smoke'), dst, { recursive: true })
const page = await Page.connect(Number(process.env.CDP_PORT || 9333))
await page.goto(`file:///tmp/smoke/${name}`)
let text = ''
for (let i = 0; i < 120; i++) {
  await new Promise((r) => setTimeout(r, 500))
  text = await page.evaluate(() => (document.getElementById('out') || {}).textContent || '')
  if (/DONE|FAIL/.test(text)) break
}
console.log(text)
if (page.errors.length) console.log('page errors:\n' + page.errors.join('\n'))
await page.close()
process.exit(/FAIL/.test(text) || !/DONE/.test(text) ? 1 : 0)
