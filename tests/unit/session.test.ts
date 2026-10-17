import { describe, expect, it } from 'vitest'
import { AuthKey } from 'telegram/crypto/AuthKey'
import { Buffer } from 'buffer'
import { TvSession } from '../../src/tg/gram/session'

describe('TvSession keeps auth keys of other data centers', () => {
  it('stores, reloads, ignores GramJS clean-ups, forgets refused keys', async () => {
    const a = new TvSession('')
    a.setDC(2, 'venus.web.telegram.org', 443)
    const k = new AuthKey()
    await k.setKey(Buffer.alloc(256, 7))
    a.setAuthKey(k, 4)
    a.setAuthKey(undefined, 4) // what GramJS does when a download connection breaks
    expect(a.getAuthKey(4)?.getKey()?.length).toBe(256)

    const b = new TvSession('')
    b.setDC(2, 'venus.web.telegram.org', 443)
    await b.loadOthers()
    expect(Buffer.compare(b.getAuthKey(4)!.getKey()!, Buffer.alloc(256, 7))).toBe(0)
    expect(b.getAuthKey(5)).toBeUndefined()
    b.forget(4)
    const c = new TvSession('')
    await c.loadOthers()
    expect(c.getAuthKey(4)).toBeUndefined()
  })
})
