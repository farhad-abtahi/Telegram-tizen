// End-to-end tests: the mock build (fake Telegram, real test videos) driven like a remote in headless Chromium.
// Proves the "never gives up" behaviour: injected timeouts / network drops / flood waits / expired file references /
// a dead connection, engine fallback, resume, next episode, login flows.
//   npm run test:e2e            (needs tests/media: bash tests/media/make.sh)
//   npm run test:e2e -- resume  (only tests whose name contains "resume")
import { launch } from './run-page.mjs'
import { app, buildMockBundle, createRunner, KEY, serve, sleep, waitFor } from './e2e-lib.mjs'

const only = process.argv[2]
if (!process.env.NO_BUILD) buildMockBundle()
const srv = await serve('dist-mock', 4181)
const { page, close } = await launch(9446)
const A = app(page)
const T = createRunner(only, async () => {
  await calm().catch(() => undefined)
  const log = await page.evaluate(() => (window.__log ? window.__log() : []))
  console.log('        log: ' + log.slice(-12).join('\n             '))
  console.log('        player: ' + JSON.stringify(await A.player()) + ' routes: ' + (await page.evaluate(() => window.__nav.routes())) + ' videos: ' + (await page.evaluate(() => document.querySelectorAll('video').length)) + ' uptime: ' + (await page.evaluate(() => Math.round(performance.now() / 1000))) + 's')
  if ((await A.top()) === 'player') await leavePlayer().catch(() => undefined)
})

async function open(query = '', { login = true } = {}) {
  await page.goto(srv.url + '/' + query)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.qr, .chat-row, .login-form')), { what: 'first screen' })
  if (login && (await page.evaluate(() => !!document.querySelector('.qr')))) {
    await A.mock('m.scan()')
    await waitFor(() => page.evaluate(() => document.querySelectorAll('.chat-row').length > 2), { what: 'chat list' })
  }
}
async function fresh(query = '') {
  await page.goto(srv.url + '/')
  await page.evaluate(() => localStorage.clear())
  await open(query)
}
/** Opens a chat (by title) and plays the item whose name contains `name`. */
async function play(chatTitle, name, filter = 'video') {
  await page.evaluate(([t, n, f]) => {
    return window.__tg.dialogs().then(function (d) {
      var chat = d.items.filter(function (c) { return c.title === t })[0]
      return window.__tg.media(chat, f).then(function (p) {
        var it = p.items.filter(function (x) { return x.name.indexOf(n) >= 0 })[0]
        window.__nav.push({ name: 'player', item: it, list: p.items, at: 0 })
      })
    })
  }, [chatTitle, name, filter])
  await waitFor(() => A.player(), { what: 'player' })
}
const playingPast = (t, timeout = 25000) => waitFor(async () => {
  const p = await A.player()
  return p && p.status === 'playing' && p.time > t ? p : null
}, { timeout, what: `playing past ${t}s` })
async function leavePlayer() {
  for (let i = 0; i < 6 && (await A.top()) === 'player'; i++) await A.key(KEY.Back, 1, 250)
  await waitFor(async () => (await A.top()) !== 'player', { what: 'player closed' })
}
/** Presses on-screen keyboard keys by label (one at a time, like a viewer). */
async function tapKeys(labels) {
  for (const c of labels) {
    await page.evaluate((l) => {
      var k = Array.prototype.filter.call(document.querySelectorAll('.screen:not([hidden]) .key, .login .key, .setup .key'), function (x) { return x.textContent === l })[0]
      if (!k) throw new Error('no key ' + l)
      k.click()
    }, c)
    await sleep(60)
  }
}
const calm = () => A.mock('(m.faults.fail = 0, m.faults.flood = 0, m.faults.ref = 0, m.faults.latency = 30, m.faults.stallMs = 0, m.faults.speedKBs = 0, true)')

await T.test('QR login, chat list, Saved Messages first', async () => {
  await fresh()
  const txt = await A.text()
  if (!/Saved Messages/.test(txt) || !/Movies HD/.test(txt)) throw new Error('chat list incomplete')
  await waitFor(async () => /Saved Messages/.test(await A.focused()), { what: 'focus on Saved Messages' })
})

