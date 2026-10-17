// Fake Telegram for the desktop and the automated tests (VITE_MOCK build). Same interface as the real client; the
// chats hold the test videos from tests/media (served by scripts/mock-server.mjs). Faults can be injected to prove
// the player recovers: window.__mock.faults = { fail: 0.2, latency: 80, flood: 0.02, ref: 0.05, stallMs: 0 }.
import { log } from '../../lib/log'
import { storage } from '../../lib/storage'
import type { Credentials, StartResult, TgClient } from '../api'
import { TgError } from '../errors'
import { classify, parsePost } from '../links'
import type { Chat, ConnState, FileLoc, LinkItem, LoginStep, Me, MediaFilter, MediaItem, Page, PeerRef, QrLogin } from '../types'

export type Faults = { fail: number; latency: number; flood: number; ref: number; stallMs: number; speedKBs: number }

const W = window as unknown as { __mock?: { faults: Faults; scan: () => void; password?: string; stats: { chunks: number; failed: number; refreshes: number; kicks: number } } }
const urlFaults = (() => {
  try {
    const q = new URLSearchParams(location.search).get('faults')
    return q ? (JSON.parse(q) as Partial<Faults>) : {}
  } catch {
    return {}
  }
})()
const mock = (W.__mock = {
  faults: { fail: 0, latency: 30, flood: 0, ref: 0, stallMs: 0, speedKBs: 0, ...urlFaults },
  scan: () => undefined,
  password: new URLSearchParams(location.search).get('pw') ?? undefined,
  stats: { chunks: 0, failed: 0, refreshes: 0, kicks: 0 },
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Indexed = { name: string; size: number }

const SELF = '1000'
const chatsSpec: { id: string; title: string; kind: Chat['kind']; files: { file: string; name: string; caption?: string; kind?: MediaItem['kind']; duration?: number; expired?: boolean; gone?: boolean }[] }[] = [
  {
    id: SELF,
    title: 'Saved Messages',
    kind: 'saved',
    files: [
      { file: 'long.mp4', name: 'The Long Test (2024).mp4', duration: 120, expired: true },
      { file: 'photo.jpg', name: 'Holiday photo', kind: 'photo' },
      { file: 'song.mp3', name: 'Test tone.mp3', kind: 'audio', duration: 15 },
      { file: 'subs.srt', name: 'The Long Test (2024).fa.srt', kind: 'file' },
      { file: 'subs.zip', name: 'The Long Test 2024 Persian.zip', kind: 'file' },
      { file: 'long.mkv', name: 'The Long Test (2024) 480p Dual Audio.mkv', caption: 'Two audio tracks + subtitles', duration: 120 },
    ],
  },
  {
    id: '-1001',
    title: 'Movies HD',
    kind: 'channel',
    files: [
      { file: 'vp9-moovend.mp4', name: 'Clip with index at the end.mp4', duration: 30 },
      { file: 'vp9.mkv', name: 'Clip.mkv', duration: 30 },
      { file: 'h264.mp4', name: 'H264 clip.mp4', duration: 20 },
      { file: 'h264-ac3.mkv', name: 'Movie with AC3 sound.mkv', duration: 20 },
      { file: 'vp9-faststart.mp4', name: 'Deleted later.mp4', duration: 30, gone: true },
    ],
  },
  { id: '-1002', title: 'Big channel', kind: 'channel', files: Array.from({ length: 70 }, (_, i) => ({ file: i % 2 ? 'vp9.mkv' : 'vp9-faststart.mp4', name: `Episode ${i + 1}.${i % 2 ? 'mkv' : 'mp4'}`, duration: 30 })) },
  { id: '-3', title: 'Family group', kind: 'group', files: [{ file: 'photo.jpg', name: 'Group photo', kind: 'photo' }] },
  { id: '2001', title: 'Ali', kind: 'user', files: [] },
]

class MockClient implements TgClient {
  readonly kind = 'mock' as const
  private cred: Credentials | null = null
  private index: Promise<Map<string, number>> | null = null
  private items: Map<string, MediaItem[]> = new Map()
  private refs = new Map<string, string>() // file id -> current valid ref
  private conn: ConnState = 'connecting'
  private fns = new Set<(s: ConnState) => void>()

  configure(c: Credentials) {
    this.cred = c
  }
  hasCredentials() {
    return !!this.cred?.apiId && !!this.cred.apiHash
  }
  state() {
    return this.conn
  }
  onState(fn: (s: ConnState) => void) {
    this.fns.add(fn)
    return () => {
      this.fns.delete(fn)
    }
  }
  private set(s: ConnState) {
    this.conn = s
    this.fns.forEach((f) => f(s))
  }

  private load(): Promise<Map<string, number>> {
    if (!this.index)
      this.index = fetch('/mock/index.json')
        .then((r) => r.json() as Promise<Indexed[]>)
        .then((list) => {
          const m = new Map(list.map((x) => [x.name, x.size] as [string, number]))
          this.build(m)
          return m
        })
    return this.index
  }

  private build(sizes: Map<string, number>) {
    let msg = 100
    for (const c of chatsSpec) {
      const list: MediaItem[] = []
      for (const f of c.files) {
        msg++
        const ext = f.file.split('.').pop()!
        const kind = f.kind ?? (ext === 'mp3' ? 'audio' : ext === 'jpg' ? 'photo' : 'video')
        const id = `${f.file}#${c.id}#${msg}`
        const ref = f.expired ? 'old' : 'ok'
        this.refs.set(id, f.gone ? 'gone' : 'ok')
        const file: FileLoc = { kind: kind === 'photo' ? 'photo' : 'document', id, accessHash: '1', ref, dcId: 2, chatId: c.id, msgId: msg, size: kind === 'photo' ? 'y' : undefined }
        list.push({
          key: `${c.id}:${msg}`,
          chatId: c.id,
          chatTitle: c.title,
          msgId: msg,
          kind,
          name: f.name,
          caption: f.caption,
          mime: ext === 'mkv' ? 'video/x-matroska' : ext === 'mp4' ? 'video/mp4' : ext === 'mp3' ? 'audio/mpeg' : ext === 'jpg' ? 'image/jpeg' : ext === 'zip' ? 'application/zip' : 'application/x-subrip',
          size: sizes.get(f.file) ?? 0,
          date: 1760000000 + msg * 60,
          duration: f.duration,
          width: kind === 'video' ? 854 : 1280,
          height: kind === 'video' ? 480 : 720,
          streaming: ext === 'mp4',
          file,
          thumb: kind === 'video' || kind === 'photo' ? { ...file, kind: 'photo', id: `photo.jpg#thumb#${msg}`, size: 'm' } : undefined,
        })
        this.refs.set(`photo.jpg#thumb#${msg}`, 'ok')
      }
      list.sort((a, b) => b.msgId - a.msgId)
      this.items.set(c.id, list)
    }
  }

  async start(): Promise<StartResult> {
    await sleep(200)
    await this.load()
    this.set('online')
    return storage.get('mock.session') ? 'ready' : 'login'
  }

  qrLogin(show: (q: QrLogin) => void, cancelled: () => boolean): Promise<LoginStep> {
    return new Promise((resolve, reject) => {
      let n = 0
      const issue = () => show({ url: `tg://login?token=MOCK-${++n}-${Date.now().toString(36)}`, expires: Date.now() + 30000 })
      issue()
      const refresh = setInterval(issue, 30000)
      const poll = setInterval(() => {
        if (cancelled()) {
          stop()
          reject(new TgError('cancelled', 'cancelled'))
        }
      }, 300)
      const stop = () => {
        clearInterval(refresh)
        clearInterval(poll)
      }
      mock.scan = () => {
        stop()
        if (mock.password) resolve({ next: 'password', hint: 'four digits' })
        else {
          storage.set('mock.session', '1')
          resolve({ next: 'done' })
        }
      }
    })
  }

  async sendCode(phone: string): Promise<LoginStep> {
    await sleep(300)
    if (phone.replace(/\D/g, '').length < 7) throw new TgError('badInput', 'PHONE_NUMBER_INVALID')
    return { next: 'code', via: 'your Telegram app', length: 5 }
  }
  async signIn(code: string): Promise<LoginStep> {
    await sleep(300)
    if (code !== '12345') throw new TgError('badInput', 'PHONE_CODE_INVALID')
    if (mock.password) return { next: 'password', hint: 'four digits' }
    storage.set('mock.session', '1')
    return { next: 'done' }
  }
  async password(pw: string): Promise<LoginStep> {
    await sleep(500)
    if (pw !== mock.password) throw new TgError('badInput', 'PASSWORD_HASH_INVALID')
    storage.set('mock.session', '1')
    return { next: 'done' }
  }
  async logout() {
    storage.remove('mock.session')
  }
  async me(): Promise<Me> {
    return { id: SELF, name: 'Test Owner', username: 'owner', premium: false }
  }

  async dialogs(cursor?: string): Promise<Page<Chat>> {
    await this.load()
    await sleep(150)
    if (cursor) return { items: [] }
    return {
      items: chatsSpec.map((c) => {
        const peer: PeerRef = { type: c.kind === 'channel' ? 'channel' : c.kind === 'group' ? 'chat' : 'user', id: c.id.replace(/^-100|^-/, ''), accessHash: '1' }
        const last = this.items.get(c.id)?.[0]
        return { id: c.id, peer, kind: c.kind, title: c.title, unread: c.kind === 'channel' ? 3 : 0, lastText: last ? '🎬 ' + last.name : 'Hi!', lastDate: last?.date ?? 1760000000 }
      }),
    }
  }

  async media(chat: Chat, f: MediaFilter, cursor?: string, query = ''): Promise<Page<MediaItem>> {
    await this.load()
    await sleep(200)
    const all = (this.items.get(chat.id) ?? []).filter((x) => (f === 'file' ? true : x.kind === f) && (!query || x.name.toLowerCase().indexOf(query.toLowerCase()) >= 0))
    const from = cursor ? Number(cursor) : 0
    const page = all.slice(from, from + 30)
    return { items: page, next: from + 30 < all.length ? String(from + 30) : undefined }
  }

  async search(query: string, f: MediaFilter): Promise<Page<MediaItem>> {
    await this.load()
    await sleep(250)
    const q = query.toLowerCase()
    const out: MediaItem[] = []
    this.items.forEach((list) => list.forEach((x) => (f === 'file' || x.kind === f) && x.name.toLowerCase().indexOf(q) >= 0 && out.push(x)))
    return { items: out.slice(0, 40) }
  }

  async links(chat: Chat): Promise<Page<LinkItem>> {
    await this.load()
    await sleep(150)
    if (chat.id !== '-1001') return { items: [] }
    const o = location.origin
    const clip = (this.items.get('-1001') ?? []).find((x) => x.name === 'Clip.mkv')
    const raw: [string, string][] = [
      [o + '/mock/files/long.mp4', 'Direct download: The Long Test (2024) 480p'],
      [o + '/mock/files/hls/index.m3u8', 'Watch online (stream)'],
      ['https://t.me/movieshd/' + (clip ? clip.msgId : 0), 'Clip in our channel'],
      [o + '/mock/stream/long-video', 'Online player link'],
      ['https://example.com/movie-page', 'Movie website'],
    ]
    return {
      items: raw.map(([url, title], i) => ({ key: `${chat.id}:link${i}`, chatId: chat.id, chatTitle: chat.title, msgId: 900 + i, url, title, date: 1760000000 + i, kind: classify(url) })),
    }
  }

  async resolvePost(url: string): Promise<MediaItem | null> {
    await this.load()
    const p = parsePost(url)
    if (!p || p.username !== 'movieshd') throw new TgError('gone', 'USERNAME_NOT_OCCUPIED')
    return (this.items.get('-1001') ?? []).find((x) => x.msgId === p.msgId) ?? null
  }

  async subtitles(item: MediaItem): Promise<MediaItem[]> {
    await this.load()
    return (this.items.get(item.chatId) ?? []).filter((x) => /\.(srt|zip)$/.test(x.name))
  }

  async downloadChunk(loc: FileLoc, offset: number, limit: number, timeoutMs: number): Promise<Uint8Array> {
    const f = mock.faults
    mock.stats.chunks++
    const state = this.refs.get(loc.id)
    if (state === 'gone') throw Object.assign(new Error('x'), { errorMessage: 'MESSAGE_ID_INVALID' })
    if (loc.ref === 'old') throw Object.assign(new Error('x'), { errorMessage: 'FILE_REFERENCE_EXPIRED' })
    if (f.stallMs > 0) {
      // a dead connection: no answer until the caller's timeout
      await sleep(Math.min(f.stallMs, timeoutMs + 50))
      if (f.stallMs >= timeoutMs) throw new TgError('timeout', 'chunk: no answer')
    }
    await sleep(f.latency * (0.5 + Math.random()))
    const r = Math.random()
    if (r < f.fail) {
      mock.stats.failed++
      throw new TgError(Math.random() < 0.5 ? 'timeout' : 'network', 'injected failure')
    }
    if (r < f.fail + f.flood) throw Object.assign(new Error('x'), { errorMessage: 'FLOOD_WAIT_1' })
    if (r < f.fail + f.flood + f.ref) {
      this.refs.set(loc.id, 'ok')
      throw Object.assign(new Error('x'), { errorMessage: 'FILE_REFERENCE_EXPIRED' })
    }
    const name = loc.id.split('#')[0]
    const res = await fetch('/mock/files/' + name, { headers: { Range: `bytes=${offset}-${offset + limit - 1}` } })
    if (res.status === 416) return new Uint8Array(0)
    const b = new Uint8Array(await res.arrayBuffer())
    if (f.speedKBs > 0) await sleep((b.length / 1024 / f.speedKBs) * 1000)
    return b
  }

  async refreshFile(loc: FileLoc): Promise<FileLoc> {
    mock.stats.refreshes++
    await sleep(100)
    if (this.refs.get(loc.id) === 'gone') throw new TgError('gone', 'MESSAGE_ID_INVALID')
    return { ...loc, ref: 'ok' }
  }

  async smallFile(loc: FileLoc): Promise<Uint8Array> {
    const name = loc.id.split('#')[0]
    const res = await fetch('/mock/files/' + name)
    if (!res.ok) throw new TgError('gone', 'missing')
    return new Uint8Array(await res.arrayBuffer())
  }

  clearCache() {
    log('mock', true, 'cache cleared')
  }

  kick() {
    mock.stats.kicks++
    log('mock', true, 'kick')
  }
}

export function createClient(): TgClient {
  return new MockClient()
}
