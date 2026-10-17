// Matroska / WebM demuxer for streaming: reads only what it needs through the FileSource (headers, the index
// (Cues), then clusters in order), so a 4 GB MKV starts playing after a few hundred KB. Frames go to the fMP4
// muxer (MSE). Covers what Telegram movies use: H.264, H.265, VP9, AV1 video; AAC, AC-3, E-AC-3, Opus, MP3 audio;
// SRT / ASS text subtitles; header-stripping and zlib content compression; Xiph / EBML / fixed lacing.
// DTS, TrueHD, FLAC, Vorbis, PCM audio and image subtitles are listed but cannot be streamed (the engine then
// picks another audio track or falls back to the TV's own player).
import { inflate } from 'pako'
import { concat } from './bytes'
import { aacAsc, aacObjectType, ac3Info, audioEntry, avcCodec, codecLabel, dOps, eac3Info, esds, hevcCodec, opusPacketSamples, visualEntry, vp9Codec, vp9Config, vpcC } from './codecs'
import { box } from './bytes'
import type { ByteSource, DemuxInfo, Demuxer, Sample, TextCue, TrackInfo } from './types'

const READ = 512 * 1024
const VIDEO_TS = 90000
const REORDER = 16
const PROBE_BYTES = 6 * 1024 * 1024
const MAX_ELEMENT = 64 * 1024 * 1024

const ID = {
  EBML: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Info: 0x1549a966, TimecodeScale: 0x2ad7b1, Duration: 0x4489, Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7,
  TrackType: 0x83, FlagDefault: 0x88, FlagEnabled: 0xb9, Language: 0x22b59c, LanguageIETF: 0x22b59d, Name: 0x536e, CodecID: 0x86, CodecPrivate: 0x63a2,
  DefaultDuration: 0x23e383, Video: 0xe0, PixelWidth: 0xb0, PixelHeight: 0xba, Audio: 0xe1, SamplingFrequency: 0xb5, OutputSamplingFrequency: 0x78b5,
  Channels: 0x9f, ContentEncodings: 0x6d80, ContentEncoding: 0x6240, ContentCompression: 0x5034, ContentCompAlgo: 0x4254, ContentCompSettings: 0x4255,
  ContentEncryption: 0x5035, Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7, CueTrack: 0xf7, CueClusterPosition: 0xf1,
  Cluster: 0x1f43b675, Timecode: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b, ReferenceBlock: 0xfb,
  Tags: 0x1254c367, Chapters: 0x1043a770, Attachments: 0x1941a469, Void: 0xec,
}
const TOP_LEVEL = new Set([ID.SeekHead, ID.Info, ID.Tracks, ID.Cues, ID.Cluster, ID.Tags, ID.Chapters, ID.Attachments])

type Header = { id: number; size: number; data: number; end: number }

type MkvTrack = {
  number: number
  type: number
  codecId: string
  priv?: Uint8Array
  name?: string
  language?: string
  isDefault: boolean
  width?: number
  height?: number
  rate?: number
  channels?: number
  defaultDuration?: number // ns
  strip?: Uint8Array // header stripping prefix
  zlib?: boolean
  encrypted?: boolean
  info?: TrackInfo
  frameSamples?: number // audio frame size in samples (0 = from timestamps)
}

type Pending = { pts: number; key: boolean; data: Uint8Array }

/** Reads ahead in 512 KB steps and keeps the bytes from the current position on. */
class Cursor {
  buf: Uint8Array = new Uint8Array(0)
  start = 0
  constructor(private readonly src: ByteSource) {}
  get size() {
    return this.src.size
  }
  async need(pos: number, n: number) {
    const end = Math.min(this.src.size, pos + n)
    if (pos >= this.start && end <= this.start + this.buf.length) return
    const have = this.start + this.buf.length
    const prefix = pos >= this.start && pos < have ? this.buf.subarray(pos - this.start) : new Uint8Array(0)
    const from = pos + prefix.length
    const to = Math.min(this.src.size, Math.max(end, (Math.floor(from / READ) + 1) * READ))
    this.src.setHead(from)
    const rest = to > from ? await this.src.read(from, to - from) : new Uint8Array(0)
    this.buf = prefix.length ? concat([prefix, rest]) : rest
    this.start = pos
  }
  at(pos: number) {
    return this.buf[pos - this.start]
  }
  slice(pos: number, n: number) {
    return this.buf.subarray(pos - this.start, pos - this.start + n)
  }
}

