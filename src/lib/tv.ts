// Samsung remote key codes (Tizen TV) plus desktop equivalents for development.
export const Keys = {
  Back: [10009, 8, 27], // Return, Backspace, Escape
  Enter: [13],
  Left: [37],
  Up: [38],
  Right: [39],
  Down: [40],
  PlayPause: [10252, 32], // MediaPlayPause, Space
  Play: [415],
  Pause: [19],
  Stop: [413],
  FastForward: [417, 190], // MediaFastForward, "."
  Rewind: [412, 188], // MediaRewind, ","
  NextTrack: [10233, 78], // MediaTrackNext, "n"
  PrevTrack: [10232, 80], // MediaTrackPrevious, "p"
  Red: [403, 82], // ColorF0Red, "r" opens the debug log
  Green: [404, 71], // "g"
  Yellow: [405, 89], // "y"
  Blue: [406, 66], // "b"
} as const

export type KeyName = keyof typeof Keys

export const is = (e: KeyboardEvent, k: KeyName) => (Keys[k] as readonly number[]).includes(e.keyCode)

type TizenInput = { registerKey: (name: string) => void }
type TizenApp = { getCurrentApplication: () => { exit: () => void } }
type AppCommon = { setScreenSaver: (state: number) => void; AppCommonScreenSaverState: { SCREEN_SAVER_OFF: number; SCREEN_SAVER_ON: number } }
declare global {
  interface Window {
    tizen?: { tvinputdevice?: TizenInput; application?: TizenApp }
    // Samsung product API, loaded by index.html from $WEBAPIS on the TV only.
    webapis?: { appcommon?: AppCommon; avplay?: unknown }
  }
}

export const isTizen = () => typeof window !== 'undefined' && typeof window.tizen !== 'undefined'

// Media and color keys are not delivered to web apps until they are registered.
export function registerTvKeys() {
  const input = window.tizen?.tvinputdevice
  if (!input) return
  for (const name of [
    'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
    'MediaTrackNext', 'MediaTrackPrevious', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue',
  ]) {
    try {
      input.registerKey(name)
    } catch {
      // Older firmware lacks some keys; the remote still works without them.
    }
  }
}

// Scroll areas are real scrollers (for GPU scrolling), so the browser would also scroll them on
// arrow keys. Spatial navigation owns the arrows; the browser's default is switched off.
export function blockNativeArrowScroll() {
  window.addEventListener('keydown', (e) => {
    if (e.keyCode >= 37 && e.keyCode <= 40) e.preventDefault()
  })
}

// The TV starts its screensaver after a few idle minutes, even over HTML5 video.
export function setScreenSaver(on: boolean) {
  const app = window.webapis?.appcommon
  if (!app) return
  try {
    const s = app.AppCommonScreenSaverState
    app.setScreenSaver(on ? s.SCREEN_SAVER_ON : s.SCREEN_SAVER_OFF)
  } catch {
    // Not every firmware exposes it; playback works without it.
  }
}

export function exitApp() {
  try {
    window.tizen?.application?.getCurrentApplication().exit()
  } catch {
    /* not on a TV */
  }
}

// Fires when the app is sent to the background (Home key, source switch, TV off). On Tizen web
// apps this surfaces as visibilitychange; pagehide covers the app being torn down. Returns an
// unsubscribe function.
export function onAppHidden(cb: () => void): () => void {
  const onVis = () => {
    if (document.hidden) cb()
  }
  document.addEventListener('visibilitychange', onVis)
  window.addEventListener('pagehide', cb)
  return () => {
    document.removeEventListener('visibilitychange', onVis)
    window.removeEventListener('pagehide', cb)
  }
}
