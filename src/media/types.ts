// What a demuxer (MP4 or MKV) hands to the MSE engine.

export type TrackType = 'video' | 'audio' | 'text'

export type TrackInfo = {
  id: number
  type: TrackType
  /** RFC 6381 codec string for MediaSource.isTypeSupported, e.g. "avc1.640028", "mp4a.40.2", "ac-3". Empty = cannot be streamed. */
  codec: string
  /** human codec name for menus / the log ("H.264", "AAC", "DTS") */
  codecName: string
  timescale: number
  /** complete sample entry box (avc1 / mp4a / …) for the init segment; missing = not streamable */
  sampleEntry?: Uint8Array
  language?: string
  name?: string
  isDefault?: boolean
  width?: number
  height?: number
  channels?: number
  sampleRate?: number
  /** text tracks only */
  textFormat?: 'srt' | 'ass'
}

/** One coded frame. Times are in the track timescale and already include the demuxer's `shift` (never negative). */
export type Sample = {
  track: number
  dts: number
  cts: number
  duration: number
  key: boolean
  data: Uint8Array
}

/** A subtitle line from a text track (seconds, real media time: no shift). */
export type TextCue = { track: number; start: number; end: number; text: string }

export type DemuxInfo = {
  /** seconds */
  duration: number
  tracks: TrackInfo[]
  /** seconds added to every presentation time so no timestamp is negative: element time = media time + shift */
  shift: number
}

export interface Demuxer {
  open(): Promise<DemuxInfo>
  /** Only these tracks are emitted from now on (call before the first read / after a seek). */
  select(trackIds: number[]): void
  /** Continue from the keyframe at or before `time` (media seconds). Returns that keyframe's media time (approximate). */
  seek(time: number): Promise<number>
  /** The next frames (any selected tracks, decode order per track); null at the end of the file. */
  read(): Promise<Sample[] | null>
  /** Subtitle lines found while reading (MKV text tracks). */
  onText?: (cue: TextCue) => void
  /** Byte position currently being read (for the source's read-ahead window). */
  position(): number
  destroy(): void
}

/** The few things a demuxer needs from the file. */
export type ByteSource = {
  readonly size: number
  read(offset: number, length: number): Promise<Uint8Array>
  setHead(offset: number): void
}
