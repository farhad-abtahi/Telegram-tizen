import type { TextCue } from '../../media/types'
import type { SourceStatus } from '../../tg/fileSource'

export type EngineKind = 'mse' | 'avplay' | 'native' | 'hls'

export type EngineErrorKind =
  | 'unsupported' // this engine cannot play this file at all (codec / container): try the next engine
  | 'decode' // the decoder failed mid-way: reload this engine at the same position, then the next engine
  | 'source' // the file itself is gone / logged out: no engine can help
  | 'storage' // not enough space on the TV for the download engine
  | 'other'

export type EngineError = { kind: EngineErrorKind; detail: string }

export type Track = { id: number; label: string; supported: boolean }

export type EngineInfo = {
  width?: number
  height?: number
  video?: string
  audio?: string
  /** download engine: bytes saved so far / total */
  downloaded?: number
  total?: number
}

export type EngineEvents = {
  onReady: (duration: number) => void
  onPlaying: () => void
  onPaused: () => void
  onWaiting: () => void
  onEnded: () => void
  onError: (e: EngineError) => void
  onTracks?: () => void
  onCue?: (cue: TextCue) => void
  /** network / download state for the on-screen info */
  onSource?: (s: SourceStatus) => void
}

export type LoadOptions = {
  startAt: number
  autoplay: boolean
  /** audio track id to use; undefined = the engine's own choice (preferred language, default flag) */
  audio?: number
  /** preferred audio languages, ISO 639-2 (e.g. ['per', 'fas', 'eng']) */
  audioLangs: string[]
  /** text track to read cues from (MKV), null = none */
  text?: number | null
  /** play the video even when no audio track can be decoded (last resort) */
  allowSilent?: boolean
}

export interface Engine {
  readonly kind: EngineKind
  load(opts: LoadOptions): void
  play(): void
  pause(): void
  seek(seconds: number): void
  /** media time in seconds */
  time(): number
  duration(): number
  /** seconds buffered ahead of the playhead */
  ahead(): number
  paused(): boolean
  audioTracks(): Track[]
  currentAudio(): number | undefined
  textTracks(): Track[]
  info(): EngineInfo
  destroy(): void
}
