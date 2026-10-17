// Turning a subtitle file from a chat into lines on screen, as forgiving as possible:
//  - .srt / .vtt / .ass / .ssa, or a .zip with any of them inside (the best match is picked);
//  - text encoding detected (UTF-8 with or without BOM, UTF-16, Windows-1256 for Persian / Arabic);
//  - the parser follows timestamp lines, so missing numbers / blank lines / odd line breaks still work;
//  - which file the viewer chose (and its timing correction) is remembered per video.
import { BoundedMap } from '../../lib/storage'
import { unzip } from '../../lib/unzip'
import { assText } from '../../media/mkvdemux'
import type { TextCue } from '../../media/types'
import type { MediaItem } from '../../tg/types'
import { decodeSubtitleBytes } from './decode'
import { parseCues } from './parse'

const SUB = /\.(srt|vtt|ass|ssa|sub)$/i

export type Loaded = { cues: TextCue[]; encoding: string; file: string }

/** Removes extension, language tags and separators: "Movie.2024.1080p.fa.srt" -> "movie 2024 1080p". */
export function baseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.(srt|vtt|ass|ssa|sub|zip|mkv|mp4|avi|m4v|mov|ts|webm)$/i, '')
    .replace(/[._\-()[\]]+/g, ' ')
    .replace(/\b(fa|per|persian|farsi|fas|en|eng|english|sub|subs|subtitle|zirnevis)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 0..1: how well a subtitle file name fits the video name (shared words). */
export function nameScore(video: string, sub: string): number {
  const a = baseName(video).split(' ').filter((w) => w.length > 1)
  const b = new Set(baseName(sub).split(' '))
  if (!a.length) return 0
  return a.filter((w) => b.has(w)).length / a.length
}

const persianish = (n: string) => /(\bfa\b|per|persian|farsi|fas|فارسی|زیرنویس)/i.test(n)

function parseFile(name: string, bytes: Uint8Array): { cues: TextCue[]; encoding: string } {
  const d = decodeSubtitleBytes(bytes)
  if (/\.(ass|ssa)$/i.test(name) || /^\s*\[Script Info\]/i.test(d.text)) return { cues: parseAss(d.text), encoding: d.encoding }
  const cues = parseCues(d.text, { persian: /[؀-ۿ]/.test(d.text) })
  return { cues: cues.map((c) => ({ track: -2, start: c.start, end: c.end, text: c.text })), encoding: d.encoding }
}

/** Bytes of a .srt/.ass/... or a .zip of them -> cues. Throws when nothing usable is inside. */
export function loadSubtitleBytes(name: string, bytes: Uint8Array, videoName = ''): Loaded {
  if (/\.zip$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const entries = unzip(bytes).filter((e) => SUB.test(e.name))
    if (!entries.length) throw new Error('no subtitle file inside the zip')
    // Persian first, then the best name match
    entries.sort((x, y) => Number(persianish(y.name)) - Number(persianish(x.name)) || nameScore(videoName, y.name) - nameScore(videoName, x.name))
    for (const e of entries) {
      try {
        const r = parseFile(e.name, e.data())
        if (r.cues.length) return { ...r, file: e.name }
      } catch {
        /* try the next one */
      }
    }
    throw new Error('the subtitles in the zip could not be read')
  }
  const r = parseFile(name, bytes)
  if (!r.cues.length) throw new Error('no subtitle lines found')
  return { ...r, file: name }
}

function parseAss(text: string): TextCue[] {
  const out: TextCue[] = []
  const t = (s: string) => {
    const m = /(\d+):(\d+):(\d+)[.:](\d+)/.exec(s)
    return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +('0.' + m[4]) : NaN
  }
  for (const line of text.split(/\r?\n/)) {
    const m = /^Dialogue:\s*[^,]*,([^,]*),([^,]*),(.*)$/.exec(line)
    if (!m) continue
    const start = t(m[1])
    const end = t(m[2])
    // the remaining fields: Style,Name,MarginL,MarginR,MarginV,Effect,Text -> drop six commas
    const txt = assText('0,0,' + m[3])
    if (isFinite(start) && isFinite(end) && txt) out.push({ track: -2, start, end, text: txt })
  }
  return out.sort((a, b) => a.start - b.start)
}

// ---- remembered choice per video ----
export type SubChoice = { sub: MediaItem; offset: number }
const isChoice = (v: unknown): v is SubChoice => !!v && typeof (v as SubChoice).offset === 'number' && !!(v as SubChoice).sub
const chosen = new BoundedMap<SubChoice>('tv.subs', 200, isChoice)
export const subChoice = {
  get: (videoKey: string) => chosen.get(videoKey),
  set: (videoKey: string, c: SubChoice) => chosen.set(videoKey, c),
  clear: (videoKey: string) => chosen.delete(videoKey),
}
