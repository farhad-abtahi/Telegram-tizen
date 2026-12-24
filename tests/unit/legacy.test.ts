import { describe, expect, it } from 'vitest'
import { quirksFor, tizenVersion } from '../../src/legacy/platform'
import { decodeText } from '../../src/legacy/textdecoder'
import { plan } from '../../src/player/controller'
import { snapToKey } from '../../src/player/engines/mseEngine'

const UA = (v: string) => `Mozilla/5.0 (SMART-TV; Linux; Tizen ${v}) AppleWebKit/538.1 (KHTML, like Gecko) TV Safari/538.1`

describe('Tizen version', () => {
  it('reads it from the user agent', () => {
    expect(tizenVersion(UA('2.3'))).toBe(2.3)
    expect(tizenVersion(UA('2.4.0'))).toBe(2.4)
    expect(tizenVersion(UA('3.0'))).toBe(3)
    expect(tizenVersion('Mozilla/5.0 (X11; Linux x86_64) Chrome/140')).toBe(0)
  })
  it('leaves Tizen 4+ and desktop exactly as they were', () => {
    for (const v of [0, 4, 5.5, 9]) expect(quirksFor(v)).toEqual({ keyframeSeek: false, avplayHlsFirst: false, cacheBytes: 48 * 1024 * 1024, aheadPlaying: 60, aheadPaused: 150 })
    expect(quirksFor(3).keyframeSeek).toBe(true)
    expect(quirksFor(3).avplayHlsFirst).toBe(false)
  })
  it('.m3u8 goes to the TV player first on 2.x only', () => {
    const item = { mime: '', name: 'x', size: 0, kind: 'video' as const, url: 'https://a.b/c.m3u8' }
    expect(plan(item, { mse: true, avplay: true, preferred: 'auto' })).toEqual(['hls', 'avplay'])
    expect(plan(item, { mse: true, avplay: true, preferred: 'auto', avplayHlsFirst: true })).toEqual(['avplay', 'hls'])
  })
})

describe('TextDecoder replacement = the real one', () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i)
  it('windows-1256, every byte', () => expect(decodeText('windows-1256', all)).toBe(new TextDecoder('windows-1256').decode(all)))
  it('utf-8 text, BOM, emoji', () => {
    const b = new TextEncoder().encode('\ufeffسلام دنیا – 🎬 åäö')
    expect(decodeText('utf-8', b)).toBe(new TextDecoder('utf-8').decode(b))
  })
  it('utf-16 both ways', () => {
    const s = 'سلام 🎬'
    const le = new Uint8Array(s.length * 2)
    const be = new Uint8Array(s.length * 2)
    for (let i = 0; i < s.length; i++) {
      le[i * 2] = be[i * 2 + 1] = s.charCodeAt(i) & 255
      le[i * 2 + 1] = be[i * 2] = s.charCodeAt(i) >> 8
    }
    expect(decodeText('utf-16le', le)).toBe(s)
    expect(decodeText('utf-16be', be)).toBe(s)
  })
  it('random bytes: same text, and "fatal" throws exactly when the real one does', () => {
    let seed = 7
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    for (let n = 0; n < 4000; n++) {
      const b = Uint8Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => [0x41, 0x80, 0xbf, 0xc2, 0xe0, 0xa0, 0xed, 0x9f, 0xf0, 0x90, 0xf4, 0x8f, 0xff][Math.floor(rnd() * 13)])
      expect(decodeText('utf-8', b)).toBe(new TextDecoder('utf-8').decode(b))
      const throws = (f: () => unknown) => { try { f(); return false } catch { return true } }
      expect(throws(() => decodeText('utf-8', b, true))).toBe(throws(() => new TextDecoder('utf-8', { fatal: true }).decode(b)))
    }
  })
})

describe('seeking on key frames', () => {
  const keys = [0, 2, 4, 6, 8]
  const any = () => true
  it('lands on the key frame before the target', () => expect(snapToKey(keys, 1, 5.5, any)).toBe(4))
  it('skipping forward never stands still or goes back', () => {
    expect(snapToKey(keys, 4.5, 5.5, any)).toBe(6)
    expect(snapToKey(keys, 8.5, 9.5, any)).toBe(null)
  })
  it('back', () => expect(snapToKey(keys, 7, 3, any)).toBe(2))
  it('only key frames still in the buffer', () => expect(snapToKey(keys, 7, 3, (k) => k > 5)).toBe(null))
})
