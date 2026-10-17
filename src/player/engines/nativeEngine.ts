// Small files the <video>/<audio> element plays by itself (MP3, M4A, OGG, WebM, small MP4s): download the whole file
// into memory and play it from a blob: URL. Simple and very robust for music and short clips.
import { log } from '../../lib/log'
import { CHUNK, type FileSource } from '../../tg/fileSource'
import { TgError, toTgError } from '../../tg/errors'
import type { Engine, EngineEvents, EngineInfo, LoadOptions, Track } from './types'

export const NATIVE_MAX_BYTES = 120 * 1024 * 1024

export function nativeCanPlay(mime: string): boolean {
  if (!mime) return false
  try {
    const el = document.createElement(mime.indexOf('audio/') === 0 ? 'audio' : 'video')
    return el.canPlayType(mime) !== ''
  } catch {
    return false
  }
}

export class NativeEngine implements Engine {
  readonly kind = 'native' as const
  private dead = false
  private blobUrl = ''
  private got = 0
  private ready = false
  private readonly on: Record<string, () => void>

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly source: FileSource | null,
    private readonly mime: string,
    private readonly ev: EngineEvents,
    /** a video link: the element plays it straight from the server */
    private readonly url?: string,
  ) {
    this.on = {
      playing: () => !this.dead && this.ev.onPlaying(),
      pause: () => !this.dead && this.ready && this.ev.onPaused(),
      waiting: () => !this.dead && this.ev.onWaiting(),
      ended: () => !this.dead && this.ev.onEnded(),
      error: () => !this.dead && this.ev.onError({ kind: this.ready ? 'decode' : 'unsupported', detail: `media error ${this.video.error?.code ?? '?'}` }),
    }
    for (const k in this.on) video.addEventListener(k, this.on[k])
  }

  load(opts: LoadOptions): void {
    void this.run(opts).catch((e) => {
      if (this.dead) return
      const t = toTgError(e)
      this.ev.onError({ kind: t.kind === 'gone' || t.kind === 'auth' ? 'source' : e instanceof TgError ? 'decode' : 'other', detail: t.message })
    })
  }

  private async run(opts: LoadOptions) {
    let src = this.url ?? ''
    const s = this.source
    if (!src && s) {
      const parts: Uint8Array[] = []
      s.setAhead(12)
      for (let off = 0; off < s.size && !this.dead; off += CHUNK) {
        s.setHead(off)
        const b = await s.read(off, CHUNK)
        parts.push(b.slice())
        this.got = off + b.length
        this.ev.onSource?.(s.status())
      }
      if (this.dead) return
      this.blobUrl = src = URL.createObjectURL(new Blob(parts as BlobPart[], { type: this.mime || 'video/mp4' }))
      log('native', true, `${Math.round(this.got / 1024)} KB in memory`)
    }
    const v = this.video
    const started = () => {
      v.removeEventListener('loadedmetadata', started)
      if (this.dead) return
      if (opts.startAt > 0) v.currentTime = opts.startAt
      this.ready = true
      this.ev.onReady(this.duration())
      if (opts.autoplay) this.play()
      else this.ev.onPaused()
    }
    v.addEventListener('loadedmetadata', started)
    v.src = src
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
    if (this.ready) this.video.currentTime = Math.max(0, Math.min(s, this.duration() - 0.5))
  }
  time() {
    return this.video.currentTime || 0
  }
  duration() {
    const d = this.video.duration
    return isFinite(d) ? d : 0
  }
  ahead() {
    return this.ready ? 30 : 0
  }
  audioTracks(): Track[] {
    return []
  }
  currentAudio() {
    return undefined
  }
  textTracks(): Track[] {
    return []
  }
  info(): EngineInfo {
    return { width: this.video.videoWidth, height: this.video.videoHeight, downloaded: this.got, total: this.source ? this.source.size : 0 }
  }
  progress() {
    return this.ready ? 1 : this.source && this.source.size ? this.got / this.source.size : 0
  }
  destroy() {
    if (this.dead) return
    this.dead = true
    for (const k in this.on) this.video.removeEventListener(k, this.on[k])
    try {
      this.video.pause()
      this.video.removeAttribute('src')
      this.video.load()
    } catch {
      /* ignore */
    }
    if (this.blobUrl) URL.revokeObjectURL(this.blobUrl)
  }
}
