// WebSocket transport for GramJS, replacing its PromisedWebSockets:
//  - always wss:// (GramJS picks ws:// on port 80 unless the page itself is https, and a TV app page is file://);
//  - a connect timeout (a stuck handshake would otherwise hang the client forever);
//  - binaryType 'arraybuffer' and a chunk queue instead of re-concatenating the whole stream on every frame
//    (a 512 KB file chunk arrives in many frames);
//  - no global 'offline' listener per connection (GramJS adds one on every reconnect and never removes it).
import { Buffer } from 'buffer'
import { log } from '../../lib/log'

const CONNECT_TIMEOUT_MS = 12_000
const closedError = () => new Error('WebSocket was closed')

/** Test hook: lets the e2e tests and the diagnostics screen see which hosts were tried. */
export const socketStats = { opened: 0, failed: 0, lastUrl: '', lastError: '' }

export class TvWebSocket {
  private ws: WebSocket | null = null
  private chunks: Uint8Array[] = []
  private queued = 0
  private waiter: (() => void) | null = null
  closed = true

  async connect(port: number, ip: string, testServers = false): Promise<this> {
    this.chunks = []
    this.queued = 0
    this.closed = false
    const url = `wss://${ip}${port === 443 ? '' : ':' + port}/apiws${testServers ? '_test' : ''}`
    socketStats.lastUrl = url
    await new Promise<void>((resolve, reject) => {
      let settled = false
      let ws: WebSocket
      try {
        ws = new WebSocket(url, 'binary')
      } catch (e) {
        reject(e)
        return
      }
      ws.binaryType = 'arraybuffer'
      this.ws = ws
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        socketStats.failed++
        socketStats.lastError = 'connect timeout'
        log('tg socket', false, `connect timeout ${ip}`)
        try {
          ws.close()
        } catch {
          /* ignore */
        }
        this.markClosed()
        reject(new Error('WebSocket connect timeout'))
      }, CONNECT_TIMEOUT_MS)
      ws.onopen = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        socketStats.opened++
        resolve()
      }
      ws.onerror = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        socketStats.failed++
        socketStats.lastError = 'connect error'
        log('tg socket', false, `cannot reach ${ip}`)
        this.markClosed()
        reject(new Error('WebSocket connect error'))
      }
      ws.onclose = () => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(closedError())
        }
        this.markClosed()
      }
      ws.onmessage = (m: MessageEvent) => {
        if (this.ws !== ws) return
        const data = m.data instanceof ArrayBuffer ? new Uint8Array(m.data) : new Uint8Array(0)
        if (!data.length) return
        this.chunks.push(data)
        this.queued += data.length
        this.wake()
      }
    })
    return this
  }

  private markClosed() {
    this.closed = true
    this.wake()
  }

  private wake() {
    const w = this.waiter
    this.waiter = null
    if (w) w()
  }

  private take(n: number): Buffer {
    const out = Buffer.alloc(n)
    let got = 0
    while (got < n) {
      const c = this.chunks[0]
      const need = n - got
      if (c.length <= need) {
        out.set(c, got)
        got += c.length
        this.chunks.shift()
      } else {
        out.set(c.subarray(0, need), got)
        this.chunks[0] = c.subarray(need)
        got += need
      }
    }
    this.queued -= n
    return out
  }

  private async until(n: number) {
    while (this.queued < n) {
      if (this.closed) throw closedError()
      await new Promise<void>((r) => (this.waiter = r))
    }
  }

  async readExactly(n: number): Promise<Buffer> {
    await this.until(n)
    return this.take(n)
  }

  /** Up to n bytes, at least 1. */
  async read(n: number): Promise<Buffer> {
    await this.until(1)
    return this.take(Math.min(n, this.queued))
  }

  async readAll(): Promise<Buffer> {
    await this.until(1)
    return this.take(this.queued)
  }

  write(data: Uint8Array) {
    if (this.closed || !this.ws) throw closedError()
    this.ws.send(data as unknown as ArrayBuffer)
  }

  async close() {
    const ws = this.ws
    this.ws = null
    if (ws) {
      try {
        ws.close()
      } catch {
        /* ignore */
      }
    }
    this.markClosed()
  }

  toString() {
    return 'TvWebSocket'
  }
}
