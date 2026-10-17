import { FocusContext, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '../components/Button'
import { toast } from '../components/Toast'
import { size, speed, title } from '../lib/format'
import { pauseImages } from '../lib/images'
import { log } from '../lib/log'
import { resume } from '../lib/resume'
import { audioLangs, settings } from '../lib/settings'
import { clock } from '../lib/time'
import { is, onAppHidden, setScreenSaver } from '../lib/tv'
import { useStack } from '../nav/stack'
import { tg } from '../tg'
import type { MediaItem } from '../tg/types'
import { PlayerController, type Snapshot } from './controller'
import { loadSubtitleBytes, nameScore, subChoice } from './subtitles/load'
import { timingStore } from './subtitles/timing'
import { SubtitlePanel } from './SubtitlePanel'

const OSD_MS = 4000
const SEEK_COMMIT_MS = 700
const NEXT_COUNTDOWN = 10

type Menu = null | 'main' | 'audio' | 'subs' | 'extsubs'

export function Player({ item, list, at, active, noAsk }: { item: MediaItem; list?: MediaItem[]; at?: number; active: boolean; noAsk?: boolean }) {
  const { back, replace } = useStack()
  const video = useRef<HTMLVideoElement>(null)
  const [ctl, setCtl] = useState<PlayerController | null>(null)
  const [ask, setAsk] = useState(!noAsk && at !== undefined && at > 20)
  const [osd, setOsd] = useState(true)
  const [menu, setMenu] = useState<Menu>(null)
  const [subPanel, setSubPanel] = useState(false)
  const look = useSyncExternalStore(settings.subscribe, settings.get)
  const [pending, setPending] = useState<number | null>(null)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [ext, setExt] = useState<MediaItem[] | null>(null)
  const osdTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const seekTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const pendingRef = useRef<number | null>(null)
  const { next: nextItem, prev: prevItem } = neighbours(item, list)

  // controller lifetime = this screen
  useEffect(() => {
    const c = new PlayerController({
      video: video.current!,
      fetcher: tg,
      kick: () => tg.kick(),
      audioLangs,
      savePosition: (it, t, d) => resume.save(it, t, d),
      preferred: () => settings.get().engine,
      parallel: () => settings.get().parallel,
    })
    setCtl(c)
    pauseImages(true)
    setScreenSaver(false)
    if (import.meta.env.DEV || import.meta.env.VITE_MOCK) (window as unknown as { __player?: unknown }).__player = c
    const off = onAppHidden(() => c.pause())
    return () => {
      off()
      if ((window as unknown as { __player?: unknown }).__player === c) (window as unknown as { __player?: unknown }).__player = null
      c.destroy()
      pauseImages(false)
      setScreenSaver(true)
    }
  }, [])

  // start (after the resume question, when there is one)
  useEffect(() => {
    if (!ctl || ask) return
    ctl.open(item, at && at > 20 ? at : 0)
    // subtitle timing chosen earlier for this video (shift + speed)
    const tm = timingStore.get(item.key)
    if (tm) ctl.setSubTiming(tm)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctl, ask])

  const s = useSyncExternalStore(ctl ? ctl.subscribe : noSub, ctl ? ctl.snapshot : blankSnap)

  const poke = useCallback(() => {
    setOsd(true)
    clearTimeout(osdTimer.current)
    osdTimer.current = setTimeout(() => setOsd(false), OSD_MS)
  }, [])
  useEffect(() => {
    if (s.status === 'playing' && !menu) poke()
    else if (s.status !== 'playing') {
      clearTimeout(osdTimer.current)
      if (s.status === 'paused') setOsd(true)
    }
  }, [s.status, menu, poke])

  // next video countdown
  useEffect(() => {
    if (s.status !== 'ended' || !nextItem || nextItem.kind !== item.kind) return
    setCountdown(NEXT_COUNTDOWN)
    const t = setInterval(() => setCountdown((c) => (c === null ? null : c - 1)), 1000)
    return () => clearInterval(t)
  }, [s.status, nextItem, item.kind])
  const goTo = useCallback((it: MediaItem) => replace({ name: 'player', item: it, list, at: resume.get(it.key)?.time ?? 0 }), [replace, list])
  useEffect(() => {
    if (countdown !== null && countdown <= 0 && nextItem) goTo(nextItem)
  }, [countdown, nextItem, goTo])

  // Seeking: arrow presses add up and are applied once the viewer stops pressing (one real seek, not ten).
  const seekBy = useCallback(
    (dt: number) => {
      if (!ctl) return
      const base = pendingRef.current ?? ctl.snapshot().time
      const dur = ctl.snapshot().duration
      const to = Math.max(0, dur ? Math.min(dur - 1, base + dt) : base + dt)
      pendingRef.current = to
      setPending(to)
      poke()
      clearTimeout(seekTimer.current)
      seekTimer.current = setTimeout(() => {
        const t = pendingRef.current
        pendingRef.current = null
        setPending(null)
        if (t !== null) ctl.seek(t)
      }, SEEK_COMMIT_MS)
    },
    [ctl, poke],
  )
  const repeat = useRef({ key: 0, at: 0, n: 0 })

  useEffect(() => {
    if (!active || ask) return
    const onKey = (e: KeyboardEvent) => {
      if (!ctl) return
      if (countdown !== null && s.status === 'ended') {
        if (is(e, 'Enter') && nextItem) {
          e.preventDefault()
          goTo(nextItem)
          return
        }
        if (!is(e, 'Back')) setCountdown(null)
      }
      if (menu || subPanel) return // the menu / subtitle panel handle their own keys
      if (is(e, 'Back')) {
        if (s.status !== 'error' && osd && s.status === 'playing') {
          e.preventDefault()
          e.stopImmediatePropagation()
          setOsd(false)
        }
        return // the stack goes back
      }
      if (s.status === 'error') return
      const now = Date.now()
      const r = repeat.current
      if (r.key === e.keyCode && now - r.at < 400) r.n++
      else r.n = 0
      r.key = e.keyCode
      r.at = now
      const step = r.n > 12 ? 120 : r.n > 6 ? 60 : r.n > 2 ? 30 : 10
      if (is(e, 'Left')) seekBy(-step)
      else if (is(e, 'Right')) seekBy(step)
      else if (is(e, 'Rewind')) seekBy(-30)
      else if (is(e, 'FastForward')) seekBy(30)
      else if (is(e, 'Enter') || is(e, 'PlayPause')) {
        ctl.toggle()
        poke()
      } else if (is(e, 'Play')) ctl.play()
      else if (is(e, 'Pause')) ctl.pause()
      else if (is(e, 'Stop')) back()
      else if (is(e, 'Down')) {
        setMenu('main')
        setOsd(true)
      } else if (is(e, 'Yellow')) {
        if (ctl.snapshot().textId !== null) setSubPanel(true)
        else toast('Turn subtitles on first: ▼ → Subtitles.')
      } else if (is(e, 'Up')) poke()
      else if (is(e, 'NextTrack') && nextItem) goTo(nextItem)
      else if (is(e, 'PrevTrack') && prevItem) goTo(prevItem)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, ask, ctl, menu, subPanel, osd, s.status, seekBy, poke, back, countdown, nextItem, prevItem, goTo])

  // focus
  useEffect(() => {
    if (!active) return
    const t = setTimeout(() => {
      if (ask) setFocus('resume-yes')
      else if (s.status === 'error') setFocus('player-retry')
      else if (!menu) setFocus('player-root')
    }, 30)
    return () => clearTimeout(t)
  }, [active, ask, s.status, menu])

  // A subtitle file from the chat (.srt/.ass/.vtt or a .zip of them). Retried a few times: the download goes
  // through the same retrying Telegram reader as the video; a broken file just shows a message, video unaffected.
  const loadExternal = async (sub: MediaItem, how: 'chosen' | 'remembered' | 'auto' = 'chosen', offset = 0) => {
    setMenu(null)
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const bytes = await tg.smallFile(sub.file, sub.size)
        const r = loadSubtitleBytes(sub.name, bytes, item.name)
        log('subtitles', true, `${r.file}: ${r.cues.length} lines (${r.encoding})`)
        if (!ctlRef.current) return
        ctlRef.current.setCues(r.cues)
        // timing remembered for this video wins; older saves only kept a shift
        const tm = timingStore.get(item.key)
        ctlRef.current.setSubTiming(tm ?? { offset, rate: 1 })
        subChoice.set(item.key, { sub, offset: tm ? tm.offset : offset })
        toast(how === 'chosen' ? `Subtitles: ${title(r.file)}` : `Subtitles from the chat: ${title(r.file)}  (▼ to change)`)
        return
      } catch (e) {
        log('subtitles', false, `${sub.name} (try ${attempt}): ${(e as Error).message}`)
        if (/zip|lines|subtitle/.test((e as Error).message)) break // the file itself is not usable: no point retrying
        await new Promise((res) => setTimeout(res, 1500 * attempt))
      }
    }
    if (how === 'chosen') toast('Could not read those subtitles. Try another file.')
  }
  const ctlRef = useRef<PlayerController | null>(null)
  ctlRef.current = ctl
  // Once playback runs: the subtitle chosen last time for this video, or one from the chat whose name matches the video.
  const subsTried = useRef(false)
  useEffect(() => {
    if (subsTried.current || item.kind !== 'video' || s.status !== 'playing') return
    subsTried.current = true
    const saved = subChoice.get(item.key)
    if (saved) {
      void loadExternal(saved.sub, 'remembered', saved.offset)
      return
    }
    tg.subtitles(item)
      .then((list) => {
        const best = list[0]
        if (best && nameScore(item.name, best.name) >= 0.99 && ctlRef.current && ctlRef.current.snapshot().textId === null) void loadExternal(best, 'auto')
      })
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.status])
  const openExternal = async () => {
    setMenu('extsubs')
    setExt(null)
    try {
      setExt(await tg.subtitles(item))
    } catch {
      setExt([])
    }
  }

  const { ref, focusKey } = useFocusable({ focusKey: 'player-root', isFocusBoundary: true, focusable: true })
  const shown = pending ?? s.time
  const pct = s.duration ? Math.min(100, (shown / s.duration) * 100) : 0
  const ahead = s.duration ? Math.min(100 - pct, (s.ahead / s.duration) * 100) : 0
  const busy = s.status === 'loading' || s.status === 'buffering' || s.status === 'downloading'
  const audioOnly = item.kind === 'audio'

  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className={`player ${osd || s.status !== 'playing' ? 'osd-on' : ''} sub-${look.subSize} subpos-${look.subPos} subbg-${look.subBg}`}>
        <video ref={video} className="video" playsInline />
        {audioOnly && (
          <div className="audio-art">
            <div className="audio-note">♪</div>
            <div className="audio-title" dir="auto">
              {item.title ? [item.performer, item.title].filter(Boolean).join(' – ') : title(item.name)}
            </div>
          </div>
        )}
        {!!s.cue && (
          <div className="subtitle-layer">
            {s.cue.split('\n').map((l, i) => (
              <span key={i} dir="auto">
                {l}
              </span>
            ))}
          </div>
        )}
        {busy && !ask && (
          <div className="player-status">
            <div className="spinner" />
            <div className="status-text">{statusText(s)}</div>
          </div>
        )}
        {!!s.note && !busy && s.status !== 'error' && <div className="player-note">{s.note}</div>}
        {s.status === 'error' && (
          <div className="state-box centered player-error">
            <p className="error">{s.error}</p>
            <div className="actions">
              <Button focusKey="player-retry" variant="primary" onPress={() => ctl?.retry()}>
                Try again
              </Button>
              <Button onPress={back}>Back</Button>
            </div>
          </div>
        )}
        {(osd || s.status === 'paused' || pending !== null) && s.status !== 'error' && (
          <div className="osd">
            <div className="osd-title" dir="auto">
              {title(item.name)}
              <span className="osd-chat">{item.chatTitle ? '  ·  ' + item.chatTitle : ''}</span>
            </div>
            <div className="osd-bar">
              <div className="osd-fill" style={{ width: pct + '%' }} />
              <div className="osd-ahead" style={{ left: pct + '%', width: ahead + '%' }} />
              <div className="osd-knob" style={{ left: pct + '%' }} />
            </div>
            <div className="osd-row">
              <span className="osd-time">
                {s.status === 'paused' ? '❚❚ ' : '▶ '}
                {clock(shown)} / {clock(s.duration || item.duration || 0)}
              </span>
              <span className="osd-info">{osdInfo(s, item)}</span>
              <span className="osd-keys">OK pause · ◀▶ seek · ▼ audio / subtitles{s.textId !== null ? ' · Yellow subtitle timing' : ''}{nextItem ? ' · ⏭ next' : ''}</span>
            </div>
          </div>
        )}
        {countdown !== null && s.status === 'ended' && nextItem && (
          <div className="next-card">
            <div className="muted">Next in {Math.max(0, countdown)} s</div>
            <div className="next-title" dir="auto">
              {title(nextItem.name)}
            </div>
            <div className="muted">OK = play now · any other key = stop</div>
          </div>
        )}
        {ask && (
          <ResumeAsk
            at={at ?? 0}
            onResume={() => setAsk(false)}
            onRestart={() => {
              resume.remove(item.key)
              replace({ name: 'player', item, list, at: 0 })
            }}
          />
        )}
        {subPanel && ctl && (
          <SubtitlePanel
            key="subpanel"
            ctl={ctl}
            s={s}
            onChange={(t) => {
              timingStore.set(item.key, t)
              const c = subChoice.get(item.key)
              if (c) subChoice.set(item.key, { ...c, offset: t.offset })
            }}
            onClose={() => setSubPanel(false)}
          />
        )}
        {menu && ctl && (
          <PlayerMenu
            key="pmenu"
            menu={menu}
            s={s}
            ext={ext}
            onClose={() => setMenu(null)}
            onMenu={setMenu}
            onAudio={(id) => {
              setMenu(null)
              ctl.setAudio(id)
            }}
            onText={(id) => {
              setMenu(null)
              if (id === null) subChoice.clear(item.key)
              ctl.setText(id)
            }}
            onTiming={() => {
              setMenu(null)
              setSubPanel(true)
            }}
            onExternal={openExternal}
            onExtPick={(x) => void loadExternal(x)}
          />
        )}
      </div>
    </FocusContext.Provider>
  )
}

