// The player's brain, framework-free. It owns the FileSource (shared by every engine, so a fallback re-uses what was
// already downloaded), picks engines in order, and never leaves the viewer with a silent failure:
//   engine says 'unsupported'  -> next engine, same position
//   'decode' (decoder broke)   -> reload the same engine at the position (twice), then the next engine
//   picture frozen with data   -> nudge, reload, next engine (watchdog)
//   no data arriving           -> keep waiting (the FileSource retries forever) and after a while ask the
//                                 Telegram client to rebuild its connections ("kick")
//   file gone / logged out     -> a clear message with Retry
// Position is saved every few seconds and BEFORE an engine is destroyed.
import { log } from '../lib/log'
import type { TextCue } from '../media/types'
import { FileSource, type ChunkFetcher, type SourceStatus } from '../tg/fileSource'
import type { MediaItem } from '../tg/types'
import { AvplayEngine, avplayApi } from './engines/avplayEngine'
import { MseEngine, mseSupported } from './engines/mseEngine'
import { NATIVE_MAX_BYTES, NativeEngine } from './engines/nativeEngine'
import type { Engine, EngineError, EngineKind, Track } from './engines/types'
import { fsAvailable } from '../lib/tizenfs'
import { httpFetcher, probe } from '../lib/http'
import { isStream } from '../tg/links'
import { HlsEngine } from './engines/hlsEngine'
import { quirks } from '../legacy/platform'
import { fromAnchors, NO_TIMING, toSub, type Anchor, type Timing } from './subtitles/timing'

export type Status = 'loading' | 'downloading' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error'

export type Snapshot = {
  status: Status
  time: number
  duration: number
  ahead: number
  engine: EngineKind | null
  /** human text of the last problem / recovery step ("Reconnecting…"), empty when fine */
  note: string
  error: string
  net: SourceStatus | null
  /** download engines: 0..1 */
  progress: number
  audio: Track[]
  audioId: number | undefined
  text: Track[]
  textId: number | null
  cue: string
  width: number
  height: number
  codecs: string
  subOffset: number
  subRate: number
}

export type ControllerDeps = {
  video: HTMLVideoElement
  fetcher: ChunkFetcher
  /** rebuild network connections when nothing arrives for a long time */
  kick: () => void
  audioLangs: () => string[]
  savePosition: (item: MediaItem, time: number, duration: number) => void
  /** settings: 'auto' | 'mse' | 'avplay' (forced engine) */
  preferred: () => 'auto' | EngineKind
  /** parallel chunk requests */
  parallel: () => number
}

const WATCH_MS = 1000
const FROZEN_MS = 10_000
const KICK_AFTER_MS = 40_000
const SAVE_EVERY_MS = 5_000

export function containerOf(item: Pick<MediaItem, 'mime' | 'name'>): 'mp4' | 'mkv' | 'other' {
  const n = item.name.toLowerCase()
  if (/\.(mkv|webm|mka)$/.test(n) || /matroska|webm/.test(item.mime)) return 'mkv'
  if (/\.(mp4|m4v|mov|m4a|3gp)$/.test(n) || /mp4|quicktime|3gpp/.test(item.mime)) return 'mp4'
  return 'other'
}

/** Engines to try, best first. */
export function plan(item: Pick<MediaItem, 'mime' | 'name' | 'size' | 'kind' | 'url'>, env: { mse: boolean; avplay: boolean; preferred: 'auto' | EngineKind; avplayHlsFirst?: boolean }): EngineKind[] {
  const out: EngineKind[] = []
  if (item.url) {
    // links: .m3u8 -> hls.js (TV-verified for HLS), AVPlay as the fallback; files -> AVPlay streams any container and
    // codec straight from the server; then our own streaming (needs Range support) and the plain <video> element
    // Tizen 2.3 / 2.4: Samsung's player handles HLS better than MSE does there
    if (isStream(item.url) && env.avplay && env.avplayHlsFirst) return env.mse ? ['avplay', 'hls'] : ['avplay']
    if (isStream(item.url)) return env.mse ? (env.avplay ? ['hls', 'avplay'] : ['hls']) : env.avplay ? ['avplay'] : []
    if (env.avplay) out.push('avplay')
    if (env.mse) out.push('mse')
    out.push('native')
    return out
  }
  const c = containerOf(item)
  const small = item.size <= NATIVE_MAX_BYTES
  if (item.kind === 'audio') {
    if (small) out.push('native')
    if (env.mse && c === 'mp4') out.push('mse')
    if (env.avplay) out.push('avplay')
    return out
  }
  if (env.mse && c !== 'other') out.push('mse')
  if (env.avplay) out.push('avplay')
  if (small) out.push('native')
  if (env.preferred !== 'auto' && out.indexOf(env.preferred) > 0) {
    out.splice(out.indexOf(env.preferred), 1)
    out.unshift(env.preferred)
  }
  return out
}

