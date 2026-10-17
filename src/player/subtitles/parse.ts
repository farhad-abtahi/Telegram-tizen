// SRT / WebVTT parser driven by TIMESTAMP LINES, not by blank lines, so files with missing blank
// lines, wrong or missing index numbers, CR-only line breaks etc. still parse.
export type Cue = { start: number; end: number; text: string }

const TS = String.raw`(?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3}`
const TIME_LINE = new RegExp(String.raw`^\s*(${TS})\s*-->\s*(${TS})(?:\s.*)?$`)
const DIGITS_ONLY = /^\s*\d+\s*$/

export function parseTimestamp(ts: string): number {
  const [clockPart, frac = '0'] = ts.trim().replace(',', '.').split('.')
  const parts = clockPart!.split(':').map(Number)
  const secs = parts.reduce((acc, n) => acc * 60 + n, 0)
  // ".5" means 500 ms; ".05" 50 ms: the fraction is a decimal, not a count of ms.
  return secs + Number(`0.${frac}`)
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '‎', rlm: '‏', zwnj: '‌', zwj: '‍',
}

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

// Arabic Yeh/Kaf from Windows-1256 files → Persian forms, so letters look the same everywhere.
const normalizePersian = (s: string) => s.replace(/ي/g, 'ی').replace(/ك/g, 'ک')

export function cleanCueText(raw: string): string {
  return decodeEntities(
    raw
      .replace(/\{\\[^}]*\}/g, '') // ASS override tags: {\an8} {\i1}
      .replace(/<\/?[a-zA-Z][^>\n]*>/g, '') // <i> <b> <u> <font ...> <c.x> <v Name> …
      .replace(/<\d{1,3}:\d{2}[^>]*>/g, '') // WebVTT karaoke timestamps
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f﻿]/g, ''),
  )
}

export function parseCues(input: string, opts: { persian?: boolean } = {}): Cue[] {
  const lines = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  const stamps: number[] = []
  for (let i = 0; i < lines.length; i++) if (TIME_LINE.test(lines[i]!)) stamps.push(i)

  const cues: Cue[] = []
  for (let k = 0; k < stamps.length; k++) {
    const at = stamps[k]!
    const m = TIME_LINE.exec(lines[at]!)!
    const start = parseTimestamp(m[1]!)
    const end = parseTimestamp(m[2]!)
    const stop = k + 1 < stamps.length ? stamps[k + 1]! : lines.length
    let region = lines.slice(at + 1, stop)
    // Skip blank lines straight after the timestamp.
    while (region.length && !region[0]!.trim()) region.shift()
    // A cue ends at the first blank line.
    const blank = region.findIndex((l) => !l.trim())
    if (blank >= 0) region = region.slice(0, blank)
    // No blank line before the next timestamp (missing separators): a trailing bare number is its index.
    else if (k + 1 < stamps.length && region.length > 1 && DIGITS_ONLY.test(region[region.length - 1]!)) region = region.slice(0, -1)
    else if (k + 1 < stamps.length && region.length === 1 && DIGITS_ONLY.test(region[0]!)) region = []
    // A VTT identifier line directly above the next timestamp (no blank between) is handled the same way
    // only when numeric; non-numeric ambiguous lines stay as text.
    let text = cleanCueText(region.join('\n')).replace(/[ \t]+\n/g, '\n').trim()
    if (opts.persian !== false) text = normalizePersian(text)
    if (!text) continue
    if (!(end > start)) continue // zero or negative duration
    cues.push({ start, end, text })
  }
  // Stable sort by start (then end).
  return cues.map((c, i) => [c, i] as const).sort((a, b) => a[0].start - b[0].start || a[0].end - b[0].end || a[1] - b[1]).map((x) => x[0])
}
