import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { MkvDemuxer, assText } from '../../src/media/mkvdemux'
import { decode, fileSource, haveMedia, probeFrames, remuxAll } from './helpers'

function ptsList(file: string): number[] {
  const r = execFileSync('ffprobe', ['-v', 'error', '-select_streams', '0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', file], { encoding: 'utf8' })
  return r.trim().split('\n').map((x) => parseFloat(x)).filter((x) => !isNaN(x))
}

describe.skipIf(!haveMedia('h264.mkv'))('MKV -> fragmented MP4', () => {
  for (const [name, video, audio] of [
    ['vp9.mkv', 'vp09', 'opus'],
    ['h264.mkv', 'avc1', 'mp4a.40.2'],
    ['h264-ac3.mkv', 'avc1', 'ac-3'],
  ] as const) {
    it(name, async () => {
      const src = fileSource(name)
      const d = new MkvDemuxer(src)
      const info = await d.open()
      const v = info.tracks.find((t) => t.type === 'video')!
      const a = info.tracks.find((t) => t.type === 'audio')!
      expect(v.codec.startsWith(video)).toBe(true)
      expect(a.codec).toBe(audio)
      expect(info.duration).toBeGreaterThan(19)
      const out = await remuxAll(d, [v, a])
      for (const o of out) {
        const want = probeFrames(name, o.track.type === 'video' ? 'v' : 'a')
        // an Opus frame stamped before 0 (encoder delay) is dropped: MSE cannot place negative times
        const n = o.samples.length
        expect(n === want || (o.track.codec === 'opus' && n === want - 1)).toBe(true)
        const r = decode(o.file)
        expect(r.errors).toBe('')
        expect(r.frames).toBe(n)
        for (let i = 1; i < o.samples.length; i++) expect(o.samples[i].dts).toBeGreaterThan(o.samples[i - 1].dts)
        for (const s of o.samples) expect(s.cts).toBeGreaterThanOrEqual(s.dts)
      }
      // presentation order of the remuxed video = the source's (B-frames reordered correctly), offset by info.shift
      const vOut = out.find((o) => o.track.type === 'video')!
      const got = ptsList(vOut.file)
      for (let i = 1; i < got.length; i++) expect(got[i]).toBeGreaterThan(got[i - 1])
      expect(Math.abs(got[0] - info.shift)).toBeLessThan(0.05)
      expect(src.bytes).toBeLessThan(src.size * 2.2)
    })
  }

  it('seeks with the index (Cues) to a keyframe', async () => {
    const d = new MkvDemuxer(fileSource('h264.mkv'))
    const info = await d.open()
    d.select(info.tracks.map((t) => t.id))
    const at = await d.seek(12.3)
    expect(at).toBeLessThanOrEqual(12.3)
    expect(at).toBeGreaterThan(9)
    const s = (await d.read())!
    const vid = info.tracks.find((t) => t.type === 'video')!.id
    const first = s.find((x) => x.track === vid)!
    expect(first.key).toBe(true)
    expect(first.cts / 90000).toBeGreaterThan(9)
  })

  it('ASS lines become plain text', () => {
    expect(assText('3,0,Default,,0,0,0,,{\\i1}Hello{\\i0}\\Nworld, ok')).toBe('Hello\nworld, ok')
  })
})
