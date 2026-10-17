// Small big-endian byte helpers for writing ISO-BMFF boxes.

export function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0
  for (const p of parts) n += p.length
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export class W {
  private buf: Uint8Array
  private v: DataView
  pos = 0
  constructor(size = 256) {
    this.buf = new Uint8Array(size)
    this.v = new DataView(this.buf.buffer)
  }
  private room(n: number) {
    if (this.pos + n <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.pos + n) size *= 2
    const b = new Uint8Array(size)
    b.set(this.buf)
    this.buf = b
    this.v = new DataView(b.buffer)
  }
  u8(x: number) {
    this.room(1)
    this.v.setUint8(this.pos, x & 255)
    this.pos += 1
    return this
  }
  u16(x: number) {
    this.room(2)
    this.v.setUint16(this.pos, x & 0xffff)
    this.pos += 2
    return this
  }
  u24(x: number) {
    return this.u8(x >>> 16).u16(x & 0xffff)
  }
  u32(x: number) {
    this.room(4)
    this.v.setUint32(this.pos, x >>> 0)
    this.pos += 4
    return this
  }
  i32(x: number) {
    this.room(4)
    this.v.setInt32(this.pos, x | 0)
    this.pos += 4
    return this
  }
  u64(x: number) {
    const hi = Math.floor(x / 0x100000000)
    return this.u32(hi).u32(x - hi * 0x100000000)
  }
  bytes(b: Uint8Array | number[]) {
    this.room(b.length)
    this.buf.set(b, this.pos)
    this.pos += b.length
    return this
  }
  zeros(n: number) {
    this.room(n)
    this.buf.fill(0, this.pos, this.pos + n)
    this.pos += n
    return this
  }
  str(s: string) {
    for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i))
    return this
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.pos)
  }
}

export function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(payload)
  const w = new W(8 + body.length)
  w.u32(8 + body.length).str(type).bytes(body)
  return w.done()
}

export function fullBox(type: string, version: number, flags: number, ...payload: Uint8Array[]): Uint8Array {
  const head = new W(4).u8(version).u24(flags).done()
  return box(type, head, ...payload)
}

export const hex2 = (n: number) => (n < 16 ? '0' : '') + n.toString(16).toUpperCase()

/** Bit reader (MSB first) for codec headers. */
export class Bits {
  private bit = 0
  constructor(private readonly b: Uint8Array, start = 0) {
    this.bit = start * 8
  }
  get pos() {
    return this.bit
  }
  read(n: number): number {
    let v = 0
    for (let i = 0; i < n; i++) {
      const byte = this.b[this.bit >> 3] ?? 0
      v = v * 2 + ((byte >> (7 - (this.bit & 7))) & 1)
      this.bit++
    }
    return v
  }
  skip(n: number) {
    this.bit += n
  }
}
