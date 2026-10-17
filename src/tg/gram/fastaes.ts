// AES-256 for MTProto, written for speed on the TV's old JavaScript engine: lookup tables, 32-bit words, no
// allocation per block. Replaces GramJS's AES-CTR (WebSocket obfuscation layer; GramJS's version works byte by byte)
// and AES-IGE (MTProto message encryption) through vite.config.ts. Checked against Node's OpenSSL and GramJS's own
// implementation in tests/unit/fastaes.test.ts. Every byte of every video passes through here twice.
import { Buffer } from 'buffer'

const S = new Uint8Array(256)
const SI = new Uint8Array(256)
const TE0 = new Int32Array(256), TE1 = new Int32Array(256), TE2 = new Int32Array(256), TE3 = new Int32Array(256)
const TD0 = new Int32Array(256), TD1 = new Int32Array(256), TD2 = new Int32Array(256), TD3 = new Int32Array(256)

;(function tables() {
  const xt = (a: number) => ((a << 1) ^ (a & 0x80 ? 0x11b : 0)) & 0xff
  const mul = (a: number, b: number) => {
    let r = 0
    while (b) {
      if (b & 1) r ^= a
      a = xt(a)
      b >>= 1
    }
    return r
  }
  // S-box from the multiplicative inverse + affine transform
  let p = 1
  let q = 1
  do {
    p = p ^ ((p << 1) & 0xff) ^ (p & 0x80 ? 0x1b : 0)
    q ^= q << 1
    q ^= q << 2
    q ^= q << 4
    q &= 0xff
    if (q & 0x80) q ^= 0x09
    const x = q ^ ((q << 1) | (q >> 7)) ^ ((q << 2) | (q >> 6)) ^ ((q << 3) | (q >> 5)) ^ ((q << 4) | (q >> 4))
    S[p] = (x ^ 0x63) & 0xff
  } while (p !== 1)
  S[0] = 0x63
  for (let i = 0; i < 256; i++) SI[S[i]] = i
  for (let i = 0; i < 256; i++) {
    const s = S[i]
    const e = (mul(s, 2) << 24) | (s << 16) | (s << 8) | mul(s, 3)
    TE0[i] = e
    TE1[i] = (e >>> 8) | (e << 24)
    TE2[i] = (e >>> 16) | (e << 16)
    TE3[i] = (e >>> 24) | (e << 8)
    const si = SI[i]
    const d = (mul(si, 14) << 24) | (mul(si, 9) << 16) | (mul(si, 13) << 8) | mul(si, 11)
    TD0[i] = d
    TD1[i] = (d >>> 8) | (d << 24)
    TD2[i] = (d >>> 16) | (d << 16)
    TD3[i] = (d >>> 24) | (d << 8)
  }
})()

// eslint-disable-next-line no-var
function be32(b: Uint8Array, o: number) {
  return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]
}

/** Expanded AES-256 key: 60 encryption words, and the 60 words of the equivalent inverse cipher. */
class Key256 {
  readonly enc = new Int32Array(60)
  readonly dec = new Int32Array(60)
  constructor(key: Uint8Array) {
    if (key.length !== 32) throw new Error('AES-256 key must be 32 bytes')
    const w = this.enc
    for (let i = 0; i < 8; i++) w[i] = be32(key, i * 4)
    let rcon = 1
    for (let i = 8; i < 60; i++) {
      let t = w[i - 1]
      if (i % 8 === 0) {
        t = (t << 8) | (t >>> 24)
        t = (S[t >>> 24] << 24) | (S[(t >>> 16) & 255] << 16) | (S[(t >>> 8) & 255] << 8) | S[t & 255]
        t ^= rcon << 24
        rcon = ((rcon << 1) ^ (rcon & 0x80 ? 0x11b : 0)) & 0xff
      } else if (i % 8 === 4) t = (S[t >>> 24] << 24) | (S[(t >>> 16) & 255] << 16) | (S[(t >>> 8) & 255] << 8) | S[t & 255]
      w[i] = w[i - 8] ^ t
    }
    // inverse cipher: rounds in reverse, InvMixColumns on the inner round keys
    const d = this.dec
    for (let r = 0; r <= 14; r++) {
      for (let j = 0; j < 4; j++) {
        const x = w[(14 - r) * 4 + j]
        d[r * 4 + j] = r === 0 || r === 14 ? x : TD0[S[x >>> 24]] ^ TD1[S[(x >>> 16) & 255]] ^ TD2[S[(x >>> 8) & 255]] ^ TD3[S[x & 255]]
      }
    }
  }
}

const out4 = new Int32Array(4)

