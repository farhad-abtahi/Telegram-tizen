import { clock } from './time'

export function size(b: number): string {
  if (!(b > 0)) return ''
  if (b >= 1073741824) return (b / 1073741824).toFixed(b >= 10737418240 ? 0 : 1) + ' GB'
  if (b >= 1048576) return Math.round(b / 1048576) + ' MB'
  return Math.max(1, Math.round(b / 1024)) + ' KB'
}

export function speed(bps: number): string {
  if (!(bps > 0)) return ''
  return bps >= 1048576 ? (bps / 1048576).toFixed(1) + ' MB/s' : Math.round(bps / 1024) + ' KB/s'
}

export const duration = (s?: number) => (s && s > 0 ? clock(s) : '')

export function date(unix?: number): string {
  if (!unix) return ''
  const d = new Date(unix * 1000)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return `${d.getHours()}:${d.getMinutes() < 10 ? '0' : ''}${d.getMinutes()}`
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]
  return d.getFullYear() === now.getFullYear() ? `${d.getDate()} ${m}` : `${d.getDate()} ${m} ${d.getFullYear()}`
}

/** Strips the extension and dots/underscores used as spaces in release names. */
export function title(name: string): string {
  return name.replace(/\.(mkv|mp4|m4v|mov|avi|wmv|ts|webm|mp3|m4a|flac|srt)$/i, '').replace(/[._]+/g, ' ').trim()
}
