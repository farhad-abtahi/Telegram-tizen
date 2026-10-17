import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { pbkdf2Sha512, sha1, sha256, sha512 } from '../../src/lib/sha'

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const node = (alg: string, b: Uint8Array) => createHash(alg).update(b).digest('hex')

describe('plain-JS hashes match Node crypto', () => {
  const sizes = [0, 1, 55, 56, 63, 64, 65, 111, 112, 127, 128, 129, 1000, 70_000]
  for (const n of sizes) {
    it(`length ${n}`, () => {
      const b = new Uint8Array(randomBytes(n))
      expect(hex(sha1(b))).toBe(node('sha1', b))
      expect(hex(sha256(b))).toBe(node('sha256', b))
      expect(hex(sha512(b))).toBe(node('sha512', b))
    })
  }
  it('pbkdf2-sha512', async () => {
    const pw = new Uint8Array(randomBytes(32))
    const salt = new Uint8Array(randomBytes(40))
    expect(hex(await pbkdf2Sha512(pw, salt, 2500))).toBe(pbkdf2Sync(pw, salt, 2500, 64, 'sha512').toString('hex'))
  })
})
