// Links in messages: classification and turning a direct video link into something the player can open.
import type { FileLoc, LinkItem, MediaItem } from './types'

const VIDEO = /\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|ts|mpg|mpeg|3gp)(\?|#|$)/i
const STREAM = /\.(m3u8)(\?|#|$)|\/manifest|\/playlist\.m3u8/i
const TG_POST = /^(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(?:c\/(\d+)|([a-z][\w]{3,}))\/(\d+)/i

export function classify(url: string): LinkItem['kind'] {
  if (TG_POST.test(url)) return 'telegram'
  if (STREAM.test(url)) return 'stream'
  if (VIDEO.test(url)) return 'video'
  return 'page'
}

/** t.me/name/123 -> { username, msgId }; t.me/c/1234/56 -> { channelId, msgId } */
export function parsePost(url: string): { username?: string; channelId?: string; msgId: number } | null {
  const m = TG_POST.exec(url)
  if (!m) return null
  return m[1] ? { channelId: m[1], msgId: Number(m[3]) } : { username: m[2], msgId: Number(m[3]) }
}

export function normalizeUrl(u: string): string {
  const t = u.trim().replace(/[).,;!]+$/, '')
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : 'http://' + t
}

export function fileNameOf(url: string): string {
  try {
    const p = url.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? ''
    return decodeURIComponent(p) || url
  } catch {
    return url
  }
}

/** A playable item for a direct video / stream link. */
export function linkToItem(l: LinkItem): MediaItem {
  const file: FileLoc = { kind: 'url', id: l.url, accessHash: '', ref: '', dcId: 0, chatId: l.chatId, msgId: l.msgId }
  const name = fileNameOf(l.url)
  return {
    key: 'url:' + l.url,
    chatId: l.chatId,
    chatTitle: l.chatTitle,
    msgId: l.msgId,
    kind: 'video',
    name: /\.\w{2,4}$/.test(name) ? name : l.title || name,
    caption: l.title,
    mime: STREAM.test(l.url) ? 'application/vnd.apple.mpegurl' : '',
    size: 0,
    date: l.date,
    file,
    url: l.url,
  }
}

export const isStream = (url: string) => STREAM.test(url)
