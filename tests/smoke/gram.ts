// Chromium 56 smoke: GramJS's crypto, TL schema and client construction work on the TV's engine.
// (Telegram itself is unreachable from the sandbox, so connecting is only checked up to the WebSocket URL.)
import '../../src/polyfills'
import '../../src/tg/gram/env'
import { Api, TelegramClient } from 'telegram'
import { IGE } from 'telegram/crypto/IGE'
import { Factorizator } from 'telegram/crypto/Factorizator'
import { modExp, sha256, generateRandomBytes } from 'telegram/Helpers'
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
  const dh = bigInt('ffffffffffffffffc90fdaa22168c234c4c6628b80dc1cd129024e088a67cc74020bbea63b139b22514a08798e3404ddef9519b3cd3a431b302b0a6df25f14374fe1356d6d51c245e485b576625e7ec6f44c42e9a637ed6b0bff5cb6f406b7edee386bfb5a899fa5ae9f24117c4b1fe649286651ece45b3dc2007cb8a163bf0598da48361c55d39a69163fa8fd24cf5f83655d23dca3ad961c62f356208552bb9ed529077096966d670c354e4abc9804f1746c08ca18217c32905e462e36ce3be39e772c180e86039b2783a2ec07a28fb5c55df06f4c52c9de2bcbf6955817183995497cea956ae515d2261898fa051015728e5a8aacaa68ffffffffffffffff', 16)
  const secret = [bigInt(generateRandomBytes(32).toString('hex'), 16).pow(8), bigInt(generateRandomBytes(32).toString('hex'), 16).pow(8)]
  const t4 = Date.now()
  const pub = secret.map((s) => modExp(bigInt(3), s, dh))
  say(`2048-bit exchange ok=${modExp(pub[0], secret[1], dh).equals(modExp(pub[1], secret[0], dh))} each=${Math.round((Date.now() - t4) / 4)}ms`)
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
  const r = await Promise.race([conn, new Promise<string>((res) => setTimeout(() => res('still trying'), 15000))])
  say(`connect: ${r}; url=${socketStats.lastUrl}`)
  // connect() may resolve without a connection: only a stored auth key proves the exchange with Telegram finished
  const has = () => { const k = client.session.getAuthKey() as AuthKey | undefined; return !!k && !!k.getKey() }
  for (let i = 0; i < 40 && r === 'connected' && !has(); i++) await new Promise((res) => setTimeout(res, 250))
  say(`auth key agreed with Telegram=${has()} server=${client.session.dcId}`)
  say(`DONE in ${Date.now() - t0}ms`)
  void client.disconnect().catch(() => undefined)
}
main().catch((e) => say('FAIL ' + (e && e.stack ? e.stack : e)))
