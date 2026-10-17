import { describe, expect, it } from 'vitest'
import { fromAnchors, NO_TIMING, toSub, toVideo } from '../../src/player/subtitles/timing'

describe('subtitle timing', () => {
  it('one sync point: shift only', () => {
    const tm = fromAnchors([{ t: 105.2, s: 100 }], NO_TIMING)
    expect(tm).toEqual({ offset: 5.2, rate: 1 })
    expect(toVideo(100, tm)).toBeCloseTo(105.2)
    expect(toSub(105.2, tm)).toBeCloseTo(100)
  })
  it('two points far apart: shift and speed (23.976 fps subtitle on a 25 fps video)', () => {
    const rate = 23.976 / 25
    const real = (s: number) => s * rate + 3
    const tm = fromAnchors([{ t: real(120), s: 120 }, { t: real(3600), s: 3600 }], NO_TIMING)
    expect(tm.rate).toBeCloseTo(rate, 5)
    for (const s of [0, 600, 5400]) expect(toVideo(s, tm)).toBeCloseTo(real(s), 2)
  })
  it('two points too close: keeps the speed, moves the shift', () => {
    const tm = fromAnchors([{ t: 10, s: 9 }, { t: 21, s: 19 }], { offset: 0, rate: 1.04 })
    expect(tm.rate).toBe(1.04)
    expect(toVideo(19, tm)).toBeCloseTo(21)
  })
  it('a wrong press (absurd speed) is ignored for the speed', () => {
    const tm = fromAnchors([{ t: 100, s: 100 }, { t: 400, s: 200 }], NO_TIMING)
    expect(tm.rate).toBe(1)
  })
})
