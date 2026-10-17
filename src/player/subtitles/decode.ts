// Byte-level subtitle decoding. Persian SRT files in the wild are often Windows-1256, sometimes
// UTF-16 or UTF-8 with a BOM; decoding them all as UTF-8 turns the text into garbage.
export type Decoded = { text: string; encoding: string }

const PERSIAN = /[؀-ۿ]/g

function decodeWith(label: string, bytes: Uint8Array, fatal = false): string {
  return new TextDecoder(label, { fatal }).decode(bytes)
}

// cp1252 code points for bytes 0x80–0x9F, used to undo "UTF-8 read as Windows-1252" mojibake.
const CP1252_HIGH: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
}

// "Ø§Ù„Ø³Ù„Ø§Ù…" is UTF-8 Persian that something decoded as a single-byte code page.
export function looksMojibake(text: string): boolean {
  if (!text) return false
  const persian = (text.match(PERSIAN) ?? []).length
  const replacement = (text.match(/�/g) ?? []).length
  if (replacement / text.length > 0.002) return true
  // Ø and Ù (0xD8 / 0xD9 lead bytes of Arabic-script UTF-8) followed by a continuation-looking char.
  const lead = (text.match(/[ØÙ][\u0080-¿ŒœŠšŸŽžƒˆ˜–-›€™¡-¿]/g) ?? []).length
  return lead >= 8 && lead > persian
}

function undoSingleByteMojibake(text: string): string | null {
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    const b = c <= 0xff ? c : CP1252_HIGH[c]
    if (b === undefined) return null
    bytes[i] = b
  }
  try {
    return decodeWith('utf-8', bytes, true)
  } catch {
    return null
  }
}

export function decodeSubtitleBytes(buf: ArrayBuffer | Uint8Array): Decoded {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  // 1. BOMs
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: decodeWith('utf-8', bytes.subarray(3)), encoding: 'utf-8-bom' }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return { text: decodeWith('utf-16le', bytes.subarray(2)), encoding: 'utf-16le' }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return { text: decodeWith('utf-16be', bytes.subarray(2)), encoding: 'utf-16be' }
  // 2. BOM-less UTF-16 (every other byte is NUL for Latin text)
  if (bytes.length >= 4 && bytes.length % 2 === 0) {
    let evenNul = 0
    let oddNul = 0
    const n = Math.min(bytes.length, 400)
    for (let i = 0; i < n; i += 2) {
      if (bytes[i] === 0) evenNul++
      if (bytes[i + 1] === 0) oddNul++
    }
    if (oddNul > n / 4) return { text: decodeWith('utf-16le', bytes), encoding: 'utf-16le' }
    if (evenNul > n / 4) return { text: decodeWith('utf-16be', bytes), encoding: 'utf-16be' }
  }
  // 3. Strict UTF-8, then Windows-1256.
  let text: string
  let encoding: string
  try {
    text = decodeWith('utf-8', bytes, true)
    encoding = 'utf-8'
  } catch {
    text = decodeWith('windows-1256', bytes)
    encoding = 'windows-1256'
  }
  // 4. Mojibake check on whatever we got.
  if (looksMojibake(text)) {
    const fixed = undoSingleByteMojibake(text)
    if (fixed && !looksMojibake(fixed)) return { text: fixed, encoding: 'utf-8 (double-encoded)' }
    if (encoding === 'utf-8') {
      const alt = decodeWith('windows-1256', bytes)
      if ((alt.match(PERSIAN) ?? []).length > (text.match(PERSIAN) ?? []).length) return { text: alt, encoding: 'windows-1256' }
    }
  }
  return { text, encoding }
}
