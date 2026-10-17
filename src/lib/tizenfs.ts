// Writing a downloaded file to the TV's storage for AVPlay (Tizen 4 "filesystem" API, callback style).
// Everything is feature-detected; on a desktop browser `available()` is false (the mock build provides a fake).
// [TV?] untested on the owner's TV: virtual root 'downloads', writeBase64 speed, AVPlay opening file:// URIs.

type TzFile = {
  fullPath: string
  name: string
  fileSize: number
  toURI(): string
  openStream(mode: string, ok: (s: TzStream) => void, err: (e: unknown) => void, enc?: string): void
}
type TzDir = TzFile & {
  createFile(name: string): TzFile
  resolve(name: string): TzFile
  deleteFile(path: string, ok: () => void, err: (e: unknown) => void): void
  listFiles(ok: (files: TzFile[]) => void, err: (e: unknown) => void): void
}
type TzStream = { writeBase64(s: string): void; close(): void }
type TzFs = { resolve(loc: string, ok: (d: TzDir) => void, err: (e: unknown) => void, mode?: string): void }
type SysInfo = { getPropertyValue(p: string, ok: (v: { units: { availableCapacity: number; type: string; isRemovable: boolean }[] }) => void, err: (e: unknown) => void): void }

const PREFIX = 'tgtv-'

function api(): { fs: TzFs; sys?: SysInfo } | null {
  const tz = (window as unknown as { tizen?: { filesystem?: TzFs; systeminfo?: SysInfo } }).tizen
  return tz && tz.filesystem ? { fs: tz.filesystem, sys: tz.systeminfo } : null
}

export const fsAvailable = () => api() !== null

function dir(): Promise<TzDir> {
  const a = api()
  if (!a) return Promise.reject(new Error('no Tizen filesystem'))
  return new Promise((ok, err) => a.fs.resolve('downloads', ok, (e) => err(new Error('downloads folder: ' + errText(e))), 'rw'))
}

export function errText(e: unknown): string {
  const x = e as { name?: string; message?: string }
  return x && (x.message || x.name) ? `${x.name ?? ''} ${x.message ?? ''}`.trim() : String(e)
}

/** Free bytes on internal storage (Infinity when unknown). */
export function freeBytes(): Promise<number> {
  const sys = api()?.sys
  if (!sys) return Promise.resolve(Infinity)
  return new Promise((ok) => {
    try {
      sys.getPropertyValue(
        'STORAGE',
        (v) => {
          const internal = v.units.filter((u) => !u.isRemovable)
          ok(internal.length ? Math.max(...internal.map((u) => u.availableCapacity)) : Infinity)
        },
        () => ok(Infinity),
      )
    } catch {
      ok(Infinity)
    }
  })
}

/** Deletes the app's earlier downloads (keeps `keep` if given). */
export async function cleanDownloads(keep?: string): Promise<void> {
  let d: TzDir
  try {
    d = await dir()
  } catch {
    return
  }
  const files = await new Promise<TzFile[]>((ok) => d.listFiles(ok, () => ok([])))
  for (const f of files) {
    if (f.name.indexOf(PREFIX) !== 0 || f.name === keep) continue
    await new Promise<void>((ok) => {
      try {
        d.deleteFile(f.fullPath, ok, () => ok())
      } catch {
        ok()
      }
    })
  }
}

export const downloadName = (key: string, ext: string) => PREFIX + key.replace(/[^0-9a-zA-Z_-]/g, '_') + '.' + ext

/** An existing complete download of `name` with this size, if any: its URI. */
export async function existing(name: string, size: number): Promise<string | null> {
  try {
    const d = await dir()
    const f = d.resolve(name)
    return f.fileSize === size ? f.toURI() : null
  } catch {
    return null
  }
}

export type Writer = { write(b: Uint8Array): Promise<void>; close(): Promise<string>; abort(): Promise<void> }

/** Creates (replacing) the file and returns a sequential writer; close() resolves its file:// URI. */
export async function createWriter(name: string): Promise<Writer> {
  const d = await dir()
  try {
    const old = d.resolve(name)
    await new Promise<void>((ok) => d.deleteFile(old.fullPath, ok, () => ok()))
  } catch {
    /* did not exist */
  }
  const file = d.createFile(name)
  const stream = await new Promise<TzStream>((ok, err) => file.openStream('w', ok, (e) => err(new Error('open for writing: ' + errText(e)))))
  let closed = false
  return {
    async write(b: Uint8Array) {
      // writeBytes wants a plain array of numbers (slow for MBs); base64 crosses the bridge as one string.
      stream.writeBase64(toBase64(b))
    },
    async close() {
      if (!closed) stream.close()
      closed = true
      return file.toURI()
    },
    async abort() {
      if (!closed) {
        try {
          stream.close()
        } catch {
          /* ignore */
        }
      }
      closed = true
      await new Promise<void>((ok) => {
        try {
          d.deleteFile(file.fullPath, ok, () => ok())
        } catch {
          ok()
        }
      })
    },
  }
}

export function toBase64(b: Uint8Array): string {
  let s = ''
  const step = 0x8000
  for (let i = 0; i < b.length; i += step) s += String.fromCharCode.apply(null, Array.prototype.slice.call(b.subarray(i, i + step)) as number[])
  return btoa(s)
}