function vintLen(first: number) {
  for (let i = 0; i < 8; i++) if (first & (0x80 >> i)) return i + 1
  return 0
}

/** Element header at pos (null at end of file or on garbage). */
async function header(c: Cursor, pos: number): Promise<Header | null> {
  if (pos >= c.size) return null
  await c.need(pos, 12)
  const l = vintLen(c.at(pos))
  if (!l || l > 4) return null
  let id = 0
  for (let i = 0; i < l; i++) id = id * 256 + c.at(pos + i)
  const sp = pos + l
  if (sp >= c.size) return null
  const sl = vintLen(c.at(sp))
  if (!sl) return null
  let size = c.at(sp) & (0xff >> sl)
  let allOnes = size === 0xff >> sl
  for (let i = 1; i < sl; i++) {
    const b = c.at(sp + i)
    if (b !== 0xff) allOnes = false
    size = size * 256 + b
  }
  const data = sp + sl
  if (allOnes) return { id, size: -1, data, end: Infinity }
  return { id, size, data, end: data + size }
}

// ---- in-memory element walking (headers already loaded) ----
type El = { id: number; data: Uint8Array }
function children(b: Uint8Array): El[] {
  const out: El[] = []
  let p = 0
  while (p < b.length) {
    const l = vintLen(b[p])
    if (!l || l > 4) break
    let id = 0
    for (let i = 0; i < l; i++) id = id * 256 + b[p + i]
    const sp = p + l
    const sl = vintLen(b[sp])
    if (!sl) break
    let size = b[sp] & (0xff >> sl)
    for (let i = 1; i < sl; i++) size = size * 256 + b[sp + i]
    const d = sp + sl
    if (d + size > b.length) size = b.length - d
    out.push({ id, data: b.subarray(d, d + size) })
    p = d + size
  }
  return out
}
const uint = (b: Uint8Array) => {
  let v = 0
  for (let i = 0; i < b.length; i++) v = v * 256 + b[i]
  return v
}
const float = (b: Uint8Array) => {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return b.length === 4 ? v.getFloat32(0) : b.length === 8 ? v.getFloat64(0) : 0
}
const str = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length && b[i]; i++) s += String.fromCharCode(b[i])
  try {
    return decodeURIComponent(escape(s))
  } catch {
    return s
  }
}
const find = (els: El[], id: number) => els.find((e) => e.id === id)?.data

export class MkvDemuxer implements Demuxer {
  private c: Cursor
  private scale = 1000000 // ns per timecode unit
  private duration = 0
  private segStart = 0
  private segEnd = Infinity
  private firstCluster = -1
  private cues: { time: number; pos: number }[] = []
  private tracks = new Map<number, MkvTrack>()
  private selected = new Set<number>()
  private pos = 0
  private inCluster = false
  private clusterEnd = 0
  private clusterTc = 0
  private ended = false
  private gen = 0
  private dead = false
  private shiftTicks = 0 // video ts
  private shift = 0 // seconds
  private pending = new Map<number, Pending[]>() // video reorder windows (decode order)
  private sortedPts = new Map<number, number[]>() // the same frames' PTS, ascending
  private lastAudio = new Map<number, Sample>()
  private lastVideo = new Map<number, Sample>()
  private needKey = true
  private skipUntil = 0 // ns: after a seek, drop audio before the keyframe
  private fromStart = true
  onText?: (cue: TextCue) => void

  constructor(src: ByteSource) {
    this.c = new Cursor(src)
  }

