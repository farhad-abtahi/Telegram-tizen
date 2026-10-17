// Codec configuration for the MKV path: sample entries (avc1, hvc1, vp09, mp4a, ac-3, ec-3, Opus) built from
// Matroska CodecPrivate / the first frame, plus RFC 6381 codec strings for MediaSource.isTypeSupported.
import { Bits, box, fullBox, hex2, W } from './bytes'

export function visualEntry(type: string, width: number, height: number, ...children: Uint8Array[]): Uint8Array {
  const w = new W(78)
  w.zeros(6).u16(1) // reserved, data_reference_index
  w.u16(0).u16(0).zeros(12) // pre_defined, reserved, pre_defined
  w.u16(width).u16(height)
  w.u32(0x00480000).u32(0x00480000).u32(0).u16(1)
  w.zeros(32) // compressorname
  w.u16(0x18).u16(0xffff)
  return box(type, w.done(), ...children)
}

export function audioEntry(type: string, channels: number, sampleRate: number, ...children: Uint8Array[]): Uint8Array {
  const w = new W(28)
  w.zeros(6).u16(1).zeros(8)
  w.u16(channels).u16(16).u16(0).u16(0)
  w.u32((sampleRate < 65536 ? sampleRate : 0) * 0x10000)
  return box(type, w.done(), ...children)
}

// ---- H.264 / H.265 ----
export function avcCodec(avcC: Uint8Array): string {
  return 'avc1.' + hex2(avcC[1]) + hex2(avcC[2]) + hex2(avcC[3])
}

export function hevcCodec(hvcC: Uint8Array): string {
  if (hvcC.length < 13) return 'hvc1.1.6.L93.B0'
  const b = new Bits(hvcC, 1)
  const space = b.read(2)
  const tier = b.read(1)
  const profile = b.read(5)
  const compat = b.read(32)
  const constraints: number[] = []
  for (let i = 0; i < 6; i++) constraints.push(b.read(8))
  const level = b.read(8)
  // compatibility flags are written bit-reversed
  let rev = 0
  for (let i = 0; i < 32; i++) rev = rev * 2 + ((compat >>> i) & 1)
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop()
  return ['hvc1', (space ? String.fromCharCode(64 + space) : '') + profile, rev.toString(16).toUpperCase(), (tier ? 'H' : 'L') + level, ...constraints.map((c) => c.toString(16).toUpperCase())].join('.')
}

// ---- VP9 ----
/** From a VP9 keyframe header: profile + bit depth. */
export function vp9Config(frame: Uint8Array): { profile: number; bitDepth: number } {
  const b = new Bits(frame)
  b.read(2) // frame_marker
  const lo = b.read(1)
  const hi = b.read(1)
  const profile = (hi << 1) | lo
  if (profile === 3) b.read(1)
  let bitDepth = 8
  const showExisting = b.read(1)
  if (!showExisting) {
    const frameType = b.read(1)
    b.read(2) // show_frame, error_resilient
    if (frameType === 0 && b.read(8) === 0x49 && b.read(8) === 0x83 && b.read(8) === 0x42 && profile >= 2) bitDepth = b.read(1) ? 12 : 10
  }
  return { profile, bitDepth }
}

export function vpcC(profile: number, bitDepth: number): Uint8Array {
  // level 3.1 (31) is a safe declaration for <=1080p; decoders do not enforce it.
  return fullBox('vpcC', 1, 0, new W(8).u8(profile).u8(31).u8((bitDepth << 4) | (1 << 1)).u8(2).u8(2).u8(2).u16(0).done())
}

export const vp9Codec = (profile: number, bitDepth: number) => `vp09.${profile < 10 ? '0' : ''}${profile}.31.${bitDepth < 10 ? '0' : ''}${bitDepth}`

// ---- AAC / MP3 ----
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]

export function aacAsc(objectType: number, sampleRate: number, channels: number): Uint8Array {
  let idx = AAC_RATES.indexOf(sampleRate)
  if (idx < 0) idx = 4
  return new Uint8Array([(objectType << 3) | (idx >> 1), ((idx & 1) << 7) | ((channels & 15) << 3)])
}

export function aacObjectType(asc: Uint8Array): number {
  const ot = asc[0] >> 3
  return ot === 31 ? 32 + (((asc[0] & 7) << 3) | (asc[1] >> 5)) : ot
}

function descriptor(tag: number, body: Uint8Array): Uint8Array {
  // 4-byte length form (always valid)
  const n = body.length
  return new W(5 + n).u8(tag).u8(0x80 | ((n >> 21) & 0x7f)).u8(0x80 | ((n >> 14) & 0x7f)).u8(0x80 | ((n >> 7) & 0x7f)).u8(n & 0x7f).bytes(body).done()
}

/** esds box: objectTypeIndication 0x40 = MPEG-4 audio (AAC), 0x6B = MP3. */
export function esds(oti: number, asc?: Uint8Array): Uint8Array {
  const dsi = asc ? descriptor(0x05, asc) : new Uint8Array(0)
  const dcd = descriptor(0x04, new W(13 + dsi.length).u8(oti).u8(0x15).u24(0).u32(0).u32(0).bytes(dsi).done())
  const sl = descriptor(0x06, new Uint8Array([2]))
  const es = descriptor(0x03, new W(3 + dcd.length + sl.length).u16(1).u8(0).bytes(dcd).bytes(sl).done())
  return fullBox('esds', 0, 0, es)
}

// ---- AC-3 / E-AC-3 ----
const AC3_RATES = [48000, 44100, 32000]
const AC3_FRMSIZE_KBPS = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640]
const ACMOD_CHANNELS = [2, 1, 2, 3, 3, 4, 4, 5]

