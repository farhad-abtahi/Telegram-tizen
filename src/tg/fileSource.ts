// Random-access reader for one Telegram file, built for playback that must not give up:
//  - fixed 512 KB chunks (offset and limit always satisfy upload.getFile's alignment rules);
//  - a read-ahead window from the playback head, fetched by a few parallel requests;
//  - every chunk is retried until it arrives (backoff, FLOOD_WAIT honoured, expired file references refreshed
//    from the message, data-center moves followed). Only "gone" / "logged out" errors are fatal;
//  - an LRU cache, so seeking back and re-reading headers do not download twice;
//  - status + speed for the player's on-screen info.
import { isTgError, TgError, toTgError } from './errors'
import type { FileLoc } from './types'

export const CHUNK = 512 * 1024

export type ChunkFetcher = {
  downloadChunk(loc: FileLoc, offset: number, limit: number, timeoutMs: number): Promise<Uint8Array>
  /** Fresh file location (new file_reference) from the message itself. */
  refreshFile(loc: FileLoc): Promise<FileLoc>
}

export type SourceStatus = {
  /** consecutive failures of the chunk the player waits for (0 = healthy) */
  failures: number
  lastError?: string
  /** seconds Telegram asked us to wait (flood wait), 0 when none */
  floodWait: number
  /** bytes per second, moving average (0 until known) */
  speed: number
  /** chunks being downloaded right now */
  inflight: number
}

export type SourceOptions = {
  /** chunks to keep fetched ahead of the read head */
  ahead?: number
  /** parallel requests */
  parallel?: number
  /** cache size in bytes */
  cacheBytes?: number
  /** clock + timers (tests) */
  now?: () => number
}

type Waiter = { resolve: (b: Uint8Array) => void; reject: (e: unknown) => void }

const BACKOFF_MS = [300, 1000, 2000, 4000, 8000, 10000]
const MIN_TIMEOUT_MS = 15000
const MAX_TIMEOUT_MS = 60000

export class FileSource {
  readonly size: number
  private loc: FileLoc
  private readonly fetcher: ChunkFetcher
  private readonly cache = new Map<number, Uint8Array>()
  private cacheBytes = 0
  private readonly inflight = new Set<number>()
  private readonly waiters = new Map<number, Waiter[]>()
  private readonly retryAt = new Map<number, number>()
  private readonly attempts = new Map<number, number>()
  private head = 0
  private ahead: number
  private parallel: number
  private readonly maxCache: number
  private dead: TgError | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private refreshing: Promise<void> | null = null
  /** expired-reference errors since the last successful chunk (a fresh reference that still fails = gone) */
  private refErrors = 0
  private floodUntil = 0
  private speed = 0
  private lastError = ''
  private listeners = new Set<(s: SourceStatus) => void>()
  private readonly now: () => number
  private readonly lastChunk: number
  /** total bytes downloaded (diagnostics) */
  fetched = 0

  constructor(loc: FileLoc, size: number, fetcher: ChunkFetcher, opts: SourceOptions = {}) {
    this.loc = loc
    this.size = size
    this.fetcher = fetcher
    this.ahead = opts.ahead ?? 8
    this.parallel = opts.parallel ?? 3
    this.maxCache = Math.max(opts.cacheBytes ?? 48 * 1024 * 1024, (this.ahead + this.parallel + 4) * CHUNK)
    this.now = opts.now ?? (() => Date.now())
    this.lastChunk = Math.max(0, Math.ceil(size / CHUNK) - 1)
  }

  get location() {
    return this.loc
  }

  /** The error that ended this source (file gone, logged out), or null while it works. */
  get failure(): TgError | null {
    return this.dead && this.dead.kind !== 'cancelled' ? this.dead : null
  }

  /** Where playback reads now: the window ahead of it is kept downloading. */
  setHead(offset: number) {
    this.head = Math.max(0, Math.min(this.lastChunk, Math.floor(offset / CHUNK)))
    this.pump()
  }

  setAhead(chunks: number) {
    this.ahead = Math.max(1, chunks)
    this.pump()
  }