  async open(): Promise<DemuxInfo> {
    const c = this.c
    const ebml = await header(c, 0)
    if (!ebml || ebml.id !== ID.EBML) throw new Error('mkv: not a Matroska file')
    const seg = await header(c, ebml.end)
    if (!seg || seg.id !== ID.Segment) throw new Error('mkv: no segment')
    this.segStart = seg.data
    this.segEnd = seg.size < 0 ? c.size : Math.min(c.size, seg.end)
    let cuesPos = -1
    let pos = seg.data
    let gotTracks = false
    while (pos < this.segEnd) {
      const h = await header(c, pos)
      if (!h) break
      if (h.id === ID.Cluster) {
        this.firstCluster = pos
        break
      }
      if (h.size < 0) break
      if (h.id === ID.SeekHead || h.id === ID.Info || h.id === ID.Tracks || h.id === ID.Cues) {
        if (h.size > MAX_ELEMENT) throw new Error('mkv: header too large')
        await c.need(h.data, h.size)
        const els = children(c.slice(h.data, h.size))
        if (h.id === ID.SeekHead) {
          for (const s of els.filter((e) => e.id === ID.Seek)) {
            const k = children(s.data)
            if (uint(find(k, ID.SeekID) ?? new Uint8Array(0)) === ID.Cues) cuesPos = this.segStart + uint(find(k, ID.SeekPosition) ?? new Uint8Array(0))
          }
        } else if (h.id === ID.Info) {
          this.scale = uint(find(els, ID.TimecodeScale) ?? new Uint8Array([0x0f, 0x42, 0x40])) || 1000000
          const d = find(els, ID.Duration)
          if (d) this.duration = (float(d) * this.scale) / 1e9
        } else if (h.id === ID.Tracks) {
          this.readTracks(els)
          gotTracks = true
        } else this.readCues(els)
      }
      pos = h.end
    }
    if (!gotTracks) throw new Error('mkv: no track list')
    if (this.firstCluster < 0) throw new Error('mkv: no frames')
    if (!this.cues.length && cuesPos > 0 && cuesPos < c.size) {
      try {
        const h = await header(c, cuesPos)
        if (h && h.id === ID.Cues && h.size > 0 && h.size < MAX_ELEMENT) {
          await c.need(h.data, h.size)
          this.readCues(children(c.slice(h.data, h.size)))
        }
      } catch {
        /* no index: seeking bisects clusters instead */
      }
    }
    await this.probe()
    const list: TrackInfo[] = []
    this.tracks.forEach((t) => t.info && list.push(t.info))
    return { duration: this.duration, tracks: list, shift: this.shift }
  }

  private readTracks(els: El[]) {
    for (const e of els) {
      if (e.id !== ID.TrackEntry) continue
      const k = children(e.data)
      const t: MkvTrack = {
        number: uint(find(k, ID.TrackNumber) ?? new Uint8Array(0)),
        type: uint(find(k, ID.TrackType) ?? new Uint8Array(0)),
        codecId: str(find(k, ID.CodecID) ?? new Uint8Array(0)),
        priv: find(k, ID.CodecPrivate),
        name: find(k, ID.Name) ? str(find(k, ID.Name)!) : undefined,
        language: str(find(k, ID.LanguageIETF) ?? find(k, ID.Language) ?? new Uint8Array(0)) || 'eng',
        isDefault: find(k, ID.FlagDefault) ? uint(find(k, ID.FlagDefault)!) === 1 : true,
        defaultDuration: find(k, ID.DefaultDuration) ? uint(find(k, ID.DefaultDuration)!) : undefined,
      }
      if (find(k, ID.FlagEnabled) && uint(find(k, ID.FlagEnabled)!) === 0) continue
      const v = find(k, ID.Video)
      if (v) {
        const vk = children(v)
        t.width = uint(find(vk, ID.PixelWidth) ?? new Uint8Array(0))
        t.height = uint(find(vk, ID.PixelHeight) ?? new Uint8Array(0))
      }
      const a = find(k, ID.Audio)
      if (a) {
        const ak = children(a)
        const out = find(ak, ID.OutputSamplingFrequency)
        t.rate = Math.round(float(out ?? find(ak, ID.SamplingFrequency) ?? new Uint8Array(0))) || 48000
        t.channels = uint(find(ak, ID.Channels) ?? new Uint8Array([2])) || 2
      }
      const enc = find(k, ID.ContentEncodings)
      if (enc) {
        for (const ce of children(enc).filter((x) => x.id === ID.ContentEncoding)) {
          const ck = children(ce.data)
          if (find(ck, ID.ContentEncryption)) t.encrypted = true
          const comp = find(ck, ID.ContentCompression)
          if (comp) {
            const cc = children(comp)
            const algo = uint(find(cc, ID.ContentCompAlgo) ?? new Uint8Array(0))
            if (algo === 3) t.strip = find(cc, ID.ContentCompSettings)
            else if (algo === 0) t.zlib = true
            else t.encrypted = true // bzlib / lzo: not supported
          }
        }
      }
      if (t.zlib && t.priv) {
        try {
          t.priv = inflate(t.priv)
        } catch {
          /* leave as is */
        }
      }
      this.tracks.set(t.number, t)
      t.info = this.describe(t)
    }
  }

