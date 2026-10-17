// Thumbnails and avatars: downloaded from Telegram a few at a time (so they never crowd out a playing video),
// turned into blob: URLs, kept in a bounded cache.
import { useEffect, useState } from 'react'
import { tg } from '../tg'
import type { FileLoc } from '../tg/types'

const MAX = 250
const PARALLEL = 3
const cache = new Map<string, string>()
const waiting: { key: string; loc: FileLoc; done: (u: string) => void }[] = []
const inflight = new Map<string, ((u: string) => void)[]>()
let running = 0
let paused = false

const keyOf = (l: FileLoc) => `${l.kind}:${l.id}:${l.size ?? ''}:${l.big ? 1 : 0}`

/** Settings → Clear cache: drop every cached thumbnail (they download again when shown). */
export function clearImages() {
  cache.forEach((url) => URL.revokeObjectURL(url))
  cache.clear()
}

/** While a video plays, thumbnails wait (bandwidth goes to the video). */
export function pauseImages(p: boolean) {
  paused = p
  if (!p) pump()
}

function pump() {
  while (!paused && running < PARALLEL && waiting.length) {
    // newest request first: what is on screen now
    const job = waiting.pop()!
    running++
    tg.smallFile(job.loc)
      .then((bytes) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' })))
      .catch(() => '')
      .then((url) => {
        running--
        if (url) {
          cache.set(job.key, url)
          if (cache.size > MAX) {
            const old = cache.keys().next().value as string
            URL.revokeObjectURL(cache.get(old)!)
            cache.delete(old)
          }
        }
        const fns = inflight.get(job.key) ?? []
        inflight.delete(job.key)
        fns.forEach((f) => f(url))
        pump()
      })
  }
}

export function loadImage(loc: FileLoc): Promise<string> {
  const key = keyOf(loc)
  const hit = cache.get(key)
  if (hit) return Promise.resolve(hit)
  return new Promise((resolve) => {
    const list = inflight.get(key)
    if (list) {
      list.push(resolve)
      return
    }
    inflight.set(key, [resolve])
    waiting.push({ key, loc, done: resolve })
    pump()
  })
}

export function useImage(loc: FileLoc | undefined): string {
  const [url, setUrl] = useState(() => (loc ? cache.get(keyOf(loc)) ?? '' : ''))
  const k = loc ? keyOf(loc) : ''
  useEffect(() => {
    if (!loc) return
    let live = true
    const hit = cache.get(k)
    if (hit) setUrl(hit)
    else void loadImage(loc).then((u) => live && setUrl(u))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k])
  return url
}
