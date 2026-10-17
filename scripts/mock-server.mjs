// Dev / test server side of the fake Telegram: serves the test videos (tests/media, made by tests/media/make.sh)
// with HTTP Range, and lists them. The mock client (src/tg/mock/client.ts) turns these into chats and messages.
//   GET /mock/index.json        -> [{ name, size }]
//   GET /mock/files/<name>      -> the file (Range supported)
import fs from 'node:fs'
import path from 'node:path'

const DIR = path.join(import.meta.dirname, '..', 'tests', 'media')
const TYPES = { m3u8: 'application/vnd.apple.mpegurl', m4s: 'video/iso.segment', mp4: 'video/mp4', mkv: 'video/x-matroska', mp3: 'audio/mpeg', jpg: 'image/jpeg', srt: 'text/plain; charset=utf-8' }

export function mockTelegram() {
  return (req, res, next) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/mock/index.json') {
      const list = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => !f.endsWith('.sh') && fs.statSync(path.join(DIR, f)).isFile()).map((name) => ({ name, size: fs.statSync(path.join(DIR, name)).size })) : []
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(list))
      return
    }
    // /mock/stream/<x> = a link without a file extension that serves a video (the app must probe it)
    const m = /^\/mock\/files\/((?:hls\/)?[\w.-]+)$/.exec(url.pathname) || (/^\/mock\/stream\//.test(url.pathname) ? [null, 'long.mp4'] : null)
    if (!m) return next()
    const file = path.join(DIR, m[1])
    if (!fs.existsSync(file)) {
      res.statusCode = 404
      res.end('missing')
      return
    }
    const size = fs.statSync(file).size
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Content-Type', TYPES[m[1].split('.').pop()] ?? 'application/octet-stream')
    res.setHeader('Access-Control-Allow-Origin', '*')
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
    if (range) {
      const start = Number(range[1])
      const end = range[2] ? Math.min(size - 1, Number(range[2])) : size - 1
      if (start >= size) {
        res.statusCode = 416
        res.end()
        return
      }
      res.statusCode = 206
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
      res.setHeader('Content-Length', end - start + 1)
      fs.createReadStream(file, { start, end }).pipe(res)
      return
    }
    res.setHeader('Content-Length', size)
    if (req.method === 'HEAD') return res.end()
    fs.createReadStream(file).pipe(res)
  }
}