  // Codec config that needs only CodecPrivate; AC-3 / E-AC-3 / VP9 are completed from their first frame in probe().
  private describe(t: MkvTrack): TrackInfo | undefined {
    const type = t.type === 1 ? 'video' : t.type === 2 ? 'audio' : t.type === 0x11 ? 'text' : null
    if (!type) return undefined
    const info: TrackInfo = {
      id: t.number,
      type,
      codec: '',
      codecName: codecLabel(t.codecId),
      timescale: type === 'video' ? VIDEO_TS : type === 'audio' ? t.rate ?? 48000 : 1000,
      language: t.language,
      name: t.name,
      isDefault: t.isDefault,
      width: t.width,
      height: t.height,
      channels: t.channels,
      sampleRate: t.rate,
    }
    if (t.encrypted) return info
    const p = t.priv
    const id = t.codecId
    if (type === 'video' && t.width && t.height) {
      if (id === 'V_MPEG4/ISO/AVC' && p && p.length > 6) {
        info.codec = avcCodec(p)
        info.sampleEntry = visualEntry('avc1', t.width, t.height, box('avcC', p))
      } else if (id === 'V_MPEGH/ISO/HEVC' && p && p.length > 22) {
        info.codec = hevcCodec(p)
        info.sampleEntry = visualEntry('hvc1', t.width, t.height, box('hvcC', p))
      } else if (id === 'V_AV1' && p && p.length >= 4) {
        const profile = p[1] >> 5
        const level = p[1] & 31
        const tier = p[2] >> 7
        const depth = p[2] & 0x40 ? (p[2] & 0x20 ? 12 : 10) : 8
        info.codec = `av01.${profile}.${level < 10 ? '0' : ''}${level}${tier ? 'H' : 'M'}.${depth < 10 ? '0' : ''}${depth}`
        info.sampleEntry = visualEntry('av01', t.width, t.height, box('av1C', p))
      }
      // V_VP9: from the first keyframe (probe)
    } else if (type === 'audio') {
      const rate = t.rate ?? 48000
      const ch = t.channels ?? 2
      if (id.indexOf('A_AAC') === 0) {
        let asc = p && p.length >= 2 ? p : undefined
        if (!asc) {
          const ot = /MAIN/.test(id) ? 1 : /SBR/.test(id) ? 5 : /LTP/.test(id) ? 4 : 2
          asc = aacAsc(ot, /SBR/.test(id) ? rate / 2 : rate, ch)
        }
        info.codec = 'mp4a.40.' + aacObjectType(asc)
        info.sampleEntry = audioEntry('mp4a', ch, rate, esds(0x40, asc))
        t.frameSamples = 1024
      } else if (id === 'A_MPEG/L3') {
        info.codec = 'mp4a.6B'
        info.sampleEntry = audioEntry('mp4a', ch, rate, esds(0x6b))
        t.frameSamples = 1152
      } else if (id === 'A_OPUS' && p) {
        const o = dOps(p)
        if (o) {
          info.codec = 'opus'
          info.timescale = 48000
          info.sampleEntry = audioEntry('Opus', o.channels, 48000, o.box)
        }
      }
      // A_AC3 / A_EAC3: probe
    } else if (type === 'text') {
      if (id === 'S_TEXT/UTF8' || id === 'S_TEXT/WEBVTT') info.textFormat = 'srt'
      else if (id === 'S_TEXT/ASS' || id === 'S_TEXT/SSA') info.textFormat = 'ass'
    }
    return info
  }

