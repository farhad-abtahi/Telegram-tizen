// The subtitle timing & look panel (▼ → Subtitles → Timing & look, or the Yellow key while subtitles are on).
// The video keeps playing so every change is seen at once. ▲▼ choose a row, ◀ ▶ change it, OK runs an action.
//   Delay        ◀ ▶ by the step below (+ = lines later)
//   Step         0.1 s · 0.5 s · 1 s · 5 s · 30 s · 1 min
//   Sync         OK the moment you hear the line shown (◀ ▶ pick another line). Twice, far apart = drift fixed too
//   Speed        frame-rate presets (23.976 ↔ 25 …) and fine ◀ ▶ ±0.1 %
//   Size / Position / Background
//   Reset · Done
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { settings, type Settings } from '../lib/settings'
import { clock } from '../lib/time'
import { is } from '../lib/tv'
import type { PlayerController, Snapshot } from './controller'
import { NO_TIMING, rateLabel, RATES, STEPS, type Timing } from './subtitles/timing'

type Row = 'delay' | 'step' | 'sync' | 'speed' | 'size' | 'pos' | 'bg' | 'reset' | 'done'
const ROWS: Row[] = ['delay', 'step', 'sync', 'speed', 'size', 'pos', 'bg', 'reset', 'done']

const SIZES: Settings['subSize'][] = ['small', 'normal', 'large', 'xl']
const SIZE_LABEL: Record<Settings['subSize'], string> = { small: 'Small', normal: 'Normal', large: 'Large', xl: 'Extra large' }
const POS: Settings['subPos'][] = ['bottom', 'raised', 'top']
const POS_LABEL: Record<Settings['subPos'], string> = { bottom: 'Bottom', raised: 'Higher', top: 'Top' }
const BG: Settings['subBg'][] = ['box', 'outline', 'none']
const BG_LABEL: Record<Settings['subBg'], string> = { box: 'Dark box', outline: 'Outline', none: 'None (shadow)' }

const fmtDelay = (s: number) => `${s > 0 ? '+' : s < 0 ? '−' : ''}${Math.abs(s) >= 60 ? clock(Math.abs(s)) + (Math.abs(s) % 1 ? (Math.abs(s) % 1).toFixed(1).slice(1) : '') : Math.abs(s).toFixed(Math.abs(s) % 1 ? (Math.abs(s * 10) % 1 ? 2 : 1) : 1) + ' s'}`
const fmtStep = (s: number) => (s >= 60 ? `${s / 60} min` : `${s} s`)
const cycle = <T,>(list: T[], cur: T, d: number) => list[(list.indexOf(cur) + d + list.length) % list.length]

