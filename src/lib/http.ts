// HTTP for video links: a probe (what is behind this address, how big is it) and a ChunkFetcher so a direct link
// streams through the same FileSource + MSE engine as Telegram files (retries, read-ahead, seeking).
// XMLHttpRequest, not fetch: works the same on the TV's Chromium 56 and gives a timeout.
import { TgError } from '../tg/errors'
import type { ChunkFetcher } from '../tg/fileSource'
import type { FileLoc } from '../tg/types'

export type Probe = { type: string; size: number; ok: boolean; status: number }

function xhr(url: string, opts: { method?: string; range?: string; timeout: number; body?: boolean }): Promise<XMLHttpRequest> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open(opts.method ?? 'GET', url, true)
    x.timeout = opts.timeout
    if (opts.body) x.responseType = 'arraybuffer'
    if (opts.range) x.setRequestHeader('Range', opts.range)
    x.onload = () => resolve(x)
    x.onerror = () => reject(new TgError('network', `cannot reach ${host(url)}`))
    x.ontimeout = () => reject(new TgError('timeout', `${host(url)}: no answer`))
    x.send()
  })
}

export const host = (url: string) => (/^[a-z]+:\/\/([^/?#]+)/i.exec(url) || [])[1] || url

/** First byte of the link: content type and total size (when the server tells). */
export async function probe(url: string): Promise<Probe> {
  const x = await xhr(url, { range: 'bytes=0-0', timeout: 12000, body: true })
  const type = (x.getResponseHeader('Content-Type') || '').toLowerCase()
  const cr = /\/(\d+)\s*$/.exec(x.getResponseHeader('Content-Range') || '')
  const len = Number(x.getResponseHeader('Content-Length') || 0)
  const size = cr ? Number(cr[1]) : x.status === 200 ? len : 0
  return { type, size, ok: x.status >= 200 && x.status < 300, status: x.status }
}

export function isVideoType(type: string): boolean {
  return /^video\/|^audio\/|mpegurl|octet-stream|matroska|mp2t/.test(type)
}

export const httpFetcher: ChunkFetcher = {
  async downloadChunk(loc: FileLoc, offset: number, limit: number, timeoutMs: number) {
    const x = await xhr(loc.id, { range: `bytes=${offset}-${offset + limit - 1}`, timeout: timeoutMs, body: true })
    if (x.status === 404 || x.status === 410) throw new TgError('gone', `HTTP ${x.status}: the link no longer works`)
    if (x.status === 403 || x.status === 401) throw new TgError('gone', `HTTP ${x.status}: the link is not allowed (expired or protected)`)
    if (x.status !== 206 && !(x.status === 200 && offset === 0)) throw new TgError('network', `HTTP ${x.status}`)
    const b = new Uint8Array(x.response as ArrayBuffer)
    // a server that ignores Range sends the whole file: cut out our part
    return x.status === 200 && b.length > limit ? b.subarray(offset, offset + limit) : b
  },
  async refreshFile(loc: FileLoc) {
    return loc
  },
}