function encryptBlock(k: Int32Array, a0: number, a1: number, a2: number, a3: number) {
  // var, not let: Chrome 56's optimiser (Crankshaft) gives up on let/const in hot loops (measured 3x slower)
  var s0 = a0 ^ k[0], s1 = a1 ^ k[1], s2 = a2 ^ k[2], s3 = a3 ^ k[3]
  var t0 = 0, t1 = 0, t2 = 0, t3 = 0
  var r = 4
  for (var round = 1; round < 14; round++) {
    t0 = TE0[s0 >>> 24] ^ TE1[(s1 >>> 16) & 255] ^ TE2[(s2 >>> 8) & 255] ^ TE3[s3 & 255] ^ k[r]
    t1 = TE0[s1 >>> 24] ^ TE1[(s2 >>> 16) & 255] ^ TE2[(s3 >>> 8) & 255] ^ TE3[s0 & 255] ^ k[r + 1]
    t2 = TE0[s2 >>> 24] ^ TE1[(s3 >>> 16) & 255] ^ TE2[(s0 >>> 8) & 255] ^ TE3[s1 & 255] ^ k[r + 2]
    t3 = TE0[s3 >>> 24] ^ TE1[(s0 >>> 16) & 255] ^ TE2[(s1 >>> 8) & 255] ^ TE3[s2 & 255] ^ k[r + 3]
    s0 = t0
    s1 = t1
    s2 = t2
    s3 = t3
    r += 4
  }
  out4[0] = ((S[s0 >>> 24] << 24) | (S[(s1 >>> 16) & 255] << 16) | (S[(s2 >>> 8) & 255] << 8) | S[s3 & 255]) ^ k[56]
  out4[1] = ((S[s1 >>> 24] << 24) | (S[(s2 >>> 16) & 255] << 16) | (S[(s3 >>> 8) & 255] << 8) | S[s0 & 255]) ^ k[57]
  out4[2] = ((S[s2 >>> 24] << 24) | (S[(s3 >>> 16) & 255] << 16) | (S[(s0 >>> 8) & 255] << 8) | S[s1 & 255]) ^ k[58]
  out4[3] = ((S[s3 >>> 24] << 24) | (S[(s0 >>> 16) & 255] << 16) | (S[(s1 >>> 8) & 255] << 8) | S[s2 & 255]) ^ k[59]
}

function decryptBlock(k: Int32Array, a0: number, a1: number, a2: number, a3: number) {
  // var, not let: Chrome 56's optimiser (Crankshaft) gives up on let/const in hot loops (measured 3x slower)
  var s0 = a0 ^ k[0], s1 = a1 ^ k[1], s2 = a2 ^ k[2], s3 = a3 ^ k[3]
  var t0 = 0, t1 = 0, t2 = 0, t3 = 0
  var r = 4
  for (var round = 1; round < 14; round++) {
    t0 = TD0[s0 >>> 24] ^ TD1[(s3 >>> 16) & 255] ^ TD2[(s2 >>> 8) & 255] ^ TD3[s1 & 255] ^ k[r]
    t1 = TD0[s1 >>> 24] ^ TD1[(s0 >>> 16) & 255] ^ TD2[(s3 >>> 8) & 255] ^ TD3[s2 & 255] ^ k[r + 1]
    t2 = TD0[s2 >>> 24] ^ TD1[(s1 >>> 16) & 255] ^ TD2[(s0 >>> 8) & 255] ^ TD3[s3 & 255] ^ k[r + 2]
    t3 = TD0[s3 >>> 24] ^ TD1[(s2 >>> 16) & 255] ^ TD2[(s1 >>> 8) & 255] ^ TD3[s0 & 255] ^ k[r + 3]
    s0 = t0
    s1 = t1
    s2 = t2
    s3 = t3
    r += 4
  }
  out4[0] = ((SI[s0 >>> 24] << 24) | (SI[(s3 >>> 16) & 255] << 16) | (SI[(s2 >>> 8) & 255] << 8) | SI[s1 & 255]) ^ k[56]
  out4[1] = ((SI[s1 >>> 24] << 24) | (SI[(s0 >>> 16) & 255] << 16) | (SI[(s3 >>> 8) & 255] << 8) | SI[s2 & 255]) ^ k[57]
  out4[2] = ((SI[s2 >>> 24] << 24) | (SI[(s1 >>> 16) & 255] << 16) | (SI[(s0 >>> 8) & 255] << 8) | SI[s3 & 255]) ^ k[58]
  out4[3] = ((SI[s3 >>> 24] << 24) | (SI[(s2 >>> 16) & 255] << 16) | (SI[(s1 >>> 8) & 255] << 8) | SI[s0 & 255]) ^ k[59]
}

function put(b: Uint8Array, o: number, w: number) {
  b[o] = w >>> 24
  b[o + 1] = (w >>> 16) & 255
  b[o + 2] = (w >>> 8) & 255
  b[o + 3] = w & 255
}

