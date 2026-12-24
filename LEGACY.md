# Older TVs: Tizen 2.3 / 2.4 / 3.0

The app was built for Tizen 4.0 (Chromium 56). This is what makes the same code run on 2015-2017 TVs.

| TV year | Tizen | Engine | Package |
|---|---|---|---|
| 2015 | 2.3 | WebKit | `telegram-tv-tizen2-3.wgt` |
| 2016 | 2.4 | WebKit | `telegram-tv-tizen2-3.wgt` |
| 2017 | 3.0 | Chromium 47 | `telegram-tv-tizen2-3.wgt` |
| 2018+ | 4.0+ | Chromium 56+ | `telegram-tv-tizen4plus.wgt` (`public/config.xml` unchanged) |

## What changed
- **Build** (`scripts/legacy/plugin.mjs`): all JavaScript to ES5 (SWC), checked with a strict ES5 parser; `var(--x)` resolved,
  `-webkit-` prefixes, `.woff` fonts. `polyfills-legacy.js` (core-js + `src/legacy/dom.ts`) loads only on engines that need it.
- **Key exchange** (`src/tg/gram/fastmath.ts`): Montgomery modExp and pq factoring instead of GramJS's general big-number code.
  Client start incl. the real exchange with Telegram on desktop Chromium 47: ~17 s before, ~4.5 s after.
- **Playback** (`src/legacy/platform.ts`, `mseEngine.ts`): below Tizen 4 seeks land on key frames; smaller buffers; `.m3u8` goes to
  AVPlay first on 2.x; AVPlay refusing a start position no longer hangs.
- **Manifest** (`scripts/legacy/config.mjs`): `required_version` 2.3, without the `mediastorage` privilege.

## Speed traps (measured, `scripts/legacy/perf.sh`)
Per 512 KB on desktop Chromium 47: 154 ms with default settings, 16 ms now.
- No function inlining in the minifier: merged crypto loops become too big for the old optimiser.
- No core-js typed-array modules: they replace the fast native methods.

## Tests
```
sudo bash scripts/legacy/setup-engines.sh          # once: Chromium 47, PhantomJS
bash scripts/legacy/run-chromium.sh 47 &           # then: npm run test:chrome47
npm run test:webkit                                # old WebKit (stand-in for Tizen 2.3 / 2.4)
npm run test:keyframes                             # seeks land on key frames
npm test ; npm run test:e2e
```
Results: unit 64/64, Chromium 47 6/6, old WebKit 11/11, key frames 6/6, e2e 30/31. The e2e failure ("codec the stream cannot
play") also fails without these changes: that test expects a desktop browser without H.264.
On both old engines the client agreed an auth key with Telegram's real servers.

## Not tested
- **Any real TV**: installing, video playback (MSE / AVPlay), TV certificates, remote keys, real speed.
- Logging in with a real account, and downloading a real file from Telegram.
- The 4.0+ package on Chromium 56 (that browser did not start in the sandbox).