export function SubtitlePanel({ ctl, s, onChange, onClose }: { ctl: PlayerController; s: Snapshot; onChange: (t: Timing) => void; onClose: () => void }) {
  const st = useSyncExternalStore(settings.subscribe, settings.get)
  const [row, setRow] = useState<Row>('delay')
  const [step, setStep] = useState(0.5)
  const [pick, setPick] = useState(0) // which upcoming line the sync row offers
  const [note, setNote] = useState('')
  const lines = ctl.nearbyCues(2, 8)
  // default: the first line that has not been shown yet
  const nextIdx = Math.max(0, lines.findIndex((l) => l.start > ((ctl.snapshot().time - s.subOffset) / s.subRate)))
  const line = lines[Math.min(lines.length - 1, Math.max(0, nextIdx + pick))]
  const state = useRef({ row, step, line, pick })
  state.current = { row, step, line, pick }

  useEffect(() => {
    const apply = (t: Timing) => {
      ctl.setSubTiming(t, true)
      onChange(ctl.subTiming())
    }
    const onKey = (e: KeyboardEvent) => {
      const { row, step, line } = state.current
      let used = true
      if (is(e, 'Back') || is(e, 'Yellow')) onClose()
      else if (is(e, 'Up')) setRow(ROWS[Math.max(0, ROWS.indexOf(row) - 1)])
      else if (is(e, 'Down')) setRow(ROWS[Math.min(ROWS.length - 1, ROWS.indexOf(row) + 1)])
      else if (is(e, 'Left') || is(e, 'Right')) {
        const d = is(e, 'Right') ? 1 : -1
        const tm = ctl.subTiming()
        if (row === 'delay') apply({ offset: Math.round((tm.offset + d * step) * 1000) / 1000, rate: tm.rate })
        else if (row === 'step') setStep(STEPS[Math.max(0, Math.min(STEPS.length - 1, STEPS.indexOf(step) + d))])
        else if (row === 'sync') setPick((p) => p + d)
        else if (row === 'speed') {
          // through the presets; past them: fine steps of 0.1 %
          const i = RATES.findIndex((r) => Math.abs(r.rate - tm.rate) < 1e-6)
          const rate = i >= 0 && i + d >= 0 && i + d < RATES.length ? RATES[i + d].rate : Math.round((tm.rate + d * 0.001) * 1e6) / 1e6
          // keep the line on screen now where it is: re-anchor the shift at the current moment
          const now = ctl.snapshot().time
          const sNow = (now - tm.offset) / tm.rate
          apply({ rate, offset: now - sNow * rate })
        } else if (row === 'size') settings.set({ subSize: cycle(SIZES, settings.get().subSize, d) })
        else if (row === 'pos') settings.set({ subPos: cycle(POS, settings.get().subPos, d) })
        else if (row === 'bg') settings.set({ subBg: cycle(BG, settings.get().subBg, d) })
        else used = false
      } else if (is(e, 'Enter')) {
        if (row === 'sync' && line) {
          const r = ctl.syncToCue(line.index)
          if (r) {
            onChange(r.timing)
            setPick(0)
            setNote(r.points >= 2 && r.timing.rate !== 1 ? 'Synced at two points: delay and speed corrected.' : 'Synced. Later in the film, sync once more if the lines drift away again.')
          }
        } else if (row === 'reset') {
          apply(NO_TIMING)
          setNote('Timing reset.')
        } else if (row === 'done') onClose()
        else used = false
      } else used = false
      if (used) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [ctl, onChange, onClose])

  const value: Record<Row, string> = {
    delay: fmtDelay(s.subOffset),
    step: fmtStep(step),
    sync: '',
    speed: rateLabel(s.subRate),
    size: SIZE_LABEL[st.subSize],
    pos: POS_LABEL[st.subPos],
    bg: BG_LABEL[st.subBg],
    reset: '',
    done: '',
  }
  const label: Record<Row, string> = { delay: 'Delay', step: 'Step', sync: 'Sync to a line', speed: 'Speed', size: 'Size', pos: 'Position', bg: 'Background', reset: 'Reset timing', done: 'Done' }
  return (
    <div className="subpanel">
      <h3>Subtitles: timing &amp; look</h3>
      <div className="sp-now">
        Video {clock(s.time)} · subtitle {clock(Math.max(0, (s.time - s.subOffset) / s.subRate))}
      </div>
      {ROWS.map((r) => (
        <div key={r} className={`sp-row ${row === r ? 'sel' : ''}`}>
          <span className="sp-label">{label[r]}</span>
          <span className="sp-value">
            {r === 'sync' ? (
              line ? (
                <span className="sp-line" dir="auto">
                  {clock(line.start)} «{line.text.replace(/\n/g, ' ').slice(0, 80)}»
                </span>
              ) : (
                'No lines here yet'
              )
            ) : (
              value[r]
            )}
          </span>
          {(r === 'delay' || r === 'step' || r === 'speed' || r === 'size' || r === 'pos' || r === 'bg' || r === 'sync') && <span className="sp-arrows">◀ ▶</span>}
        </div>
      ))}
      <div className="sp-hint">
        {note ||
          (row === 'sync'
            ? 'Press OK the moment you HEAR this line (◀ ▶ = another line). Do it again later in the film to fix lines that drift.'
            : row === 'delay'
              ? '◀ lines earlier · ▶ lines later. Change the step for big jumps.'
              : row === 'speed'
                ? 'For subtitles made for another frame rate: they start right, then slowly drift away.'
                : '▲▼ choose · ◀ ▶ change · OK · Back / Yellow = close')}
      </div>
    </div>
  )
}
