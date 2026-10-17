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
  console.log('        player: ' + JSON.stringify(await A.player()) + ' top: ' + (await A.top()))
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