  /** Bytes [offset, offset+length) (clipped to the file). Waits (and retries) as long as it takes, unless the file is gone. */
  async read(offset: number, length: number): Promise<Uint8Array> {
    if (this.dead) throw this.dead
    const end = Math.min(this.size, offset + length)
    if (offset >= end) return new Uint8Array(0)
    const first = Math.floor(offset / CHUNK)
    const last = Math.floor((end - 1) / CHUNK)
    const parts = await Promise.all(range(first, last).map((i) => this.chunk(i)))
    if (parts.length === 1) {
      const c = parts[0]
      return c.subarray(offset - first * CHUNK, end - first * CHUNK)
    }
    const out = new Uint8Array(end - offset)
    let pos = 0
    parts.forEach((c, k) => {
      const from = k === 0 ? offset - first * CHUNK : 0
      const to = k === parts.length - 1 ? end - (first + k) * CHUNK : c.length
      out.set(c.subarray(from, to), pos)
      pos += to - from
    })
    return out
  }

  /** True when the bytes are already here (no network needed). */
  has(offset: number, length: number): boolean {
    const end = Math.min(this.size, offset + length)
    for (let i = Math.floor(offset / CHUNK); i <= Math.floor((end - 1) / CHUNK); i++) if (!this.cache.has(i)) return false
    return true
  }

  status(): SourceStatus {
    const waitingFor = [...this.waiters.keys()]
    const failures = waitingFor.reduce((m, i) => Math.max(m, this.attempts.get(i) ?? 0), 0)
    return {
      failures,
      lastError: this.lastError || undefined,
      floodWait: Math.max(0, Math.ceil((this.floodUntil - this.now()) / 1000)),
      speed: this.speed,
      inflight: this.inflight.size,
    }
  }

