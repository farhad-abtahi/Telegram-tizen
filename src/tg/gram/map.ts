// Telegram (GramJS TL objects) -> the app's plain model (src/tg/types.ts).
import { Api } from 'telegram'
import bigInt from 'big-integer'
import { Buffer } from 'buffer'
import type { Chat, ChatKind, FileLoc, MediaItem, MediaKind, PeerRef } from '../types'

const s = (x: unknown) => (x === undefined || x === null ? '' : String(x))
const b64 = (b: unknown) => (b ? Buffer.from(b as Uint8Array).toString('base64') : '')

const VIDEO_EXT = /\.(mkv|mp4|m4v|mov|avi|wmv|flv|ts|m2ts|mts|webm|mpg|mpeg|3gp|vob|divx|ogv)$/i
const AUDIO_EXT = /\.(mp3|m4a|aac|flac|ogg|oga|opus|wav|wma|ac3|mka)$/i
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|heic)$/i

/** Bot-API style chat id from a peer. */
export function peerId(p: Api.TypePeer): string {
  if (p instanceof Api.PeerUser) return s(p.userId)
  if (p instanceof Api.PeerChat) return '-' + s(p.chatId)
  if (p instanceof Api.PeerChannel) return '-100' + s(p.channelId)
  return ''
}

export function inputPeer(r: PeerRef, selfId?: string): Api.TypeInputPeer {
  if (r.type === 'user') {
    if (selfId && r.id === selfId) return new Api.InputPeerSelf()
    return new Api.InputPeerUser({ userId: bigInt(r.id), accessHash: bigInt(r.accessHash || '0') })
  }
  if (r.type === 'chat') return new Api.InputPeerChat({ chatId: bigInt(r.id) })
  return new Api.InputPeerChannel({ channelId: bigInt(r.id), accessHash: bigInt(r.accessHash || '0') })
}

export function inputLocation(loc: FileLoc, peerOf: (chatId: string) => PeerRef | undefined, selfId?: string): Api.TypeInputFileLocation {
  const ref = Buffer.from(loc.ref || '', 'base64')
  if (loc.kind === 'document') return new Api.InputDocumentFileLocation({ id: bigInt(loc.id), accessHash: bigInt(loc.accessHash), fileReference: ref, thumbSize: loc.size ?? '' })
  if (loc.kind === 'photo') return new Api.InputPhotoFileLocation({ id: bigInt(loc.id), accessHash: bigInt(loc.accessHash), fileReference: ref, thumbSize: loc.size ?? 'x' })
  const peer = loc.peer ?? peerOf(loc.chatId)
  if (!peer) throw new Error('unknown chat for avatar')
  return new Api.InputPeerPhotoFileLocation({ peer: inputPeer(peer, selfId), photoId: bigInt(loc.id), big: !!loc.big })
}

type Entities = { users: Map<string, Api.User>; chats: Map<string, Api.Chat | Api.Channel> }

export function entities(users: Api.TypeUser[], chats: Api.TypeChat[]): Entities {
  const u = new Map<string, Api.User>()
  const c = new Map<string, Api.Chat | Api.Channel>()
  for (const x of users) if (x instanceof Api.User) u.set(s(x.id), x)
  for (const x of chats) if (x instanceof Api.Chat) c.set('-' + s(x.id), x)
    else if (x instanceof Api.Channel) c.set('-100' + s(x.id), x)
  return { users: u, chats: c }
}

export function peerRefOf(id: string, e: Entities): PeerRef | undefined {
  const u = e.users.get(id)
  if (u) return { type: 'user', id: s(u.id), accessHash: s(u.accessHash ?? '0') }
  const c = e.chats.get(id)
  if (c instanceof Api.Channel) return { type: 'channel', id: s(c.id), accessHash: s(c.accessHash ?? '0') }
  if (c instanceof Api.Chat) return { type: 'chat', id: s(c.id), accessHash: '0' }
  return undefined
}

