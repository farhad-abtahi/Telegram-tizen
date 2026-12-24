// Runs INSIDE PhantomJS 2.1 (WebKit 538.1, the engine generation of Tizen 2.3 / 2.4). Started by webkit-smoke.mjs.
// ES5 only. Drives the mock app with remote-control key codes and prints one JSON line per check.
var page = require('webpage').create()
var sys = require('system')
var base = sys.args[1], gramUrl = sys.args[2], files = sys.args[3], shots = sys.args[4]
var errors = []
page.viewportSize = { width: 1920, height: 1080 }
page.clipRect = { top: 0, left: 0, width: 1920, height: 1080 }
page.settings.userAgent = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 2.4.0) AppleWebkit/538.1 (KHTML, like Gecko) SamsungBrowser/1.1 TV Safari/538.1'
page.onError = function (m, t) { errors.push(m + ' @ ' + (t && t[0] ? String(t[0].file).split('/').pop() + ':' + t[0].line : '?')) }
function out(name, ok, info) { console.log(JSON.stringify({ name: name, ok: !!ok, info: info })) }
function ev(f, a) { return page.evaluate(f, a) }
function waitFor(f, ms, cb, arg) {
  var t0 = Date.now()
  ;(function poll() {
    var v = null
    try { v = ev(f, arg) } catch (e) { v = null }
    if (v) return cb(v)
    if (Date.now() - t0 > ms) return cb(null)
    setTimeout(poll, 150)
  })()
}
function key(k, n, cb) {
  if (n <= 0) return setTimeout(cb, 250)
  ev(function (c) {
    ;['keydown', 'keyup'].forEach(function (type) {
      var e = document.createEvent('Event')
      e.initEvent(type, true, true)
      e.keyCode = e.which = c
      ;(document.activeElement || document.body).dispatchEvent(e)
    })
  }, k)
  setTimeout(function () { key(k, n - 1, cb) }, 180)
}
function shot(n) { if (shots) page.render(shots + '/' + n + '.png') }
var smoke = function () { var t = (document.getElementById('out') || {}).textContent || ''; return /DONE|FAIL/.test(t) ? t : null }

