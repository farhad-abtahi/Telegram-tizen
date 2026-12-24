// Streaming engine: Telegram file -> demuxer (MP4 or MKV) -> fragmented MP4 -> Media Source Extensions -> <video>.
// Starts after the first fragments, seeks anywhere by reading only that part of the file, and keeps a bounded buffer:
//  - read-ahead target in seconds (more while paused), memory freed behind the playhead;
//  - QuotaExceededError -> evict and shrink the target instead of failing;
//  - small gaps between buffered ranges (timestamp rounding) are jumped over;
//  - a stuck decoder / media error is reported as 'decode' so the controller can reload or switch engine.
import { quirks } from '../../legacy/platform'
import { log } from '../../lib/log'
import { fragment, initSegment } from '../../media/fmp4'
import { MkvDemuxer } from '../../media/mkvdemux'
import { Mp4Demuxer } from '../../media/mp4demux'
import type { ByteSource, DemuxInfo, Demuxer, Sample, TrackInfo } from '../../media/types'
import type { FileSource } from '../../tg/fileSource'
import { TgError, toTgError } from '../../tg/errors'
import type { Engine, EngineEvents, EngineInfo, LoadOptions, Track } from './types'

const AHEAD_PLAYING = quirks.aheadPlaying
const AHEAD_PAUSED = quirks.aheadPaused
const KEEP_BEHIND = 20
const TICK_MS = 400

type MS = MediaSource
type Buf = { sb: SourceBuffer; track: TrackInfo; seq: number; queue: Uint8Array[] }

export function sniff(head: Uint8Array): 'mp4' | 'mkv' | null {
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'mkv'
  const t = String.fromCharCode(head[4], head[5], head[6], head[7])
  if (/^(ftyp|moov|mdat|free|wide|skip|pnot)$/.test(t)) return 'mp4'
  return null
}

/** Telegram trouble that got through the source's retries -> reload (decode); file gone / logged out -> source;
 *  anything else (demuxer: not a valid file, codec not playable) -> this engine cannot play it. */
export function engineErrorKind(e: unknown): 'source' | 'decode' | 'unsupported' | 'other' {
  if (!(e instanceof TgError)) return 'unsupported'
  if (e.kind === 'gone' || e.kind === 'auth') return 'source'
  if (e.kind === 'cancelled') return 'other'
  return 'decode'
}

// not "=== 'function'": constructors are typeof 'object' in the WebKit of Tizen 2.3 / 2.4
export const mseSupported = () => typeof window !== 'undefined' && !!(window as unknown as { MediaSource?: unknown }).MediaSource

export function canPlay(t: TrackInfo): boolean {
  if (!t.sampleEntry || !t.codec) return false
  try {
    return MediaSource.isTypeSupported(`${t.type === 'video' ? 'video' : 'audio'}/mp4; codecs="${t.codec}"`)
  } catch {
    return false
  }
}

/** Where to land for a seek from -> to when only key frames are allowed: the last one at or before `to`; when skipping
 *  forward and that one is not ahead of us, the next one. null = none usable in the buffer (read the file there). */