export function chatTitle(id: string, e: Entities, selfId?: string): { title: string; kind: ChatKind } {
  if (selfId && id === selfId) return { title: 'Saved Messages', kind: 'saved' }
  const u = e.users.get(id)
  if (u) {
    const name = [u.firstName, u.lastName].filter(Boolean).join(' ') || (u.username ? '@' + u.username : 'Deleted account')
    return { title: name, kind: u.bot ? 'bot' : 'user' }
  }
  const c = e.chats.get(id)
  if (c instanceof Api.Channel) return { title: c.title, kind: c.broadcast ? 'channel' : 'group' }
  if (c instanceof Api.Chat) return { title: c.title, kind: 'group' }
  return { title: 'Chat ' + id, kind: 'group' }
}

export function chatPhoto(id: string, e: Entities, peer: PeerRef): FileLoc | undefined {
  const u = e.users.get(id)
  const p = u ? u.photo : (e.chats.get(id) as { photo?: unknown } | undefined)?.photo
  if (p instanceof Api.UserProfilePhoto || p instanceof Api.ChatPhoto) return { kind: 'peerPhoto', id: s(p.photoId), accessHash: '0', ref: '', dcId: p.dcId, chatId: id, msgId: 0, peer }
  return undefined
}

export function mapDialogs(r: Api.messages.TypeDialogs, selfId: string): { chats: Chat[]; last?: { date: number; id: number; peer: PeerRef } } {
  if (r instanceof Api.messages.DialogsNotModified) return { chats: [] }
  const e = entities(r.users, r.chats)
  const msgs = new Map<string, Api.Message | Api.MessageService>()
  for (const m of r.messages) if (m instanceof Api.Message || m instanceof Api.MessageService) msgs.set(peerId(m.peerId) + ':' + m.id, m)
  const chats: Chat[] = []
  let last: { date: number; id: number; peer: PeerRef } | undefined
  for (const d of r.dialogs) {
    if (!(d instanceof Api.Dialog)) continue
    const id = peerId(d.peer)
    const peer = peerRefOf(id, e)
    if (!peer) continue
    const { title, kind } = chatTitle(id, e, selfId)
    const top = msgs.get(id + ':' + d.topMessage)
    const text = top instanceof Api.Message ? previewText(top) : ''
    chats.push({ id, peer, kind, title, unread: d.unreadCount, photo: chatPhoto(id, e, peer), lastText: text, lastDate: top ? top.date : 0, pinned: !!d.pinned })
    if (top) last = { date: top.date, id: top.id, peer }
  }
  return { chats, last }
}

function previewText(m: Api.Message): string {
  if (m.message) return m.message.slice(0, 80)
  const md = m.media
  if (md instanceof Api.MessageMediaPhoto) return '🖼 Photo'
  if (md instanceof Api.MessageMediaDocument && md.document instanceof Api.Document) {
    const k = docKind(md.document)
    return k === 'video' ? '🎬 ' + docName(md.document, '') : k === 'audio' ? '🎵 ' + docName(md.document, '') : '📄 ' + docName(md.document, '')
  }
  return ''
}

function docName(d: Api.Document, caption: string): string {
  for (const a of d.attributes) if (a instanceof Api.DocumentAttributeFilename && a.fileName) return a.fileName
  for (const a of d.attributes) if (a instanceof Api.DocumentAttributeAudio && a.title) return [a.performer, a.title].filter(Boolean).join(' – ')
  const first = caption.split('\n')[0].trim()
  return first ? first.slice(0, 90) : ''
}