  // Reads the first frames: completes AC-3 / E-AC-3 / VP9 configs and measures B-frame reordering (the DTS shift).
  private async probe() {
    const need = [...this.tracks.values()].filter((t) => t.info && !t.encrypted && ((t.codecId === 'A_AC3' || t.codecId === 'A_EAC3' || t.codecId === 'V_VP9') && !t.info.sampleEntry))
    const video = [...this.tracks.values()].find((t) => t.info?.type === 'video' && t.info.sampleEntry)
    const pts: number[] = []
    const seen = new Set<number>()
    await this.walk(this.firstCluster, PROBE_BYTES, (t, timeNs, _key, frames) => {
      if (need.indexOf(t) >= 0 && !seen.has(t.number)) {
        seen.add(t.number)
        const f = frames[0]
        if (t.codecId === 'A_AC3' || t.codecId === 'A_EAC3') {
          const a = t.codecId === 'A_AC3' ? ac3Info(f) : eac3Info(f)
          if (a && t.info) {
            t.info.codec = t.codecId === 'A_AC3' ? 'ac-3' : 'ec-3'
            t.info.sampleRate = a.sampleRate
            t.info.timescale = a.sampleRate
            t.info.channels = a.channels
            t.info.sampleEntry = audioEntry(t.codecId === 'A_AC3' ? 'ac-3' : 'ec-3', a.channels, a.sampleRate, a.box)
            t.frameSamples = a.frameSamples
          }
        } else if (t.codecId === 'V_VP9' && t.info && t.width && t.height) {
          const v = vp9Config(f)
          t.info.codec = vp9Codec(v.profile, v.bitDepth)
          t.info.sampleEntry = visualEntry('vp09', t.width, t.height, vpcC(v.profile, v.bitDepth))
        }
      }
      if (video && t === video && pts.length < 64) pts.push(Math.round((timeNs * VIDEO_TS) / 1e9))
      return seen.size >= need.length && (!video || pts.length >= 64)
    })
    // DTS = PTS sorted in decode order; shift presentation by the largest DTS-PTS so composition offsets are >= 0.
    const sorted = pts.slice().sort((a, b) => a - b)
    let d = 0
    pts.forEach((p, i) => (d = Math.max(d, sorted[i] - p)))
    this.shiftTicks = d
    this.shift = d / VIDEO_TS
  }

  /** Parses blocks from `from` for up to `budget` bytes; cb returns true to stop. */
  private async walk(from: number, budget: number, cb: (t: MkvTrack, timeNs: number, key: boolean, frames: Uint8Array[]) => boolean) {
    const c = this.c
    let pos = from
    let tc = 0
    let clusterEnd = Infinity
    while (pos < this.segEnd && pos - from < budget) {
      const h = await header(c, pos)
      if (!h) return
      if (h.id === ID.Cluster) {
        clusterEnd = h.end
        pos = h.data
        continue
      }
      if (pos >= clusterEnd && !TOP_LEVEL.has(h.id)) return
      if (h.size < 0) return
      if (h.id === ID.Timecode) {
        await c.need(h.data, h.size)
        tc = uint(c.slice(h.data, h.size))
      } else if (h.id === ID.SimpleBlock || h.id === ID.BlockGroup) {
        await c.need(h.data, Math.min(h.size, MAX_ELEMENT))
        const b = this.block(c.slice(h.data, h.size), h.id === ID.BlockGroup, tc)
        if (b && cb(b.t, b.timeNs, b.key, b.frames)) return
      } else if (TOP_LEVEL.has(h.id) && h.id !== ID.Cluster) {
        // past the clusters
        if (h.id !== ID.Cues && h.id !== ID.Tags) return
      }
      pos = h.end
    }
  }

