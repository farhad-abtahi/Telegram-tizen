// Telegram "stripped" thumbnails: a tiny JPEG with the standard header cut off (to save bytes). Re-attaching the
// fixed header gives a real JPEG shown blurred while the proper thumbnail downloads.
// Header bytes from Telegram's own clients (tdlib / Telegram Desktop "Images::FromInlineBytes").
const HEADER =
  'ffd8ffe000104a46494600010100000100010000ffdb004300281c1e231e19282321232d2b28303c64413c37373c7b585d4964918099968f808c8aa0b4e6c3a0aadaad8a8cc8ffcbdaeef5ffffff9bc1fffffffaffe6fdfff8ffdb0043012b2d2d3c353c76414176f8a58ca5f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8ffc00011080000000003012200021101031101ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffc4001f0100030101010101010101010000000000000102030405060708090a0bffc400b51100020102040403040705040400010277000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9faffda000c03010002110311003f00'

let header: Uint8Array | null = null
function hdr(): Uint8Array {
  if (!header) {
    header = new Uint8Array(HEADER.length / 2)
    for (let i = 0; i < header.length; i++) header[i] = parseInt(HEADER.substr(i * 2, 2), 16)
  }
  return header
}

/** base64 stripped bytes -> data: URL of a JPEG ('' when the data is not a stripped thumbnail). */
export function strippedToJpeg(b64: string): string {
  let body: string
  try {
    body = atob(b64)
  } catch {
    return ''
  }
  if (body.length < 3 || body.charCodeAt(0) !== 1) return ''
  const h = hdr()
  const out = new Uint8Array(h.length + body.length - 3 + 2)
  out.set(h)
  out[164] = body.charCodeAt(1)
  out[166] = body.charCodeAt(2)
  for (let i = 3; i < body.length; i++) out[h.length + i - 3] = body.charCodeAt(i)
  out[out.length - 2] = 0xff
  out[out.length - 1] = 0xd9
  let s = ''
  for (let i = 0; i < out.length; i++) s += String.fromCharCode(out[i])
  return 'data:image/jpeg;base64,' + btoa(s)
}