export class PlayerController {
  private item: MediaItem | null = null
  private source: FileSource | null = null
  private engine: Engine | null = null
  private engines: EngineKind[] = []
  private engineIdx = 0
  private reloads: number[] = []
  private s: Snapshot = blank()
  private listeners = new Set<() => void>()
  private watch: ReturnType<typeof setInterval> | null = null
  private intent: 'play' | 'pause' = 'play'
  private lastT = -1
  private lastMove = 0
  private frozenStep = 0
  private lastBytes = 0
  private lastBytesAt = 0
  private lastSave = 0
  private cues: TextCue[] = []
  private textId: number | null = null
  private audioId: number | undefined
  private dead = false
  private allowSilent = false
  private probeGen = 0

  constructor(private readonly d: ControllerDeps) {}

  snapshot = () => this.s
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  open(item: MediaItem, startAt: number) {
    this.item = item
    this.source?.destroy()
    // links get their reader only when our own streaming engine needs it (after a size probe, see start())
    this.source = item.url ? null : new FileSource(item.file, item.size, this.d.fetcher, { ahead: 8, parallel: this.d.parallel(), cacheBytes: quirks.cacheBytes })
    this.engines = plan(item, { mse: mseSupported(), avplay: !!avplayApi() && (!!item.url || fsAvailable()), preferred: this.d.preferred(), avplayHlsFirst: quirks.avplayHlsFirst })
    this.engineIdx = 0
    this.reloads = []
    this.cues = []
    this.allowSilent = false
    this.intent = 'play'
    log('player', true, `${item.name} (${Math.round(item.size / 1048576)} MB, ${item.mime || '?'}): engines ${this.engines.join(' → ') || 'none'}`)
    if (!this.engines.length) {
      this.set({ status: 'error', error: 'This TV cannot play this kind of file.' })
      return
    }
    this.start(startAt)
    if (!this.watch) this.watch = setInterval(() => this.tick(), WATCH_MS)
  }

