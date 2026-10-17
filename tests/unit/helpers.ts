import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fragment, initSegment } from '../../src/media/fmp4'
import type { ByteSource, Demuxer, Sample, TrackInfo } from '../../src/media/types'

export const MEDIA = path.join(import.meta.dirname, '..', 'media')

export function haveMedia(name: string) {
  return fs.existsSync(path.join(MEDIA, name))
}

/** A file as a ByteSource; optional artificial delay per read. */
export function fileSource(name: string, delayMs = 0): ByteSource & { reads: number; bytes: number } {
  const buf = new Uint8Array(fs.readFileSync(path.join(MEDIA, name)))
  const s = {
    size: buf.length,
    reads: 0,
    bytes: 0,
    async read(offset: number, length: number) {
      s.reads++
      s.bytes += length
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
      return buf.slice(offset, Math.min(buf.length, offset + length))
    },
    setHead() {},
  }
  return s
}

/** Demux everything, mux each track to fMP4, and return file paths + counts. */
export async function remuxAll(d: Demuxer, tracks: TrackInfo[], from = 0) {
  d.select(tracks.map((t) => t.id))
  await d.seek(from)
  const per = new Map<number, Sample[]>()
  for (;;) {
    const s = await d.read()
    if (s === null) break
    for (const x of s) {
      const l = per.get(x.track) ?? []
      l.push(x)
      per.set(x.track, l)
    }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remux-'))
  const out: { track: TrackInfo; file: string; samples: Sample[] }[] = []
  for (const t of tracks) {
    const samples = per.get(t.id) ?? []
    const parts = [initSegment(t)]
    for (let i = 0, seq = 1; i < samples.length; i += 50, seq++) parts.push(fragment(t.id, seq, samples.slice(i, i + 50), t.type === 'video'))
    const file = path.join(dir, `t${t.id}.mp4`)
    fs.writeFileSync(file, Buffer.concat(parts.map((p) => Buffer.from(p))))
    out.push({ track: t, file, samples })
  }
  return out
}

/** Decodes the file with ffmpeg; returns the number of decoded frames and stderr errors. */
export function decode(file: string): { frames: number; errors: string } {
  const r = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' })
  let errors = ''
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] })
  } catch (e) {
    errors = String((e as { stderr?: string }).stderr ?? e)
  }
  return { frames: parseInt(r.trim().split('\n')[0], 10), errors }
}

export function probeFrames(name: string, stream: 'v' | 'a'): number {
  const r = execFileSync('ffprobe', ['-v', 'error', '-select_streams', stream + ':0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', path.join(MEDIA, name)], { encoding: 'utf8' })
  return parseInt(r.trim(), 10)
}
