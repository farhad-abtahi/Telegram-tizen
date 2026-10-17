// .m3u8 links: hls.js over MSE (the engine that played DownloadRooz / 30nama on the owner's TV: 1080p, sound, ABR).
// hls.js is loaded on first use from ./vendor/hls.min.js (hlsLoader.ts).
import type HlsType from 'hls.js'
import { log } from '../../lib/log'
import { loadHls } from './hlsLoader'
import type { Engine, EngineEvents, EngineInfo, LoadOptions, Track } from './types'

export class HlsEngine implements Engine {
  readonly kind = 'hls' as const
  private hls: HlsType | null = null
  private dead = false
  private mediaRecoveries = 0
  private ready = false
  private readonly on: Record<string, () => void>

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly url: string,
    private readonly ev: EngineEvents,
  ) {
    this.on = {
      playing: () => !this.dead && this.ev.onPlaying(),
      pause: () => !this.dead && this.ready && this.ev.onPaused(),
      waiting: () => !this.dead && this.ev.onWaiting(),
      ended: () => !this.dead && this.ev.onEnded(),
    }
    for (const k in this.on) video.addEventListener(k, this.on[k])
  }

  load(opts: LoadOptions): void {
    loadHls().then(
      (Hls) => !this.dead && this.start(Hls, opts),
      (e: Error) => !this.dead && this.ev.onError({ kind: 'unsupported', detail: 'hls.js: ' + e.message }),
    )
  }

  private start(Hls: typeof HlsType, opts: LoadOptions) {
    const hls = new Hls({
      maxBufferLength: 30,
      backBufferLength: 30,
      maxMaxBufferLength: 60,
      capLevelToPlayerSize: false,
      abrEwmaDefaultEstimate: 5_000_000,
      startPosition: opts.startAt > 0 ? opts.startAt : -1,
      manifestLoadingMaxRetry: 3,
      levelLoadingMaxRetry: 4,
      fragLoadingMaxRetry: 6,
    })
    this.hls = hls
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (this.dead) return
      // Auto never above 1080p wide (4K append errors were seen on this TV); hls.js still adapts below it
      const cap = hls.levels.reduce((best, l, i) => ((l.width || 0) <= 1920 && (l.height || 0) <= 1088 ? i : best), -1)
      if (cap >= 0) hls.autoLevelCapping = cap
      this.ev.onTracks?.()
    })
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
      if (this.dead) return
      const want = hls.audioTracks.findIndex((t) => opts.audioLangs.some((l) => (t.lang || '').toLowerCase().indexOf(l) === 0))
      if (opts.audio !== undefined && hls.audioTracks[opts.audio]) hls.audioTrack = opts.audio
      else if (want >= 0) hls.audioTrack = want
      this.ev.onTracks?.()
    })
    hls.on(Hls.Events.ERROR, (_e, d) => {
      if (this.dead || !d.fatal) return
      log('hls', false, `${d.type} ${d.details}`)
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && this.mediaRecoveries < 2) {
        this.mediaRecoveries++
        hls.recoverMediaError()
        return
      }
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR && /manifest/i.test(String(d.details)) && !this.ready) {
        this.ev.onError({ kind: 'source', detail: 'the stream address does not answer (link expired?)' })
        return
      }
      this.ev.onError({ kind: 'decode', detail: `${d.type}: ${d.details}` })
    })
    const v = this.video
    const ready = () => {
      v.removeEventListener('loadedmetadata', ready)
      if (this.dead) return
      this.ready = true
      this.ev.onReady(this.duration())
      if (opts.autoplay) this.play()
      else this.ev.onPaused()
    }
    v.addEventListener('loadedmetadata', ready)
    hls.loadSource(this.url)
    hls.attachMedia(v)
  }

  play() {
    const p = this.video.play() as unknown as Promise<void> | undefined
    if (p && typeof p.catch === 'function') p.catch(() => undefined)
  }
  pause() {
    this.video.pause()
  }
  paused() {
    return this.video.paused
  }
  seek(s: number) {
    this.video.currentTime = Math.max(0, s)
  }
  time() {
    return this.video.currentTime || 0
  }
  duration() {
    const d = this.video.duration
    return isFinite(d) ? d : 0
  }
  ahead() {
    const v = this.video
    const t = v.currentTime
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= t + 0.3 && t < v.buffered.end(i)) return v.buffered.end(i) - t
    return 0
  }
  audioTracks(): Track[] {
    return (this.hls?.audioTracks ?? []).map((t, i) => ({ id: i, label: [t.name, t.lang].filter(Boolean).join(' · ') || `Track ${i + 1}`, supported: true }))
  }
  currentAudio() {
    return this.hls ? this.hls.audioTrack : undefined
  }
  setAudio(id: number) {
    if (this.hls) this.hls.audioTrack = id
  }
  textTracks(): Track[] {
    return []
  }
  info(): EngineInfo {
    const l = this.hls && this.hls.currentLevel >= 0 ? this.hls.levels[this.hls.currentLevel] : undefined
    return { width: this.video.videoWidth || l?.width, height: this.video.videoHeight || l?.height, video: l?.videoCodec, audio: l?.audioCodec }
  }
  destroy() {
    if (this.dead) return
    this.dead = true
    for (const k in this.on) this.video.removeEventListener(k, this.on[k])
    try {
      this.hls?.destroy()
    } catch {
      /* ignore */
    }
    this.hls = null
    try {
      this.video.removeAttribute('src')
      this.video.load()
    } catch {
      /* ignore */
    }
  }
}
