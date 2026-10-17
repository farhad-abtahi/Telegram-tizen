// Chromium 56 smoke: GramJS's crypto, TL schema and client construction work on the TV's engine.
// (Telegram itself is unreachable from the sandbox, so connecting is only checked up to the WebSocket URL.)
import '../../src/polyfills'
import '../../src/tg/gram/env'
import { Api, TelegramClient } from 'telegram'
import { IGE } from 'telegram/crypto/IGE'
import { Factorizator } from 'telegram/crypto/Factorizator'
import { sha256, generateRandomBytes } from 'telegram/Helpers'
import { Buffer } from 'buffer'
import bigInt from 'big-integer'
import { TvWebSocket, socketStats } from '../../src/tg/gram/socket'
import { TvSession } from '../../src/tg/gram/session'
import { AuthKey } from 'telegram/crypto/AuthKey'

const out: string[] = []
const say = (s: string) => {
  out.push(s)
  document.getElementById('out')!.textContent = out.join('\n')
}
async function main() {
  const t0 = Date.now()
  const key = Buffer.from(generateRandomBytes(32))
  const iv = Buffer.from(generateRandomBytes(32))
  const plain = Buffer.alloc(512 * 1024)
  for (let i = 0; i < plain.length; i++) plain[i] = (i * 7919) & 255
  const t1 = Date.now()
  const enc = new IGE(key, iv).encryptIge(plain)
  const t2 = Date.now()
  const dec = new IGE(key, iv).decryptIge(enc)
  const t3 = Date.now()
  say(`ige ok=${Buffer.compare(dec, plain) === 0} enc512K=${t2 - t1}ms dec512K=${t3 - t2}ms`)
  const h = await sha256(Buffer.from('abc'))
  say(`sha256 ok=${h.toString('hex') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'}`)
  const pq = bigInt('1724114033281923457')
  const f = Factorizator.factorize(pq)
  say(`factorize ok=${f.p.multiply(f.q).equals(pq)}`)
  const req = new Api.messages.GetDialogs({ offsetDate: 0, offsetId: 0, offsetPeer: new Api.InputPeerEmpty(), limit: 20, hash: bigInt(0) })
  say(`tl bytes=${req.getBytes().length}`)
  const subtle = typeof crypto !== 'undefined' && !!(crypto as unknown as { subtle?: unknown }).subtle
  say(`subtle=${subtle} protocol=${location.protocol}`)
  const session = new TvSession('')
  session.setDC(2, 'venus.web.telegram.org', 443)
  const ak = new AuthKey()
  await ak.setKey(Buffer.alloc(256, 3))
  session.setAuthKey(ak, 4)
  const again = new TvSession('')
  await again.loadOthers()
  say(`dc keys kept=${!!again.getAuthKey(4)}`)
  again.forget(4)
  const client = new TelegramClient(new TvSession(''), 12345, '0123456789abcdef0123456789abcdef', {
    connectionRetries: 1,
    useWSS: true,
    networkSocket: TvWebSocket as never,
    deviceModel: 'smoke',
  })
  client.setLogLevel('none' as never)
  const conn = client.connect().then(() => 'connected', (e: Error) => 'connect failed: ' + e.message)
  const r = await Promise.race([conn, new Promise<string>((res) => setTimeout(() => res('still trying'), 4000))])
  say(`connect: ${r}; url=${socketStats.lastUrl}`)
  say(`DONE in ${Date.now() - t0}ms`)
  void client.disconnect().catch(() => undefined)
}
main().catch((e) => say('FAIL ' + (e && e.stack ? e.stack : e)))