  private start(at: number) {
    const item = this.item!
    this.save()
    this.engine?.destroy()
    this.engine = null
    if (this.source?.failure && this.source.failure.kind !== 'gone' && this.source.failure.kind !== 'auth') {
      // the old source gave up on something passing (e.g. a reference that kept expiring): start a fresh one
      this.source.destroy()
      this.source = item.url ? null : new FileSource(item.file, item.size, this.d.fetcher, { ahead: 8, parallel: this.d.parallel(), cacheBytes: quirks.cacheBytes })
    }
    this.lastBytesAt = Date.now()
    this.lastBytes = this.source?.fetched ?? 0
    const kind = this.engines[this.engineIdx]
    if (!kind) {
      this.set({ status: 'error', error: 'This file could not be played on this TV (all players tried). Press Red for details.' })
      return
    }
    const ev = {
      onReady: (dur: number) => this.guard(eng, () => this.set({ duration: dur, note: '' })),
      onPlaying: () => this.guard(eng, () => this.set({ status: 'playing', note: '' })),
      onPaused: () => this.guard(eng, () => this.set({ status: 'paused' })),
      onWaiting: () => this.guard(eng, () => this.s.status !== 'paused' && this.set({ status: 'buffering' })),
      onEnded: () =>
        this.guard(eng, () => {
          this.set({ status: 'ended' })
          this.d.savePosition(item, this.s.duration, this.s.duration)
        }),
      onError: (e: EngineError) => this.guard(eng, () => this.failed(e)),
      onTracks: () => this.guard(eng, () => this.syncTracks()),
      onCue: (c: TextCue) => this.addCue(c),
      onSource: (st: SourceStatus) => this.guard(eng, () => this.set({ net: st })),
    }
    if (kind === 'mse' && item.url && !this.source) {
      // a link: ask the server for its size first (our streaming reads it in ranges)
      const gen = ++this.probeGen
      this.set({ status: 'loading', engine: kind, error: '' })
      probe(item.url).then(
        (p) => {
          if (this.dead || gen !== this.probeGen || this.item !== item) return
          if (!p.ok || !p.size) return this.failed({ kind: p.status === 404 || p.status === 403 ? 'source' : 'unsupported', detail: `link: HTTP ${p.status}, size ${p.size || 'unknown'}` })
          this.source = new FileSource(item.file, p.size, httpFetcher, { ahead: 8, parallel: 2, cacheBytes: quirks.cacheBytes })
          this.start(at)
        },
        (e: Error) => !this.dead && gen === this.probeGen && this.failed({ kind: 'unsupported', detail: 'link: ' + e.message }),
      )
      return
    }
    let eng: Engine
    try {
      eng =
        kind === 'mse'
          ? new MseEngine(this.d.video, this.source!, ev)
          : kind === 'hls'
            ? new HlsEngine(this.d.video, item.url ?? '', ev)
            : kind === 'avplay'
              ? new AvplayEngine(this.source, { key: item.key, name: item.name, size: item.size, url: item.url }, ev)
              : new NativeEngine(this.d.video, item.url ? null : this.source, item.mime, ev, item.url)
    } catch (e) {
      log('player', false, `${kind}: ${(e as Error).message}`)
      this.engineIdx++
      this.start(at)
      return
    }
    this.engine = eng
    this.lastMove = Date.now()
    this.lastT = at
    this.frozenStep = 0
    this.set({ status: kind === 'mse' ? 'loading' : 'downloading', engine: kind, error: '', time: at, progress: 0 })
    eng.load({ startAt: at, autoplay: this.intent === 'play', audio: this.audioId, audioLangs: this.d.audioLangs(), text: this.textId, allowSilent: this.allowSilent })
    if (this.intent === 'pause') eng.pause()
  }

  private guard(eng: Engine | undefined, fn: () => void) {
    if (this.dead || !eng || eng !== this.engine) return
    fn()
  }

  private failed(e: EngineError) {
    const kind = this.engines[this.engineIdx]
    const at = this.position()
    log('player', false, `${kind} ${e.kind}: ${e.detail}`)
    if (e.kind === 'source') {
      this.set({ status: 'error', error: /logged|auth/i.test(e.detail) ? 'Your Telegram session ended. Log in again.' : 'This file is no longer available on Telegram.' })
      return
    }
    if (e.kind === 'decode') {
      const now = Date.now()
      this.reloads = this.reloads.filter((t) => now - t < 120_000)
      if (this.reloads.length < 2) {
        this.reloads.push(now)
        this.set({ note: 'Recovering playback…' })
        this.start(at)
        return
      }
    }
    if (e.kind === 'unsupported' && /audio/.test(e.detail) && this.engineIdx === this.engines.length - 1 && !this.allowSilent) {
      // last resort: picture without sound is better than nothing
      this.allowSilent = true
      this.set({ note: 'This audio format cannot be played here: playing without sound.' })
      this.start(at)
      return
    }
    this.reloads = []
    this.engineIdx++
    if (this.engineIdx < this.engines.length) {
      const next = this.engines[this.engineIdx]
      this.set({ note: next === 'avplay' ? 'Switching to the TV player (the file is downloaded first)…' : 'Trying another player…' })
      this.start(at)
    } else this.set({ status: 'error', error: 'This file could not be played on this TV. ' + e.detail })
  }

