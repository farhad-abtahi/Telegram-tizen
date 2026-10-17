// CPU cost of the per-byte work of streaming, on the TV's engine: MTProto decryption (AES-IGE), the WebSocket
// obfuscation layer (AES-CTR), and remuxing. Run with CPU throttling to approximate the 2018 TV.
import '../../src/polyfills'
import '../../src/tg/gram/env'
import { IGE as GramIGE } from '@cryptography/aes'
import { CTR, IGE } from '../../src/tg/gram/fastaes'
import { createCipheriv } from 'telegram/crypto/crypto'
import { Buffer } from 'buffer'
import { sha256 } from '../../src/lib/sha'

const out: string[] = []
const say = (s: string) => {
  out.push(s)
  document.getElementById('out')!.textContent = out.join('\n')
}
function time(fn: () => void, n = 4): number {
  fn()
  const t0 = performance.now()
  for (let i = 0; i < n; i++) fn()
  return (performance.now() - t0) / n
}
const data = Buffer.alloc(512 * 1024)
for (let i = 0; i < data.length; i++) data[i] = (i * 31) & 255
const key = Buffer.alloc(32, 9)
const iv32 = Buffer.alloc(32, 5)
const iv16 = Buffer.alloc(16, 5)
const ige = time(() => new IGE(key, iv32).decryptIge(data))
const ctr = time(() => new CTR(key, iv16).encrypt(data))
say(`fast (as built): ige-decrypt-512K=${ige.toFixed(1)}ms ctr-512K=${ctr.toFixed(1)}ms`)
const oldIge = time(() => new GramIGE(key, iv32).decrypt(data))
const oldCtr = time(() => createCipheriv('AES-256-CTR', key, iv16).encrypt(data))
say(`GramJS originals: ige-decrypt-512K=${oldIge.toFixed(1)}ms ctr-512K=${oldCtr.toFixed(1)}ms`)
say(`MB/s of video this costs one core fully: ${(0.5 / ((ige + ctr) / 1000)).toFixed(1)}`)
const shaJs = time(() => sha256(data))
say(`sha256-512K js=${shaJs.toFixed(1)}ms`)
const t0 = performance.now()
const subtle = (crypto as unknown as { subtle: { digest(a: string, d: Uint8Array): Promise<ArrayBuffer> } }).subtle
Promise.all([0, 1, 2, 3].map(() => subtle.digest('SHA-256', data))).then(() => {
  say(`sha256-512K subtle=${((performance.now() - t0) / 4).toFixed(1)}ms`)
  say('DONE')
})