/** Next / previous video. In one chat: by posting order (episode 5 -> 6 is the NEXT message, though grids list
 *  newest first). Mixed lists (search, continue watching): list order. */
export function neighbours(item: MediaItem, list?: MediaItem[]): { next?: MediaItem; prev?: MediaItem } {
  if (!list || !list.length) return {}
  const same = list.filter((x) => x.kind === item.kind)
  if (same.every((x) => x.chatId === item.chatId)) {
    let next: MediaItem | undefined
    let prev: MediaItem | undefined
    for (const x of same) {
      if (x.msgId > item.msgId && (!next || x.msgId < next.msgId)) next = x
      if (x.msgId < item.msgId && (!prev || x.msgId > prev.msgId)) prev = x
    }
    return { next, prev }
  }
  const i = same.findIndex((x) => x.key === item.key)
  return { next: i >= 0 ? same[i + 1] : undefined, prev: i > 0 ? same[i - 1] : undefined }
}

function statusText(s: Snapshot): string {
  const net = s.net
  const rate = net && net.speed ? ' · ' + speed(net.speed) : ''
  if (s.note) return s.note
  if (s.status === 'downloading') {
    const what = s.engine === 'avplay' ? 'Downloading for the TV player' : 'Downloading'
    return `${what}: ${Math.floor(s.progress * 100)} %${rate}`
  }
  if (s.status === 'loading') return 'Opening the video…' + rate
  return 'Buffering…' + rate
}