  // Watchdog + periodic position saving.
  private tick() {
    const eng = this.engine
    if (!eng || this.dead) return
    const now = Date.now()
    const t = eng.time()
    const ahead = eng.ahead()
    const net = this.source?.status() ?? null
    const prog = (eng as unknown as { progress?: () => number }).progress?.() ?? 0
    const patch: Partial<Snapshot> = { time: t, ahead, net, progress: prog, cue: this.cueAt(t) }
    const info = eng.info()
    patch.width = info.width ?? 0
    patch.height = info.height ?? 0
    patch.codecs = [info.video, info.audio].filter(Boolean).join(' / ')
    if (!this.s.duration && eng.duration()) patch.duration = eng.duration()
    // progress of the download, for the kick
    const bytes = this.source?.fetched ?? 0
    if (bytes !== this.lastBytes) {
      this.lastBytes = bytes
      this.lastBytesAt = now
    }
    const wantsPlay = this.intent === 'play' && (this.s.status === 'playing' || this.s.status === 'buffering' || this.s.status === 'loading' || this.s.status === 'downloading')
    if (Math.abs(t - this.lastT) > 0.05 || !wantsPlay) {
      this.lastT = t
      this.lastMove = now
      if (this.frozenStep && wantsPlay) patch.note = ''
      this.frozenStep = 0
    } else if (now - this.lastMove > FROZEN_MS) {
      this.lastMove = now
      if (ahead > 3 && eng.kind !== 'avplay') {
        // data is there but time does not move: the decoder is stuck
        this.frozenStep++
        log('player', false, `frozen at ${t.toFixed(1)} s with ${ahead.toFixed(0)} s buffered (step ${this.frozenStep})`)
        if (this.frozenStep === 1) {
          eng.seek(t + 0.3)
          eng.play()
        } else if (this.frozenStep === 2) this.start(t)
        else this.failed({ kind: 'unsupported', detail: 'playback froze' })
      } else if (ahead < 1 && net && now - this.lastBytesAt > KICK_AFTER_MS && (this.source?.status().inflight ?? 0) + (net.failures || 0) > 0) {
        log('player', false, `no data for ${Math.round((now - this.lastBytesAt) / 1000)} s: reconnecting to Telegram`)
        patch.note = 'Reconnecting to Telegram…'
        this.lastBytesAt = now
        this.d.kick()
      }
    }
    if (wantsPlay && ahead < 1 && net && (net.failures > 1 || net.floodWait > 0)) {
      patch.note = net.floodWait ? `Telegram asks to wait ${net.floodWait} s…` : `Connection problem, retrying (${net.failures})…`
    } else if (this.s.note && /retrying|wait/.test(this.s.note) && ahead > 2) patch.note = ''
    this.set(patch)
    if (now - this.lastSave > SAVE_EVERY_MS && (this.s.status === 'playing' || this.s.status === 'paused')) this.save()
  }

  private save() {
    const eng = this.engine
    if (!eng || !this.item) return
    const t = eng.time()
    const d = eng.duration() || this.s.duration
    if (t > 0 && d > 0) {
      this.d.savePosition(this.item, t, d)
      this.lastSave = Date.now()
    }
  }

  private position() {
    return this.engine ? this.engine.time() : this.s.time
  }

  private syncTracks() {
    const e = this.engine
    if (!e) return
    this.set({ audio: e.audioTracks(), audioId: e.currentAudio(), text: e.textTracks(), textId: this.textId })
  }

  private addCue(c: TextCue) {
    if (this.textId === null) return
    if (this.cues.some((x) => Math.abs(x.start - c.start) < 0.01 && x.text === c.text)) return
    this.cues.push(c)
    this.cues.sort((a, b) => a.start - b.start)
    if (this.cues.length > 4000) this.cues.splice(0, 1000)
  }

  /** External subtitles (an .srt from the chat): replaces embedded cues. */
  setCues(cues: TextCue[] | null) {
    this.cues = cues ? cues.slice().sort((a, b) => a.start - b.start) : []
    this.textId = cues ? -2 : null
    this.set({ textId: this.textId })
  }

  /** Subtitle timing: shift (+ = lines later) and speed (frame-rate drift). See subtitles/timing.ts. */
  private timing: Timing = NO_TIMING
  private anchors: Anchor[] = []
  setSubTiming(tm: Timing, keepAnchors = false) {
    this.timing = { offset: Math.round(tm.offset * 1000) / 1000, rate: tm.rate }
    if (!keepAnchors) this.anchors = []
    this.set({ subOffset: this.timing.offset, subRate: this.timing.rate, cue: this.cueAt(this.position()) })
  }
  setSubOffset(s: number) {
    this.setSubTiming({ offset: s, rate: this.timing.rate }, true)
  }
  subTiming(): Timing {
    return this.timing
  }
  /** Lines around the current moment, for "sync to the line you hear" (times = subtitle file times). */
  nearbyCues(before = 2, after = 6): { index: number; start: number; text: string }[] {
    if (!this.cues.length) return []
    const s = toSub(this.position(), this.timing)
    let i = 0
    while (i < this.cues.length && this.cues[i].start <= s) i++
    const out: { index: number; start: number; text: string }[] = []
    for (let k = Math.max(0, i - before); k < Math.min(this.cues.length, i + after); k++) out.push({ index: k, start: this.cues[k].start, text: this.cues[k].text })
    return out
  }
  /** The viewer hears line `index` now: re-time the subtitles (1 point = shift, 2 points far apart = shift + speed). */
  syncToCue(index: number): { points: number; timing: Timing } | null {
    const c = this.cues[index]
    if (!c) return null
    this.anchors = this.anchors.filter((a) => Math.abs(a.s - c.start) > 1)
    this.anchors.push({ t: this.position(), s: c.start })
    if (this.anchors.length > 3) this.anchors.shift()
    this.setSubTiming(fromAnchors(this.anchors, this.timing), true)
    return { points: this.anchors.length, timing: this.timing }
  }