  private block(b: Uint8Array, group: boolean, clusterTc: number): { t: MkvTrack; timeNs: number; key: boolean; frames: Uint8Array[]; durNs?: number } | null {
    let data = b
    let key = true
    let durNs: number | undefined
    if (group) {
      const k = children(b)
      const blk = find(k, ID.Block)
      if (!blk) return null
      data = blk
      key = !find(k, ID.ReferenceBlock)
      const d = find(k, ID.BlockDuration)
      if (d) durNs = uint(d) * this.scale
    }
    const l = vintLen(data[0])
    if (!l) return null
    let num = data[0] & (0xff >> l)
    for (let i = 1; i < l; i++) num = num * 256 + data[i]
    const t = this.tracks.get(num)
    if (!t) return null
    let rel = (data[l] << 8) | data[l + 1]
    if (rel & 0x8000) rel -= 0x10000
    const flags = data[l + 2]
    if (!group) key = !!(flags & 0x80)
    const lacing = (flags >> 1) & 3
    let p = l + 3
    let frames: Uint8Array[]
    if (!lacing) frames = [data.subarray(p)]
    else {
      const count = data[p++] + 1
      const sizes: number[] = []
      if (lacing === 1) {
        // Xiph
        for (let i = 0; i < count - 1; i++) {
          let s = 0
          let x: number
          do {
            x = data[p++]
            s += x
          } while (x === 255)
          sizes.push(s)
        }
      } else if (lacing === 3) {
        // EBML
        const vl = (at: number) => {
          const n = vintLen(data[at])
          let v = data[at] & (0xff >> n)
          for (let i = 1; i < n; i++) v = v * 256 + data[at + i]
          return { v, n }
        }
        const first = vl(p)
        p += first.n
        sizes.push(first.v)
        for (let i = 1; i < count - 1; i++) {
          const d = vl(p)
          p += d.n
          const bias = Math.pow(2, 7 * d.n - 1) - 1
          sizes.push(sizes[i - 1] + d.v - bias)
        }
      }
      const total = data.length - p
      if (lacing === 2) {
        const each = Math.floor(total / count)
        for (let i = 0; i < count - 1; i++) sizes.push(each)
      }
      let used = 0
      for (const s of sizes) used += s
      sizes.push(total - used)
      frames = []
      for (const s of sizes) {
        frames.push(data.subarray(p, p + s))
        p += s
      }
    }
    if (t.strip || t.zlib) {
      frames = frames.map((f) => {
        let x = f
        if (t.zlib) {
          try {
            x = inflate(f)
          } catch {
            /* keep */
          }
        }
        return t.strip ? concat([t.strip, x]) : x
      })
    }
    return { t, timeNs: (clusterTc + rel) * this.scale, key, frames, durNs }
  }

  private readCues(els: El[]) {
    const out: { time: number; pos: number }[] = []
    for (const cp of els) {
      if (cp.id !== ID.CuePoint) continue
      const k = children(cp.data)
      const time = uint(find(k, ID.CueTime) ?? new Uint8Array(0))
      const tp = find(k, ID.CueTrackPositions)
      if (!tp) continue
      const pos = uint(find(children(tp), ID.CueClusterPosition) ?? new Uint8Array(0))
      out.push({ time: (time * this.scale) / 1e9, pos: this.segStart + pos })
    }
    out.sort((a, b) => a.time - b.time)
    this.cues = out
  }

  select(ids: number[]) {
    this.selected = new Set(ids)
  }

  async seek(time: number): Promise<number> {
    this.gen++
    this.pending.clear()
    this.sortedPts.clear()
    this.lastAudio.clear()
    this.lastVideo.clear()
    this.ended = false
    this.inCluster = false
    this.needKey = [...this.selected].some((id) => this.tracks.get(id)?.info?.type === 'video' && !!this.tracks.get(id)?.info?.sampleEntry)
    let target = this.firstCluster
    let at = 0
    if (time > 0.5) {
      if (this.cues.length) {
        for (const q of this.cues) {
          if (q.time > time) break
          target = q.pos
          at = q.time
        }
      } else {
        const r = await this.bisect(time)
        target = r.pos
        at = r.time
      }
    }
    this.pos = target
    this.skipUntil = at * 1e9
    this.fromStart = target === this.firstCluster
    return at
  }