  onStatus(fn: (s: SourceStatus) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  destroy() {
    if (this.dead) return
    this.dead = new TgError('cancelled', 'source closed')
    if (this.timer) clearTimeout(this.timer)
    this.waiters.forEach((ws) => ws.forEach((w) => w.reject(this.dead)))
    this.waiters.clear()
    this.cache.clear()
    this.cacheBytes = 0
    this.listeners.clear()
  }

  private chunk(i: number): Promise<Uint8Array> {
    const c = this.cache.get(i)
    if (c) {
      // LRU touch
      this.cache.delete(i)
      this.cache.set(i, c)
      return Promise.resolve(c)
    }
    return new Promise<Uint8Array>((resolve, reject) => {
      const list = this.waiters.get(i) ?? []
      list.push({ resolve, reject })
      this.waiters.set(i, list)
      this.pump()
    })
  }

  // Start downloads while there is a free slot: first the chunks a reader is waiting for, then the read-ahead window.
  private pump() {
    // while a fresh file reference is being fetched, requests with the old one would only fail
    if (this.dead || this.refreshing) return
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const now = this.now()
    let soonest = Infinity
    while (this.inflight.size < this.parallel) {
      const pick = this.nextNeeded(now)
      if (pick.index < 0) {
        soonest = pick.retry
        break
      }
      this.start(pick.index)
    }
    if (soonest < Infinity) this.timer = setTimeout(() => this.pump(), Math.max(10, soonest - now))
  }

  private nextNeeded(now: number): { index: number; retry: number } {
    let retry = Infinity
    const ok = (i: number) => {
      if (i < 0 || i > this.lastChunk || this.cache.has(i) || this.inflight.has(i)) return false
      const at = Math.max(this.retryAt.get(i) ?? 0, this.floodUntil)
      if (at > now) {
        retry = Math.min(retry, at)
        return false
      }
      return true
    }
    const waited = [...this.waiters.keys()].sort((a, b) => a - b)
    for (const i of waited) if (ok(i)) return { index: i, retry }
    for (let i = this.head; i <= Math.min(this.lastChunk, this.head + this.ahead); i++) if (ok(i)) return { index: i, retry }
    return { index: -1, retry }
  }

  private timeoutMs() {
    // 3x the time the measured speed needs for one chunk, within bounds.
    if (!this.speed) return MIN_TIMEOUT_MS * 2
    return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, ((CHUNK / this.speed) * 3000) | 0))
  }

  private start(i: number) {
    this.inflight.add(i)
    const t0 = this.now()
    const loc = this.loc
    const offset = i * CHUNK
    this.fetcher
      .downloadChunk(loc, offset, CHUNK, this.timeoutMs())
      .then(
        (bytes) => {
          if (this.dead) return
          const expected = Math.min(CHUNK, this.size - offset)
          if (bytes.length < expected) throw new TgError('other', `short chunk ${bytes.length}/${expected} at ${offset}`)
          const data = bytes.length > expected ? bytes.subarray(0, expected) : bytes
          const ms = Math.max(1, this.now() - t0)
          const bps = (data.length * 1000) / ms
          this.speed = this.speed ? this.speed * 0.7 + bps * 0.3 : bps
          this.fetched += data.length
          this.attempts.delete(i)
          this.retryAt.delete(i)
          this.refErrors = 0
          this.store(i, data)
          const ws = this.waiters.get(i)
          this.waiters.delete(i)
          ws?.forEach((w) => w.resolve(data))
        },
      )
      .catch((e) => this.failed(i, e, loc))
      .then(() => {
        this.inflight.delete(i)
        this.emit()
        this.pump()
      })
  }

  private failed(i: number, raw: unknown, used: FileLoc) {
    if (this.dead) return
    const e = toTgError(raw)
    if (e.kind === 'ref' && used.ref !== this.loc.ref) {
      // sent with a reference that has been replaced meanwhile: just try again with the new one
      this.retryAt.set(i, this.now())
      return
    }
    this.lastError = `${e.kind}: ${e.message}`.slice(0, 120)
    const n = (this.attempts.get(i) ?? 0) + 1
    this.attempts.set(i, n)
    if (e.kind === 'ref') this.refErrors++
    if (e.kind === 'gone' || e.kind === 'auth' || e.kind === 'badInput' || (e.kind === 'ref' && this.refErrors > 6)) {
      this.fail(e)
      return
    }
    if (e.kind === 'flood') {
      this.floodUntil = this.now() + Math.min(e.wait, 300) * 1000
      return
    }
    if (e.kind === 'migrate' && e.dc) {
      this.loc = { ...this.loc, dcId: e.dc }
      return
    }
    if (e.kind === 'ref') {
      this.refreshRef()
      this.retryAt.set(i, this.now() + 200)
      return
    }
    this.retryAt.set(i, this.now() + BACKOFF_MS[Math.min(n - 1, BACKOFF_MS.length - 1)])
  }

  private refreshRef() {
    if (this.refreshing) return
    this.refreshing = this.fetcher
      .refreshFile(this.loc)
      .then((loc) => {
        this.loc = loc
      })
      .catch((e) => {
        if (isTgError(e, 'gone') || isTgError(e, 'auth')) this.fail(toTgError(e))
      })
      .then(() => {
        this.refreshing = null
        this.pump()
      })
  }

  private fail(e: TgError) {
    if (this.dead) return
    this.dead = e
    this.waiters.forEach((ws) => ws.forEach((w) => w.reject(e)))
    this.waiters.clear()
    this.emit()
  }

  private store(i: number, data: Uint8Array) {
    this.cache.set(i, data)
    this.cacheBytes += data.length
    if (this.cacheBytes <= this.maxCache) return
    // Evict least recently used chunks, but never the read-ahead window or a chunk someone waits for.
    for (const [k, v] of this.cache) {
      if (this.cacheBytes <= this.maxCache) break
      if (k >= this.head && k <= this.head + this.ahead) continue
      if (this.waiters.has(k)) continue
      this.cache.delete(k)
      this.cacheBytes -= v.length
    }
  }

  private emit() {
    if (!this.listeners.size) return
    const s = this.status()
    this.listeners.forEach((l) => l(s))
  }
}

function range(a: number, b: number) {
  const out: number[] = []
  for (let i = a; i <= b; i++) out.push(i)
  return out
}