/** AES-256-CTR with a 128-bit big-endian counter (same as OpenSSL aes-256-ctr). Keeps its position between calls. */
export class CTR {
  private readonly k: Key256
  private readonly c = new Int32Array(4)
  private readonly ks = new Uint8Array(16)
  private used = 16
  constructor(key: Uint8Array, iv: Uint8Array) {
    if (!key || !iv || iv.length !== 16) throw new Error('Key and iv need to be a buffer')
    this.k = new Key256(key)
    for (let i = 0; i < 4; i++) this.c[i] = be32(iv, i * 4)
  }
  private next() {
    var c = this.c
    encryptBlock(this.k.enc, c[0], c[1], c[2], c[3])
    // increment the 128-bit counter
    for (var i = 3; i >= 0; i--) {
      c[i] = (c[i] + 1) | 0
      if (c[i] !== 0) break
    }
  }
  encrypt(data: Uint8Array): Buffer {
    var out = Buffer.from(data)
    var n = out.length
    var i = 0
    var w = 0
    while (this.used < 16 && i < n) out[i++] ^= this.ks[this.used++]
    while (i + 16 <= n) {
      this.next()
      w = out4[0]
      out[i] ^= w >>> 24; out[i + 1] ^= w >>> 16; out[i + 2] ^= w >>> 8; out[i + 3] ^= w
      w = out4[1]
      out[i + 4] ^= w >>> 24; out[i + 5] ^= w >>> 16; out[i + 6] ^= w >>> 8; out[i + 7] ^= w
      w = out4[2]
      out[i + 8] ^= w >>> 24; out[i + 9] ^= w >>> 16; out[i + 10] ^= w >>> 8; out[i + 11] ^= w
      w = out4[3]
      out[i + 12] ^= w >>> 24; out[i + 13] ^= w >>> 16; out[i + 14] ^= w >>> 8; out[i + 15] ^= w
      i += 16
    }
    if (i < n) {
      this.next()
      for (var j = 0; j < 4; j++) put(this.ks, j * 4, out4[j])
      this.used = 0
      while (i < n) out[i++] ^= this.ks[this.used++]
    }
    return out
  }
  update(data: Uint8Array) {
    return this.encrypt(data)
  }
}

/** AES-256-IGE as MTProto uses it (iv: 32 bytes, first half = previous cipher block, second half = previous plain block). */
export class IGE {
  private readonly k: Key256
  private readonly iv: Uint8Array
  constructor(key: Uint8Array, iv: Uint8Array) {
    this.k = new Key256(key)
    this.iv = new Uint8Array(iv)
  }
  encryptIge(plain: Uint8Array): Buffer {
    let data = plain
    const pad = data.length % 16
    if (pad) {
      const padded = new Uint8Array(data.length + 16 - pad)
      padded.set(data)
      const rnd = new Uint8Array(16 - pad)
      crypto.getRandomValues(rnd)
      padded.set(rnd, data.length)
      data = padded
    }
    var out = Buffer.alloc(data.length)
    var c0 = be32(this.iv, 0), c1 = be32(this.iv, 4), c2 = be32(this.iv, 8), c3 = be32(this.iv, 12)
    var p0 = be32(this.iv, 16), p1 = be32(this.iv, 20), p2 = be32(this.iv, 24), p3 = be32(this.iv, 28)
    var x0 = 0, x1 = 0, x2 = 0, x3 = 0
    var enc = this.k.enc
    for (var i = 0; i < data.length; i += 16) {
      x0 = be32(data, i); x1 = be32(data, i + 4); x2 = be32(data, i + 8); x3 = be32(data, i + 12)
      encryptBlock(enc, x0 ^ c0, x1 ^ c1, x2 ^ c2, x3 ^ c3)
      c0 = out4[0] ^ p0
      c1 = out4[1] ^ p1
      c2 = out4[2] ^ p2
      c3 = out4[3] ^ p3
      put(out, i, c0)
      put(out, i + 4, c1)
      put(out, i + 8, c2)
      put(out, i + 12, c3)
      p0 = x0
      p1 = x1
      p2 = x2
      p3 = x3
    }
    return out
  }
  decryptIge(cipher: Uint8Array): Buffer {
    var n = cipher.length - (cipher.length % 16)
    var out = Buffer.alloc(n)
    var c0 = be32(this.iv, 0), c1 = be32(this.iv, 4), c2 = be32(this.iv, 8), c3 = be32(this.iv, 12)
    var p0 = be32(this.iv, 16), p1 = be32(this.iv, 20), p2 = be32(this.iv, 24), p3 = be32(this.iv, 28)
    var x0 = 0, x1 = 0, x2 = 0, x3 = 0
    var dec = this.k.dec
    for (var i = 0; i < n; i += 16) {
      x0 = be32(cipher, i); x1 = be32(cipher, i + 4); x2 = be32(cipher, i + 8); x3 = be32(cipher, i + 12)
      decryptBlock(dec, x0 ^ p0, x1 ^ p1, x2 ^ p2, x3 ^ p3)
      p0 = out4[0] ^ c0
      p1 = out4[1] ^ c1
      p2 = out4[2] ^ c2
      p3 = out4[3] ^ c3
      put(out, i, p0)
      put(out, i + 4, p1)
      put(out, i + 8, p2)
      put(out, i + 12, p3)
      c0 = x0
      c1 = x1
      c2 = x2
      c3 = x3
    }
    return out
  }
}
