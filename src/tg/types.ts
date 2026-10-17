// The app's own Telegram model. Everything is plain JSON (ids that may exceed 2^53 are strings), so items can be
// kept in localStorage (continue watching) and the mock and the real client share one shape.

export type ChatKind = 'saved' | 'user' | 'bot' | 'group' | 'channel'

/** What is needed to address a chat again after an app restart (GramJS's entity cache does not survive it). */
export type PeerRef = { type: 'user' | 'chat' | 'channel'; id: string; accessHash: string }

export type Chat = {
  /** Bot-API style id: user id, -chat id, -100channel id. */
  id: string
  peer: PeerRef
  kind: ChatKind
  title: string
  unread: number
  /** Small avatar, when the chat has one. */
  photo?: FileLoc
  lastText?: string
  lastDate?: number
  pinned?: boolean
}

/** Where a file lives on Telegram. `ref` (file_reference) expires; `chatId`/`msgId` let the client fetch a fresh one. */
export type FileLoc = {
  kind: 'document' | 'photo' | 'peerPhoto' | 'url'
  id: string
  accessHash: string
  /** base64 file_reference */
  ref: string
  dcId: number
  /** photo size type ('m', 'x', 'y', …) or document thumb size; empty = the file itself */
  size?: string
  chatId: string
  msgId: number
  /** peerPhoto only: the chat whose avatar this is */
  peer?: PeerRef
  big?: boolean
}

export type MediaKind = 'video' | 'photo' | 'audio' | 'file'

export type MediaItem = {
  /** `${chatId}:${msgId}` */
  key: string
  chatId: string
  chatTitle?: string
  msgId: number
  kind: MediaKind
  /** File name or a title derived from the caption. */
  name: string
  caption?: string
  mime: string
  size: number
  date: number
  duration?: number
  width?: number
  height?: number
  /** Telegram marks videos re-encoded for streaming (moov first). */
  streaming?: boolean
  file: FileLoc
  /** Medium thumbnail (≈320 px) to download, when there is one. */
  thumb?: FileLoc
  /** Tiny inline preview (stripped JPEG, base64), shown at once while the real thumbnail loads. */
  stripped?: string
  /** Audio files: performer / title tags. */
  performer?: string
  title?: string
  /** a video from a link in a message (not a Telegram file): played over HTTP */
  url?: string
}

/** A link found in a message. kind is a first guess from the address; the app checks it when opened. */
export type LinkItem = {
  key: string
  chatId: string
  chatTitle?: string
  msgId: number
  url: string
  /** link preview title, or the text around the link */
  title: string
  site?: string
  date: number
  kind: 'video' | 'stream' | 'telegram' | 'page'
}

export type MediaFilter = 'video' | 'photo' | 'audio' | 'file'

export type Page<T> = { items: T[]; next?: string }

export type Me = { id: string; name: string; username?: string; phone?: string; premium?: boolean }

export type ConnState = 'connecting' | 'online' | 'offline'

/** Result of one login step. */
export type LoginStep = { next: 'done' } | { next: 'password'; hint?: string } | { next: 'code'; via: string; length?: number } | { next: 'signup' }

export type QrLogin = { url: string; expires: number }