export function snapToKey(keys: number[], from: number, to: number, usable: (k: number) => boolean): number | null {
  let before: number | null = null
  let after: number | null = null
  for (const k of keys) {
    if (!usable(k)) continue
    if (k <= to + 0.05) before = before === null ? k : Math.max(before, k)
    else after = after === null ? k : Math.min(after, k)
  }
  if (to > from) return before !== null && before > from + 0.05 ? before : after
  return before
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function audioLabel(t: TrackInfo): string {
  const lang = t.language && t.language !== 'und' ? langName(t.language) : ''
  const ch = t.channels ? (t.channels > 2 ? ` ${t.channels === 6 ? '5.1' : t.channels === 8 ? '7.1' : t.channels + 'ch'}` : '') : ''
  const parts = [t.name, lang].filter(Boolean)
  return `${parts.join(' · ') || 'Track ' + t.id} (${t.codecName}${ch})`
}

const LANGS: Record<string, string> = {
  per: 'Persian', fas: 'Persian', fa: 'Persian', eng: 'English', en: 'English', ara: 'Arabic', ar: 'Arabic', tur: 'Turkish', tr: 'Turkish',
  rus: 'Russian', ru: 'Russian', ger: 'German', deu: 'German', de: 'German', fre: 'French', fra: 'French', fr: 'French', spa: 'Spanish', es: 'Spanish',
  ita: 'Italian', it: 'Italian', jpn: 'Japanese', ja: 'Japanese', kor: 'Korean', ko: 'Korean', chi: 'Chinese', zho: 'Chinese', zh: 'Chinese', hin: 'Hindi', hi: 'Hindi',
}
export const langName = (l: string) => LANGS[l.toLowerCase()] ?? l

export class MseEngine implements Engine {
  readonly kind = 'mse' as const
  private ms: MS | null = null
  private url = ''
  private demux: Demuxer | null = null
  private info0: DemuxInfo | null = null
  private bufs: Buf[] = []
  private dead = false
  private gen = 0
  private opts: LoadOptions | null = null
  private eos = false
  private ahead0 = AHEAD_PLAYING
  private ticker: ReturnType<typeof setInterval> | null = null
  private audioId: number | undefined
  private videoTrack: TrackInfo | null = null
  private ready = false
  private seekTarget: number | null = null
  private offStatus: (() => void) | null = null
  private readonly onVideo: Record<string, () => void>

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly source: FileSource | (ByteSource & { onStatus?: undefined }),
    private readonly ev: EngineEvents,
  ) {
    this.onVideo = {
      playing: () => !this.dead && this.ready && this.ev.onPlaying(),
      pause: () => !this.dead && this.ready && this.ev.onPaused(),
      waiting: () => !this.dead && this.ready && this.ev.onWaiting(),
      seeking: () => !this.dead && this.ready && this.ev.onWaiting(),
      ended: () => !this.dead && this.ev.onEnded(),
      error: () => {
        if (this.dead) return
        const e = this.video.error
        this.ev.onError({ kind: 'decode', detail: `media error ${e ? e.code : '?'}${e && (e as unknown as { message?: string }).message ? ' ' + (e as unknown as { message: string }).message : ''}` })
      },
    }
    for (const k in this.onVideo) video.addEventListener(k, this.onVideo[k])
    const s = source as FileSource
    if (typeof s.onStatus === 'function') this.offStatus = s.onStatus((st) => this.ev.onSource?.(st))
  }

  load(opts: LoadOptions): void {
    this.opts = opts
    this.audioId = opts.audio
    const gen = ++this.gen
    void this.start(gen).catch((e) => {
      if (this.dead || gen !== this.gen) return
      const t = toTgError(e)
      log('mse', false, `start: ${t.message}`)
      this.ev.onError({ kind: engineErrorKind(e), detail: t.message })
    })
  }

  private async start(gen: number) {
    const opts = this.opts!
    if (!this.demux) {
      const head = await this.source.read(0, 16)
      const kind = sniff(head)
      if (!kind) throw new Error('not an MP4 or MKV file')
      this.demux = kind === 'mkv' ? new MkvDemuxer(this.source) : new Mp4Demuxer(this.source)
      this.demux.onText = (cue) => this.ev.onCue?.(cue)
      this.info0 = await this.demux.open()
      const i = this.info0
      log('mse', true, `${kind}: ${i.duration.toFixed(0)} s, ${i.tracks.map((t) => `${t.type} ${t.codecName}${t.codec ? ' ' + t.codec : ''}${t.type !== 'text' ? (canPlay(t) ? ' ✓' : ' ✗') : ''}`).join(', ')}`)
      this.ev.onTracks?.()
    }
    if (this.dead || gen !== this.gen) return
    const info = this.info0!
    const video = info.tracks.find((t) => t.type === 'video' && canPlay(t)) ?? null
    if (!video) {
      const v = info.tracks.find((t) => t.type === 'video')
      throw new Error(v ? `video codec ${v.codecName} (${v.codec || 'no config'}) cannot be streamed here` : 'no video track')
    }
    this.videoTrack = video
    const audio = this.pickAudio(info.tracks, opts)
    if (!audio && info.tracks.some((t) => t.type === 'audio') && !opts.allowSilent) {
      const names = info.tracks.filter((t) => t.type === 'audio').map((t) => t.codecName).join(', ')
      throw new Error(`audio (${names}) cannot be streamed here`)
    }
    this.audioId = audio?.id
    this.ev.onTracks?.()
    const text = opts.text != null ? info.tracks.find((t) => t.id === opts.text && t.type === 'text') : undefined
    this.demux!.select([video.id, ...(audio ? [audio.id] : []), ...(text ? [text.id] : [])])
    await this.openMediaSource([video, ...(audio ? [audio] : [])], info)
    if (this.dead || gen !== this.gen) return
    await this.demux!.seek(opts.startAt)
    this.keys = []
    this.ready = false
    this.seekTarget = opts.startAt
    // before Tizen 4 only key frames are safe seek targets: feed() lands on the key frame it reads first
    if (quirks.keyframeSeek) this.landing = { from: -1, to: opts.startAt + info.shift }
    else this.video.currentTime = opts.startAt + info.shift
    this.startTicker()
    void this.feed(gen)
  }

  private pickAudio(tracks: TrackInfo[], opts: LoadOptions): TrackInfo | undefined {
    const ok = tracks.filter((t) => t.type === 'audio' && canPlay(t))
    if (opts.audio !== undefined) {
      const want = ok.find((t) => t.id === opts.audio)
      if (want) return want
    }
    for (const l of opts.audioLangs) {
      const m = ok.find((t) => (t.language ?? '').toLowerCase() === l)
      if (m) return m
    }
    return ok.find((t) => t.isDefault) ?? ok[0]
  }

  private openMediaSource(tracks: TrackInfo[], info: DemuxInfo): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.url) {
        try {
          URL.revokeObjectURL(this.url)
        } catch {
          /* ignore */
        }
      }
      const ms = new MediaSource()
      this.ms = ms
      this.url = URL.createObjectURL(ms)
      const timer = setTimeout(() => reject(new Error('MediaSource did not open')), 10000)
      ms.addEventListener('sourceopen', () => {
        clearTimeout(timer)
        try {
          if (info.duration > 0) ms.duration = info.duration + info.shift
          this.bufs = tracks.map((t) => {
            const sb = ms.addSourceBuffer(`${t.type === 'video' ? 'video' : 'audio'}/mp4; codecs="${t.codec}"`)
            const b: Buf = { sb, track: t, seq: 1, queue: [initSegment(t)] }
            return b
          })
          resolve()
        } catch (e) {
          reject(e)
        }
      })
      this.video.src = this.url
    })
  }

  // Pull frames while the buffer is below target; push them as fragments.
  private async feed(gen: number) {
    const demux = this.demux!
    while (!this.dead && gen === this.gen) {
      if (this.eos) {
        await sleep(TICK_MS)
        continue
      }
      const ahead = this.ahead()
      const target = this.video.paused ? Math.max(this.ahead0, AHEAD_PAUSED) : this.ahead0
      if (this.ready && ahead > target) {
        await sleep(TICK_MS)
        continue
      }
      let samples: Sample[] | null
      try {
        samples = await demux.read()
      } catch (e) {
        if (this.dead || gen !== this.gen) return
        const t = toTgError(e)
        if (t.kind === 'cancelled') return
        this.ev.onError({ kind: engineErrorKind(e) === 'unsupported' ? 'decode' : engineErrorKind(e), detail: 'read: ' + t.message })
        return
      }
      if (this.dead || gen !== this.gen) return
      if (samples === null) {
        // end of the file and no key frame after the target: the last one there is
        if (this.landing && this.keys.length) this.land(this.keys[this.keys.length - 1])
        this.landing = null
        await this.drain(gen)
        if (this.dead || gen !== this.gen) return
        this.endOfStream()
        continue
      }
      if (!samples.length) continue
      for (const b of this.bufs) {
        const mine = samples.filter((s) => s.track === b.track.id)
        if (quirks.keyframeSeek && b.track.type === 'video') this.noteKeys(mine, b.track.timescale)
        if (mine.length) b.queue.push(fragment(b.track.id, b.seq++, mine, b.track.type === 'video'))
      }
      await this.drain(gen)
    }
  }

  // Append everything queued, one SourceBuffer operation at a time.
  private async drain(gen: number) {
    for (const b of this.bufs) {
      while (b.queue.length && !this.dead && gen === this.gen) {
        const seg = b.queue[0]
        try {
          await this.op(b.sb, () => b.sb.appendBuffer(seg as unknown as ArrayBuffer))
          b.queue.shift()
        } catch (e) {
          if (this.dead || gen !== this.gen) return
          const name = (e as { name?: string }).name
          if (name === 'QuotaExceededError' || name === 'QUOTA_EXCEEDED_ERR' || (e as { code?: number }).code === 22) {
            // Too much buffered for this TV: free what is behind, keep less ahead, try again shortly.
            this.ahead0 = Math.max(8, Math.floor(this.ahead() * 0.7))
            log('mse', false, `buffer full: keeping ${this.ahead0} s ahead`)
            await this.evict(3)
            await sleep(1000)
            continue
          }
          this.ev.onError({ kind: 'decode', detail: `append ${b.track.type}: ${(e as Error).message ?? name}` })
          return
        }
      }
    }
    void this.evict(KEEP_BEHIND)
  }

  private op(sb: SourceBuffer, run: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const go = () => {
        if (this.dead) return resolve()
        const done = () => {
          sb.removeEventListener('updateend', done)
          sb.removeEventListener('error', fail)
          resolve()
        }
        const fail = () => {
          sb.removeEventListener('updateend', done)
          sb.removeEventListener('error', fail)
          reject(new Error('SourceBuffer error'))
        }
        sb.addEventListener('updateend', done)
        sb.addEventListener('error', fail)
        try {
          run()
        } catch (e) {
          sb.removeEventListener('updateend', done)
          sb.removeEventListener('error', fail)
          reject(e)
        }
      }
      if (sb.updating) {
        const once = () => {
          sb.removeEventListener('updateend', once)
          go()
        }
        sb.addEventListener('updateend', once)
      } else go()
    })
  }

  private async evict(keepBehind: number) {
    const now = this.video.currentTime
    for (const b of this.bufs) {
      try {
        const r = b.sb.buffered
        if (!r.length) continue
        const start = r.start(0)
        if (now - start > keepBehind + 10) await this.op(b.sb, () => b.sb.remove(0, now - keepBehind))
      } catch {
        /* removed while busy: next time */
      }
    }
  }

  private endOfStream() {
    if (this.eos || !this.ms || this.ms.readyState !== 'open') return
    this.eos = true
    try {
      if (this.bufs.every((b) => !b.sb.updating)) this.ms.endOfStream()
    } catch {
      /* already ended */
    }
  }

  private startTicker() {
    if (this.ticker) return
    this.ticker = setInterval(() => this.tick(), TICK_MS)
  }

  // Readiness, gap jumping.
  private tick() {
    if (this.dead || !this.info0) return
    const v = this.video
    const t = v.currentTime
    const ahead = this.ahead()
    if (!this.ready && !this.landing && (ahead > 1.5 || this.eos)) {
      this.ready = true
      this.seekTarget = null
      this.ev.onReady(this.duration())
      // the element's own 'playing' event may have fired while we were not ready (after a seek): say it now
      if (!v.paused && v.readyState >= 3) this.ev.onPlaying()
      else if (this.opts?.autoplay !== false && !this.userPaused) this.play()
      else this.ev.onPaused()
    }
    if (ahead < 0.1 && !v.paused) {
      // In a hole? Jump to the next buffered range if it is close.
      const next = this.nextRangeStart(t)
      if (next !== null && next - t < 2) {
        log('mse', true, `gap ${(next - t).toFixed(2)} s at ${t.toFixed(1)}: jumping`)
        v.currentTime = next + 0.05
      }
    }
  }

  private nextRangeStart(t: number): number | null {
    // every buffer must have data again: the latest of their next range starts
    let best: number | null = null
    for (const b of this.bufs) {
      let mine: number | null = null
      try {
        const r = b.sb.buffered
        for (let i = 0; i < r.length && mine === null; i++) if (r.start(i) > t) mine = r.start(i)
      } catch {
        return null
      }
      if (mine === null) return null
      best = best === null ? mine : Math.max(best, mine)
    }
    return best
  }

  private userPaused = false

  play(): void {
    this.userPaused = false
    const p = this.video.play() as unknown as Promise<void> | undefined
    if (p && typeof p.catch === 'function') p.catch(() => undefined)
  }

  pause(): void {
    this.userPaused = true
    this.video.pause()
  }

  paused() {
    return this.video.paused
  }

  seek(seconds: number): void {
    if (!this.info0 || !this.demux) return
    const shift = this.info0.shift
    const s = Math.max(0, Math.min(seconds, Math.max(0, this.duration() - 1)))
    const at = s + shift
    if (this.isBuffered(at)) {
      const key = quirks.keyframeSeek ? snapToKey(this.keys, this.video.currentTime, at, (k) => this.isBuffered(k)) : null
      const to = quirks.keyframeSeek ? (key === null ? null : key + 0.01) : at
      if (to !== null) {
        this.landing = null
        this.video.currentTime = to
        return
      }
    }
    const from = this.video.currentTime
    // Outside what is buffered: restart reading at the new place, drop the old buffer.
    const gen = ++this.gen
    this.eos = false
    this.ready = false
    this.seekTarget = s
    this.ev.onWaiting()
    void (async () => {
      try {
        for (const b of this.bufs) {
          b.queue = []
          if (this.ms && this.ms.readyState === 'open') {
            if (b.sb.updating) await this.op(b.sb, () => undefined).catch(() => undefined)
            try {
              b.sb.abort()
            } catch {
              /* ignore */
            }
            await this.op(b.sb, () => b.sb.remove(0, isFinite(this.ms!.duration) ? this.ms!.duration : Infinity)).catch(() => undefined)
          }
        }
        if (this.ms && this.ms.readyState === 'ended') {
          // reopen for appending: setting duration keeps it 'open' again in Chromium
          try {
            this.ms.duration = this.info0!.duration + shift
          } catch {
            /* ignore */
          }
        }
        if (gen !== this.gen || this.dead) return
        await this.demux!.seek(s)
        if (gen !== this.gen || this.dead) return
        this.keys = []
        if (quirks.keyframeSeek) this.landing = { from, to: at }
        else this.video.currentTime = at
        void this.feed(gen)
      } catch (e) {
        if (!this.dead && gen === this.gen) this.ev.onError({ kind: 'decode', detail: 'seek: ' + (e as Error).message })
      }
    })()
  }

  /** Tizen 2.3–3.0: key frame times (element time) read so far, for seeks inside the buffer. */
  private keys: number[] = []
  /** a seek waiting for its key frame (element times) */
  private landing: { from: number; to: number } | null = null

  private noteKeys(samples: Sample[], timescale: number) {
    for (const s of samples) {
      if (!s.key) continue
      const t = s.cts / timescale
      this.keys.push(t)
      const l = this.landing
      // the reader restarts at the key frame before the target. Skipping forward inside one long group of pictures
      // that key frame is behind us (the viewer would never get past it): take the next one
      if (l && (l.to <= l.from || t > l.from + 0.05 || t >= l.to)) this.land(t)
    }
    if (this.keys.length > 2000) this.keys.splice(0, 1000)
  }

  private land(t: number) {
    this.landing = null
    this.seekTarget = Math.max(0, t - (this.info0?.shift ?? 0))
    this.video.currentTime = t + 0.01 // inside the frame, whatever the rounding of the buffered range
  }

  private isBuffered(at: number): boolean {
    if (!this.bufs.length) return false
    return this.bufs.every((b) => {
      try {
        const r = b.sb.buffered
        for (let i = 0; i < r.length; i++) if (r.start(i) <= at && at < r.end(i) - 0.5) return true
      } catch {
        /* removed */
      }
      return false
    })
  }

  time(): number {
    if (this.seekTarget !== null) return this.seekTarget
    return Math.max(0, this.video.currentTime - (this.info0?.shift ?? 0))
  }

  duration(): number {
    return this.info0?.duration ?? 0
  }

  ahead(): number {
    const t = this.video.currentTime
    let min = Infinity
    for (const b of this.bufs) {
      let a = 0
      try {
        const r = b.sb.buffered
        for (let i = 0; i < r.length; i++) if (r.start(i) <= t + 0.3 && t < r.end(i)) a = r.end(i) - t
      } catch {
        a = 0
      }
      min = Math.min(min, a)
    }
    return min === Infinity ? 0 : min
  }

  audioTracks(): Track[] {
    return (this.info0?.tracks ?? []).filter((t) => t.type === 'audio').map((t) => ({ id: t.id, label: audioLabel(t), supported: canPlay(t) }))
  }

  currentAudio() {
    return this.audioId
  }

  textTracks(): Track[] {
    return (this.info0?.tracks ?? [])
      .filter((t) => t.type === 'text')
      .map((t) => ({ id: t.id, label: [t.name, t.language && langName(t.language)].filter(Boolean).join(' · ') || `Subtitle ${t.id}`, supported: !!t.textFormat }))
  }

  info(): EngineInfo {
    const v = this.videoTrack
    const a = this.info0?.tracks.find((t) => t.id === this.audioId)
    return {
      width: this.video.videoWidth || v?.width,
      height: this.video.videoHeight || v?.height,
      video: v ? v.codecName : undefined,
      audio: a ? a.codecName + (a.channels && a.channels > 2 ? ` ${a.channels}ch` : '') : undefined,
    }
  }

  destroy(): void {
    if (this.dead) return
    this.dead = true
    this.gen++
    if (this.ticker) clearInterval(this.ticker)
    this.offStatus?.()
    for (const k in this.onVideo) this.video.removeEventListener(k, this.onVideo[k])
    try {
      this.demux?.destroy()
    } catch {
      /* ignore */
    }
    try {
      this.video.pause()
      this.video.removeAttribute('src')
      this.video.load()
    } catch {
      /* ignore */
    }
    if (this.url) {
      try {
        URL.revokeObjectURL(this.url)
      } catch {
        /* ignore */
      }
    }
    this.ms = null
    this.bufs = []
  }
}
