// Fallback engine for files the browser cannot stream (AVI, WMV, TS, MKV/MP4 with DTS…, codecs MSE refuses):
// download the whole file to the TV's storage, then play it with Samsung AVPlay (hardware decoders, local file).
// Slower to start (the download comes first, with progress on screen) but plays almost anything the TV can decode.
// The last download stays on the TV, so watching it again (or resuming) starts at once.
// [TV?] Never run on a real TV: the filesystem calls, AVPlay on a file:// URI and its track info are documented
// Samsung behaviour, checked only against the mock in this repo.
import { log } from '../../lib/log'
import { cleanDownloads, createWriter, downloadName, errText, existing, freeBytes, type Writer } from '../../lib/tizenfs'
import { CHUNK, type FileSource } from '../../tg/fileSource'
import { TgError, toTgError } from '../../tg/errors'
import type { Engine, EngineEvents, EngineInfo, LoadOptions, Track } from './types'

type AvTrack = { index: number; type: string; extra_info: string }
export type AvPlay = {
  open(url: string): void
  close(): void
  stop(): void
  play(): void
  pause(): void
  prepareAsync(ok: () => void, err: (e: unknown) => void): void
  seekTo(ms: number, ok?: () => void, err?: (e: unknown) => void): void
  getDuration(): number
  getCurrentTime(): number
  getState(): string
  setListener(l: Record<string, (...a: never[]) => void>): void
  setDisplayRect(x: number, y: number, w: number, h: number): void
  setDisplayMethod(m: string): void
  getTotalTrackInfo(): AvTrack[]
  setSelectTrack(type: string, index: number): void
  setSilentSubtitle?(on: boolean): void
}

export const avplayApi = (): AvPlay | null => {
  const a = (window as unknown as { webapis?: { avplay?: AvPlay } }).webapis?.avplay
  return a && typeof a.open === 'function' ? a : null
}

const BODY_CLASS = 'av-active'
const MARGIN = 300 * 1024 * 1024

/** url: a video link: AVPlay streams it itself (no download). */
export type FileMeta = { key: string; name: string; size: number; url?: string }

