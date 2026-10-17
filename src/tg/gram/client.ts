// The real Telegram client: GramJS (MTProto over WebSocket) with the TV's own reliability layer around it.
//  - every request has a timeout (GramJS has none: a dead socket would hang a screen forever);
//  - "is the session logged in?" is answered by a real request; network trouble never reads as "logged out";
//  - file chunks are downloaded on separate per-data-center connections; a connection that times out twice is
//    replaced; kick() rebuilds them all;
//  - peers are remembered across restarts (GramJS's entity cache is memory-only).
// NEVER TESTED AGAINST REAL TELEGRAM: the sandbox where this was written cannot reach Telegram. See PROGRESS.md.
import './env'
import { Api, TelegramClient } from 'telegram'
import { computeCheck } from 'telegram/Password'
import bigInt from 'big-integer'
import { Buffer } from 'buffer'
import { log } from '../../lib/log'
import { BoundedMap, storage } from '../../lib/storage'
import type { Credentials, StartResult, TgClient } from '../api'
import { TgError, toTgError } from '../errors'
import type { Chat, ConnState, FileLoc, LinkItem, LoginStep, Me, MediaFilter, MediaItem, Page, PeerRef, QrLogin } from '../types'
import { entities, inputLocation, inputPeer, mapDialogs, mapMessage, peerId, peerRefOf, chatTitle } from './map'
import { baseName, nameScore } from '../../player/subtitles/load'
import { TvSession } from './session'
import { classify, normalizeUrl, parsePost } from '../links'
import { TvWebSocket } from './socket'

