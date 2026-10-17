import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { Buffer } from 'buffer'
import { IGE as GramIGE } from 'telegram/crypto/IGE'
import { CTR, IGE } from '../../src/tg/gram/fastaes'

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')

// reference IGE from OpenSSL's raw AES block cipher (ECB, no padding)
function refIge(key: Buffer, iv: Buffer, data: Buffer, decrypt: boolean): Buffer {
  const out = Buffer.alloc(data.length)
  let c = iv.subarray(0, 16)
  let p = iv.subarray(16, 32)
  for (let i = 0; i < data.length; i += 16) {
    const x = data.subarray(i, i + 16)
    if (!decrypt) {
      const e = createCipheriv('aes-256-ecb', key, null).setAutoPadding(false)
      const y = Buffer.concat([e.update(Buffer.from(x.map((b, j) => b ^ c[j]))), e.final()])
      const o = Buffer.from(y.map((b, j) => b ^ p[j]))
      o.copy(out, i)
      c = o
      p = x
    } else {
      const d = createDecipheriv('aes-256-ecb', key, null).setAutoPadding(false)
      const y = Buffer.concat([d.update(Buffer.from(x.map((b, j) => b ^ p[j]))), d.final()])
      const o = Buffer.from(y.map((b, j) => b ^ c[j]))
      o.copy(out, i)
      p = o
      c = x
    }
  }
  return out
}

describe('fast AES-256', () => {
  it('CTR = OpenSSL aes-256-ctr, also when fed in odd pieces', () => {
    for (let round = 0; round < 5; round++) {
      const key = randomBytes(32)
      // a counter close to wrapping, to check the carry
      const iv = round === 0 ? Buffer.from('00000000000000ffffffffffffffffff', 'hex') : randomBytes(16)
      const data = randomBytes(3000 + round * 17)
      const want = Buffer.concat([createCipheriv('aes-256-ctr', key, iv).update(data)])
      const c = new CTR(key, iv)
      const parts: Buffer[] = []
      for (let o = 0; o < data.length; ) {
        const n = [1, 3, 16, 64, 5, 333][o % 6]
        parts.push(c.encrypt(data.subarray(o, o + n)))
        o += n
      }
      expect(hex(Buffer.concat(parts))).toBe(hex(want))
    }
  })

  it('IGE = OpenSSL-based reference and = GramJS, both directions', () => {
    for (let round = 0; round < 5; round++) {
      const key = randomBytes(32)
      const iv = randomBytes(32)
      const data = randomBytes(16 * (1 + round * 37))
      const enc = new IGE(key, iv).encryptIge(data)
      expect(hex(enc)).toBe(hex(refIge(key, iv, data, false)))
      expect(hex(enc)).toBe(hex(new GramIGE(key, iv).encryptIge(data)))
      const dec = new IGE(key, iv).decryptIge(enc)
      expect(hex(dec)).toBe(hex(data))
      expect(hex(dec)).toBe(hex(refIge(key, iv, enc, true)))
    }
  })
})