function osdInfo(s: Snapshot, item: MediaItem): string {
  const parts: string[] = []
  if (s.width && s.height) parts.push(`${s.width}×${s.height}`)
  if (s.codecs) parts.push(s.codecs)
  parts.push(size(item.size))
  if (s.net && s.net.speed) parts.push(speed(s.net.speed))
  if (s.engine) parts.push(s.engine === 'mse' ? 'stream' : s.engine === 'avplay' ? 'TV player' : 'memory')
  return parts.filter(Boolean).join(' · ')
}

function ResumeAsk({ at, onResume, onRestart }: { at: number; onResume: () => void; onRestart: () => void }) {
  const { ref, focusKey } = useFocusable({ focusKey: 'resume-ask', isFocusBoundary: true })
  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className="sheet-backdrop">
        <div className="sheet">
          <h2>Continue from {clock(at)}?</h2>
          <div className="sheet-actions">
            <Button focusKey="resume-yes" variant="primary" onPress={onResume}>
              Resume
            </Button>
            <Button focusKey="resume-no" onPress={onRestart}>
              Start over
            </Button>
          </div>
        </div>
      </div>
    </FocusContext.Provider>
  )
}

function PlayerMenu({ menu, s, ext, onClose, onMenu, onAudio, onText, onExternal, onExtPick, onTiming }: {
  onTiming: () => void
  menu: Exclude<Menu, null>
  s: Snapshot
  ext: MediaItem[] | null
  onClose: () => void
  onMenu: (m: Menu) => void
  onAudio: (id: number) => void
  onText: (id: number | null) => void
  onExternal: () => void
  onExtPick: (m: MediaItem) => void
}) {
  const { ref, focusKey } = useFocusable({ focusKey: 'pmenu', isFocusBoundary: true })
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const menuRef = useRef(menu)
  menuRef.current = menu
  useEffect(() => {
    const t = setTimeout(() => setFocus('pmenu-0'), 20)
    return () => clearTimeout(t)
  }, [menu, ext])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!is(e, 'Back') && !(is(e, 'Up') && false)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (menuRef.current === 'main') closeRef.current()
      else onMenu('main')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onMenu])
  const audioName = s.audio.find((a) => a.id === s.audioId)?.label ?? (s.audio.length ? '' : 'Default')
  const textName = s.textId === null ? 'Off' : s.textId === -2 ? 'From the chat' : s.text.find((t) => t.id === s.textId)?.label ?? 'On'
  let rows: { label: string; on?: boolean; disabled?: boolean; press: () => void }[] = []
  if (menu === 'main')
    rows = [
      { label: `Audio: ${audioName || '—'}`, press: () => onMenu('audio') },
      { label: `Subtitles: ${textName}`, press: () => onMenu('subs') },
      { label: 'Close', press: onClose },
    ]
  else if (menu === 'audio')
    rows = s.audio.length
      ? s.audio.map((a) => ({ label: a.label + (a.supported ? '' : ' — cannot be played here'), on: a.id === s.audioId, disabled: !a.supported, press: () => a.supported && onAudio(a.id) }))
      : [{ label: 'This video has one audio track.', press: () => onMenu('main') }]
  else if (menu === 'subs')
    rows = [
      { label: 'Off', on: s.textId === null, press: () => onText(null) },
      ...s.text.map((t) => ({ label: t.label + (t.supported ? '' : ' (image subtitles: not supported)'), on: t.id === s.textId, disabled: !t.supported, press: () => t.supported && onText(t.id) })),
      { label: 'Subtitle file from this chat…', on: s.textId === -2, press: onExternal },
      ...(s.textId !== null
        ? [
            { label: `Timing & look… (delay ${s.subOffset > 0 ? '+' : ''}${s.subOffset.toFixed(1)} s · Yellow key)`, press: onTiming },
          ]
        : []),
    ]
  else
    rows =
      ext === null
        ? [{ label: 'Looking for .srt files near this video…', press: () => undefined }]
        : ext.length
          ? ext.map((x) => ({ label: title(x.name), press: () => onExtPick(x) }))
          : [{ label: 'No subtitle files (.srt) found near this video in the chat.', press: () => onMenu('subs') }]
  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className="pmenu">
        <h3>{menu === 'main' ? 'Player' : menu === 'audio' ? 'Audio' : menu === 'subs' ? 'Subtitles' : 'Subtitle files'}</h3>
        {rows.map((r, i) => (
          <MenuRow key={i} focusKey={`pmenu-${i}`} {...r} />
        ))}
        <div className="muted small">Back = {menu === 'main' ? 'close' : 'back'}</div>
      </div>
    </FocusContext.Provider>
  )
}

function MenuRow({ label, on, disabled, press, focusKey }: { label: string; on?: boolean; disabled?: boolean; press: () => void; focusKey: string }) {
  const { ref, focused } = useFocusable({ focusKey, onEnterPress: press })
  return (
    <div ref={ref} className={`pmenu-row ${focused ? 'focused' : ''} ${disabled ? 'disabled' : ''}`} onClick={press}>
      <span className="check">{on ? '✓' : ''}</span>
      <span dir="auto">{label}</span>
    </div>
  )
}

const noSub = () => () => undefined
const BLANK: Snapshot = { status: 'loading', time: 0, duration: 0, ahead: 0, engine: null, note: '', error: '', net: null, progress: 0, audio: [], audioId: undefined, text: [], textId: null, cue: '', width: 0, height: 0, codecs: '', subOffset: 0, subRate: 1 }
const blankSnap = () => BLANK
