// Fragmented-MP4 writer for Media Source Extensions: one init segment per track (ftyp + moov with mvex) and
// moof+mdat fragments. MSE only accepts fragmented MP4, while files on Telegram are plain MP4 or MKV.
import { box, concat, fullBox, W } from './bytes'
import type { Sample, TrackInfo } from './types'

const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000]

function matrix(w: W) {
  for (const m of MATRIX) w.u32(m)
}

function lang(code?: string): number {
  const c = (code && /^[a-z]{3}$/.test(code) ? code : 'und').toLowerCase()
  return ((c.charCodeAt(0) - 0x60) << 10) | ((c.charCodeAt(1) - 0x60) << 5) | (c.charCodeAt(2) - 0x60)
}

export function initSegment(t: TrackInfo): Uint8Array {
  if (!t.sampleEntry) throw new Error(`track ${t.id} (${t.codecName}) cannot be streamed`)
  const video = t.type === 'video'
  const ftyp = box('ftyp', new W().str('isom').u32(0x200).str('isom').str('iso6').str('mp41').str('dash').done())
  const mvhd = fullBox('mvhd', 0, 0, (() => {
    const w = new W(100)
    w.u32(0).u32(0).u32(1000).u32(0) // times, timescale, duration
    w.u32(0x00010000).u16(0x0100).zeros(10)
    matrix(w)
    w.zeros(24).u32(t.id + 1)
    return w.done()
  })())
  const tkhd = fullBox('tkhd', 0, 3, (() => {
    const w = new W(84)
    w.u32(0).u32(0).u32(t.id).u32(0).u32(0) // times, track id, reserved, duration
    w.zeros(8).u16(0).u16(0).u16(video ? 0 : 0x0100).u16(0)
    matrix(w)
    w.u32((t.width ?? 0) * 0x10000).u32((t.height ?? 0) * 0x10000)
    return w.done()
  })())
  const mdhd = fullBox('mdhd', 0, 0, new W(20).u32(0).u32(0).u32(t.timescale).u32(0).u16(lang(t.language)).u16(0).done())
  const hdlr = fullBox('hdlr', 0, 0, new W(32).u32(0).str(video ? 'vide' : 'soun').zeros(12).str(video ? 'VideoHandler' : 'SoundHandler').u8(0).done())
  const xmhd = video ? fullBox('vmhd', 0, 1, new W(8).zeros(8).done()) : fullBox('smhd', 0, 0, new W(4).zeros(4).done())
  const dinf = box('dinf', fullBox('dref', 0, 0, new W(4).u32(1).done(), fullBox('url ', 0, 1)))
  const empty = (type: string, extra = 0) => fullBox(type, 0, 0, new W(8).zeros(4 + extra).done())
  const stbl = box(
    'stbl',
    fullBox('stsd', 0, 0, new W(4).u32(1).done(), t.sampleEntry),
    empty('stts'),
    empty('stsc'),
    fullBox('stsz', 0, 0, new W(8).u32(0).u32(0).done()),
    empty('stco'),
  )
  const trak = box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', xmhd, dinf, stbl)))
  const trex = fullBox('trex', 0, 0, new W(20).u32(t.id).u32(1).u32(0).u32(0).u32(0).done())
  const moov = box('moov', mvhd, trak, box('mvex', trex))
  return concat([ftyp, moov])
}

/** One moof+mdat for consecutive samples of ONE track (decode order). */
export function fragment(trackId: number, seq: number, samples: Sample[], video: boolean): Uint8Array {
  const n = samples.length
  let neg = false
  for (const s of samples) if (s.cts < s.dts) neg = true
  const flags = 0x000001 | 0x000100 | 0x000200 | 0x000400 | 0x000800
  // trun: sample_count, data_offset, then 16 bytes per sample
  const trunBody = new W(8 + n * 16)
  trunBody.u32(n).u32(0) // data offset patched below
  for (const s of samples) {
    trunBody.u32(s.duration).u32(s.data.length)
    trunBody.u32(!video || s.key ? 0x02000000 : 0x01010000)
    trunBody.i32(s.cts - s.dts)
  }
  const trun = fullBox('trun', neg ? 1 : 0, flags, trunBody.done())
  const tfhd = fullBox('tfhd', 0, 0x020000, new W(4).u32(trackId).done())
  const tfdt = fullBox('tfdt', 1, 0, new W(8).u64(samples[0].dts).done())
  const moof = box('moof', fullBox('mfhd', 0, 0, new W(4).u32(seq).done()), box('traf', tfhd, tfdt, trun))
  // data_offset = from the start of moof to the first byte of mdat payload
  const dataOffset = moof.length + 8
  // trun position: moof(8) mfhd(16) traf(8) tfhd(16) tfdt(20) trun header(12) count(4) -> offset field
  const at = 8 + 16 + 8 + 16 + 20 + 12 + 4
  new DataView(moof.buffer, moof.byteOffset).setUint32(at, dataOffset)
  let size = 0
  for (const s of samples) size += s.data.length
  const mdat = new Uint8Array(8 + size)
  new DataView(mdat.buffer).setUint32(0, 8 + size)
  mdat[4] = 0x6d // m
  mdat[5] = 0x64 // d
  mdat[6] = 0x61 // a
  mdat[7] = 0x74 // t
  let o = 8
  for (const s of samples) {
    mdat.set(s.data, o)
    o += s.data.length
  }
  return concat([moof, mdat])
}