await T.test('remote: open Saved Messages, OK on the first video plays it (MKV, streaming)', async () => {
  await A.key(KEY.Enter)
  await waitFor(() => page.evaluate(() => document.querySelectorAll('.mcard').length > 0), { what: 'media grid' })
  await waitFor(() => page.evaluate(() => {
    var el = document.querySelector('.screen:not([hidden]) .mcard.focused')
    return el && /Dual Audio/.test(el.textContent)
  }), { what: 'focus on the first video' })
  await A.key(KEY.Enter)
  const p = await playingPast(1.5)
  if (p.engine !== 'mse') throw new Error('engine ' + p.engine)
  if (p.audio !== 2) throw new Error('expected 2 audio tracks, got ' + p.audio)
})

await T.test('seeking with arrows: presses add up into one seek', async () => {
  const before = (await A.player()).time
  await A.key(KEY.Right, 3, 150)
  await waitFor(async () => (await A.player()).time > before + 25, { what: 'time after +30 s' })
  await playingPast(before + 26)
})

await T.test('audio track switch keeps the position', async () => {
  const p0 = await A.player()
  await A.key(KEY.Down)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.pmenu')), { what: 'menu' })
  await A.key(KEY.Enter) // Audio
  await A.key(KEY.Down)
  await A.key(KEY.Enter) // second track
  await waitFor(async () => {
    const p = await A.player()
    return p.audioId !== p0.audioId && p.status === 'playing' && Math.abs(p.time - p0.time) < 20
  }, { what: 'other audio track playing near the same time' })
})

await T.test('embedded MKV subtitles show', async () => {
  await A.key(KEY.Down)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.pmenu')), { what: 'menu' })
  await A.key(KEY.Down) // Subtitles row
  await A.key(KEY.Enter)
  await A.key(KEY.Down) // first subtitle track
  await A.key(KEY.Enter)
  await waitFor(async () => (await A.player()).textId > 0, { what: 'subtitle track selected' })
  await page.evaluate(() => window.__player.seek(0.5))
  await waitFor(async () => /Hello from the subtitle track/.test((await A.player()).cue), { what: 'cue text', timeout: 20000 })
  await leavePlayer()
})

await T.test('flaky network (30% failures + flood waits + expired references) still plays through', async () => {
  await A.mock('(m.faults.fail = 0.3, m.faults.flood = 0.05, m.faults.ref = 0.05, m.faults.latency = 60, true)')
  await play('Saved Messages', 'Dual Audio')
  await playingPast(4, 40000)
  await page.evaluate(() => window.__player.seek(60))
  await playingPast(63, 40000)
  const st = await A.mock('m.stats')
  if (!(st.failed > 0)) throw new Error('no failures were injected: ' + JSON.stringify(st))
  await calm()
  await leavePlayer()
})

await T.test('expired file reference is refreshed from the message', async () => {
  const before = (await A.mock('m.stats')).refreshes
  await play('Saved Messages', 'Long Test (2024).mp4')
  await playingPast(1.5)
  const after = (await A.mock('m.stats')).refreshes
  if (!(after > before)) throw new Error('no refresh happened')
  await leavePlayer()
})

await T.test('dead connection: player reconnects (kick) and continues', async () => {
  await A.mock('(m.faults.speedKBs = 400, true)') // slow link: the end of the file is not downloaded yet
  await play('Saved Messages', 'Dual Audio')
  await playingPast(1)
  const kicks = (await A.mock('m.stats')).kicks
  await A.mock('(m.faults.stallMs = 600000, true)')
  await page.evaluate(() => window.__player.seek(100)) // far outside the buffer: needs the network
  await waitFor(async () => (await A.mock('m.stats')).kicks > kicks, { timeout: 120000, what: 'kick' })
  const shown = await A.text()
  if (!/Reconnecting|retrying|Buffering/i.test(shown)) throw new Error('no status shown while waiting: ' + shown.slice(0, 200))
  await calm()
  await playingPast(100.5, 90000)
  await leavePlayer()
}, )

await T.test('deleted file: clear message with Try again, no endless spinner', async () => {
  await play('Movies HD', 'Deleted later')
  const p = await waitFor(async () => {
    const s = await A.player()
    return s && s.status === 'error' ? s : null
  }, { what: 'error state' })
  if (!/no longer available/.test(p.error)) throw new Error('message: ' + p.error)
  await waitFor(async () => /Try again/.test(await A.focused()), { what: 'Try again focused' })
  await A.key(KEY.Back)
  await waitFor(async () => (await A.top()) !== 'player', { what: 'back from error' })
})

