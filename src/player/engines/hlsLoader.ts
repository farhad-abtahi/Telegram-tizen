import type HlsType from 'hls.js'

// Loads hls.js on demand from ./vendor/hls.min.js (a classic UMD script that sets window.Hls).
export const hlsGlobal = (): typeof HlsType | undefined => (window as unknown as { Hls?: typeof HlsType }).Hls

// Cheap pre-check (no download): can this browser do MSE at all?
export function hlsSupported(): boolean {
  try {
    const g = hlsGlobal()
    if (g) return g.isSupported()
    const w = window as unknown as { MediaSource?: unknown; WebKitMediaSource?: unknown }
    return typeof (w.MediaSource ?? w.WebKitMediaSource) !== 'undefined'
  } catch {
    return false
  }
}

let pending: Promise<typeof HlsType> | null = null

export function loadHls(): Promise<typeof HlsType> {
  const g = hlsGlobal()
  if (g) return g.isSupported() ? Promise.resolve(g) : Promise.reject(new Error('MSE not supported'))
  if (!pending) {
    pending = new Promise<typeof HlsType>((resolve, reject) => {
      const s = document.createElement('script')
      s.src = './vendor/hls.min.js'
      s.onload = () => {
        const h = hlsGlobal()
        if (h && h.isSupported()) resolve(h)
        else {
          pending = null
          reject(new Error(h ? 'MSE not supported' : 'hls.js did not initialise'))
        }
      }
      s.onerror = () => {
        pending = null
        reject(new Error('could not load hls.js'))
      }
      document.head.appendChild(s)
    })
  }
  return pending
}
