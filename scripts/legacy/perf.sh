#!/bin/bash
# Decryption speed on Chromium 47 (start it first: bash scripts/legacy/run-chromium.sh 47 &). Run after touching the
# build, the polyfills or the crypto. Good: ige and ctr both around 5-10 ms per 512 KB on a desktop CPU.
cd "$(dirname "$0")/../.."
SMOKE_PAGE=perf npx vite build --config vite.smoke.config.ts --logLevel error
CDP_PORT=${CDP_PORT:-9347} node -e "
import('./scripts/cdp.mjs').then(async ({ Page }) => {
  const p = await Page.connect(Number(process.env.CDP_PORT))
  await p.goto('file://' + process.cwd() + '/dist-smoke/perf.html')
  for (let i = 0; i < 300; i++) {
    const t = await p.evaluate(() => document.getElementById('out').textContent)
    if (/DONE/.test(t)) { console.log(t); process.exit(/ige-decrypt-512K=(\d+)/.exec(t)[1] < 25 && /ctr-512K=(\d+)/.exec(t)[1] < 25 ? 0 : 1) }
    await new Promise((r) => setTimeout(r, 200))
  }
  process.exit(1)
})"