await T.test('codec the stream cannot play: falls through every engine to a clear error', async () => {
  // H.264 is not in this test browser (no proprietary codecs); on the TV it streams. Here: mse -> native -> error.
  await play('Movies HD', 'H264 clip')
  const p = await waitFor(async () => {
    const s = await A.player()
    return s && s.status === 'error' ? s : null
  }, { timeout: 40000, what: 'final error' })
  if (!/could not be played/.test(p.error)) throw new Error(p.error)
  await A.key(KEY.Back)
})

await T.test('TV player fallback: MKV with AC-3 sound -> downloaded -> AVPlay (fake TV)', async () => {
  await open('?tizen=1')
  await play('Movies HD', 'AC3 sound')
  // the fake AVPlay is a desktop <video>: it cannot decode H.264/AC-3 either, so it must end in a clear error
  // AFTER the download + AVPlay attempt (not hang)
  await waitFor(async () => (await A.player()).engine === 'avplay', { what: 'avplay engine', timeout: 30000 })
  const p = await waitFor(async () => {
    const s = await A.player()
    return s && (s.status === 'error' || s.status === 'playing') ? s : null
  }, { timeout: 60000, what: 'avplay outcome' })
  if (p.status === 'error' && !/could not be played/.test(p.error)) throw new Error(p.error)
  await leavePlayer().catch(() => A.key(KEY.Back))
})

await T.test('TV player engine forced in Settings: VP9 MKV downloads, then plays, resume works there too', async () => {
  await page.evaluate(() => localStorage.setItem('tv.settings', JSON.stringify({ engine: 'avplay' })))
  await open('?tizen=1')
  await play('Movies HD', 'Clip.mkv')
  await waitFor(async () => (await A.player()).engine === 'avplay', { what: 'avplay engine' })
  await playingPast(2, 40000)
  const files = await page.evaluate(() => window.__fakeFs.size)
  if (files !== 1) throw new Error('expected one downloaded file, got ' + files)
  await page.evaluate(() => localStorage.removeItem('tv.settings'))
  await leavePlayer()
})

await T.test('resume: back out at ~40 s, reopen -> "Continue from" -> Resume', async () => {
  await open('')
  await play('Saved Messages', 'Dual Audio')
  await playingPast(1)
  await page.evaluate(() => window.__player.seek(40))
  await playingPast(41)
  await leavePlayer()
  const row = await A.text()
  if (!/Continue watching/.test(row)) {
    await A.key(KEY.Back)
  }
  await page.evaluate(() => {
    var r = JSON.parse(localStorage.getItem('tv.resume'))
    var last = r[r.length - 1][1]
    window.__nav.push({ name: 'player', item: last.item, at: last.time })
  })
  await waitFor(() => page.evaluate(() => /Continue from/.test(document.body.innerText)), { what: 'resume question' })
  await waitFor(async () => /Resume/.test(await A.focused()), { what: 'Resume focused' })
  await A.key(KEY.Enter)
  const p = await playingPast(40)
  if (p.time > 60) throw new Error('resumed at ' + p.time)
  await leavePlayer()
})

await T.test('Continue watching row on Home', async () => {
  await open('')
  await waitFor(() => page.evaluate(() => /Continue watching/.test(document.body.innerText)), { what: 'row' })
})

await T.test('end of a video: "Next in 10 s" plays the next episode (posting order)', async () => {
  await play('Big channel', 'Episode 68')
  await playingPast(0.5)
  await page.evaluate(() => window.__player.seek(27))
  await waitFor(() => page.evaluate(() => /Next in/.test(document.body.innerText)), { timeout: 20000, what: 'next card' })
  await A.key(KEY.Enter)
  await waitFor(() => page.evaluate(() => /Episode 69/.test(document.body.innerText)), { what: 'episode 69' })
  await playingPast(0.5)
  await A.key(KEY.Next)
  await waitFor(() => page.evaluate(() => /Episode 70/.test(document.body.innerText)), { what: 'Next key -> episode 70' })
  await playingPast(0.5)
  await leavePlayer()
})

await T.test('music plays (MP3 through the native engine)', async () => {
  await play('Saved Messages', 'Test tone', 'audio')
  const p = await playingPast(1)
  if (p.engine !== 'native') throw new Error(p.engine)
  await leavePlayer()
})

