// The two slow calculations of Telegram's key exchange, for engines without native BigInt (every Tizen before 6).
// GramJS does them with general big-number code: ~12 s on a desktop Chromium 47, so minutes on a TV, once per data
// center. Here: Montgomery multiplication on 14-bit limbs (every intermediate fits a signed 32-bit integer).
// Swapped in by vite.config.ts; checked against native BigInt in tests/unit/fastmath.test.ts.
import bigInt, { type BigInteger } from 'big-integer'

const BITS = 14
const BASE = 1 << BITS
const MASK = BASE - 1

function limbs(x: BigInteger, k: number): Int32Array {
  const d = x.toArray(BASE).value // most significant first
  const out = new Int32Array(k)
  for (let i = 0; i < d.length; i++) out[i] = d[d.length - 1 - i]
  return out
}

function fromLimbs(a: Int32Array): BigInteger {
  let hex = ''
  let acc = 0
  let n = 0
  for (let i = 0; i < a.length; i++) {
    acc |= a[i] << n
    n += BITS
    while (n >= 4) {
      hex = (acc & 15).toString(16) + hex
      acc >>>= 4
      n -= 4
    }
  }
  return bigInt((acc & 15).toString(16) + hex, 16)
}

class Montgomery {
  readonly k: number
  private readonly n: Int32Array
  private readonly inv: number
  private readonly t: Int32Array
  private readonly r2: Int32Array
  readonly one: Int32Array
  constructor(private readonly mod: BigInteger) {
    this.k = mod.toArray(BASE).value.length
    this.n = limbs(mod, this.k)
    // -n^-1 mod 2^14 (Newton)
    let x = 1
    for (let i = 0; i < 5; i++) x = (x * (2 - ((this.n[0] * x) & MASK))) & MASK
    this.inv = (BASE - x) & MASK
    this.t = new Int32Array(this.k + 1)
    const r = bigInt.one.shiftLeft(BITS * this.k).remainder(mod)
    this.one = limbs(r, this.k)
    this.r2 = limbs(r.multiply(r).remainder(mod), this.k)
  }
  into(x: BigInteger): Int32Array {
    const out = new Int32Array(this.k)
    this.mul(limbs(x.remainder(this.mod), this.k), this.r2, out)
    return out
  }
  outOf(a: Int32Array): BigInteger {
    const unit = new Int32Array(this.k)
    unit[0] = 1
    const out = new Int32Array(this.k)
    this.mul(a, unit, out)
    return fromLimbs(out)
  }
  /** out = a * b / R mod n (out may be a or b) */
  mul(a: Int32Array, b: Int32Array, out: Int32Array): void {
    // var: see fastaes.ts (old optimisers give up on let / const in hot loops)
    var n = this.n
    var t = this.t
    var k = this.k
    var inv = this.inv
    var i = 0, j = 0, c = 0, ai = 0, m = 0
    for (i = 0; i <= k; i++) t[i] = 0
    for (i = 0; i < k; i++) {
      ai = a[i]
      c = t[0] + ai * b[0]
      m = ((c & 16383) * inv) & 16383
      c = (c + m * n[0]) >> 14
      for (j = 1; j < k; j++) {
        c = c + t[j] + ai * b[j] + m * n[j]
        t[j - 1] = c & 16383
        c = c >> 14
      }
      c += t[k]
      t[k - 1] = c & 16383
      t[k] = c >> 14
    }
    // subtract n once when the result is not below it
    var over = t[k] > 0
    if (!over) {
      over = true
      for (i = k - 1; i >= 0; i--)
        if (t[i] !== n[i]) {
          over = t[i] > n[i]
          break
        }
    }
    c = 0
    for (i = 0; i < k; i++) {
      c += over ? t[i] - n[i] : t[i]
      out[i] = c & 16383
      c >>= 14
    }
  }
}

/** base ^ exp mod n */
export function modExp(base: BigInteger, exp: BigInteger, n: BigInteger): BigInteger {
  if (typeof BigInt === 'function' || n.isEven() || n.lesser(3) || base.isNegative() || exp.isNegative()) return base.modPow(exp, n)
  const M = new Montgomery(n)
  // 4-bit windows
  const pow: Int32Array[] = [M.one, M.into(base)]
  for (let i = 2; i < 16; i++) M.mul(pow[i - 1], pow[1], (pow[i] = new Int32Array(M.k)))
  const digits = exp.toArray(16).value
  const acc = new Int32Array(M.one)
  for (let i = 0; i < digits.length; i++) {
    if (i) for (let s = 0; s < 4; s++) M.mul(acc, acc, acc)
    if (digits[i]) M.mul(acc, pow[digits[i]], acc)
  }
  return M.outOf(acc)
}

/** Splits pq (two primes, < 2^64) with Pollard's rho, Brent's variant. */
export class Factorizator {
  static factorize(pq: BigInteger): { p: BigInteger; q: BigInteger } {
    if (pq.isEven()) return order(bigInt(2), pq.divide(2))
    const M = new Montgomery(pq)
    const k = M.k
    for (let seed = 1; ; seed++) {
      const c = M.into(bigInt(seed))
      const step = (y: Int32Array) => {
        M.mul(y, y, y)
        add(y, c, k)
        reduce(y, pqLimbs, k)
      }
      const pqLimbs = limbs(pq, k)
      let y = M.into(bigInt(seed + 1))
      let x = y
      let ys = y
      const q = new Int32Array(M.one)
      const d = new Int32Array(k)
      let g = bigInt.one
      for (let r = 1; g.equals(1); r *= 2) {
        x = new Int32Array(y)
        for (let i = 0; i < r; i++) step(y)
        for (let done = 0; done < r && g.equals(1); done += 128) {
          ys = new Int32Array(y)
          for (let i = 0; i < Math.min(128, r - done); i++) {
            step(y)
            absDiff(x, y, d, k)
            M.mul(q, d, q)
          }
          g = bigInt.gcd(fromLimbs(q), pq)
        }
      }
      if (g.equals(pq)) {
        // both factors fell into one batch: repeat it one step at a time
        g = bigInt.one
        y = ys
        for (let i = 0; i < 1e6 && g.equals(1); i++) {
          step(y)
          absDiff(x, y, d, k)
          g = bigInt.gcd(fromLimbs(d), pq)
        }
      }
      if (!g.equals(1) && !g.equals(pq)) return order(g, pq.divide(g))
    }
  }
}

const order = (a: BigInteger, b: BigInteger) => (a.lesser(b) ? { p: a, q: b } : { p: b, q: a })

function cmp(a: Int32Array, b: Int32Array, k: number): number {
  for (var i = k - 1; i >= 0; i--) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}
// a += b; the top limb may grow past 14 bits until reduce()
function add(a: Int32Array, b: Int32Array, k: number) {
  var c = 0
  for (var i = 0; i < k; i++) {
    c += a[i] + b[i]
    a[i] = i === k - 1 ? c : c & 16383
    c >>= 14
  }
}
function reduce(a: Int32Array, n: Int32Array, k: number) {
  if (cmp(a, n, k) < 0) return
  var c = 0
  for (var i = 0; i < k; i++) {
    c += a[i] - n[i]
    a[i] = c & 16383
    c >>= 14
  }
}
function absDiff(a: Int32Array, b: Int32Array, out: Int32Array, k: number) {
  var s = cmp(a, b, k) < 0 ? -1 : 1
  var c = 0
  for (var i = 0; i < k; i++) {
    c += s * (a[i] - b[i])
    out[i] = c & 16383
    c >>= 14
  }
}
