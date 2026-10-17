# PROGRESS

_v0.1 complete in the sandbox (all automated tests green). **Never run on the TV, never connected to real Telegram.**
Next: owner installs it (INSTALL.md) and goes through TV-TEST-CHECKLIST.md._

## Why this app exists (owner, 2026-10-17)
"Something like Tele for my Tizen TV. Tele shows content but when I want to play, sometimes it plays, sometimes it doesn't.
Make it bulletproof." Tele (Android TV, github.com/saieshshirodkar/Tele) uses TDLib for browsing but plays through a third-party
**"FileToLink" bot** (turns a Telegram file into an HTTP link) and the external **MPV** app: two moving parts outside Telegram,
the usual cause of "sometimes it does not play". This app has neither: it streams **directly from Telegram over MTProto** with the
owner's own account, and every failure mode has a recovery (below).

## Architecture
| Layer | Files | What |
|---|---|---|
| Telegram client | `src/tg/gram/*` | GramJS 2.26.22 (pinned) over WebSocket (`socket.ts`: wss forced, connect timeout, no listener leak). `client.ts`: every request has a timeout; network trouble never reads as "logged out"; per-DC download connections, replaced after 2 timeouts; `kick()`; peers remembered (`tg.peers`); QR login (exportLoginToken + updateLoginToken, DC migration), phone + code, 2FA (SRP). `session.ts` keeps auth keys of other DCs. `fastaes.ts` replaces GramJS's AES (vite plugin). `shims/` replace Node modules. |
| Model / mock | `src/tg/types.ts`, `api.ts`, `mock/*` | Plain JSON model; the mock (VITE_MOCK build) is a fake Telegram over `tests/media` with fault injection; `mock/tizen.ts` fakes AVPlay + filesystem. |
| File reading | `src/tg/fileSource.ts` | 512 KB chunks (always valid for upload.getFile), read-ahead window, 2–4 parallel requests, LRU cache, retries forever with backoff, FLOOD_WAIT honoured, FILE_REFERENCE_EXPIRED → refetch the message (single flight, requests paused meanwhile), FILE_MIGRATE followed; only "gone"/"logged out" is fatal. |
| Media | `src/media/*` | `mp4demux.ts` (mp4box.js, moov anywhere, edit lists → no negative times), `mkvdemux.ts` (own EBML demuxer: Cues seek or bisect, lacing, header stripping, zlib, B-frame DTS from sorted PTS, SRT/ASS text), `fmp4.ts` (init + moof/mdat), `codecs.ts` (avcC/hvcC/vpcC/av1C/esds/dac3/dec3/dOps, RFC 6381 strings). |
| Player | `src/player/*` | Engines: **mse** (stream: demux → fMP4 → MediaSource; buffer target 60 s / 150 s paused, eviction, QuotaExceeded → shrink, gap jumping), **avplay** (download to TV storage → Samsung AVPlay, plays almost anything incl. AVI/TS; last download kept for re-watching), **native** (≤120 MB in memory, music). `controller.ts`: engine plan, `unsupported` → next engine, `decode` → reload ×2 then next, frozen picture → nudge / reload / next, no bytes for 40 s → `kick()`, last resort: video without sound, position saved every 5 s + before engine teardown. `Player.tsx`: OSD, debounced seeking (one real seek per burst of key presses), menu (audio / subtitles / .srt from the chat), resume question, next-episode countdown (posting order), Next/Prev keys. |
| Screens | `src/screens/*`, `src/components/*` | Setup (api key by remote), Login (QR / phone / 2FA), Chats (+ Continue watching, Archived), Chat (Videos = video messages + video files merged / Photos / Music / Files), Search (global), Photo viewer, Settings + Diagnostics. Windowed lists and grids, memoised tiles, thumbnails 3 at a time and paused during playback, stripped (inline) previews. |