await T.test('photo viewer', async () => {
  await page.evaluate(() => {
    return window.__tg.dialogs().then(function (d) {
      return window.__tg.media(d.items[0], 'photo').then(function (p) {
        window.__nav.push({ name: 'photo', item: p.items[0], list: p.items })
      })
    })
  })
  await waitFor(() => page.evaluate(() => {
    var img = document.querySelector('.photo:not(.blur)')
    return img && img.naturalWidth === 1280
  }), { what: 'photo loaded' })
  await A.key(KEY.Back)
})

await T.test('global search finds episodes', async () => {
  await page.evaluate(() => window.__nav.navigate('search'))
  await waitFor(() => page.evaluate(() => !!document.querySelector('.keyboard')), { what: 'keyboard' })
  // e, p, i via the on-screen keys: type with clicks on key labels
  await tapKeys(['e', 'p', 'i'])
  await waitFor(() => page.evaluate(() => document.querySelectorAll('.mcard').length >= 6), { what: 'results' })
})


// ---- owner feedback round 1 ----
async function focusedIn(sel) {
  return page.evaluate((q) => {
    var el = document.querySelector('.screen:not([hidden]) ' + q + '.focused')
    var name = el && el.querySelector('.mcard-name')
    return name ? name.textContent : el ? el.textContent : ''
  }, sel)
}

await T.test('Continue watching: Left/Right reach every card, OK -> Resume / Start over / Remove', async () => {
  await page.evaluate(() => window.__tg.dialogs().then(function (d) {
    var c = d.items.filter(function (x) { return x.title === 'Big channel' })[0]
    return window.__tg.media(c, 'video').then(function (p) {
      var list = p.items.slice(0, 6).map(function (it, i) { return [it.key, { item: it, time: 25 + i, duration: 120, at: Date.now() - i * 1000 }] })
      localStorage.setItem('tv.resume', JSON.stringify(list.reverse()))
    })
  }))
  await open('')
  await waitFor(async () => /Episode 70/.test(await focusedIn('.mcard')), { what: 'first Continue card focused at start' })
  const seen = []
  for (let i = 0; i < 6; i++) {
    seen.push(await focusedIn('.mcard'))
    await A.key(KEY.Right, 1, 200)
  }
  if (seen.join(',') !== 'Episode 70,Episode 69,Episode 68,Episode 67,Episode 66,Episode 65') throw new Error('order: ' + seen.join(','))
  await A.key(KEY.Left, 2, 200)
  if (!/Episode 67/.test(await focusedIn('.mcard'))) throw new Error('left went to ' + (await focusedIn('.mcard')))
  await A.key(KEY.Enter)
  await waitFor(() => page.evaluate(() => /Remove from Continue watching/.test(document.body.innerText)), { what: 'action sheet' })
  await A.key(KEY.Down, 2, 200)
  await A.key(KEY.Enter)
  await waitFor(() => page.evaluate(() => document.querySelectorAll('.row .mcard').length === 5), { what: 'card removed' })
  await waitFor(async () => !!(await focusedIn('.mcard')), { what: 'focus back on the row' })
  // Resume from the sheet goes straight to the position (no second question)
  await A.key(KEY.Enter)
  await waitFor(() => page.evaluate(() => /Resume from/.test(document.body.innerText)), { what: 'action sheet again' })
  await A.key(KEY.Enter)
  const p = await playingPast(24)
  if (p.time > 40) throw new Error('resumed at ' + p.time)
  await leavePlayer()
})

await T.test('Left from the first column of a scrolled grid opens the side menu', async () => {
  await page.evaluate(() => window.__tg.dialogs().then(function (d) {
    window.__nav.push({ name: 'chat', chat: d.items.filter(function (x) { return x.title === 'Big channel' })[0] })
  }))
  await waitFor(async () => !!(await focusedIn('.mcard')), { what: 'grid' })
  await A.key(KEY.Down, 4, 250)
  await A.key(KEY.Left)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.screen:not([hidden]) .rail.open')), { what: 'rail open' })
  await A.key(KEY.Right)
  await waitFor(async () => !!(await focusedIn('.mcard')), { what: 'back in the grid' })
})

