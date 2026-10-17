// The few newer built-ins this app relies on, for Chrome 56 (Tizen 4.0). Kept tiny on purpose
// (no core-js): add to this file only what the code really uses, and re-run `npm run test:chrome56`.
/* eslint-disable no-extend-native */
type AnyProto = Record<string, unknown>
const def = (proto: object, name: string, fn: unknown) => {
  if (!(name in proto)) Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true })
}

if (typeof (window as unknown as { globalThis?: unknown }).globalThis === 'undefined') (window as unknown as { globalThis: unknown }).globalThis = window

def(String.prototype, 'padStart', function (this: string, len: number, pad = ' ') {
  let s = String(this)
  const fill = String(pad)
  if (!fill) return s
  while (s.length < len) s = fill + s
  const extra = s.length - len
  return extra > 0 && fill.length > 1 ? s.slice(extra) : s
})
def(String.prototype, 'padEnd', function (this: string, len: number, pad = ' ') {
  let s = String(this)
  const fill = String(pad)
  if (!fill) return s
  while (s.length < len) s += fill
  return s.slice(0, Math.max(len, String(this).length))
})
def(String.prototype, 'trimStart', function (this: string) {
  return String(this).replace(/^\s+/, '')
})
def(String.prototype, 'trimEnd', function (this: string) {
  return String(this).replace(/\s+$/, '')
})
def(Array.prototype, 'flat', function (this: unknown[], depth = 1) {
  const out: unknown[] = []
  const walk = (a: unknown[], d: number) => a.forEach((x) => (Array.isArray(x) && d > 0 ? walk(x, d - 1) : out.push(x)))
  walk(this, depth)
  return out
})
def(Array.prototype, 'flatMap', function (this: unknown[], fn: (v: unknown, i: number, a: unknown[]) => unknown) {
  const out: unknown[] = []
  this.forEach((v, i, a) => {
    const r = fn(v, i, a)
    if (Array.isArray(r)) out.push(...r)
    else out.push(r)
  })
  return out
})
def(Object, 'fromEntries', function (entries: Iterable<[string, unknown]>) {
  const o: Record<string, unknown> = {}
  for (const [k, v] of entries as unknown as [string, unknown][]) o[k] = v
  return o
})
def(Promise.prototype as unknown as AnyProto, 'finally', function (this: Promise<unknown>, fn: () => unknown) {
  const run = () => (typeof fn === 'function' ? fn() : undefined)
  return this.then(
    (v) => Promise.resolve(run()).then(() => v),
    (e) => Promise.resolve(run()).then(() => Promise.reject(e)),
  )
})

// AbortController (Chrome 66+). TanStack Query creates one for every fetch; without it queries
// never start. fetch() on Chrome 56 ignores the signal, so request timeouts are enforced by racing
// timers (see api/client.ts), not by aborting.
if (typeof (window as unknown as { AbortController?: unknown }).AbortController === 'undefined') {
  class Signal {
    aborted = false
    reason: unknown = undefined
    onabort: ((e: unknown) => void) | null = null
    private ls: ((e: unknown) => void)[] = []
    addEventListener(type: string, fn: (e: unknown) => void) {
      if (type === 'abort') this.ls.push(fn)
    }
    removeEventListener(type: string, fn: (e: unknown) => void) {
      if (type === 'abort') this.ls = this.ls.filter((f) => f !== fn)
    }
    dispatchEvent(e: unknown) {
      this.onabort?.(e)
      this.ls.slice().forEach((f) => f(e))
      return true
    }
    throwIfAborted() {
      if (this.aborted) throw this.reason
    }
  }
  class Controller {
    signal = new Signal()
    abort(reason?: unknown) {
      if (this.signal.aborted) return
      this.signal.aborted = true
      this.signal.reason = reason ?? new Error('AbortError')
      this.signal.dispatchEvent({ type: 'abort', target: this.signal })
    }
  }
  const w = window as unknown as Record<string, unknown>
  w.AbortController = Controller
  w.AbortSignal = Signal
}