const SESSION_KEY = 'tg.session'
const REQ_TIMEOUT = 20_000
const CONNECT_TIMEOUT = 25_000
const SMALL_CACHE = 300
const SUB_EXT = /\.(srt|ass|ssa|vtt|sub|zip)$/i

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    p,
    new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new TgError('timeout', `${what}: no answer in ${Math.round(ms / 1000)} s`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const isPeer = (x: unknown): x is PeerRef => !!x && typeof (x as PeerRef).id === 'string' && typeof (x as PeerRef).type === 'string'

class GramClient implements TgClient {
  readonly kind = 'gram' as const
  private cred: Credentials | null = null
  private client: TelegramClient | null = null
  private conn: ConnState = 'connecting'
  private stateFns = new Set<(s: ConnState) => void>()
  private peers = new BoundedMap<PeerRef>('tg.peers', 800, isPeer)
  private selfId = storage.get('tg.self') ?? ''
  private phone = ''
  private codeHash = ''
  private timeouts = new Map<number, number>()
  private small = new Map<string, Promise<Uint8Array>>()
  private loginUpdate: (() => void) | null = null

  configure(c: Credentials) {
    this.cred = c
  }

  hasCredentials() {
    return !!this.cred && !!this.cred.apiId && !!this.cred.apiHash
  }

  state() {
    return this.conn
  }

  onState(fn: (s: ConnState) => void) {
    this.stateFns.add(fn)
    return () => {
      this.stateFns.delete(fn)
    }
  }

  private setConn(s: ConnState) {
    if (s === this.conn) return
    this.conn = s
    log('tg', s === 'online', 'connection ' + s)
    this.stateFns.forEach((f) => f(s))
  }

  private session: TvSession | null = null

  private async make(): Promise<TelegramClient> {
    if (!this.cred) throw new TgError('badInput', 'API_ID_INVALID: no api_id / api_hash in config.json')
    const session = new TvSession(storage.get(SESSION_KEY) ?? '')
    await session.loadOthers()
    this.session = session
    const c = new TelegramClient(session, this.cred.apiId, this.cred.apiHash, {
      connectionRetries: Infinity,
      retryDelay: 2000,
      autoReconnect: true,
      requestRetries: 3,
      timeout: 15,
      floodSleepThreshold: 5,
      useWSS: true,
      networkSocket: TvWebSocket as never,
      deviceModel: 'Samsung TV',
      systemVersion: 'Tizen 4.0',
      appVersion: 'TV 0.1',
      langCode: 'en',
      systemLangCode: 'en',
    })
    c.setLogLevel('error' as never)
    // login token updates (QR login) arrive as raw updates
    c.addEventHandler((u: unknown) => {
      if (u instanceof Api.UpdateLoginToken) this.loginUpdate?.()
    })
    return c
  }

  private saveSession() {
    const c = this.client
    if (!c) return
    try {
      const str = (c.session as TvSession).save()
      if (str) storage.set(SESSION_KEY, str)
    } catch (e) {
      log('tg', false, 'session save ' + (e as Error).message)
    }
  }

  private making: Promise<TelegramClient> | null = null

  private async ensure(): Promise<TelegramClient> {
    if (!this.client) {
      if (!this.making) this.making = this.make().finally(() => (this.making = null))
      this.client = await this.making
    }
    const c = this.client
    if (!c.connected) {
      this.setConn('connecting')
      await withTimeout(c.connect(), CONNECT_TIMEOUT, 'connect')
    }
    return c
  }

  /** One request with a timeout; network trouble retried a few times with a reconnect in between. */
  private async call<T>(req: Api.AnyRequest, opts: { timeout?: number; tries?: number } = {}): Promise<T> {
    const tries = opts.tries ?? 3
    let last: TgError | null = null
    for (let i = 0; i < tries; i++) {
      try {
        const c = await this.ensure()
        const r = (await withTimeout(c.invoke(req as never), opts.timeout ?? REQ_TIMEOUT, (req as { className?: string }).className ?? 'request')) as T
        this.setConn('online')
        return r
      } catch (e) {
        const t = toTgError(e)
        last = t
        if (t.kind === 'flood' && t.wait <= 30) {
          await sleep(t.wait * 1000 + 300)
          continue
        }
        if (t.kind !== 'timeout' && t.kind !== 'network') throw t
        this.setConn('offline')
        await sleep(1000 * (i + 1))
        try {
          await this.client?.disconnect()
        } catch {
          /* ignore */
        }
      }
    }
    throw last ?? new TgError('network', 'request failed')
  }

  async start(): Promise<StartResult> {
    if (!storage.get(SESSION_KEY)) {
      await this.ensure().catch(() => undefined)
      return 'login'
    }
    // Keep trying while the network is down: only Telegram itself saying "not authorized" means logged out.
    for (let i = 0; ; i++) {
      try {
        await this.call(new Api.updates.GetState(), { tries: 1 })
        this.saveSession()
        await this.me().catch(() => undefined)
        return 'ready'
      } catch (e) {
        const t = toTgError(e)
        if (t.kind === 'auth' || /AUTH_KEY|USER_DEACTIVATED|SESSION/.test(t.message)) {
          log('tg', false, 'session no longer valid: ' + t.message)
          storage.remove(SESSION_KEY)
          this.session?.clearOthers()
          this.client = null
          return 'login'
        }
        if (t.kind === 'badInput') throw t
        log('tg', false, `start (try ${i + 1}): ${t.message}`)
        this.setConn('offline')
        await sleep(Math.min(15000, 2000 * (i + 1)))
      }
    }
  }

  // ---- login ----
  async qrLogin(show: (q: QrLogin) => void, cancelled: () => boolean): Promise<LoginStep> {
    const cred = this.cred!
    for (;;) {
      if (cancelled()) throw new TgError('cancelled', 'cancelled')
      let r: Api.auth.TypeLoginToken
      try {
        r = await this.call<Api.auth.TypeLoginToken>(new Api.auth.ExportLoginToken({ apiId: cred.apiId, apiHash: cred.apiHash, exceptIds: [] }))
      } catch (e) {
        const t = toTgError(e)
        if (t.kind === 'password') return this.passwordStep()
        throw t
      }
      if (r instanceof Api.auth.LoginTokenMigrateTo) {
        log('tg', true, `QR login continues on DC ${r.dcId}`)
        const c = await this.ensure()
        await (c as unknown as { _switchDC(dc: number): Promise<void> })._switchDC(r.dcId)
        try {
          r = await this.call<Api.auth.TypeLoginToken>(new Api.auth.ImportLoginToken({ token: r.token }))
        } catch (e) {
          const t = toTgError(e)
          if (t.kind === 'password') return this.passwordStep()
          throw t
        }
      }
      if (r instanceof Api.auth.LoginTokenSuccess) return this.loggedIn(r.authorization)
      if (r instanceof Api.auth.LoginToken) {
        const token = Buffer.from(r.token).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
        show({ url: 'tg://login?token=' + token, expires: r.expires * 1000 })
        // Wait for the phone (updateLoginToken) or the token's expiry, whichever comes first; then ask again.
        const wait = Math.max(5000, Math.min(30000, r.expires * 1000 - Date.now() - 2000))
        await new Promise<void>((res) => {
          const timer = setTimeout(done, wait)
          const poll = setInterval(() => cancelled() && done(), 500)
          this.loginUpdate = done
          function done() {
            clearTimeout(timer)
            clearInterval(poll)
            res()
          }
        })
        this.loginUpdate = null
      }
    }
  }

  async sendCode(phone: string): Promise<LoginStep> {
    const cred = this.cred!
    this.phone = phone.replace(/[^\d+]/g, '')
    const r = await this.call<Api.auth.TypeSentCode>(
      new Api.auth.SendCode({ phoneNumber: this.phone, apiId: cred.apiId, apiHash: cred.apiHash, settings: new Api.CodeSettings({}) }),
    )
    if (r instanceof Api.auth.SentCodeSuccess) return this.loggedIn(r.authorization)
    if (!(r instanceof Api.auth.SentCode)) throw new TgError('other', 'unexpected answer to sendCode')
    this.codeHash = r.phoneCodeHash
    const t = r.type
    const via = t instanceof Api.auth.SentCodeTypeApp ? 'your Telegram app' : t instanceof Api.auth.SentCodeTypeSms ? 'SMS' : t instanceof Api.auth.SentCodeTypeCall ? 'a phone call' : 'Telegram'
    const length = (t as { length?: number }).length
    return { next: 'code', via, length }
  }

  async signIn(code: string): Promise<LoginStep> {
    try {
      const r = await this.call<Api.auth.TypeAuthorization>(new Api.auth.SignIn({ phoneNumber: this.phone, phoneCodeHash: this.codeHash, phoneCode: code.replace(/\D/g, '') }))
      return this.loggedIn(r)
    } catch (e) {
      const t = toTgError(e)
      if (t.kind === 'password') return this.passwordStep()
      throw t
    }
  }

  private async passwordStep(): Promise<LoginStep> {
    const p = await this.call<Api.account.Password>(new Api.account.GetPassword())
    return { next: 'password', hint: p.hint || undefined }
  }

  async password(pw: string): Promise<LoginStep> {
    const p = await this.call<Api.account.Password>(new Api.account.GetPassword())
    const check = await computeCheck(p, pw)
    const r = await this.call<Api.auth.TypeAuthorization>(new Api.auth.CheckPassword({ password: check }), { timeout: 60_000 })
    return this.loggedIn(r)
  }

  private async loggedIn(a: Api.auth.TypeAuthorization): Promise<LoginStep> {
    if (a instanceof Api.auth.AuthorizationSignUpRequired) return { next: 'signup' }
    this.saveSession()
    if (a instanceof Api.auth.Authorization && a.user instanceof Api.User) {
      this.selfId = String(a.user.id)
      storage.set('tg.self', this.selfId)
    }
    log('tg', true, 'logged in')
    return { next: 'done' }
  }

  async logout() {
    try {
      await this.call(new Api.auth.LogOut(), { tries: 1, timeout: 8000 })
    } catch {
      /* logged out locally anyway */
    }
    storage.remove(SESSION_KEY)
    storage.remove('tg.self')
    this.session?.clearOthers()
    try {
      await this.client?.disconnect()
    } catch {
      /* ignore */
    }
    this.client = null
  }

  async me(): Promise<Me> {
    const r = await this.call<Api.TypeUser[]>(new Api.users.GetUsers({ id: [new Api.InputUserSelf()] }))
    const u = r[0]
    if (!(u instanceof Api.User)) throw new TgError('auth', 'no user')
    this.selfId = String(u.id)
    storage.set('tg.self', this.selfId)
    return { id: this.selfId, name: [u.firstName, u.lastName].filter(Boolean).join(' '), username: u.username, phone: u.phone, premium: !!u.premium }
  }

  // ---- chats & media ----
  private remember(chats: Chat[]) {
    for (const c of chats) this.peers.set(c.id, c.peer)
  }

  peerOf = (chatId: string): PeerRef | undefined => this.peers.get(chatId)

  async dialogs(cursor?: string, archived?: boolean): Promise<Page<Chat>> {
    const off = cursor ? (JSON.parse(cursor) as { date: number; id: number; peer: PeerRef }) : null
    const r = await this.call<Api.messages.TypeDialogs>(
      new Api.messages.GetDialogs({
        offsetDate: off?.date ?? 0,
        offsetId: off?.id ?? 0,
        offsetPeer: off ? inputPeer(off.peer, this.selfId) : new Api.InputPeerEmpty(),
        limit: 40,
        hash: bigInt(0),
        folderId: archived ? 1 : undefined,
        excludePinned: !!off,
      }),
    )
    const { chats, last } = mapDialogs(r, this.selfId)
    this.remember(chats)
    if (!off && !archived && this.selfId && !chats.some((c) => c.kind === 'saved')) {
      const peer: PeerRef = { type: 'user', id: this.selfId, accessHash: '0' }
      chats.unshift({ id: this.selfId, peer, kind: 'saved', title: 'Saved Messages', unread: 0 })
      this.peers.set(this.selfId, peer)
    }
    // Saved Messages first
    chats.sort((a, b) => (a.kind === 'saved' ? -1 : b.kind === 'saved' ? 1 : 0))
    const more = !(r instanceof Api.messages.Dialogs) && chats.length > 0 && !!last
    return { items: chats, next: more ? JSON.stringify(last) : undefined }
  }

  private filter(f: MediaFilter): Api.TypeMessagesFilter {
    if (f === 'video') return new Api.InputMessagesFilterVideo()
    if (f === 'photo') return new Api.InputMessagesFilterPhotos()
    if (f === 'audio') return new Api.InputMessagesFilterMusic()
    return new Api.InputMessagesFilterDocument()
  }

  private async searchChat(chat: Chat, f: MediaFilter, offsetId: number, q: string, limit: number) {
    const r = await this.call<Api.messages.TypeMessages>(
      new Api.messages.Search({ peer: inputPeer(chat.peer, this.selfId), q, filter: this.filter(f), minDate: 0, maxDate: 0, offsetId, addOffset: 0, limit, maxId: 0, minId: 0, hash: bigInt(0) }),
    )
    if (r instanceof Api.messages.MessagesNotModified) return { items: [] as MediaItem[], ids: [] as number[], full: false }
    const items: MediaItem[] = []
    const ids: number[] = []
    for (const m of r.messages) {
      ids.push(m.id)
      const it = mapMessage(m, chat.id, chat.title)
      if (it) items.push(it)
    }
    return { items, ids, full: r.messages.length >= limit }
  }

  async media(chat: Chat, f: MediaFilter, cursor?: string, query = ''): Promise<Page<MediaItem>> {
    this.peers.set(chat.id, chat.peer)
    const LIMIT = 40
    if (f !== 'video') {
      const off = cursor ? Number(cursor) : 0
      const r = await this.searchChat(chat, f, off, query, LIMIT)
      const items = f === 'file' ? r.items : r.items.filter((x) => x.kind === f)
      return { items, next: r.full ? String(Math.min(...r.ids)) : undefined }
    }
    // Videos = "video" messages + video files sent as documents, merged newest first.
    const off = cursor ? (JSON.parse(cursor) as { v: number; d: number }) : { v: 0, d: 0 }
    const [v, d] = await Promise.all([
      off.v >= 0 ? this.searchChat(chat, 'video', off.v, query, LIMIT) : Promise.resolve(null),
      off.d >= 0 ? this.searchChat(chat, 'file', off.d, query, LIMIT) : Promise.resolve(null),
    ])
    const lastV = v && v.full ? Math.min(...v.ids) : 0
    const lastD = d && d.full ? Math.min(...d.ids) : 0
    const boundary = Math.max(lastV, lastD)
    const seen = new Set<number>()
    const items = [...(v?.items ?? []), ...(d?.items ?? []).filter((x) => x.kind === 'video')]
      .filter((x) => x.msgId >= boundary && !seen.has(x.msgId) && (seen.add(x.msgId), true))
      .sort((a, b) => b.msgId - a.msgId)
    const next = boundary > 0 ? JSON.stringify({ v: v && v.full ? boundary : -1, d: d && d.full ? boundary : -1 }) : undefined
    return { items, next }
  }

  async search(query: string, f: MediaFilter, cursor?: string): Promise<Page<MediaItem>> {
    const off = cursor ? (JSON.parse(cursor) as { rate: number; id: number; peer: PeerRef | null }) : { rate: 0, id: 0, peer: null }
    const r = await this.call<Api.messages.TypeMessages>(
      new Api.messages.SearchGlobal({
        q: query,
        filter: this.filter(f === 'video' ? 'video' : f),
        minDate: 0,
        maxDate: 0,
        offsetRate: off.rate,
        offsetPeer: off.peer ? inputPeer(off.peer, this.selfId) : new Api.InputPeerEmpty(),
        offsetId: off.id,
        limit: 40,
      }),
    )
    if (r instanceof Api.messages.MessagesNotModified) return { items: [] }
    const e = entities(r.users, r.chats)
    const items: MediaItem[] = []
    let lastPeer: PeerRef | null = null
    let lastId = 0
    for (const m of r.messages) {
      if (!(m instanceof Api.Message)) continue
      const id = peerId(m.peerId)
      const peer = peerRefOf(id, e)
      if (peer) this.peers.set(id, peer)
      const it = mapMessage(m, id, chatTitle(id, e, this.selfId).title)
      if (it) items.push(it)
      lastPeer = peer ?? null
      lastId = m.id
    }
    const nextRate = r instanceof Api.messages.MessagesSlice ? r.nextRate : undefined
    const more = r instanceof Api.messages.MessagesSlice && r.messages.length > 0 && nextRate !== undefined
    return { items, next: more ? JSON.stringify({ rate: nextRate, id: lastId, peer: lastPeer }) : undefined }
  }

  async links(chat: Chat, cursor?: string): Promise<Page<LinkItem>> {
    this.peers.set(chat.id, chat.peer)
    const LIMIT = 40
    const r = await this.call<Api.messages.TypeMessages>(
      new Api.messages.Search({ peer: inputPeer(chat.peer, this.selfId), q: '', filter: new Api.InputMessagesFilterUrl(), minDate: 0, maxDate: 0, offsetId: cursor ? Number(cursor) : 0, addOffset: 0, limit: LIMIT, maxId: 0, minId: 0, hash: bigInt(0) }),
    )
    if (r instanceof Api.messages.MessagesNotModified) return { items: [] }
    const items: LinkItem[] = []
    let last = 0
    for (const m of r.messages) {
      last = m.id
      if (!(m instanceof Api.Message)) continue
      for (const l of messageLinks(m)) items.push({ ...l, key: `${chat.id}:${m.id}:${items.length}`, chatId: chat.id, chatTitle: chat.title, msgId: m.id, date: m.date, kind: classify(l.url) })
    }
    return { items, next: r.messages.length >= LIMIT ? String(last) : undefined }
  }

  async resolvePost(url: string): Promise<MediaItem | null> {
    const p = parsePost(url)
    if (!p) return null
    let chatId: string
    let peer: PeerRef | undefined
    let title: string | undefined
    if (p.username) {
      const r = await this.call<Api.contacts.ResolvedPeer>(new Api.contacts.ResolveUsername({ username: p.username }))
      const e = entities(r.users, r.chats)
      chatId = peerId(r.peer)
      peer = peerRefOf(chatId, e)
      title = chatTitle(chatId, e, this.selfId).title
    } else {
      chatId = '-100' + p.channelId
      peer = this.peerOf(chatId)
    }
    if (!peer) throw new TgError('gone', 'CHANNEL_PRIVATE: you are not a member of that private channel')
    this.peers.set(chatId, peer)
    const ids = [new Api.InputMessageID({ id: p.msgId })]
    const r =
      peer.type === 'channel'
        ? await this.call<Api.messages.TypeMessages>(new Api.channels.GetMessages({ channel: new Api.InputChannel({ channelId: bigInt(peer.id), accessHash: bigInt(peer.accessHash) }), id: ids }))
        : await this.call<Api.messages.TypeMessages>(new Api.messages.GetMessages({ id: ids }))
    if (r instanceof Api.messages.MessagesNotModified) return null
    const m = r.messages.find((x) => x.id === p.msgId)
    return m ? mapMessage(m, chatId, title) : null
  }

  async subtitles(item: MediaItem): Promise<MediaItem[]> {
    const peer = this.peerOf(item.chatId)
    if (!peer) return []
    const p = inputPeer(peer, this.selfId)
    // 1. files posted around the video; 2. the chat searched for the movie's name (subtitles posted days later)
    const words = baseName(item.name).split(' ').filter((w) => w.length > 1 && !/^\d{3,4}p$/.test(w)).slice(0, 3).join(' ')
    const [near, named] = await Promise.all([
      this.call<Api.messages.TypeMessages>(new Api.messages.GetHistory({ peer: p, offsetId: item.msgId + 40, offsetDate: 0, addOffset: 0, limit: 80, maxId: 0, minId: 0, hash: bigInt(0) })).catch(() => null),
      words
        ? this.call<Api.messages.TypeMessages>(new Api.messages.Search({ peer: p, q: words, filter: new Api.InputMessagesFilterDocument(), minDate: 0, maxDate: 0, offsetId: 0, addOffset: 0, limit: 40, maxId: 0, minId: 0, hash: bigInt(0) })).catch(() => null)
        : Promise.resolve(null),
    ])
    const out: MediaItem[] = []
    const seen = new Set<number>()
    for (const r of [near, named]) {
      if (!r || r instanceof Api.messages.MessagesNotModified) continue
      for (const m of r.messages) {
        const it = mapMessage(m, item.chatId)
        if (it && SUB_EXT.test(it.name) && it.size < 8 * 1024 * 1024 && !seen.has(it.msgId)) {
          seen.add(it.msgId)
          out.push(it)
        }
      }
    }
    // best name match first, then the closest to the video
    return out.sort((a, b) => nameScore(item.name, b.name) - nameScore(item.name, a.name) || Math.abs(a.msgId - item.msgId) - Math.abs(b.msgId - item.msgId))
  }

  // ---- files ----
  private async senderFor(dc: number) {
    const c = await this.ensure()
    return withTimeout(c.getSender(dc), CONNECT_TIMEOUT, `connect to DC ${dc}`)
  }

  private resetSender(dc: number) {
    const c = this.client as unknown as { _exportedSenderPromises?: Map<number, Promise<{ disconnect(): Promise<void> }>> } | null
    const m = c?._exportedSenderPromises
    const p = m?.get(dc)
    if (!m || !p) return
    m.delete(dc)
    log('tg', false, `replacing the download connection to DC ${dc}`)
    void p.then((s) => s.disconnect()).catch(() => undefined)
  }

  async downloadChunk(loc: FileLoc, offset: number, limit: number, timeoutMs: number): Promise<Uint8Array> {
    try {
      const location = inputLocation(loc, this.peerOf, this.selfId)
      const sender = await this.senderFor(loc.dcId)
      const req = new Api.upload.GetFile({ location, offset: bigInt(offset), limit, precise: false, cdnSupported: false })
      const c = this.client!
      const invoke = c.invoke.bind(c) as unknown as (r: unknown, dc: number, s: unknown) => Promise<unknown>
      const r = await withTimeout(invoke(req, loc.dcId, sender), timeoutMs, `chunk ${offset}`)
      this.timeouts.set(loc.dcId, 0)
      if (r instanceof Api.upload.File) return new Uint8Array(r.bytes)
      throw new TgError('other', 'CDN redirect not requested')
    } catch (e) {
      const t = toTgError(e)
      if (t.kind === 'timeout' || t.kind === 'network') {
        const n = (this.timeouts.get(loc.dcId) ?? 0) + 1
        this.timeouts.set(loc.dcId, n)
        if (n >= 2) {
          this.timeouts.set(loc.dcId, 0)
          this.resetSender(loc.dcId)
        }
      }
      if (t.kind === 'auth' && loc.dcId !== (this.client?.session.dcId ?? 0)) {
        // that DC no longer knows our key / authorization: forget the key and connect afresh
        this.session?.forget(loc.dcId)
        this.resetSender(loc.dcId)
        throw new TgError('network', t.message)
      }
      throw t
    }
  }

  async refreshFile(loc: FileLoc): Promise<FileLoc> {
    if (loc.kind === 'peerPhoto') return loc
    const peer = this.peerOf(loc.chatId)
    const ids = [new Api.InputMessageID({ id: loc.msgId })]
    const r =
      peer && peer.type === 'channel'
        ? await this.call<Api.messages.TypeMessages>(new Api.channels.GetMessages({ channel: new Api.InputChannel({ channelId: bigInt(peer.id), accessHash: bigInt(peer.accessHash) }), id: ids }))
        : await this.call<Api.messages.TypeMessages>(new Api.messages.GetMessages({ id: ids }))
    if (r instanceof Api.messages.MessagesNotModified) throw new TgError('gone', 'MESSAGE_ID_INVALID')
    const m = r.messages.find((x) => x.id === loc.msgId)
    const fresh = m ? mapMessage(m, loc.chatId) : null
    if (!fresh) throw new TgError('gone', 'MESSAGE_ID_INVALID: message deleted')
    const same = fresh.file.id === loc.id ? fresh.file : fresh.thumb && fresh.thumb.id === loc.id ? fresh.thumb : null
    if (!same) throw new TgError('gone', 'MEDIA_EMPTY: the file was replaced')
    log('tg', true, 'file reference refreshed')
    return { ...loc, ref: same.ref, dcId: same.dcId }
  }

  smallFile(loc: FileLoc, size = 0): Promise<Uint8Array> {
    const key = `${loc.kind}:${loc.id}:${loc.size ?? ''}:${loc.big ? 1 : 0}`
    const hit = this.small.get(key)
    if (hit) return hit
    const p = (async () => {
      let cur = loc
      const parts: Uint8Array[] = []
      const CH = 512 * 1024
      for (let off = 0, tries = 0; ; ) {
        try {
          const b = await this.downloadChunk(cur, off, CH, 20000)
          parts.push(b)
          off += b.length
          tries = 0
          if (b.length < CH || (size && off >= size)) break
        } catch (e) {
          const t = toTgError(e)
          if (++tries > 4) throw t
          if (t.kind === 'ref') cur = await this.refreshFile(cur)
          else if (t.kind === 'migrate' && t.dc) cur = { ...cur, dcId: t.dc }
          else if (t.kind === 'flood') await sleep(Math.min(30, t.wait) * 1000)
          else if (t.kind === 'gone' || t.kind === 'auth' || t.kind === 'badInput') throw t
          else await sleep(800 * tries)
        }
      }
      const n = parts.reduce((a, b) => a + b.length, 0)
      const out = new Uint8Array(n)
      let o = 0
      for (const b of parts) {
        out.set(b, o)
        o += b.length
      }
      return out
    })()
    this.small.set(key, p)
    p.catch(() => this.small.delete(key))
    if (this.small.size > SMALL_CACHE) {
      const first = this.small.keys().next().value
      if (first !== undefined) this.small.delete(first)
    }
    return p
  }

  clearCache() {
    this.small.clear()
  }

  kick() {
    const c = this.client as unknown as { _exportedSenderPromises?: Map<number, unknown> } | null
    const dcs = c?._exportedSenderPromises ? [...c._exportedSenderPromises.keys()] : []
    for (const dc of dcs) this.resetSender(dc)
    void this.call(new Api.Ping({ pingId: bigInt(Date.now()) }), { tries: 2, timeout: 10000 }).catch(() => undefined)
  }
}

export function createClient(): TgClient {
  return new GramClient()
}

/** Every link of a message: plain URLs in the text, hidden ("text") links, and the link preview. */
function messageLinks(m: Api.Message): { url: string; title: string; site?: string }[] {
  const text = m.message || ''
  const out: { url: string; title: string; site?: string }[] = []
  const seen = new Set<string>()
  const wp = m.media instanceof Api.MessageMediaWebPage && m.media.webpage instanceof Api.WebPage ? m.media.webpage : null
  const lineOf = (pos: number) => {
    const start = text.lastIndexOf('\n', pos) + 1
    const end = text.indexOf('\n', pos)
    return text.slice(start, end < 0 ? undefined : end)
  }
  const add = (raw: string, near: string) => {
    const url = normalizeUrl(raw)
    if (seen.has(url)) return
    seen.add(url)
    const preview = wp && normalizeUrl(wp.url) === url ? wp : null
    const label = (preview?.title || near.replace(raw, '').trim() || text.split('\n')[0] || url).slice(0, 120)
    out.push({ url, title: label, site: preview?.siteName })
  }
  for (const e of m.entities ?? []) {
    if (e instanceof Api.MessageEntityUrl) add(text.substr(e.offset, e.length), lineOf(e.offset))
    else if (e instanceof Api.MessageEntityTextUrl) add(e.url, text.substr(e.offset, e.length))
  }
  if (wp) add(wp.url, wp.title || '')
  return out
}
