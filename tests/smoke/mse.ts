// MSE engine smoke: a test file streamed through FileSource (HTTP Range fetcher with injected failures) -> MseEngine.
import '../../src/polyfills'
import { FileSource, type ChunkFetcher } from '../../src/tg/fileSource'
import { TgError } from '../../src/tg/errors'
import { MseEngine } from '../../src/player/engines/mseEngine'

const q = new URLSearchParams(location.search)
const name = q.get('f') || 'vp9-moovend.mp4'
const failRate = Number(q.get('fail') || '0.2')
const out: string[] = []
const say = (s: string) => {
  out.push(s)
  document.getElementById('out')!.textContent = out.join('\n')
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const head = await fetch(name, { method: 'HEAD' })
  const size = Number(head.headers.get('content-length'))
  let failures = 0
  const fetcher: ChunkFetcher = {
    async downloadChunk(_l, offset, limit) {
      await sleep(20 + Math.random() * 60)
      if (Math.random() < failRate) {
        failures++
        throw new TgError(Math.random() < 0.5 ? 'timeout' : 'network', 'injected')
      }
      const r = await fetch(name, { headers: { Range: `bytes=${offset}-${Math.min(size, offset + limit) - 1}` } })
      return new Uint8Array(await r.arrayBuffer())
    },
    async refreshFile(l) {
      return l
    },
  }
  const src = new FileSource({ kind: 'document', id: '1', accessHash: '1', ref: '', dcId: 1, chatId: '1', msgId: 1 }, size, fetcher)
  const video = document.getElementById('v') as HTMLVideoElement
  let ready = 0
  let errors = 0
  let ended = false
  const eng = new MseEngine(video, src, {
    onReady: (d) => (ready = d),
    onPlaying: () => undefined,
    onPaused: () => undefined,
    onWaiting: () => undefined,
    onEnded: () => (ended = true),
    onError: (e) => {
      errors++
      say('ERROR ' + e.kind + ' ' + e.detail)
    },
  })
  const t0 = Date.now()
  eng.load({ startAt: 0, autoplay: true, audioLangs: ['eng'] })
  while (!ready && Date.now() - t0 < 20000 && !errors) await sleep(100)
  say(`ready=${ready.toFixed(1)} after ${Date.now() - t0} ms; ${JSON.stringify(eng.info())}; audio=${JSON.stringify(eng.audioTracks())}`)
  await sleep(3000)
  const t1 = eng.time()
  say(`played to ${t1.toFixed(2)} (ahead ${eng.ahead().toFixed(1)})`)
  eng.seek(20)
  const t2 = Date.now()
  while (eng.time() < 20.5 && Date.now() - t2 < 15000) await sleep(100)
  say(`after seek(20): ${eng.time().toFixed(2)} in ${Date.now() - t2} ms`)
  eng.seek(5)
  await sleep(2500)
  say(`after seek(5): ${eng.time().toFixed(2)}`)
  eng.seek(eng.duration() - 3)
  const t3 = Date.now()
  while (!ended && Date.now() - t3 < 15000) await sleep(100)
  say(`ended=${ended} at ${eng.time().toFixed(2)}; injected failures=${failures}; errors=${errors}`)
  const ok = ready > 0 && t1 > 1.5 && eng.time() > 0 && ended && errors === 0
  eng.destroy()
  say(ok ? 'DONE' : 'FAIL')
}
main().catch((e) => say('FAIL ' + (e && e.stack ? e.stack : e)))