export type Ac3Info = { sampleRate: number; channels: number; box: Uint8Array; frameSamples: number }

/** dac3 from an AC-3 sync frame. */
export function ac3Info(frame: Uint8Array): Ac3Info | null {
  if (frame[0] !== 0x0b || frame[1] !== 0x77) return null
  const b = new Bits(frame, 4)
  const fscod = b.read(2)
  const frmsizecod = b.read(6)
  const bsid = b.read(5)
  const bsmod = b.read(3)
  const acmod = b.read(3)
  if ((acmod & 1) && acmod !== 1) b.read(2)
  if (acmod & 4) b.read(2)
  if (acmod === 2) b.read(2)
  const lfe = b.read(1)
  const bitRateCode = frmsizecod >> 1
  const w = new W(3)
  // fscod(2) bsid(5) bsmod(3) acmod(3) lfeon(1) bit_rate_code(5) reserved(5)
  const v = (fscod << 22) | (bsid << 17) | (bsmod << 14) | (acmod << 11) | (lfe << 10) | (bitRateCode << 5)
  w.u24(v)
  void AC3_FRMSIZE_KBPS
  return { sampleRate: AC3_RATES[fscod] ?? 48000, channels: ACMOD_CHANNELS[acmod] + lfe, box: box('dac3', w.done()), frameSamples: 1536 }
}

/** dec3 from an E-AC-3 frame (one independent substream, the common case). */
export function eac3Info(frame: Uint8Array): Ac3Info | null {
  if (frame[0] !== 0x0b || frame[1] !== 0x77) return null
  const b = new Bits(frame, 2)
  b.read(2) // strmtyp
  b.read(3) // substreamid
  const frmsiz = b.read(11)
  const fscod = b.read(2)
  let numblks = 6
  let rate = AC3_RATES[fscod] ?? 48000
  if (fscod === 3) {
    const fscod2 = b.read(2)
    rate = [24000, 22050, 16000][fscod2] ?? 24000
  } else numblks = [1, 2, 3, 6][b.read(2)]
  const acmod = b.read(3)
  const lfe = b.read(1)
  const bsid = b.read(5)
  const frameBytes = (frmsiz + 1) * 2
  const dataRate = Math.round((frameBytes * 8 * rate) / (numblks * 256) / 1000)
  const w = new W(5)
  w.u16((dataRate << 3) | 0) // data_rate(13) num_ind_sub(3) = 0 -> 1 substream
  // fscod(2) bsid(5) reserved(1) asvc(1) bsmod(3) acmod(3) lfeon(1) reserved(3) num_dep_sub(4) reserved(1)
  w.u8((fscod << 6) | (bsid << 1))
  w.u8(acmod << 1 | lfe)
  w.u8(0)
  return { sampleRate: rate, channels: ACMOD_CHANNELS[acmod] + lfe, box: box('dec3', w.done()), frameSamples: numblks * 256 }
}

// ---- Opus ----
/** dOps from an OpusHead (Matroska CodecPrivate). */
export function dOps(head: Uint8Array): { box: Uint8Array; channels: number; preSkip: number } | null {
  if (head.length < 19 || String.fromCharCode(...Array.from(head.subarray(0, 8))) !== 'OpusHead') return null
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const channels = head[9]
  const preSkip = v.getUint16(10, true)
  const rate = v.getUint32(12, true)
  const gain = v.getInt16(16, true)
  const family = head[18]
  const w = new W(11 + (family ? 2 + channels : 0))
  w.u8(0).u8(channels).u16(preSkip).u32(rate).u16(gain).u8(family)
  if (family) w.bytes(head.subarray(19, 21 + channels))
  return { box: box('dOps', w.done()), channels, preSkip }
}

/** Duration of one Opus packet in 48 kHz samples (from its TOC byte). */
export function opusPacketSamples(p: Uint8Array): number {
  if (!p.length) return 960
  const toc = p[0]
  const config = toc >> 3
  let frame: number
  if (config < 12) frame = [480, 960, 1920, 2880][config & 3]
  else if (config < 16) frame = [480, 960][config & 1]
  else frame = [120, 240, 480, 960][config & 3]
  const c = toc & 3
  const count = c === 0 ? 1 : c === 3 ? (p[1] ?? 0) & 63 : 2
  return frame * Math.max(1, count)
}

/** Codec ids Telegram users commonly post, as shown in the player's info line. */
export function codecLabel(codecId: string): string {
  const map: Record<string, string> = {
    'V_MPEG4/ISO/AVC': 'H.264', 'V_MPEGH/ISO/HEVC': 'H.265', V_VP9: 'VP9', V_VP8: 'VP8', V_AV1: 'AV1', 'V_MPEG4/ISO/ASP': 'MPEG-4', 'V_MPEG2': 'MPEG-2',
    A_AAC: 'AAC', A_AC3: 'AC-3', A_EAC3: 'E-AC-3', A_DTS: 'DTS', A_OPUS: 'Opus', A_VORBIS: 'Vorbis', A_FLAC: 'FLAC', 'A_MPEG/L3': 'MP3', A_TRUEHD: 'TrueHD',
    'S_TEXT/UTF8': 'SRT', 'S_TEXT/ASS': 'ASS', 'S_TEXT/SSA': 'SSA', 'S_HDMV/PGS': 'PGS (image)', S_VOBSUB: 'VobSub (image)',
  }
  if (map[codecId]) return map[codecId]
  if (codecId.indexOf('A_AAC') === 0) return 'AAC'
  if (codecId.indexOf('A_PCM') === 0) return 'PCM'
  return codecId
}
