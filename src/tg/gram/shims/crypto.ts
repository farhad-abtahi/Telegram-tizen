// GramJS's browser crypto, with hashing that does not depend on crypto.subtle: WebCrypto may be missing or refused
// on a file:// app page (Tizen), and GramJS hashes on every message. SHA-1/SHA-256 run in plain JS (fast enough:
// MTProto hashes small buffers). PBKDF2-SHA512 (2FA password, 100 000 rounds) prefers WebCrypto, with a JS fallback.
import { createCipheriv, createDecipheriv, randomBytes } from 'telegram/crypto/crypto'
import { Buffer } from 'buffer'
import { sha1, sha256, pbkdf2Sha512 } from '../../../lib/sha'

class Hash {
  private data: Uint8Array = new Uint8Array(0)
  constructor(private readonly algorithm: string) {}
  update(data: Uint8Array) {
    this.data = new Uint8Array(data)
  }
  async digest(): Promise<Buffer> {
    if (this.algorithm === 'sha1') return Buffer.from(sha1(this.data))
    if (this.algorithm === 'sha256') return Buffer.from(sha256(this.data))
    throw new Error('hash not supported: ' + this.algorithm)
  }
}

export function createHash(algorithm: string) {
  return new Hash(algorithm)
}

type Subtle = {
  importKey: (...a: unknown[]) => Promise<unknown>
  deriveBits: (...a: unknown[]) => Promise<ArrayBuffer>
}

export async function pbkdf2Sync(password: Uint8Array, salt: Uint8Array, iterations: number): Promise<Buffer> {
  const subtle = (typeof crypto !== 'undefined' ? (crypto as unknown as { subtle?: Subtle }).subtle : undefined)
  if (subtle) {
    try {
      const key = await subtle.importKey('raw', password, { name: 'PBKDF2' }, false, ['deriveBits'])
      return Buffer.from(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations }, key, 512))
    } catch {
      /* fall back to JS below */
    }
  }
  return Buffer.from(await pbkdf2Sha512(password, salt, iterations))
}

export { createCipheriv, createDecipheriv, randomBytes }
export default { createHash, pbkdf2Sync, createCipheriv, createDecipheriv, randomBytes }
