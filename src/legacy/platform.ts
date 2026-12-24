// Which TV is this, and what does it need? Everything that differs between Tizen versions is decided here.
//   2015 = Tizen 2.3, 2016 = 2.4 (WebKit)   2017 = 3.0 (Chromium 47)   2018 = 4.0 (Chromium 56, the original target)

/** Tizen version from the user agent ("… Tizen 2.4 …"), 0 when it is not a Tizen TV. */
export function tizenVersion(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): number {
  const m = /Tizen[ /](\d+)\.(\d+)/i.exec(ua)
  return m ? Number(m[1]) + Number(m[2]) / 10 : 0
}

export type Quirks = {
  /** MSE before Tizen 4 only seeks reliably to key frames (Dolby OptiView / THEOplayer device notes) */
  keyframeSeek: boolean
  /** .m3u8: Samsung's own player first, hls.js second */
  avplayHlsFirst: boolean
  /** downloaded chunks kept in memory */
  cacheBytes: number
  /** seconds of video to keep ahead while playing / paused */
  aheadPlaying: number
  aheadPaused: number
}

export function quirksFor(version: number): Quirks {
  const webkit = version > 0 && version < 3
  const old = version > 0 && version < 4
  return {
    keyframeSeek: old,
    avplayHlsFirst: webkit,
    cacheBytes: (webkit ? 16 : old ? 32 : 48) * 1024 * 1024,
    aheadPlaying: webkit ? 30 : 60,
    aheadPaused: webkit ? 60 : 150,
  }
}

export const quirks: Quirks = quirksFor(tizenVersion())
