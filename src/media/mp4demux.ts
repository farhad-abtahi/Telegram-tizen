// MP4 / MOV / M4V demuxer on top of mp4box.js. mp4box parses the index (moov, wherever it is in the file) and
// hands out the frames; this class turns its push API into the pull API the MSE engine uses, reading the file
// through the Telegram FileSource at the positions mp4box asks for (works with moov at the end, too).
import { createFile, MP4BoxBuffer, type ISOFile, type Movie, type Sample as BoxSample, type Track } from 'mp4box'
import { aacObjectType, audioEntry, esds } from './codecs'
import { concat } from './bytes'
import type { ByteSource, DemuxInfo, Demuxer, Sample, TrackInfo } from './types'

const READ = 512 * 1024
// Index boxes larger than this are refused (a broken file would otherwise make us download it whole).
const MAX_HEADER_BYTES = 64 * 1024 * 1024

type Entry = { type: string; start: number; size: number; hdr_size?: number; channel_count?: number; samplerate?: number; boxes?: Entry[]; esds?: { esd?: Desc }; version?: number; width?: number; height?: number }
type Desc = { tag: number; data?: Uint8Array; descs?: Desc[]; oti?: number }

function findDesc(d: Desc | undefined, tag: number): Desc | undefined {
  if (!d) return undefined
  if (d.tag === tag) return d
  for (const c of d.descs ?? []) {
    const f = findDesc(c, tag)
    if (f) return f
  }
  return undefined
}

export class Mp4Demuxer implements Demuxer {
  private file: ISOFile
  private pos = 0
  private ended = false
  private info: Movie | null = null
  private queue: Sample[] = []
  private selected = new Set<number>()
  private tracks: TrackInfo[] = []
  private shifts = new Map<number, number>() // per track, in its timescale
  private started = false
  private dead = false
  private gen = 0
  private readonly source: ByteSource

  constructor(source: ByteSource) {
    this.source = source
    this.file = this.newFile()
  }

  private newFile() {
    const f = createFile() as ISOFile
    f.onError = () => undefined
    f.onSamples = (id: number, _u: unknown, samples: BoxSample[]) => {
      const shift = this.shifts.get(id) ?? 0
      for (const s of samples) {
        if (!s.data) continue
        this.queue.push({ track: id, dts: s.dts + shift, cts: Math.max(s.cts, s.dts) + shift, duration: s.duration, key: s.is_sync, data: s.data })
      }
      if (samples.length) f.releaseUsedSamples(id, samples[samples.length - 1].number + 1)
    }
    return f
  }