  // No Cues: guess the byte position from the duration, find the next cluster, step back while it starts too late.
  private async bisect(time: number): Promise<{ pos: number; time: number }> {
    const c = this.c
    let lo = this.firstCluster
    let hi = this.segEnd
    let best = { pos: this.firstCluster, time: 0 }
    for (let i = 0; i < 10 && hi - lo > READ; i++) {
      const guess = this.duration > 0 && i === 0 ? lo + Math.floor(((hi - lo) * time) / this.duration) : Math.floor((lo + hi) / 2)
      const found = await this.nextCluster(guess)
      if (!found) {
        hi = guess
        continue
      }
      if (found.time <= time) {
        best = found
        lo = found.pos + 1
      } else hi = guess
    }
    void c
    return best
  }

  private async nextCluster(from: number): Promise<{ pos: number; time: number } | null> {
    const c = this.c
    const limit = Math.min(this.segEnd, from + 8 * 1024 * 1024)
    for (let p = from; p < limit; ) {
      await c.need(p, READ)
      const b = c.slice(p, Math.min(READ, limit - p))
      for (let i = 0; i + 4 <= b.length; i++) {
        if (b[i] === 0x1f && b[i + 1] === 0x43 && b[i + 2] === 0xb6 && b[i + 3] === 0x75) {
          const h = await header(c, p + i)
          if (h && h.size !== 0) {
            const t = await header(c, h.data)
            if (t && t.id === ID.Timecode) {
              await c.need(t.data, t.size)
              return { pos: p + i, time: (uint(c.slice(t.data, t.size)) * this.scale) / 1e9 }
            }
          }
          await c.need(p, READ)
        }
      }
      p += Math.max(1, b.length - 3)
    }
    return null
  }

  async read(): Promise<Sample[] | null> {
    const gen = this.gen
    if (this.pos === 0) await this.seek(0)
    const out: Sample[] = []
    let bytes = 0
    const c = this.c
    while (!this.ended && bytes < 256 * 1024) {
      if (this.dead) return null
      if (this.pos >= this.segEnd) {
        this.ended = true
        break
      }
      const h = await header(c, this.pos)
      if (gen !== this.gen) return []
      if (!h) {
        this.ended = true
        break
      }
      if (h.id === ID.Cluster) {
        this.inCluster = true
        this.clusterEnd = h.end
        this.clusterTc = 0
        this.pos = h.data
        continue
      }
      if (!this.inCluster || this.pos >= this.clusterEnd || TOP_LEVEL.has(h.id)) {
        this.inCluster = false
        if (h.size < 0) {
          this.ended = true
          break
        }
        this.pos = h.end
        continue
      }
      if (h.size < 0) {
        this.ended = true
        break
      }
      if (h.id === ID.Timecode) {
        await c.need(h.data, h.size)
        this.clusterTc = uint(c.slice(h.data, h.size))
      } else if (h.id === ID.SimpleBlock || h.id === ID.BlockGroup) {
        if (h.size > MAX_ELEMENT) {
          this.pos = h.end
          continue
        }
        await c.need(h.data, h.size)
        if (gen !== this.gen) return []
        const b = this.block(c.slice(h.data, h.size), h.id === ID.BlockGroup, this.clusterTc)
        if (b) bytes += this.emit(b, out)
      }
      this.pos = h.end
    }
    if (this.ended) this.flushAll(out)
    if (gen !== this.gen) return []
    if (!out.length && this.ended) return null
    return out
  }

