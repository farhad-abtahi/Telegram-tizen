import { describe, expect, it } from 'vitest'
import { Mp4Demuxer } from '../../src/media/mp4demux'
import { decode, fileSource, haveMedia, probeFrames, remuxAll } from './helpers'

const files = ['vp9-faststart.mp4', 'vp9-moovend.mp4', 'h264.mp4']

describe.skipIf(!haveMedia('h264.mp4'))('MP4 -> fragmented MP4', () => {
  for (const name of files) {
    it(name, async () => {
      const src = fileSource(name)
      const d = new Mp4Demuxer(src)
      const info = await d.open()
      expect(info.tracks.map((t) => t.type).sort()).toEqual(['audio', 'video'])
      for (const t of info.tracks) expect(t.sampleEntry?.length).toBeGreaterThan(20)
      const out = await remuxAll(d, info.tracks)
      for (const o of out) {
        const want = probeFrames(name, o.track.type === 'video' ? 'v' : 'a')
        expect(o.samples.length).toBe(want)
        const r = decode(o.file)
        expect(r.errors).toBe('')
        expect(r.frames).toBe(want)
        // decode order: dts never goes back, cts >= dts
        for (let i = 1; i < o.samples.length; i++) expect(o.samples[i].dts).toBeGreaterThanOrEqual(o.samples[i - 1].dts)
        for (const s of o.samples) expect(s.cts).toBeGreaterThanOrEqual(s.dts)
      }
      // the whole file was read about once, not many times
      expect(src.bytes).toBeLessThan(src.size * 2.2)
    })
  }

  it('seeks to a keyframe near the middle', async () => {
    const d = new Mp4Demuxer(fileSource('h264.mp4'))
    const info = await d.open()
    d.select(info.tracks.map((t) => t.id))
    const at = await d.seek(10.5)
    expect(at).toBeLessThanOrEqual(10.5)
    expect(at).toBeGreaterThan(7.9)
    const first = await d.read()
    const v = first!.find((s) => info.tracks.find((t) => t.id === s.track)!.type === 'video')!
    expect(v.key).toBe(true)
  })
})
