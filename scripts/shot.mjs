// Quick look: open the mock app, run a few remote keys, save screenshots.   node scripts/shot.mjs [url]
import { launch } from './run-page.mjs'
const url = process.argv[2] || 'http://localhost:5173/'
const { page, close } = await launch(9445)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const key = (code) => page.evaluate((c) => {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { keyCode: c, which: c, bubbles: true }))
  document.body.dispatchEvent(new KeyboardEvent('keyup', { keyCode: c, which: c, bubbles: true }))
}, code)
await page.goto(url)
await sleep(2500)
await page.screenshot('tests/artifacts/01-login.png')
await page.evaluate(() => window.__mock.scan())
await sleep(2500)
await page.screenshot('tests/artifacts/02-home.png')
console.log(page.errors.join('\n'))
close()
