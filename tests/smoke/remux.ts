// Chromium 56 smoke: the MP4 and MKV demuxers + fMP4 muxer run on the TV's JavaScript engine and give the same
// frame counts as ffprobe (the Node runner passes the expected numbers).
import '../../src/polyfills'
import { fragment, initSegment } from '../../src/media/fmp4'
import { MkvDemuxer } from '../../src/media/mkvdemux'
import { Mp4Demuxer } from '../../src/media/mp4demux'
import type { ByteSource, Sample } from '../../src/media/types'

const out: string[] = []
const say = (s: string) => {
  out.push(s)
  document.getElementById('out')!.textContent = out.join('\n')
}

function httpSource(url: string, size: number): ByteSource {
  return {
    size,
    setHead() {},
    read(offset, length) {
      return new Promise((resolve, reject) => {
        const x = new XMLHttpRequest()
        x.open('GET', url)
        x.responseType = 'arraybuffer'
        x.setRequestHeader('Range', `bytes=${offset}-${Math.min(size, offset + length) - 1}`)
        x.onload = () => resolve(new Uint8Array(x.response as ArrayBuffer))
        x.onerror = () => reject(new Error('xhr'))
        x.send()
      })
    },
  }
}

async function run(name: string, size: number) {
  const src = httpSource('/mock/files/' + name, size)
  const d = /\.mkv$/.test(name) ? new MkvDemuxer(src) : new Mp4Demuxer(src)
  const info = await d.open()
  const tracks = info.tracks.filter((t) => t.type !== 'text')
  d.select(tracks.map((t) => t.id))
  await d.seek(0)
  const per: Record<number, Sample[]> = {}
  for (;;) {
    const s = await d.read()
    if (s === null) break
    for (const x of s) (per[x.track] = per[x.track] || []).push(x)
  }
  const res: string[] = []
  for (const t of tracks) {
    const list = per[t.id] || []
    let bytes = initSegment(t).length
    for (let i = 0; i < list.length; i += 50) bytes += fragment(t.id, 1, list.slice(i, i + 50), t.type === 'video').length
    let ok = true
    for (let i = 1; i < list.length; i++) if (list[i].dts < list[i - 1].dts || list[i].cts < list[i].dts) ok = false
    res.push(`${t.type}:${t.codec}:${list.length}:${ok ? 'ordered' : 'BAD-ORDER'}:${bytes}`)
  }
  return res.join(' ')
}

async function main() {
  const files = JSON.parse(decodeURIComponent(location.hash.slice(1))) as { name: string; size: number }[]
  for (const f of files) say(f.name + ' ' + (await run(f.name, f.size)))
  say('DONE')
}
main().catch((e) => say('FAIL ' + e + ' ' + ((e && e.stack) || '')))