  private emit(b: { t: MkvTrack; timeNs: number; key: boolean; frames: Uint8Array[]; durNs?: number }, out: Sample[]): number {
    const t = b.t
    const info = t.info
    if (!info) return 0
    if (info.type === 'text') {
      if (this.onText && this.selected.has(t.number) && info.textFormat) {
        const raw = b.frames[0]
        let text = ''
        try {
          text = decodeURIComponent(escape(String.fromCharCode.apply(null, Array.from(raw))))
        } catch {
          text = String.fromCharCode.apply(null, Array.from(raw))
        }
        if (info.textFormat === 'ass') text = assText(text)
        const start = b.timeNs / 1e9
        this.onText({ track: t.number, start, end: start + (b.durNs ? b.durNs / 1e9 : 3), text })
      }
      return 0
    }
    if (!info.sampleEntry || !this.selected.has(t.number)) return 0
    if (info.type === 'video') {
      if (this.needKey) {
        if (!b.key) return 0
        this.needKey = false
        if (!this.fromStart) this.skipUntil = b.timeNs
      }
      const list = this.pending.get(t.number) ?? []
      this.pending.set(t.number, list)
      const sorted = this.sortedPts.get(t.number) ?? []
      this.sortedPts.set(t.number, sorted)
      let n = 0
      for (const f of b.frames) {
        const pts = Math.round((b.timeNs * VIDEO_TS) / 1e9)
        list.push({ pts, key: b.key, data: f })
        let i = sorted.length
        while (i > 0 && sorted[i - 1] > pts) i--
        sorted.splice(i, 0, pts)
        n += f.length
      }
      while (list.length > REORDER) this.releaseVideo(t, list, out)
      return n
    }
    // audio
    if (this.needKey || (!this.fromStart && b.timeNs < this.skipUntil - 1e6)) return 0
    const ts = info.timescale
    const shift = Math.round(this.shift * ts)
    let tick = Math.round((b.timeNs * ts) / 1e9) + shift
    // frames before 0 (encoder delay) cannot be placed by MSE
    if (tick < 0) return 0
    let n = 0
    for (const f of b.frames) {
      const dur = t.codecId === 'A_OPUS' ? opusPacketSamples(f) : t.frameSamples || 1024
      const s: Sample = { track: t.number, dts: tick, cts: tick, duration: dur, key: true, data: f }
      const prev = this.lastAudio.get(t.number)
      if (prev) {
        // timestamps win over the nominal frame size when they disagree by more than a millisecond (gaps)
        const gap = s.dts - prev.dts
        if (gap > 0 && Math.abs(gap - prev.duration) > ts / 1000) prev.duration = gap
        out.push(prev)
      }
      this.lastAudio.set(t.number, s)
      tick += dur
      n += f.length
    }
    return n
  }

  // The oldest frame gets the smallest pending PTS as DTS (PTS sorted = decode timestamps).
  private releaseVideo(t: MkvTrack, list: Pending[], out: Sample[]) {
    const sorted = this.sortedPts.get(t.number)!
    const dts = sorted.shift()!
    const f = list.shift()!
    const s: Sample = { track: t.number, dts, cts: Math.max(dts, f.pts + this.shiftTicks), duration: 0, key: f.key, data: f.data }
    const prev = this.lastVideo.get(t.number)
    if (prev) {
      prev.duration = Math.max(1, s.dts - prev.dts)
      out.push(prev)
    } else if (s.dts < 0) s.dts = 0
    this.lastVideo.set(t.number, s)
  }

  private flushAll(out: Sample[]) {
    this.pending.forEach((list, num) => {
      const t = this.tracks.get(num)!
      while (list.length) this.releaseVideo(t, list, out)
    })
    this.lastVideo.forEach((s, num) => {
      const t = this.tracks.get(num)
      s.duration = t?.defaultDuration ? Math.round((t.defaultDuration * VIDEO_TS) / 1e9) : 3000
      out.push(s)
    })
    this.lastVideo.clear()
    this.lastAudio.forEach((s) => out.push(s))
    this.lastAudio.clear()
  }

  position() {
    return this.pos
  }

  destroy() {
    this.dead = true
    this.pending.clear()
  }
}

/** ASS event line in Matroska: "ReadOrder,Layer,Style,Name,MarginL,MarginR,MarginV,Effect,Text" -> plain text. */
export function assText(line: string): string {
  let parts = 0
  let i = 0
  for (; i < line.length && parts < 8; i++) if (line[i] === ',') parts++
  const text = parts === 8 ? line.slice(i) : line
  return text.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ').trim()
}
