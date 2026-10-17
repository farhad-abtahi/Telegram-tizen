export const pad2 = (n: number) => (n < 10 ? '0' : '') + n

// "00:01:30" → 90, "01:30" → 90, "90" → 90; anything unparsable → null.
export function hms(s?: string | number | null): number | null {
  if (s === undefined || s === null || s === '') return null
  if (typeof s === 'number') return Number.isFinite(s) ? s : null
  const parts = s.trim().split(':').map(Number)
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null
  return parts.reduce((acc, n) => acc * 60 + n, 0)
}

// 3725 → "1:02:05", 125 → "02:05". Never negative, never NaN.
export function clock(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0
  const total = Math.floor(s)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = total % 60
  const mm = pad2(m)
  const ss = pad2(sec)
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
