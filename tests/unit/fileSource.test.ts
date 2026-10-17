import { describe, expect, it } from 'vitest'
import { TgError } from '../../src/tg/errors'
import { CHUNK, FileSource, type ChunkFetcher } from '../../src/tg/fileSource'
import type { FileLoc } from '../../src/tg/types'

const loc: FileLoc = { kind: 'document', id: '1', accessHash: '2', ref: 'r0', dcId: 2, chatId: '10', msgId: 5 }
const SIZE = CHUNK * 5 + 1234
const file = new Uint8Array(SIZE).map((_, i) => (i * 31 + 7) & 255)

type Script = (call: number, loc: FileLoc, offset: number) => Error | null

function fetcher(script: Script = () => null) {
  let calls = 0
  let maxParallel = 0
  let inflight = 0
  const seen: { offset: number; dc: number; ref: string }[] = []
  const f: ChunkFetcher & { calls: () => number; maxParallel: () => number; seen: typeof seen; refreshes: number } = {
    refreshes: 0,
    calls: () => calls,
    maxParallel: () => maxParallel,
    seen,
    async downloadChunk(l, offset, limit) {
      expect(offset % CHUNK).toBe(0)
      expect(limit).toBe(CHUNK)
      calls++
      inflight++
      maxParallel = Math.max(maxParallel, inflight)
      seen.push({ offset, dc: l.dcId, ref: l.ref })
      await new Promise((r) => setTimeout(r, 2))
      inflight--
      const err = script(calls, l, offset)
      if (err) throw err
      return file.slice(offset, offset + limit)
    },
    async refreshFile(l) {
      f.refreshes++
      return { ...l, ref: 'r' + f.refreshes }
    },
  }
  return f
}

describe('FileSource', () => {
  it('reads across chunk borders and the short last chunk', async () => {
    const f = fetcher()
    const s = new FileSource(loc, SIZE, f, { ahead: 1, parallel: 2 })
    const a = await s.read(CHUNK - 10, 20)
    expect([...a]).toEqual([...file.slice(CHUNK - 10, CHUNK + 10)])
    const tail = await s.read(SIZE - 100, 1000)
    expect(tail.length).toBe(100)
    expect([...tail]).toEqual([...file.slice(SIZE - 100)])
    s.destroy()
  })

  it('never exceeds the parallel limit and prefetches the window', async () => {
    const f = fetcher()
    const s = new FileSource(loc, SIZE, f, { ahead: 5, parallel: 2 })
    s.setHead(0)
    await new Promise((r) => setTimeout(r, 60))
    expect(f.maxParallel()).toBeLessThanOrEqual(2)
    expect(s.has(0, SIZE)).toBe(true)
    s.destroy()
  })

  it('retries network errors and timeouts until the chunk arrives', async () => {
    const f = fetcher((n) => (n <= 3 ? new TgError(n % 2 ? 'timeout' : 'network', 'boom') : null))
    const s = new FileSource(loc, SIZE, f, { ahead: 0, parallel: 1 })
    const t0 = Date.now()
    const b = await s.read(0, 10)
    expect([...b]).toEqual([...file.slice(0, 10)])
    expect(f.calls()).toBe(4)
    expect(Date.now() - t0).toBeGreaterThan(300 + 1000 + 2000 - 50)
    s.destroy()
  }, 10000)

  it('refreshes an expired file reference and continues with the new one', async () => {
    const f = fetcher((_, l) => (l.ref === 'r0' ? Object.assign(new Error('x'), { errorMessage: 'FILE_REFERENCE_EXPIRED' }) : null))
    const s = new FileSource(loc, SIZE, f, { ahead: 0, parallel: 1 })
    await s.read(CHUNK * 2, 10)
    expect(f.refreshes).toBe(1)
    expect(s.location.ref).toBe('r1')
    expect(f.seen[f.seen.length - 1].ref).toBe('r1')
    s.destroy()
  })

  it('regression: parallel read-ahead with an expired reference refreshes once and never gives up', async () => {
    let refreshes = 0
    const size = CHUNK * 20
    const f: ChunkFetcher = {
      async downloadChunk(l, o, n) {
        await new Promise((r) => setTimeout(r, 20))
        if (l.ref === 'old') throw Object.assign(new Error('x'), { errorMessage: 'FILE_REFERENCE_EXPIRED' })
        return new Uint8Array(Math.min(n, size - o))
      },
      async refreshFile(l) {
        refreshes++
        await new Promise((r) => setTimeout(r, 100))
        return { ...l, ref: 'new' }
      },
    }
    const s = new FileSource({ ...loc, ref: 'old' }, size, f, { ahead: 8, parallel: 4 })
    s.setHead(0)
    expect((await s.read(0, 16)).length).toBe(16)
    expect(refreshes).toBe(1)
    s.destroy()
  })

  it('follows FILE_MIGRATE to the right data center', async () => {
    const f = fetcher((_, l) => (l.dcId === 2 ? Object.assign(new Error('x'), { errorMessage: 'FILE_MIGRATE_4' }) : null))
    const s = new FileSource(loc, SIZE, f, { ahead: 0, parallel: 1 })
    await s.read(0, 10)
    expect(s.location.dcId).toBe(4)
    s.destroy()
  })

  it('waits out FLOOD_WAIT before asking again', async () => {
    const f = fetcher((n) => (n === 1 ? Object.assign(new Error('x'), { errorMessage: 'FLOOD_WAIT_1' }) : null))
    const s = new FileSource(loc, SIZE, f, { ahead: 0, parallel: 1 })
    const t0 = Date.now()
    await s.read(0, 10)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(990)
    s.destroy()
  })

  it('fails reads at once when the file is gone', async () => {
    const f = fetcher(() => Object.assign(new Error('x'), { errorMessage: 'MESSAGE_ID_INVALID' }))
    const s = new FileSource(loc, SIZE, f, { ahead: 0, parallel: 1 })
    await expect(s.read(0, 10)).rejects.toMatchObject({ kind: 'gone' })
    await expect(s.read(CHUNK, 10)).rejects.toMatchObject({ kind: 'gone' })
    s.destroy()
  })

  it('destroy rejects pending readers', async () => {
    const f = fetcher(() => new TgError('network', 'down'))
    const s = new FileSource(loc, SIZE, f, { ahead: 0, parallel: 1 })
    const p = s.read(0, 10)
    setTimeout(() => s.destroy(), 20)
    await expect(p).rejects.toMatchObject({ kind: 'cancelled' })
  })

  it('keeps the cache bounded', async () => {
    const big = CHUNK * 40
    const data = new Uint8Array(big)
    const f: ChunkFetcher = { downloadChunk: async (_l, o, n) => data.slice(o, o + n), refreshFile: async (l) => l }
    const s = new FileSource(loc, big, f, { ahead: 2, parallel: 2, cacheBytes: CHUNK * 8 })
    for (let i = 0; i < 40; i++) {
      s.setHead(i * CHUNK)
      await s.read(i * CHUNK, 10)
    }
    expect((s as unknown as { cacheBytes: number }).cacheBytes).toBeLessThanOrEqual(CHUNK * 9)
    s.destroy()
  })
})