var steps = [
  function (next) {
    page.open(gramUrl, function () {
      waitFor(smoke, 90000, function (t) {
        out('Telegram client on a file:// page: crypto, TL, start', t && !/FAIL/.test(t) && /ige ok=true/.test(t) && /sha256 ok=true/.test(t) && /factorize ok=true/.test(t) && /dc keys kept=true/.test(t), t)
        next()
      })
    })
  },
  function (next) {
    page.open(base + '/smoke/remux.html#' + files, function () {
      waitFor(smoke, 180000, function (t) {
        out('MP4 / MKV demux + remux', t && !/FAIL|BAD-ORDER/.test(t), t)
        next()
      })
    })
  },
  function (next) {
    page.open(base + '/', function () {
      ev(function () { localStorage.clear() })
      page.open(base + '/', function () {
        waitFor(function () { return !!document.querySelector('.qr') }, 30000, function (v) {
          out('login screen with QR code', v)
          setTimeout(function () { shot('1-login'); next() }, 600)
        })
      })
    })
  },
  function (next) {
    ev(function () { window.__mock.scan() })
    waitFor(function () { return document.querySelectorAll('.chat-row').length > 2 && !!document.querySelector('.focused') }, 15000, function (v) {
      setTimeout(function () {
        shot('2-chats')
        out('chat list, first chat focused', v, ev(function () { return (document.querySelector('.focused') || {}).textContent }))
        next()
      }, 1200)
    })
  },
  function (next) {
    key(13, 1, function () {
      waitFor(function () { return !!document.querySelector('.screen:not([hidden]) .mcard.focused') }, 15000, function (v) {
        setTimeout(function () {
          shot('3-media')
          var g = ev(function () {
            var c = document.querySelectorAll('.screen:not([hidden]) .mgrid-cell'), a = c[0].getBoundingClientRect(), b = c[1].getBoundingClientRect()
            return { sameRow: a.top === b.top, step: b.left - a.left, w: a.width, h: a.height }
          })
          out('media grid: tiles side by side (flexbox works)', v && g.sameRow && g.step === 420, JSON.stringify(g))
          next()
        }, 1200)
      })
    })
  },
  function (next) {
    key(13, 1, function () {
      waitFor(function () { var p = window.__player && window.__player.snapshot(); return p && p.progress === 1 ? JSON.stringify({ status: p.status, engine: p.engine, progress: p.progress }) : null }, 60000, function (v) {
        // PhantomJS has no <video> at all, so this is as far as it can go: the file arrives completely
        out('player opens and downloads the file (playback itself: TV only)', v, v)
        shot('4-player')
        key(10009, 3, function () {
          out('Back leaves the player', ev(function () { return window.__nav.top() }) !== 'player', ev(function () { return window.__nav.top() }))
          next()
        })
      })
    })
  },
  function (next) {
    ev(function () { window.__nav.navigate('settings') })
    waitFor(function () { return /Diagnostics/.test(document.body.innerText) && !!document.querySelector('.opt.focused') }, 15000, function (v) {
      setTimeout(function () {
        shot('5-settings')
        key(40, 14, function () {
          var r = ev(function () { var d = document.querySelector('.screen:not([hidden]) .diag-block'); return { focused: /focused/.test(d.className), bottom: d.getBoundingClientRect().bottom, text: d.textContent.slice(0, 500) } })
          out('Settings: remote scrolls to Diagnostics', v && r.focused && r.bottom <= 1082, JSON.stringify(r))
          next()
        })
      }, 500)
    })
  },
  function (next) {
    ev(function () { window.__nav.navigate('search') })
    waitFor(function () { return document.querySelectorAll('.key').length > 20 }, 10000, function (v) {
      setTimeout(function () { shot('6-search'); out('search with on-screen keyboard', v); next() }, 500)
    })
  },
  function (next) {
    ev(function () {
      window.__tg.dialogs().then(function (d) {
        var c = d.items.filter(function (x) { return x.title === 'Big channel' })[0]
        window.__tg.media(c, 'video').then(function (p) {
          localStorage.setItem('tv.resume', JSON.stringify(p.items.slice(0, 6).map(function (it, i) { return [it.key, { item: it, time: 25 + i, duration: 120, at: Date.now() - i * 1000 }] }).reverse()))
          window.__ready = 1
        })
      })
    })
    waitFor(function () { return window.__ready }, 10000, function () {
      page.open(base + '/', function () {
        var name = function () { var e = document.querySelector('.screen:not([hidden]) .mcard.focused .mcard-name'); return e ? e.textContent : '' }
        waitFor(name, 20000, function () {
          var seen = []
          ;(function go(i) {
            if (i === 6) {
              shot('7-continue')
              var x = ev(function () { var c = document.querySelector('.screen:not([hidden]) .mcard.focused').getBoundingClientRect(); return { left: c.left, right: c.right } })
              out('Continue watching: Right reaches every card, card stays on screen', seen.join(',') === 'Episode 70,Episode 69,Episode 68,Episode 67,Episode 66,Episode 65' && x.right <= 1920 && x.left >= 0, seen.join(', ') + ' ' + JSON.stringify(x))
              return next()
            }
            seen.push(ev(name))
            if (i === 5) return go(6)
            key(39, 1, function () { go(i + 1) })
          })(0)
        })
      })
    })
  },
  function (next) {
    var bad = errors.filter(function (e) { return !/webapis/.test(e) })
    out('no script errors', !bad.length, bad.slice(0, 5).join(' | '))
    next()
  },
]
;(function run(i) {
  if (i >= steps.length) return phantom.exit(0)
  try { steps[i](function () { run(i + 1) }) } catch (e) { out('step ' + i, false, String(e)); run(i + 1) }
})(0)