export function docKind(d: Api.Document): MediaKind {
  const name = docName(d, '')
  const mime = d.mimeType || ''
  if (d.attributes.some((a) => a instanceof Api.DocumentAttributeVideo) || /^video\//.test(mime) || VIDEO_EXT.test(name)) {
    // GIF animations are videos too, but tiny loops; still playable
    return 'video'
  }
  if (d.attributes.some((a) => a instanceof Api.DocumentAttributeAudio) || /^audio\//.test(mime) || AUDIO_EXT.test(name)) return 'audio'
  if (/^image\//.test(mime) || IMAGE_EXT.test(name)) return 'photo'
  return 'file'
}

function thumbs(sizes: Api.TypePhotoSize[] | undefined): { medium?: string; stripped?: string } {
  let medium: string | undefined
  let stripped: string | undefined
  let best = 0
  for (const t of sizes ?? []) {
    if (t instanceof Api.PhotoStrippedSize) stripped = b64(t.bytes)
    else if (t instanceof Api.PhotoSize || t instanceof Api.PhotoCachedSize) {
      // prefer 'm' (320 px); otherwise the largest under 800 px
      const w = t.w
      if (t.type === 'm') {
        medium = 'm'
        best = 9999
      } else if (w <= 800 && w > best && best !== 9999) {
        medium = t.type
        best = w
      }
    } else if (t instanceof Api.PhotoSizeProgressive && t.w <= 800 && t.w > best && best !== 9999) {
      medium = t.type
      best = t.w
    }
  }
  return { medium, stripped }
}

/** Largest photo size not wider than `max` px: its type and byte size. */
function photoSize(p: Api.Photo, max = 1920): { type: string; bytes: number; w: number; h: number } | null {
  let pick: { type: string; bytes: number; w: number; h: number } | null = null
  for (const t of p.sizes) {
    let c: { type: string; bytes: number; w: number; h: number } | null = null
    if (t instanceof Api.PhotoSize) c = { type: t.type, bytes: t.size, w: t.w, h: t.h }
    else if (t instanceof Api.PhotoSizeProgressive) c = { type: t.type, bytes: Math.max(...t.sizes), w: t.w, h: t.h }
    if (!c) continue
    if (!pick || (c.w <= max && c.w > pick.w) || (pick.w > max && c.w < pick.w)) pick = c
  }
  return pick
}

export function mapMessage(m: Api.TypeMessage, chatId: string, chatTitleText?: string): MediaItem | null {
  if (!(m instanceof Api.Message) || !m.media) return null
  const caption = m.message || ''
  const md = m.media
  const base = { key: chatId + ':' + m.id, chatId, chatTitle: chatTitleText, msgId: m.id, caption: caption || undefined, date: m.date }
  if (md instanceof Api.MessageMediaPhoto && md.photo instanceof Api.Photo) {
    const p = md.photo
    const big = photoSize(p)
    if (!big) return null
    const th = thumbs(p.sizes)
    const loc = (size: string): FileLoc => ({ kind: 'photo', id: s(p.id), accessHash: s(p.accessHash), ref: b64(p.fileReference), dcId: p.dcId, size, chatId, msgId: m.id })
    return {
      ...base,
      kind: 'photo',
      name: caption.split('\n')[0].slice(0, 90) || 'Photo',
      mime: 'image/jpeg',
      size: big.bytes,
      width: big.w,
      height: big.h,
      file: loc(big.type),
      thumb: th.medium ? loc(th.medium) : undefined,
      stripped: th.stripped,
    }
  }
  if (md instanceof Api.MessageMediaDocument && md.document instanceof Api.Document) {
    const d = md.document
    const kind = docKind(d)
    const th = thumbs(d.thumbs)
    const loc = (size?: string): FileLoc => ({ kind: 'document', id: s(d.id), accessHash: s(d.accessHash), ref: b64(d.fileReference), dcId: d.dcId, size, chatId, msgId: m.id })
    const item: MediaItem = {
      ...base,
      kind,
      name: docName(d, caption) || (kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'File'),
      mime: d.mimeType || '',
      size: Number(s(d.size)) || 0,
      file: loc(),
      thumb: th.medium ? loc(th.medium) : undefined,
      stripped: th.stripped,
    }
    for (const a of d.attributes) {
      if (a instanceof Api.DocumentAttributeVideo) {
        item.duration = a.duration
        item.width = a.w
        item.height = a.h
        item.streaming = !!a.supportsStreaming
      } else if (a instanceof Api.DocumentAttributeAudio) {
        item.duration = item.duration ?? a.duration
        item.performer = a.performer
        item.title = a.title
      }
    }
    return item
  }
  return null
}
