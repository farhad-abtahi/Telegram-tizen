// Fake Tizen filesystem + Samsung AVPlay for the mock build (?tizen=1), so the "TV player" fallback (download to
// the TV, then AVPlay) runs in the desktop tests. AVPlay is imitated with a hidden <video> element; it plays what
// the desktop browser can decode (the tests use VP9 files).
type Listener = Record<string, (...a: unknown[]) => void>

const files = new Map<string, Uint8Array[]>()
const q = new URLSearchParams(location.search)
const freeBytes = Number(q.get('free') ?? 10 * 1024 * 1024 * 1024)

function b64bytes(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function fileObj(name: string) {
  return {
    name,
    fullPath: 'downloads/' + name,
    get fileSize() {
      return (files.get(name) ?? []).reduce((a, b) => a + b.length, 0)
    },
    toURI: () => 'mockfs://' + name,
    openStream(_mode: string, ok: (s: unknown) => void) {
      files.set(name, [])
      ok({
        writeBase64: (s: string) => files.get(name)!.push(b64bytes(s)),
        close: () => undefined,
      })
    },
  }
}

const dir = {
  ...fileObj(''),
  createFile: (name: string) => {
    files.set(name, [])
    return fileObj(name)
  },
  resolve: (name: string) => {
    if (!files.has(name)) throw new Error('NotFoundError')
    return fileObj(name)
  },
  deleteFile: (path: string, ok: () => void) => {
    files.delete(path.replace(/^downloads\//, ''))
    ok()
  },
  listFiles: (ok: (f: unknown[]) => void) => ok([...files.keys()].map(fileObj)),
}

let video: HTMLVideoElement | null = null
let listener: Listener = {}
let timer: ReturnType<typeof setInterval> | null = null
let state = 'NONE'

const avplay = {
  open(uri: string) {
    const name = uri.replace('mockfs://', '')
    const parts = files.get(name)
    if (!parts) throw new Error('InvalidValuesError: no such file')
    video = document.createElement('video')
    video.id = 'avsim'
    video.muted = true
    video.style.cssText = 'position:absolute;top:0;left:0;width:1920px;height:1080px;z-index:-2'
    document.body.appendChild(video)
    video.src = URL.createObjectURL(new Blob(parts as BlobPart[], { type: 'video/mp4' }))
    state = 'IDLE'
  },
  prepareAsync(ok: () => void, err: (e: unknown) => void) {
    const v = video!
    v.onloadedmetadata = () => {
      state = 'READY'
      ok()
    }
    v.onerror = () => err({ name: 'PLAYER_ERROR_NOT_SUPPORTED_FILE' })
    v.onended = () => listener.onstreamcompleted?.()
    v.onwaiting = () => listener.onbufferingstart?.()
    v.onplaying = () => listener.onbufferingcomplete?.()
    timer = setInterval(() => video && listener.oncurrentplaytime?.(Math.floor(video.currentTime * 1000)), 500)
  },
  play() {
    state = 'PLAYING'
    void video?.play().catch(() => undefined)
  },
  pause() {
    state = 'PAUSED'
    video?.pause()
  },
  seekTo(ms: number, ok?: () => void) {
    if (video) video.currentTime = ms / 1000
    setTimeout(() => ok?.(), 50)
  },
  stop() {
    video?.pause()
    state = 'IDLE'
  },
  close() {
    if (timer) clearInterval(timer)
    if (video) {
      video.remove()
      video = null
    }
    state = 'NONE'
  },
  getDuration: () => Math.floor((video?.duration ?? 0) * 1000),
  getCurrentTime: () => Math.floor((video?.currentTime ?? 0) * 1000),
  getState: () => state,
  setListener(l: Listener) {
    listener = l
  },
  setDisplayRect: () => undefined,
  setDisplayMethod: () => undefined,
  getTotalTrackInfo: () => [
    { index: 0, type: 'VIDEO', extra_info: '{"fourCC":"VP90"}' },
    { index: 1, type: 'AUDIO', extra_info: '{"language":"eng","fourCC":"OPUS","channels":2}' },
  ],
  setSelectTrack: () => undefined,
  setSilentSubtitle: () => undefined,
}

const w = window as unknown as Record<string, unknown>
w.tizen = {
  filesystem: { resolve: (_l: string, ok: (d: unknown) => void) => ok(dir) },
  systeminfo: { getPropertyValue: (_p: string, ok: (v: unknown) => void) => ok({ units: [{ availableCapacity: freeBytes, type: 'INTERNAL', isRemovable: false }] }) },
}
w.webapis = { avplay }
w.__fakeFs = files
