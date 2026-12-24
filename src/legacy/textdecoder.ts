// TextDecoder for engines without it (Tizen 2.3 / 2.4): exactly the encodings the subtitle reader uses.
// Output is checked against the real TextDecoder in tests/unit/legacy.test.ts.

// Windows-1256 (Arabic / Persian), bytes 0x80–0xFF
const CP1256 =
  '\u20ac\u067e\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0679\u2039\u0152\u0686\u0698\u0688' +
  '\u06af\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u06a9\u2122\u0691\u203a\u0153\u200c\u200d\u06ba' +
  '\u00a0\u060c\u00a2\u00a3\u00a4\u00a5\u00a6\u00a7\u00a8\u00a9\u06be\u00ab\u00ac\u00ad\u00ae\u00af' +
  '\u00b0\u00b1\u00b2\u00b3\u00b4\u00b5\u00b6\u00b7\u00b8\u00b9\u061b\u00bb\u00bc\u00bd\u00be\u061f' +
  '\u06c1\u0621\u0622\u0623\u0624\u0625\u0626\u0627\u0628\u0629\u062a\u062b\u062c\u062d\u062e\u062f' +
  '\u0630\u0631\u0632\u0633\u0634\u0635\u0636\u00d7\u0637\u0638\u0639\u063a\u0640\u0641\u0642\u0643' +
  '\u00e0\u0644\u00e2\u0645\u0646\u0647\u0648\u00e7\u00e8\u00e9\u00ea\u00eb\u0649\u064a\u00ee\u00ef' +
  '\u064b\u064c\u064d\u064e\u00f4\u064f\u0650\u00f7\u0651\u00f9\u0652\u00fb\u00fc\u200e\u200f\u06d2'

function utf8(b: Uint8Array, fatal: boolean): string {
  let out = ''
  let i = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0
  while (i < b.length) {
    const c = b[i++]
    if (c < 0x80) {
      out += String.fromCharCode(c)
      continue
    }
    let need = 0
    let cp = 0
    // allowed range of the first continuation byte: rejects overlong forms, surrogates and > U+10FFFF
    let lo = 0x80
    let hi = 0xbf
    if (c >= 0xc2 && c <= 0xdf) (need = 1), (cp = c & 0x1f)
    else if (c >= 0xe0 && c <= 0xef) {
      need = 2
      cp = c & 0x0f
      if (c === 0xe0) lo = 0xa0
      if (c === 0xed) hi = 0x9f
    } else if (c >= 0xf0 && c <= 0xf4) {
      need = 3
      cp = c & 0x07
      if (c === 0xf0) lo = 0x90
      if (c === 0xf4) hi = 0x8f
    }
    let ok = need > 0
    for (; ok && need > 0; need--) {
      const n = i < b.length ? b[i] : -1
      if (n < lo || n > hi) {
        ok = false
        break
      }
      cp = (cp << 6) | (n & 0x3f)
      lo = 0x80
      hi = 0xbf
      i++
    }
    if (!ok) {
      if (fatal) throw new TypeError('The encoded data was not valid utf-8')
      out += '\ufffd'
    } else if (cp > 0xffff) {
      cp -= 0x10000
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
    } else out += String.fromCharCode(cp)
  }
  return out
}

function utf16(b: Uint8Array, big: boolean): string {
  let out = ''
  let i = b.length >= 2 && (big ? b[0] === 0xfe && b[1] === 0xff : b[0] === 0xff && b[1] === 0xfe) ? 2 : 0
  for (; i + 1 < b.length; i += 2) out += String.fromCharCode(big ? (b[i] << 8) | b[i + 1] : b[i] | (b[i + 1] << 8))
  return i < b.length ? out + '\ufffd' : out
}

function cp1256(b: Uint8Array): string {
  let out = ''
  for (let i = 0; i < b.length; i++) out += b[i] < 0x80 ? String.fromCharCode(b[i]) : CP1256.charAt(b[i] - 0x80)
  return out
}

export function decodeText(label: string, bytes: Uint8Array, fatal = false): string {
  if (label === 'utf-8') return utf8(bytes, fatal)
  if (label === 'utf-16le') return utf16(bytes, false)
  if (label === 'utf-16be') return utf16(bytes, true)
  if (label === 'windows-1256') return cp1256(bytes)
  throw new RangeError('unknown encoding ' + label)
}