  private cueAt(time: number): string {
    if (this.textId === null || !this.cues.length) return ''
    const t = toSub(time, this.timing)
    let lo = 0
    let hi = this.cues.length - 1
    let hit = -1
    while (lo <= hi) {
      const m = (lo + hi) >> 1
      if (this.cues[m].start <= t) {
        hit = m
        lo = m + 1
      } else hi = m - 1
    }
    const out: string[] = []
    for (let i = hit; i >= 0 && i > hit - 4; i--) if (this.cues[i].start <= t && t < this.cues[i].end) out.unshift(this.cues[i].text)
    return out.join('\n')
  }

  // ---- viewer actions ----
  play() {
    this.intent = 'play'
    if (this.s.status === 'ended') this.seek(0)
    this.engine?.play()
  }
  pause() {
    this.intent = 'pause'
    this.engine?.pause()
    this.save()
  }
  toggle() {
    if (this.intent === 'play' && this.s.status !== 'ended') this.pause()
    else this.play()
  }
  seek(t: number) {
    const e = this.engine
    if (!e) return
    const d = e.duration() || this.s.duration
    const to = Math.max(0, d ? Math.min(t, d - 1) : t)
    e.seek(to)
    this.lastT = to
    this.lastMove = Date.now()
    this.set({ time: to, status: this.s.status === 'ended' ? 'buffering' : this.s.status })
  }
  seekBy(dt: number) {
    this.seek(this.position() + dt)
  }
  setAudio(id: number) {
    const e = this.engine
    if (!e || id === e.currentAudio()) return
    this.audioId = id
    const av = e as unknown as { setAudio?: (i: number) => void }
    if ((e.kind === 'avplay' || e.kind === 'hls') && av.setAudio) {
      av.setAudio(id)
      this.set({ audioId: id })
    } else this.start(this.position()) // MSE: reopen with the other audio track (a few seconds)
  }
  setText(id: number | null) {
    this.textId = id
    this.cues = []
    const e = this.engine
    const av = e as unknown as { setText?: (i: number | null) => void }
    if (e && e.kind === 'avplay' && av.setText) av.setText(id)
    else if (e && e.kind === 'mse') this.start(this.position()) // re-read with the text track selected
    this.set({ textId: id })
  }
  retry() {
    if (!this.item) return
    const at = this.position()
    this.source?.destroy()
    this.source = this.item.url ? null : new FileSource(this.item.file, this.item.size, this.d.fetcher, { ahead: 8, parallel: this.d.parallel(), cacheBytes: quirks.cacheBytes })
    this.engineIdx = 0
    this.reloads = []
    this.start(at)
  }

  destroy() {
    if (this.dead) return
    this.save()
    this.dead = true
    if (this.watch) clearInterval(this.watch)
    this.engine?.destroy()
    this.engine = null
    this.source?.destroy()
    this.listeners.clear()
  }

  private set(p: Partial<Snapshot>) {
    let changed = false
    for (const k in p) {
      const key = k as keyof Snapshot
      if (this.s[key] !== p[key]) {
        changed = true
        break
      }
    }
    if (!changed) return
    this.s = { ...this.s, ...p }
    this.listeners.forEach((l) => l())
  }
}

function blank(): Snapshot {
  return { status: 'loading', time: 0, duration: 0, ahead: 0, engine: null, note: '', error: '', net: null, progress: 0, audio: [], audioId: undefined, text: [], textId: null, cue: '', width: 0, height: 0, codecs: '', subOffset: 0, subRate: 1 }
}