## Tested and passing (sandbox)
- `npm test`: **39 unit tests** — SHA-1/256/512 + PBKDF2 = Node; fast AES-CTR/IGE = OpenSSL and = GramJS; FileSource (retries,
  timeouts, flood wait, reference refresh incl. the parallel regression, DC migrate, gone, cache bound); MP4 and MKV remux of
  ffmpeg-made files (H.264 with B-frames, VP9, AAC, AC-3, Opus; moov at end) **decoded by ffmpeg with every frame**, presentation
  order checked by ffprobe, seeking to keyframes; stripped-thumbnail JPEG decoded by Pillow; TvSession.
- `npm run test:e2e`: **19/19** in headless modern Chromium on the mock build — QR login, remote navigation, MKV streaming,
  seek bursts, audio switch, embedded subtitles, **30 % failed requests + flood waits + expired references**, expired reference
  refresh, **dead connection → kick → continues**, deleted file → clear error + Try again, unsupported codec → every engine → clear
  error, TV-player fallback (fake AVPlay), forced TV player, resume question, Continue watching row, next episode (posting order)
  + Next key, MP3, photo viewer, global search, phone + code + 2FA login.
- `npm run test:chrome56`: **5/5 in REAL Chromium 56** (Tizen 4 engine): GramJS crypto/TL/client start on a `file://` page,
  remux frame counts = ffprobe for 5 files, app flow (login → chats → media → player → back), settings/search/log, no script errors.
- Performance (Chromium 56, `node scripts/perf56.mjs 6` = CPU slowed 6×): per 512 KB received, GramJS's own crypto cost
  ~750 ms → now ~45 ms (fast AES 21+17 ms, SHA-256 via WebCrypto 5 ms). Cause found: Chrome 56's optimiser does not optimise
  functions whose hot loops use `let`/`const` (3–8× slower) → hot loops use `var`.
- `npm run build:wgt`: unsigned .wgt (≈520 KB zipped, bundle 1.27 MB), api_hash only in config.json (checked), no mock in it.

## Owner feedback round 1 (2026-10-17, app installed and running on the TV)
1. **Continue watching row**: with more than two cards ◀ ▶ jumped between the first and the last. Could not be reproduced in either
   browser with test data, so the row no longer relies on the focus library / browser scrolling: ◀ ▶ move exactly one card,
   the track moves by itself (transform), a "3 / 6" counter. Also: the chat list stole the start focus from the row (fixed).
   OK on a card → sheet *Resume from …* / *Start over* / *Remove from Continue watching*.
2. **Clear cache** (thumbnails, small-file cache, lists reload, TV-player download) and **Clear Continue watching** in Settings.
3. **Left menu**: every screen's menu had the same focus keys (`menu-home-…` on Home, chat screens, Archived), and screens below stay
   mounted → Left could target a hidden screen's menu. Now unique per screen (`owner`), plus a safety net: Left on the leftmost
   item that did not move focus opens the menu.
4. **Links** tab per chat (messages.Search + InputMessagesFilterUrl; entities Url / TextUrl + link preview). Direct files → TV: AVPlay
   streams the URL itself; desktop/MSE: size probed, read in ranges through FileSource (`lib/http.ts`); `.m3u8` → hls.js 1.7.3
   (vendor script, the version TV-verified in DownloadRooz) with AVPlay fallback; `t.me/<name>/<id>` and `t.me/c/<id>/<msg>` → the
   post's media in the app (contacts.resolveUsername / channels.getMessages); other links probed (video content-type → play),
   else a QR panel to open it on the phone, with "Try to play it anyway". [TV?] cross-origin XHR / Range from the packaged app.
5. **Subtitles**: candidates = files near the video + the chat searched by the movie's name; `.zip` packs (own reader, Persian file
   preferred); `.ass`; choice + timing (±0.5 s steps) remembered per video; an exact name match loads by itself; 3 retries.
Tests: unit 45, e2e **28/28** (new: row order + remove, left menu safety net, clear cache, 5 link kinds, zip subtitle + memory),
Chromium 56 **6/6** (new: row order). Not yet seen on the TV.