await T.test('Settings: Clear cache and Clear Continue watching', async () => {
  await page.evaluate(() => window.__nav.navigate('settings'))
  await waitFor(() => page.evaluate(() => /Clear cache/.test(document.body.innerText)), { what: 'settings' })
  await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('.btn'), function (b) { return b.textContent === 'Clear cache' })[0].click())
  await waitFor(() => page.evaluate(() => /Cache cleared/.test(document.body.innerText)), { what: 'cache cleared toast' })
  await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('.btn'), function (b) { return b.textContent === 'Clear Continue watching' })[0].click())
  await waitFor(() => page.evaluate(() => /Empty it/.test(document.body.innerText)), { what: 'confirm' })
  await A.key(KEY.Down)
  await A.key(KEY.Right)
  await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('.btn'), function (b) { return b.textContent === 'Empty it' })[0].click())
  await waitFor(() => page.evaluate(() => JSON.parse(localStorage.getItem('tv.resume') || '[]').length === 0), { what: 'row emptied' })
  await page.evaluate(() => window.__nav.navigate('home'))
})

async function openLinks() {
  await page.evaluate(() => window.__tg.dialogs().then(function (d) {
    window.__nav.push({ name: 'chat', chat: d.items.filter(function (x) { return x.title === 'Movies HD' })[0], filter: 'links' })
  }))
  await waitFor(() => page.evaluate(() => document.querySelectorAll('.screen:not([hidden]) .link-row').length === 5), { what: 'links' })
}
async function pressLink(re) {
  await page.evaluate(() => (window.__player = null))
  await page.evaluate((src) => {
    var r = new RegExp(src)
    Array.prototype.filter.call(document.querySelectorAll('.screen:not([hidden]) .link-row'), function (x) { return r.test(x.textContent) })[0].click()
  }, re)
}

await T.test('links: a direct .mp4 link streams (size probed, read in ranges)', async () => {
  await openLinks()
  await pressLink('Direct download')
  const p = await playingPast(1.5)
  if (p.engine !== 'mse') throw new Error(p.engine)
  await page.evaluate(() => window.__player.seek(80))
  await playingPast(81)
  await leavePlayer()
})

await T.test('links: an .m3u8 stream plays through hls.js', async () => {
  await pressLink('Watch online')
  const p = await playingPast(1.5)
  if (p.engine !== 'hls') throw new Error(p.engine)
  await leavePlayer()
})

await T.test('links: a link without extension is probed and plays', async () => {
  await pressLink('Online player link')
  await playingPast(1.5)
  await leavePlayer()
})

await T.test('links: a t.me post link opens that post\'s video in the app', async () => {
  await pressLink('Clip in our channel')
  await waitFor(() => page.evaluate(() => /Clip\.mkv|Clip$/.test((document.querySelector('.osd-title') || {}).textContent || '') || /Clip/.test(document.body.innerText)), { what: 'clip' })
  await playingPast(1)
  await leavePlayer()
})

await T.test('links: a web page shows a QR code to open it on the phone', async () => {
  await pressLink('Movie website')
  await waitFor(() => page.evaluate(() => !!document.querySelector('.link-panel .qr')), { what: 'QR panel', timeout: 20000 })
  await A.key(KEY.Back)
  await waitFor(() => page.evaluate(() => !document.querySelector('.link-panel')), { what: 'panel closed' })
  await A.key(KEY.Back)
})

await T.test('subtitles: a .zip from the chat (Windows-1256) -> lines; choice + timing remembered', async () => {
  await play('Saved Messages', 'Dual Audio')
  await playingPast(0.5)
  await A.key(KEY.Down)
  await A.key(KEY.Down) // Subtitles
  await A.key(KEY.Enter)
  await waitFor(() => page.evaluate(() => /Subtitle file from this chat/.test(document.body.innerText)), { what: 'subs menu' })
  await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('.pmenu-row'), function (x) { return /from this chat/.test(x.textContent) })[0].click())
  await waitFor(() => page.evaluate(() => /Persian/.test((document.querySelector('.pmenu') || {}).textContent || '')), { what: 'zip listed' })
  await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('.pmenu-row'), function (x) { return /Persian/.test(x.textContent) })[0].click())
  await page.evaluate(() => window.__player.seek(1.5))
  await waitFor(async () => /سلام از فا.ل ز.پ/.test((await A.player()).cue), { what: 'zip subtitle line', timeout: 20000 })
  // timing: later by 0.5 s (subtitle panel, Yellow key)
  await A.key(KEY.Yellow)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.subpanel')), { what: 'panel' })
  await A.key(KEY.Right)
  await waitFor(() => page.evaluate(() => window.__player.snapshot().subOffset === 0.5), { what: 'offset +0.5' })
  await A.key(KEY.Back)
  await leavePlayer()
  await play('Saved Messages', 'Dual Audio')
  await page.evaluate(() => window.__player.seek(1.5))
  await waitFor(async () => /سلام از فا.ل ز.پ/.test((await A.player()).cue), { what: 'remembered subtitle loaded by itself', timeout: 25000 })
  await waitFor(() => page.evaluate(() => window.__player.snapshot().subOffset === 0.5), { what: 'remembered timing' })
  await leavePlayer()
})