export class AvplayEngine implements Engine {
  readonly kind = 'avplay' as const
  private av: AvPlay
  private dead = false
  private writer: Writer | null = null
  private got = 0
  private dur = 0
  private cur = 0
  private ready = false
  private isPaused = false
  private tracks: AvTrack[] = []
  private audioIdx: number | undefined
  private textIdx: number | null = null
  private opts: LoadOptions | null = null
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    private readonly source: FileSource | null,
    private readonly meta: FileMeta,
    private readonly ev: EngineEvents,
  ) {
    const av = avplayApi()
    if (!av) throw new Error('AVPlay is not available')
    this.av = av
  }

  load(opts: LoadOptions): void {
    this.opts = opts
    void this.run(opts).catch((e) => {
      if (this.dead) return
      const t = toTgError(e)
      log('avplay', false, t.message)
      this.ev.onError({ kind: /space/.test(t.message) ? 'storage' : t.kind === 'gone' || t.kind === 'auth' ? 'source' : e instanceof TgError ? 'decode' : 'other', detail: t.message })
    })
  }

  private async run(opts: LoadOptions) {
    if (this.meta.url) {
      log('avplay', true, 'streaming the link directly')
      this.open(this.meta.url, opts)
      return
    }
    const ext = (/\.([0-9a-z]{2,4})$/i.exec(this.meta.name)?.[1] ?? 'bin').toLowerCase()
    const name = downloadName(this.meta.key, ext)
    let uri = await existing(name, this.meta.size)
    if (uri) log('avplay', true, 'using the earlier download')
    else uri = await this.download(name)
    if (this.dead) return
    this.open(uri, opts)
  }

  private async download(name: string): Promise<string> {
    const free = await freeBytes()
    if (free < this.meta.size + MARGIN) throw new Error(`not enough space on the TV: needs ${mb(this.meta.size + MARGIN)}, free ${mb(free)}`)
    await cleanDownloads()
    this.writer = await createWriter(name)
    this.source!.setAhead(16)
    log('avplay', true, `downloading ${mb(this.meta.size)} for the TV player`)
    for (let off = 0; off < this.meta.size && !this.dead; off += CHUNK) {
      this.source!.setHead(off)
      const b = await this.source!.read(off, CHUNK)
      if (this.dead) break
      await this.writer.write(b)
      this.got = off + b.length
      this.ev.onSource?.(this.source!.status())
    }
    if (this.dead) throw new Error('cancelled')
    const uri = await this.writer.close()
    this.writer = null
    return uri
  }

  private open(uri: string, opts: LoadOptions) {
    const av = this.av
    document.body.classList.add(BODY_CLASS)
    document.documentElement.classList.add(BODY_CLASS)
    const obj = document.getElementById('avplayer')
    if (obj) obj.style.display = 'block'
    try {
      av.close()
    } catch {
      /* nothing open */
    }
    av.open(uri)
    try {
      av.setDisplayRect(0, 0, 1920, 1080)
      av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX')
    } catch (e) {
      log('avplay', false, 'display ' + errText(e))
    }
    av.setListener({
      onbufferingstart: () => !this.dead && this.ev.onWaiting(),
      onbufferingcomplete: () => !this.dead && this.ready && !this.isPaused && this.ev.onPlaying(),
      oncurrentplaytime: ((ms: number) => {
        this.cur = ms / 1000
      }) as never,
      onstreamcompleted: () => !this.dead && this.ev.onEnded(),
      onerror: ((type: unknown) => !this.dead && this.ev.onError({ kind: 'decode', detail: 'avplay ' + String(type) })) as never,
      onsubtitlechange: ((duration: number, text: string) => {
        if (this.dead || this.textIdx === null) return
        const now = this.time()
        this.ev.onCue?.({ track: -1, start: now, end: now + Math.max(0.5, Number(duration) / 1000), text: String(text ?? '') })
      }) as never,
      onevent: () => undefined,
      ondrmevent: () => undefined,
    })
    av.prepareAsync(
      () => {
        if (this.dead) return
        try {
          this.dur = av.getDuration() / 1000
        } catch {
          this.dur = 0
        }
        try {
          this.tracks = av.getTotalTrackInfo()
        } catch {
          this.tracks = []
        }
        this.pickAudio(opts)
        this.ready = true
        this.ev.onTracks?.()
        this.ev.onReady(this.dur)
        const start = () => {
          if (this.dead) return
          if (opts.autoplay) {
            try {
              av.play()
            } catch (e) {
              this.ev.onError({ kind: 'decode', detail: 'avplay play: ' + errText(e) })
              return
            }
            this.isPaused = false
            this.ev.onPlaying()
          } else {
            this.isPaused = true
            this.ev.onPaused()
          }
        }
        if (opts.startAt > 1) {
          try {
            av.seekTo(Math.floor(opts.startAt * 1000), start, start)
          } catch (e) {
            // older firmware refuses to seek before the first play(): start from the beginning instead of hanging
            log('avplay', false, 'start position ' + errText(e))
            start()
          }
        } else start()
        this.timer = setInterval(() => {
          try {
            this.cur = this.av.getCurrentTime() / 1000
          } catch {
            /* ignore */
          }
        }, 500)
      },
      (e) => !this.dead && this.ev.onError({ kind: 'unsupported', detail: 'avplay prepare: ' + errText(e) }),
    )
  }

  private pickAudio(opts: LoadOptions) {
    const audio = this.tracks.filter((t) => t.type === 'AUDIO')
    if (!audio.length) return
    let pick = opts.audio !== undefined ? audio.find((t) => t.index === opts.audio) : undefined
    if (!pick)
      for (const l of opts.audioLangs) {
        pick = audio.find((t) => trackLang(t).toLowerCase() === l)
        if (pick) break
      }
    if (pick) {
      try {
        this.av.setSelectTrack('AUDIO', pick.index)
        this.audioIdx = pick.index
      } catch (e) {
        log('avplay', false, 'audio track ' + errText(e))
      }
    } else this.audioIdx = audio[0].index
  }

  /** Switches audio in place (AVPlay can do this while playing). */
  setAudio(index: number) {
    try {
      this.av.setSelectTrack('AUDIO', index)
      this.audioIdx = index
    } catch (e) {
      log('avplay', false, 'audio track ' + errText(e))
    }
  }

  setText(index: number | null) {
    this.textIdx = index
    try {
      if (index === null) this.av.setSilentSubtitle?.(true)
      else {
        this.av.setSilentSubtitle?.(false)
        this.av.setSelectTrack('TEXT', index)
      }
    } catch (e) {
      log('avplay', false, 'subtitle track ' + errText(e))
    }
  }

  play(): void {
    if (!this.ready) return
    try {
      this.av.play()
      this.isPaused = false
      this.ev.onPlaying()
    } catch (e) {
      log('avplay', false, 'play ' + errText(e))
    }
  }

  pause(): void {
    if (!this.ready) return
    try {
      this.av.pause()
      this.isPaused = true
      this.ev.onPaused()
    } catch (e) {
      log('avplay', false, 'pause ' + errText(e))
    }
  }

  paused() {
    return this.isPaused
  }

  seek(seconds: number): void {
    if (!this.ready) return
    const to = Math.max(0, Math.min(seconds, this.dur ? this.dur - 1 : seconds))
    this.cur = to
    this.ev.onWaiting()
    try {
      this.av.seekTo(
        Math.floor(to * 1000),
        () => !this.dead && (this.isPaused ? this.ev.onPaused() : this.ev.onPlaying()),
        (e) => log('avplay', false, 'seek ' + errText(e)),
      )
    } catch (e) {
      log('avplay', false, 'seek ' + errText(e))
    }
  }

  time() {
    return this.cur
  }

  duration() {
    return this.dur
  }

  ahead() {
    return this.ready ? 30 : 0
  }

  audioTracks(): Track[] {
    return this.tracks.filter((t) => t.type === 'AUDIO').map((t) => ({ id: t.index, label: trackLabel(t), supported: true }))
  }

  currentAudio() {
    return this.audioIdx
  }

  textTracks(): Track[] {
    return this.tracks.filter((t) => t.type === 'TEXT').map((t) => ({ id: t.index, label: trackLabel(t), supported: true }))
  }

  info(): EngineInfo {
    return { downloaded: this.got, total: this.meta.size }
  }

  /** download progress 0..1 (1 when playing) */
  progress() {
    return this.ready ? 1 : this.meta.size ? this.got / this.meta.size : 0
  }

  destroy(): void {
    if (this.dead) return
    this.dead = true
    if (this.timer) clearInterval(this.timer)
    if (this.writer) void this.writer.abort()
    try {
      this.av.stop()
    } catch {
      /* ignore */
    }
    try {
      this.av.close()
    } catch {
      /* ignore */
    }
    document.body.classList.remove(BODY_CLASS)
    document.documentElement.classList.remove(BODY_CLASS)
    const obj = document.getElementById('avplayer')
    if (obj) obj.style.display = 'none'
    void this.opts
  }
}

function extra(t: AvTrack): Record<string, unknown> {
  try {
    return JSON.parse(t.extra_info) as Record<string, unknown>
  } catch {
    return {}
  }
}
function trackLang(t: AvTrack): string {
  const x = extra(t)
  return String(x.language ?? x.track_lang ?? '')
}
function trackLabel(t: AvTrack): string {
  const x = extra(t)
  const lang = trackLang(t)
  const codec = String(x.fourCC ?? x.codec ?? '')
  const ch = x.channels ? ` ${x.channels}ch` : ''
  return `${lang || 'Track ' + (t.index + 1)}${codec ? ` (${codec}${ch})` : ''}`
}
const mb = (b: number) => (b === Infinity ? '?' : `${Math.round(b / 1048576)} MB`)
