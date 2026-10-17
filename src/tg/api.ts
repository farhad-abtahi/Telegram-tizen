// The one interface the screens and the player use. Two implementations: the real one (GramJS, src/tg/gram/client.ts)
// and a fake Telegram for the desktop and the tests (src/tg/mock/client.ts, selected by the VITE_MOCK build).
import type { ChunkFetcher } from './fileSource'
import type { Chat, ConnState, FileLoc, LinkItem, LoginStep, Me, MediaFilter, MediaItem, Page, QrLogin } from './types'

export type Credentials = { apiId: number; apiHash: string }

export type StartResult = 'ready' | 'login'

export interface TgClient extends ChunkFetcher {
  readonly kind: 'gram' | 'mock'
  configure(c: Credentials): void
  hasCredentials(): boolean
  /** Connects (retrying) and tells whether the saved session is logged in. A network problem never reads as "logged out". */
  start(): Promise<StartResult>
  state(): ConnState
  onState(fn: (s: ConnState) => void): () => void

  /** QR login: calls `show` with each new tg://login link until the phone confirms. `cancelled()` stops it. */
  qrLogin(show: (q: QrLogin) => void, cancelled: () => boolean): Promise<LoginStep>
  sendCode(phone: string): Promise<LoginStep>
  signIn(code: string): Promise<LoginStep>
  password(pw: string): Promise<LoginStep>
  logout(): Promise<void>

  me(): Promise<Me>
  dialogs(cursor?: string, archived?: boolean): Promise<Page<Chat>>
  /** Media of one chat, newest first. 'video' also includes video files sent as documents (MKV, AVI …). */
  media(chat: Chat, filter: MediaFilter, cursor?: string, query?: string): Promise<Page<MediaItem>>
  /** Search all chats (Telegram's global search, by file name / caption). */
  search(query: string, filter: MediaFilter, cursor?: string): Promise<Page<MediaItem>>
  /** Links posted in a chat, newest first. */
  links(chat: Chat, cursor?: string): Promise<Page<LinkItem>>
  /** The media of a Telegram post link (t.me/channel/123, t.me/c/123456/78), or null when the post has none. */
  resolvePost(url: string): Promise<MediaItem | null>
  /** Subtitle files (.srt / .ass / .vtt) posted near this video in the same chat. */
  subtitles(item: MediaItem): Promise<MediaItem[]>
  /** A small file in one piece (thumbnails, avatars, photos, subtitles). Cached. */
  smallFile(loc: FileLoc, size?: number): Promise<Uint8Array>
  /** Rebuild the download connections (the player calls this when no data arrives for a long time). */
  kick(): void
  /** Forget cached thumbnails / small files (Settings → Clear cache). */
  clearCache(): void
}
