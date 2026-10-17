// Where each video was left, and the "Continue watching" row. Kept on the TV only.
import type { MediaItem } from '../tg/types'
import { Store } from './emitter'
import { BoundedMap } from './storage'

export type Resume = { item: MediaItem; time: number; duration: number; at: number }

const isResume = (v: unknown): v is Resume => {
  const r = v as Resume
  return !!r && typeof r.time === 'number' && typeof r.duration === 'number' && !!r.item && typeof r.item.key === 'string'
}

const map = new BoundedMap<Resume>('tv.resume', 80, isResume)
const version = new Store(0)

export const resume = {
  subscribe: version.subscribe,
  version: version.get,
  get(key: string): Resume | undefined {
    return map.get(key)
  },
  save(item: MediaItem, time: number, duration: number) {
    if (!(duration > 0)) return
    // finished (>= 95 %) or barely started (< 20 s): nothing to resume
    if (time >= duration * 0.95 || time < 20) {
      if (map.get(item.key)) {
        map.delete(item.key)
        version.set(version.get() + 1)
      }
      return
    }
    const prev = map.get(item.key)
    map.set(item.key, { item, time, duration, at: Date.now() })
    if (!prev || Math.abs(prev.time - time) > 30) version.set(version.get() + 1)
  },
  remove(key: string) {
    map.delete(key)
    version.set(version.get() + 1)
  },
  clear() {
    map.values().forEach((r) => map.delete(r.item.key))
    version.set(version.get() + 1)
  },
  /** newest first */
  list(): Resume[] {
    return map.values().reverse()
  },
}