await T.test('subtitle panel: delay with steps, sync to a heard line, speed, look, reset; remembered per video', async () => {
  if ((await A.top()) === 'player') await leavePlayer()
  await page.evaluate(() => { localStorage.removeItem('tv.subs'); localStorage.removeItem('tv.subtiming') })
  await play('Saved Messages', 'Dual Audio')
  await playingPast(0.5)
  await A.key(KEY.Yellow)
  await waitFor(() => page.evaluate(() => /Turn subtitles on first/.test(document.body.innerText)), { what: 'hint without subtitles' })
  // the .srt from the chat
  await A.key(KEY.Down)
  await A.key(KEY.Down)
  await A.key(KEY.Enter)
  await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('.pmenu-row'), function (x) { return /from this chat/.test(x.textContent) })[0].click())
  await waitFor(() => page.evaluate(() => /2024\) fa/.test((document.querySelector('.pmenu') || {}).textContent || '')), { what: 'srt listed' })
  await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('.pmenu-row'), function (x) { return /2024\) fa/.test(x.textContent) })[0].click())
  await waitFor(async () => (await A.player()).textId === -2, { what: 'srt loaded' })
  await A.key(KEY.Yellow)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.subpanel')), { what: 'panel' })
  const snap = () => page.evaluate(() => window.__player.snapshot())
  // Delay: 2 x 0.5 s
  await A.key(KEY.Right, 2, 150)
  await waitFor(async () => Math.abs((await snap()).subOffset - 1) < 1e-6, { what: 'delay +1.0' })
  // Step -> 1 s, then delay +1
  await A.key(KEY.Down)
  await A.key(KEY.Right)
  await A.key(KEY.Up)
  await A.key(KEY.Right)
  await waitFor(async () => Math.abs((await snap()).subOffset - 2) < 1e-6, { what: 'delay +2.0' })
  // Reset (row 8), then Sync to "Hello…" heard at the current moment
  await A.key(KEY.Down, 7, 120)
  await A.key(KEY.Enter)
  await waitFor(async () => (await snap()).subOffset === 0, { what: 'reset' })
  await A.key(KEY.Up, 5, 120) // -> Sync row
  await page.evaluate(() => window.__player.seek(0.1))
  await waitFor(() => page.evaluate(() => /Hello from the subtitle/.test(document.querySelector('.sp-row.sel').textContent)), { what: 'next line offered' })
  await waitFor(async () => { const p = await A.player(); return p.status === 'playing' && p.time > 0.2 && p.time < 0.9 }, { what: 'playing before the line' })
  const t = (await A.player()).time
  await A.key(KEY.Enter)
  const o = (await snap()).subOffset
  if (!(o < -0.05 && Math.abs(o - (t - 1)) < 0.6)) throw new Error(`sync offset ${o} at ${t}`)
  // Speed preset: 23.976 -> 25
  await A.key(KEY.Down)
  await A.key(KEY.Right)
  await waitFor(async () => Math.abs((await snap()).subRate - 23.976 / 25) < 1e-6, { what: 'speed preset' })
  // Size -> large
  await A.key(KEY.Down)
  await A.key(KEY.Right)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.player.sub-large')), { what: 'size large' })
  await A.key(KEY.Left)
  const kept = await snap()
  await A.key(KEY.Back)
  await waitFor(() => page.evaluate(() => !document.querySelector('.subpanel')), { what: 'panel closed' })
  await leavePlayer()
  await play('Saved Messages', 'Dual Audio')
  await waitFor(async () => { const p = await snap(); return Math.abs(p.subRate - kept.subRate) < 1e-6 && Math.abs(p.subOffset - kept.subOffset) < 1e-3 && p.textId === -2 }, { what: 'timing + subtitle remembered', timeout: 25000 })
  await leavePlayer()
})

