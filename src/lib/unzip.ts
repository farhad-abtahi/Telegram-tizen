// Minimal ZIP reader for subtitle packs (Persian subtitles are often posted as .zip). Reads the central directory,
// supports "stored" and "deflate" entries (all a subtitle zip uses). No encryption, no ZIP64.
import { inflateRaw } from 'pako'

export type ZipEntry = { name: string; data: () => Uint8Array }

export function unzip(b: Uint8Array): ZipEntry[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  // end of central directory: signature 0x06054b50, searched from the end (a comment may follow it)
  let eocd = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('not a zip file')
  const count = v.getUint16(eocd + 10, true)
  let p = v.getUint32(eocd + 16, true)
  const out: ZipEntry[] = []
  for (let n = 0; n < count && p + 46 <= b.length; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break
    const method = v.getUint16(p + 10, true)
    const flags = v.getUint16(p + 8, true)
    const compSize = v.getUint32(p + 20, true)
    const nameLen = v.getUint16(p + 28, true)
    const extraLen = v.getUint16(p + 30, true)
    const commentLen = v.getUint16(p + 32, true)
    const local = v.getUint32(p + 42, true)
    const nameBytes = b.subarray(p + 46, p + 46 + nameLen)
    const name = decodeName(nameBytes, (flags & 0x800) !== 0)
    p += 46 + nameLen + extraLen + commentLen
    if (/\/$/.test(name) || (flags & 1)) continue // folders, encrypted entries
    out.push({
      name,
      data: () => {
        if (v.getUint32(local, true) !== 0x04034b50) throw new Error('broken zip entry')
        const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
        const raw = b.subarray(start, start + compSize)
        if (method === 0) return raw
        if (method === 8) return inflateRaw(raw)
        throw new Error('zip method ' + method + ' not supported')
      },
    })
  }
  return out
}

function decodeName(bytes: Uint8Array, utf8: boolean): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  if (!utf8) return s
  try {
    return decodeURIComponent(escape(s))
  } catch {
    return s
  }
}
