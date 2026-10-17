// Subtitle timing: video time t = subtitle time s × rate + offset.
//  offset: shift (+ = lines later). rate: speed correction for subtitles made for another frame rate (they drift
//  more and more over the film: e.g. made for 23.976 fps, video is the 25 fps "PAL" version -> rate 23.976/25).
// "Sync to a line": the viewer presses OK when they hear a line. One point fixes the offset; two points far enough
// apart fix offset AND rate (drift), like a professional subtitle editor's two-point sync.
import { BoundedMap } from '../../lib/storage'

export type Timing = { offset: number; rate: number }
export type Anchor = { t: number; s: number }

export const NO_TIMING: Timing = { offset: 0, rate: 1 }

export const toSub = (t: number, tm: Timing) => (t - tm.offset) / tm.rate
export const toVideo = (s: number, tm: Timing) => s * tm.rate + tm.offset

export const STEPS = [0.1, 0.5, 1, 5, 30, 60]

export const RATES: { rate: number; label: string }[] = [
  { rate: 1, label: 'Normal' },
  { rate: 23.976 / 25, label: 'Subtitle 23.976 fps → video 25 fps' },
  { rate: 25 / 23.976, label: 'Subtitle 25 fps → video 23.976 fps' },
  { rate: 24 / 25, label: 'Subtitle 24 fps → video 25 fps' },
  { rate: 25 / 24, label: 'Subtitle 25 fps → video 24 fps' },
  { rate: 23.976 / 24, label: 'Subtitle 23.976 fps → video 24 fps' },
  { rate: 24 / 23.976, label: 'Subtitle 24 fps → video 23.976 fps' },
]

export function rateLabel(rate: number): string {
  const p = RATES.find((r) => Math.abs(r.rate - rate) < 1e-6)
  if (p) return p.label
  return `${rate > 1 ? 'Slower' : 'Faster'} ×${rate.toFixed(4)}`
}

const MIN_SPAN = 30 // seconds between two sync points before the rate is trusted

/** New timing from the sync points (newest last). One point: shift only. Two far enough apart: shift + speed. */
export function fromAnchors(anchors: Anchor[], current: Timing): Timing {
  if (!anchors.length) return current
  const last = anchors[anchors.length - 1]
  // the earliest point far enough from the last one
  const first = anchors.find((a) => Math.abs(a.s - last.s) >= MIN_SPAN)
  if (first) {
    const rate = (last.t - first.t) / (last.s - first.s)
    if (rate > 0.9 && rate < 1.1) return round({ rate, offset: last.t - last.s * rate })
  }
  return round({ rate: current.rate, offset: last.t - last.s * current.rate })
}

function round(t: Timing): Timing {
  return { offset: Math.round(t.offset * 1000) / 1000, rate: Math.round(t.rate * 1e6) / 1e6 }
}

const isTiming = (v: unknown): v is Timing => !!v && typeof (v as Timing).offset === 'number' && typeof (v as Timing).rate === 'number'
const saved = new BoundedMap<Timing>('tv.subtiming', 300, isTiming)
/** Timing remembered per video (works for embedded tracks and files from the chat alike). */
export const timingStore = {
  get: (videoKey: string): Timing | undefined => saved.get(videoKey),
  set: (videoKey: string, t: Timing) => (t.offset === 0 && t.rate === 1 ? saved.delete(videoKey) : saved.set(videoKey, t)),
}