// ---- owner feedback round 2 ----
await T.test('chat without videos: Right walks the tabs, Down reaches the photo, Left opens the menu', async () => {
  await page.evaluate(() => window.__nav.navigate('home'))
  await page.evaluate(() => window.__tg.dialogs().then(function (d) {
    window.__nav.push({ name: 'chat', chat: d.items.filter(function (x) { return x.title === 'Family group' })[0] })
  }))
  await waitFor(() => page.evaluate(() => /No videos in this chat/.test(document.body.innerText)), { what: 'empty videos tab' })
  await waitFor(async () => (await focusedIn('.tab')) === 'Videos', { what: 'focus on the Videos tab', timeout: 8000 })
  const seen = []
  for (const want of ['Links', 'Photos', 'Music', 'Files']) {
    await A.key(KEY.Right)
    await waitFor(async () => (await focusedIn('.tab')) === want, { what: 'tab ' + want })
    seen.push(want)
  }
  for (let i = 0; i < 2; i++) await A.key(KEY.Left)
  await waitFor(async () => (await focusedIn('.tab')) === 'Photos', { what: 'back to Photos' })
  await A.key(KEY.Down)
  await waitFor(async () => /Group photo/.test(await focusedIn('.mcard')), { what: 'photo card focused' })
  await A.key(KEY.Up)
  await waitFor(async () => (await focusedIn('.tab')) === 'Photos', { what: 'Up returns to the tab' })
  await A.key(KEY.Left)
  await A.key(KEY.Left)
  await A.key(KEY.Left)
  await waitFor(() => page.evaluate(() => !!document.querySelector('.screen:not([hidden]) .rail-item.focused')), { what: 'menu opened' })
  await A.key(KEY.Back)
})

await T.test('Settings: Down goes past the buttons to Diagnostics (page scrolls)', async () => {
  await page.evaluate(() => window.__nav.navigate('settings'))
  await waitFor(async () => /Preferred audio/.test(await focusedIn('.opt')), { what: 'first option focused' })
  for (let i = 0; i < 12; i++) await A.key(KEY.Down)
  const r = await page.evaluate(() => {
    var d = document.querySelector('.screen:not([hidden]) .diag')
    var b = d.getBoundingClientRect()
    return { bottom: b.bottom, h: window.innerHeight, focused: !!document.querySelector('.screen:not([hidden]) .diag-block.focused') }
  })
  if (!r.focused || r.bottom > r.h + 2) throw new Error(JSON.stringify(r))
  const trail = []
  for (let i = 0; i < 12; i++) {
    await A.key(KEY.Up)
    trail.push((await focusedIn('')).slice(0, 20))
  }
  await waitFor(async () => /Preferred audio/.test(await focusedIn('.opt')), { what: 'back at the top: ' + trail.join(' | ') })
  await page.evaluate(() => window.__nav.navigate('home'))
})

await T.test('phone login with code and two-step password', async () => {
  await page.evaluate(() => localStorage.removeItem('mock.session'))
  await open('?pw=1234', { login: false })
  await A.key(KEY.Enter) // "Log in with phone number"
  await waitFor(() => page.evaluate(() => !!document.querySelector('.login-form')), { what: 'phone form' })
  const tap = tapKeys
  await tap(['9', '8', '9', '1', '2', '3', '4', '5', '6', '7', 'Next'])
  await waitFor(() => page.evaluate(() => /Enter the code/.test(document.body.innerText)), { what: 'code step' })
  await tap(['1', '2', '3', '4', '4', 'Log in'])
  await waitFor(() => page.evaluate(() => /not correct/.test(document.body.innerText)), { what: 'wrong code message' })
  await tap(['⌫', '5', 'Log in'])
  await waitFor(() => page.evaluate(() => /Two-step verification/.test(document.body.innerText)), { what: 'password step' })
  await tap(['123', '1', '2', '3', '4', 'Log in'])
  await waitFor(() => page.evaluate(() => document.querySelectorAll('.chat-row').length > 2), { what: 'logged in' })
})

if (page.errors.length) console.log('page errors:\n  ' + page.errors.slice(0, 10).join('\n  '))
close()
await srv.close()
process.exit(T.finish())
