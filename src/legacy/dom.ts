// DOM gaps of Tizen 2.3 / 2.4 (2013-era WebKit) and 3.0 (Chromium 47). Bundled into polyfills-legacy.js only
// (scripts/legacy/plugin.mjs), so newer TVs never load it. The JavaScript built-ins come from core-js.
import { decodeText } from './textdecoder'

type Any = Record<string, unknown>
const w = window as unknown as Any
const E = Element.prototype as unknown as Any

// ArrayBuffer is typeof 'object' in old WebKit, so `class MP4BoxBuffer extends ArrayBuffer` (mp4box.js) fails.
// A real function around it, sharing the prototype, can be subclassed and keeps `instanceof` working.
if (typeof ArrayBuffer !== 'function') {
  const Native = w.ArrayBuffer as ArrayBufferConstructor
  const Wrapped = function (n: number) {
    return new Native(n)
  } as unknown as ArrayBufferConstructor
  ;(Wrapped as unknown as Any).prototype = Native.prototype
  Wrapped.isView = Native.isView
  w.ArrayBuffer = Wrapped
}

if (!ArrayBuffer.isView) (ArrayBuffer as unknown as Any).isView = (x: unknown) => !!x && (x as { buffer?: unknown }).buffer instanceof ArrayBuffer

// Typed array methods, only where missing: the native ones are many times faster and every byte of video uses them.
type TA = Uint8Array
type Fn = (v: number, i: number, a: TA) => unknown
const like = (t: TA, n: number) => new ((Object.prototype.toString.call(t) === '[object Uint8Array]' ? Uint8Array : t.constructor) as Uint8ArrayConstructor)(n)
const generic = Array.prototype as unknown as Any
const own: Any = {
  fill(this: TA, v: number, from = 0, to = this.length) {
    var a = from < 0 ? Math.max(0, this.length + from) : from
    var b = to < 0 ? this.length + to : Math.min(to, this.length)
    for (; a < b; a++) this[a] = v
    return this
  },
  slice(this: TA, from?: number, to?: number) {
    const part = this.subarray(from || 0, to === undefined ? this.length : to)
    const out = like(this, part.length)
    out.set(part)
    return out
  },
  map(this: TA, f: Fn, self?: unknown) {
    const out = like(this, this.length)
    for (let i = 0; i < this.length; i++) out[i] = f.call(self, this[i], i, this) as number
    return out
  },
  filter(this: TA, f: Fn, self?: unknown) {
    const keep: number[] = []
    for (let i = 0; i < this.length; i++) if (f.call(self, this[i], i, this)) keep.push(this[i])
    const out = like(this, keep.length)
    out.set(keep)
    return out
  },
  toString: generic.toString,
}
for (const n of ['indexOf', 'lastIndexOf', 'forEach', 'join', 'reduce', 'reduceRight', 'some', 'every', 'find', 'findIndex', 'includes', 'reverse', 'sort', 'copyWithin', 'keys', 'entries', 'values', 'at']) own[n] = generic[n]
for (const name of ['Uint8Array', 'Int8Array', 'Uint8ClampedArray', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array']) {
  const C = w[name] as (Uint8ArrayConstructor & Any) | undefined
  if (!C) continue
  const P = C.prototype as unknown as Any
  const put = (o: object, k: string | symbol, value: unknown) => value && Object.defineProperty(o, k, { value, writable: true, configurable: true })
  for (const k in own) if (!(k in P) || (k === 'toString' && P.toString === Object.prototype.toString)) put(P, k, own[k])
  if (!P[Symbol.iterator as unknown as string]) put(P, Symbol.iterator, generic.values || generic[Symbol.iterator as unknown as string])
  if (!C.from) put(C, 'from', (src: ArrayLike<number>, f?: (v: number, i: number) => number) => new C(Array.from(src, f as never)))
  if (!C.of) put(C, 'of', (...v: number[]) => new C(v))
}

if (!E.matches) E.matches = E.webkitMatchesSelector || E.msMatchesSelector
if (!E.closest) {
  E.closest = function (this: Element, sel: string) {
    let n: Element | null = this
    while (n && n.nodeType === 1) {
      if (n.matches(sel)) return n
      n = n.parentNode as Element | null
    }
    return null
  }
}

// TextDecoder / TextEncoder: subtitles (UTF-8, UTF-16, Windows-1256) and mp4box.js
if (!w.TextDecoder) {
  w.TextDecoder = function (this: Any, label = 'utf-8', opts: { fatal?: boolean } = {}) {
    const enc = String(label).toLowerCase().replace(/^utf8$/, 'utf-8').replace(/^utf-16$/, 'utf-16le')
    this.encoding = enc
    this.fatal = !!opts.fatal
    this.decode = (b?: ArrayBuffer | ArrayBufferView) => {
      if (!b) return ''
      const v = b as ArrayBufferView
      return decodeText(enc, ArrayBuffer.isView(b) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(b as ArrayBuffer), !!opts.fatal)
    }
  }
}
if (!w.TextEncoder) {
  w.TextEncoder = function (this: Any) {
    this.encoding = 'utf-8'
    this.encode = (s = '') => {
      const bin = unescape(encodeURIComponent(s))
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
      return out
    }
  }
}

// classList.toggle(name, force): old WebKit ignores the second argument and just toggles
const probe = document.createElement('i')
if (probe.classList && (probe.classList.toggle('a', false), probe.classList.contains('a'))) {
  const proto = Object.getPrototypeOf(probe.classList) as { toggle: (n: string, f?: boolean) => boolean }
  const native = proto.toggle
  proto.toggle = function (this: DOMTokenList, name: string, force?: boolean) {
    if (force === undefined) return native.call(this, name)
    if (force) this.add(name)
    else this.remove(name)
    return force
  }
}

if (!w.requestAnimationFrame) w.requestAnimationFrame = w.webkitRequestAnimationFrame || ((f: (t: number) => void) => setTimeout(() => f(Date.now()), 16))
if (!w.cancelAnimationFrame) w.cancelAnimationFrame = w.webkitCancelAnimationFrame || clearTimeout
if (!w.URL && w.webkitURL) w.URL = w.webkitURL
const perf = (w.performance || (w.performance = {})) as { now?: () => number }
if (!perf.now) {
  const t0 = Date.now()
  perf.now = () => Date.now() - t0
}

// object-fit (missing before WebKit 538 / Chromium 31): pictures would be stretched. One listener lays out every <img>
// that fills its box (avatars, thumbnails, the photo viewer) from its natural size: "cover", or "contain" for .photo.
if (!('objectFit' in document.documentElement.style)) {
  document.addEventListener(
    'load',
    (ev) => {
      const img = ev.target as HTMLImageElement
      if (!img || img.tagName !== 'IMG' || !img.naturalWidth || !img.naturalHeight) return
      const contain = img.classList.contains('photo')
      const box = img.parentElement
      if (!box || (!contain && getComputedStyle(img).position !== 'absolute')) return
      const bw = box.clientWidth
      const bh = box.clientHeight
      if (!bw || !bh) return
      const kx = bw / img.naturalWidth
      const ky = bh / img.naturalHeight
      const k = contain ? Math.min(kx, ky) : Math.max(kx, ky)
      const iw = Math.round(img.naturalWidth * k)
      const ih = Math.round(img.naturalHeight * k)
      img.style.width = iw + 'px'
      img.style.height = ih + 'px'
      img.style.left = Math.round((bw - iw) / 2) + 'px'
      img.style.top = Math.round((bh - ih) / 2) + 'px'
    },
    true,
  )
}
