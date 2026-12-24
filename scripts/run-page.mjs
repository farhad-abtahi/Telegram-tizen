// Opens a URL in a headless modern Chromium (Playwright's) over CDP and prints #out until DONE/FAIL.
//   node scripts/run-page.mjs http://localhost:5180/mse.html?f=vp9.mkv
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Page } from './cdp.mjs'

export function chromePath() {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH || '/opt/pw-browsers'
  for (const d of fs.readdirSync(base)) if (/^chromium-\d+$/.test(d)) {
    // Playwright renamed the folder (chrome-linux -> chrome-linux64)
    for (const sub of ['chrome-linux64', 'chrome-linux']) {
      const exe = path.join(base, d, sub, 'chrome')
      if (fs.existsSync(exe)) return exe
    }
  }
  throw new Error('no chromium in ' + base)
}

export async function launch(port = 9444) {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'chr-'))
  const proc = spawn(chromePath(), ['--headless=new', '--no-sandbox', '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--window-size=1920,1080', ...(process.env.UA ? ['--user-agent=' + process.env.UA] : []), 'about:blank'], { stdio: 'ignore' })
  const page = await Page.connect(port)
  return { page, close: () => proc.kill() }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { page, close } = await launch()
  await page.goto(process.argv[2])
  let text = ''
  for (let i = 0; i < 240; i++) {
    await new Promise((r) => setTimeout(r, 500))
    text = await page.evaluate(() => (document.getElementById('out') || {}).textContent || '')
    if (/DONE|FAIL/.test(text)) break
  }
  console.log(text)
  if (page.errors.length) console.log('page errors:\n' + page.errors.join('\n'))
  close()
  process.exit(/DONE/.test(text) ? 0 : 1)
}