## Owner request: professional subtitle sync (2026-10-17)
Subtitle panel (`player/SubtitlePanel.tsx`, Yellow key or ▼ → Subtitles → Timing & look): delay with steps 0.1 s … 1 min; **sync to a
heard line** (OK when the line is heard; ◀ ▶ another line); two sync points ≥ 30 s apart solve delay AND speed (frame-rate drift),
absurd speeds (outside 0.9–1.1) ignored; speed presets 23.976↔25, 24↔25, 23.976↔24 + ±0.1 % steps (changing speed keeps the line
on screen in place); size (+ Extra large), position (bottom / higher / top), background (box / outline / shadow); reset.
Timing = video t = s × rate + offset (`subtitles/timing.ts`, unit-tested), remembered per video (`tv.subtiming`, also for MKV tracks).
Found on the way: (1) `storage.get` returned a stale in-memory copy for a key removed from localStorage (now only after a failed write);
(2) overlays in the player could be REMOUNTED by Preact when the spinner / note before them appeared or vanished (state lost —
possibly the player menu jumping on the TV): stable keys + no empty-string children. e2e 29/29, Chromium 56 6/6, unit 49.

## Owner feedback round 2 (2026-10-17)
1. **Chat with no videos**: ◀ ▶ could not reach Links / Photos / Music / Files. The screen waited for the first video card, then parked
   focus on the side menu, and switching tabs re-aimed the start focus. Now: an empty first tab puts focus on the tab row at once,
   the start target never changes with the tab, ▼ from a tab goes into its grid.
2. **Settings could not scroll below the buttons**: the remote scrolls a page only by moving focus, and Diagnostics was not focusable.
   Now it is (framed when focused, page scrolls to it). Found on the way: the settings list registered OUTSIDE the screen's focus
   boundary, so ▲ on the first row sent focus to the hidden Home screen (focus lost). Fixed (`SettingsList`).
Tests: e2e 31/31 (new: tabs of a chat without videos, Settings down to Diagnostics and back up), Chromium 56 6/6 (settings now scrolled to Diagnostics there too), unit 49.

## UNVERIFIED (needs the TV / real Telegram) — TV-TEST-CHECKLIST.md
- **Everything against real Telegram**: connecting from the TV (wss://*.web.telegram.org), QR login, DC migration on login,
  dialogs/search/history mapping (`gram/map.ts`), upload.getFile on other DCs (exported authorization), FILE_REFERENCE refresh
  via messages/channels.getMessages, flood waits for accounts without Premium (`FLOOD_PREMIUM_WAIT_x` handled as a wait). [TV?]
- Whether the owner's network reaches Telegram at all (if Telegram is filtered: router VPN; MTProxy is impossible in a web app).
- **MSE on Tizen 4 with our fMP4**: H.264 is known to work there (hls.js did, 1080p and 4K); HEVC, AC-3/E-AC-3 and Opus in MP4
  via MSE are unknown → Settings → Diagnostics shows it; unsupported audio falls back to the TV player.
- **TV player path**: `tizen.filesystem` 'downloads' + `writeBase64` speed, free-space query, AVPlay opening a `file://` URI,
  AVPlay track info / `setSelectTrack` / subtitles; privileges filesystem.read/write + mediastorage in config.xml. [TV?]
- `crypto.subtle` on the packaged app (works on file:// in desktop Chromium 56; if missing, JS SHA-256 is used: ~3× slower).
- Real throughput on the TV CPU (estimate from the 6× slowdown: ≈12 MB/s per core for crypto; video bitrates are 0.3–3 MB/s).
- Remote keys Next/Prev/FF/RW codes on this remote (registered as in 30nama).

## Decisions
- GramJS (pure JS, works on Chromium 56) instead of TDLib/tdweb (WebAssembly arrived in Chrome 57; asm.js build too heavy).
- Own API key in config.json (like Tele) — Telegram requires every app to have one; never another app's key.
- English UI; Persian text in names/captions/subtitles renders RTL by itself (`dir="auto"`), Vazirmatn font bundled.
- Streaming first; download-then-play only as fallback (needs free space; the last download is kept, earlier ones deleted).
- No bots, no third-party servers, nothing that bypasses Telegram's limits.

## Next
1. Owner: INSTALL.md, then TV-TEST-CHECKLIST.md (photos + answers).
2. Fix what the TV shows; then features the owner asks for (e.g. a "Movies" view of a channel, favourite channels on Home).