  async open(): Promise<DemuxInfo> {
    let read = 0
    let ready: Movie | null = null
    this.file.onReady = (m: Movie) => {
      ready = m
    }
    let pos = 0
    while (!ready) {
      if (pos >= this.source.size || read > MAX_HEADER_BYTES) throw new Error('mp4: no index (moov) found')
      const n = Math.min(READ - (pos % READ), this.source.size - pos)
      this.source.setHead(pos)
      const bytes = await this.source.read(pos, n)
      read += bytes.length
      const next = this.file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(copy(bytes), pos), pos + n >= this.source.size)
      pos = typeof next === 'number' && next > pos ? next : pos + n
    }
    this.info = ready as Movie
    const movie = this.info
    const duration = movie.duration / movie.timescale || 0
    // Edit lists: presentation time = cts/timescale - mediaTime + emptyDelay. Shift every track so none is negative.
    const offsets = new Map<number, number>()
    for (const t of movie.tracks) offsets.set(t.id, editOffset(t, movie.timescale))
    let worst = 0
    offsets.forEach((o) => (worst = Math.min(worst, o)))
    const shift = -worst
    for (const t of movie.tracks) this.shifts.set(t.id, Math.round(((offsets.get(t.id) ?? 0) + shift) * t.timescale))
    this.tracks = []
    for (const t of movie.tracks) {
      if (t.type !== 'video' && t.type !== 'audio') continue
      this.tracks.push(await this.describe(t))
    }
    return { duration, tracks: this.tracks, shift }
  }

  private async describe(t: Track): Promise<TrackInfo> {
    const trak = this.file.getTrackById(t.id) as unknown as { mdia: { minf: { stbl: { stsd: { entries: Entry[] } } } } }
    const e = trak.mdia.minf.stbl.stsd.entries[0]
    const base: TrackInfo = {
      id: t.id,
      type: t.type === 'video' ? 'video' : 'audio',
      codec: t.codec,
      codecName: niceCodec(t.codec),
      timescale: t.timescale,
      language: t.language && t.language !== 'und' ? t.language : undefined,
      name: t.name && !/Handler|^Core Media|^Mainconcept|^SoundHandle|^VideoHandle/i.test(t.name) ? t.name : undefined,
      width: t.video?.width ?? t.track_width,
      height: t.video?.height ?? t.track_height,
      channels: t.audio?.channel_count,
      sampleRate: t.audio?.sample_rate,
    }
    if (!e) return base
    const raw = (b: Entry) => this.source.read(b.start, b.size)
    try {
      if (base.type === 'video') {
        base.sampleEntry = await raw(e)
        // MOV files may call H.264 "avc1" but some encoders write "avc3"/"hev1"; the codec string follows the entry.
      } else if (e.type === 'mp4a' || e.type === 'enca') {
        const dsi = findDesc(e.esds?.esd ?? findWaveEsds(e), 5)
        const dcd = findDesc(e.esds?.esd ?? findWaveEsds(e), 4)
        const oti = dcd?.oti ?? 0x40
        const asc = dsi?.data ? new Uint8Array(dsi.data) : undefined
        base.sampleEntry = audioEntry('mp4a', e.channel_count ?? 2, e.samplerate ?? 48000, esds(oti, asc))
        if (oti === 0x40 && asc) base.codec = 'mp4a.40.' + aacObjectType(asc)
        else if (oti === 0x40) base.codec = 'mp4a.40.2'
        else if (oti === 0x6b || oti === 0x69) base.codec = 'mp4a.6B'
      } else {
        if (/^opus$/i.test(e.type)) base.codec = 'opus'
        // ac-3 / ec-3 / Opus / fLaC …: a clean version-0 audio header + the original codec-config child boxes.
        const kids: Uint8Array[] = []
        for (const c of e.boxes ?? []) if (c.type !== 'btrt' && c.type !== 'wave' && c.type !== 'chan') kids.push(await raw(c))
        base.sampleEntry = audioEntry(e.type, e.channel_count ?? 2, e.samplerate ?? 48000, ...kids)
      }
    } catch {
      base.sampleEntry = undefined
    }
    return base
  }

  select(trackIds: number[]) {
    this.selected = new Set(trackIds)
    for (const t of this.tracks) {
      try {
        this.file.unsetExtractionOptions(t.id)
      } catch {
        /* not set */
      }
    }
    for (const id of trackIds) {
      const t = this.tracks.find((x) => x.id === id)
      this.file.setExtractionOptions(id, null, { nbSamples: t?.type === 'video' ? 24 : 48 })
    }
  }

  async seek(time: number): Promise<number> {
    this.gen++
    this.queue = []
    this.ended = false
    if (!this.started) {
      this.file.start()
      this.started = true
    }
    const r = this.file.seek(Math.max(0, time), true)
    this.pos = Math.max(0, r.offset)
    return r.time
  }

  async read(): Promise<Sample[] | null> {
    const gen = this.gen
    if (!this.started) await this.seek(0)
    while (!this.queue.length) {
      if (this.dead) return null
      if (this.ended || this.pos >= this.source.size) {
        if (!this.ended) {
          this.ended = true
          this.file.flush()
          continue
        }
        return this.queue.length ? this.take() : null
      }
      const pos = this.pos
      const n = Math.min(READ - (pos % READ), this.source.size - pos)
      this.source.setHead(pos)
      const bytes = await this.source.read(pos, n)
      if (gen !== this.gen || this.dead) return gen !== this.gen ? [] : null
      const next = this.file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(copy(bytes), pos), pos + n >= this.source.size)
      this.pos = typeof next === 'number' && next > pos ? next : pos + n
    }
    return this.take()
  }

  private take() {
    const out = this.queue.filter((s) => this.selected.has(s.track))
    this.queue = []
    return out
  }

  position() {
    return this.pos
  }

  destroy() {
    this.dead = true
    this.queue = []
    try {
      this.file.stop()
    } catch {
      /* ignore */
    }
  }
}

function findWaveEsds(e: Entry): Desc | undefined {
  const wave = (e.boxes ?? []).find((b) => b.type === 'wave') as unknown as { boxes?: { type: string; esd?: Desc }[] } | undefined
  return wave?.boxes?.find((b) => b.type === 'esds')?.esd
}

function editOffset(t: Track, movieScale: number): number {
  const edits = t.edits ?? []
  let delay = 0
  for (const e of edits) {
    if (e.media_time === -1) delay += e.segment_duration / movieScale
    else return delay - e.media_time / t.timescale
  }
  return delay
}

function copy(b: Uint8Array): ArrayBuffer {
  // mp4box keeps the ArrayBuffer it is given: hand it its own (the source's cache must not be mutated)
  return concat([b]).buffer as ArrayBuffer
}

export function niceCodec(c: string): string {
  if (/^avc/.test(c)) return 'H.264'
  if (/^(hvc|hev)/.test(c)) return 'H.265'
  if (/^vp09/.test(c)) return 'VP9'
  if (/^av01/.test(c)) return 'AV1'
  if (/^mp4a\.40/.test(c)) return 'AAC'
  if (/^mp4a\.(6B|69)/i.test(c)) return 'MP3'
  if (/^ac-3/.test(c)) return 'AC-3'
  if (/^ec-3/.test(c)) return 'E-AC-3'
  if (/^opus/i.test(c)) return 'Opus'
  if (/^(mp4v|mp4a\.20)/.test(c)) return 'MPEG-4'
  return c
}
