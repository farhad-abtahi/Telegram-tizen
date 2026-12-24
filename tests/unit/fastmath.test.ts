import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// big-integer uses native BigInt when it exists; the TVs have none. Load both without it and compare with the real one.
const N = BigInt
type Mod = typeof import('../../src/tg/gram/fastmath')
let m: Mod
let big: typeof import('big-integer')
beforeAll(async () => {
  vi.resetModules()
  ;(globalThis as Record<string, unknown>).BigInt = undefined
  big = ((await import('big-integer')) as unknown as { default: typeof import('big-integer') }).default
  m = await import('../../src/tg/gram/fastmath')
})
afterAll(() => {
  ;(globalThis as Record<string, unknown>).BigInt = N
})
const big0 = (b: Uint8Array) => N('0x' + Buffer.from(b).toString('hex'))
const pow = (a: bigint, e: bigint, n: bigint) => {
  let r = N(1)
  for (a %= n; e > N(0); e >>= N(1), a = (a * a) % n) if (e & N(1)) r = (r * a) % n
  return r
}

describe('fast key-exchange maths = native BigInt', () => {
  it('really runs without native BigInt', () => expect(typeof (big(1) as unknown as { value: unknown }).value).not.toBe('bigint'))
  it('modExp: 2048-bit Diffie-Hellman, both sides agree', () => {
    const p = big0(Buffer.from('ffffffffffffffffc90fdaa22168c234c4c6628b80dc1cd129024e088a67cc74020bbea63b139b22514a08798e3404ddef9519b3cd3a431b302b0a6df25f14374fe1356d6d51c245e485b576625e7ec6f44c42e9a637ed6b0bff5cb6f406b7edee386bfb5a899fa5ae9f24117c4b1fe649286651ece45b3dc2007cb8a163bf0598da48361c55d39a69163fa8fd24cf5f83655d23dca3ad961c62f356208552bb9ed529077096966d670c354e4abc9804f1746c08ca18217c32905e462e36ce3be39e772c180e86039b2783a2ec07a28fb5c55df06f4c52c9de2bcbf6955817183995497cea956ae515d2261898fa051015728e5a8aacaa68ffffffffffffffff', 'hex'))
    const P = big(p.toString())
    const a = big0(randomBytes(256))
    const b = big0(randomBytes(256))
    const ga = m.modExp(big(3), big(a.toString()), P)
    const gb = m.modExp(big(3), big(b.toString()), P)
    expect(ga.toString()).toBe(pow(N(3), a, p).toString())
    expect(m.modExp(gb, big(a.toString()), P).toString()).toBe(m.modExp(ga, big(b.toString()), P).toString())
  })
  it('modExp: 300 random sizes and edge values', () => {
    for (let i = 0; i < 300; i++) {
      const n = big0(randomBytes(1 + (i % 40))) | N(1)
      if (n < N(3)) continue
      const a = i % 7 === 0 ? n - N(1) : i % 11 === 0 ? N(0) : big0(randomBytes(1 + ((i * 3) % 45)))
      const e = i % 13 === 0 ? N(0) : big0(randomBytes(1 + (i % 9)))
      expect(m.modExp(big(a.toString()), big(e.toString()), big(n.toString())).toString()).toBe((pow(a, e, n) % n).toString())
    }
  })
  it('factorize: products of two primes as Telegram sends them', () => {
    const prime = (x: number) => { for (let d = 3; d * d <= x; d += 2) if (x % d === 0) return false; return true }
    const next = (x: number) => { for (x |= 1; !prime(x); x += 2); return x }
    for (let i = 0; i < 25; i++) {
      const p = next(1.1e9 + Math.floor(Math.random() * 1e9))
      const q = next(1.1e9 + Math.floor(Math.random() * 1e9))
      const r = m.Factorizator.factorize(big(p).multiply(q))
      expect([r.p.toString(), r.q.toString()]).toEqual([Math.min(p, q), Math.max(p, q)].map(String))
    }
    expect(m.Factorizator.factorize(big('1724114033281923457')).p.toString()).toBe('1229739323')
  })
})
