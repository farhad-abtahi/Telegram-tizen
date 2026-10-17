import { FocusContext, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button } from '../components/Button'
import { Screen } from '../components/Screen'
import { Sheet } from '../components/Sheet'
import { SideMenu } from '../components/SideMenu'
import { toast } from '../components/Toast'
import { size } from '../lib/format'
import { clearImages } from '../lib/images'
import { resume } from '../lib/resume'
import { reveal } from '../lib/scroll'
import { settings, type Settings as S } from '../lib/settings'
import { cleanDownloads, freeBytes, fsAvailable } from '../lib/tizenfs'
import { avplayApi } from '../player/engines/avplayEngine'
import { mseSupported } from '../player/engines/mseEngine'
import { socketStats } from '../tg/gram/socket'
import { tg } from '../tg'

type Opt<K extends keyof S> = { key: K; label: string; values: { v: S[K]; label: string }[]; note?: string }

const OPTIONS: Opt<keyof S>[] = [
  { key: 'audioLang', label: 'Preferred audio', values: [{ v: 'original', label: 'Original (file default)' }, { v: 'per', label: 'Persian' }, { v: 'eng', label: 'English' }], note: 'Used when a video has several audio tracks.' },
  { key: 'engine', label: 'Player', values: [{ v: 'auto', label: 'Automatic (recommended)' }, { v: 'mse', label: 'Stream (starts at once)' }, { v: 'avplay', label: 'TV player (downloads first)' }], note: 'Automatic streams, and switches to the TV player for files the stream cannot play.' },
  { key: 'parallel', label: 'Download connections', values: [{ v: 2, label: '2' }, { v: 3, label: '3 (default)' }, { v: 4, label: '4' }] },
  { key: 'subSize', label: 'Subtitle size', values: [{ v: 'small', label: 'Small' }, { v: 'normal', label: 'Normal' }, { v: 'large', label: 'Large' }, { v: 'xl', label: 'Extra large' }] },
  { key: 'subPos', label: 'Subtitle position', values: [{ v: 'bottom', label: 'Bottom' }, { v: 'raised', label: 'Higher' }, { v: 'top', label: 'Top' }] },
  { key: 'subBg', label: 'Subtitle background', values: [{ v: 'box', label: 'Dark box' }, { v: 'outline', label: 'Outline' }, { v: 'none', label: 'None (shadow)' }] },
] as Opt<keyof S>[]

const CODECS: [string, string][] = [
  ['H.264 1080p', 'video/mp4; codecs="avc1.640028"'],
  ['H.264 4K', 'video/mp4; codecs="avc1.640033"'],
  ['H.265', 'video/mp4; codecs="hvc1.1.6.L120.90"'],
  ['VP9', 'video/mp4; codecs="vp09.00.31.08"'],
  ['AV1', 'video/mp4; codecs="av01.0.08M.08"'],
  ['AAC', 'audio/mp4; codecs="mp4a.40.2"'],
  ['AC-3', 'audio/mp4; codecs="ac-3"'],
  ['E-AC-3', 'audio/mp4; codecs="ec-3"'],
  ['Opus', 'audio/mp4; codecs="opus"'],
  ['MP3', 'audio/mp4; codecs="mp4a.6B"'],
]

export function Settings({ active }: { active: boolean }) {
  const s = useSyncExternalStore(settings.subscribe, settings.get)
  const me = useQuery({ queryKey: ['me'], queryFn: () => tg.me(), staleTime: 600_000 })
  const [confirm, setConfirm] = useState(false)
  const [confirmCont, setConfirmCont] = useState(false)
  const qc = useQueryClient()
  const [free, setFree] = useState<number | null>(null)
  useEffect(() => {
    void freeBytes().then(setFree)
  }, [])
  const codecs = CODECS.map(([n, t]) => {
    let ok = false
    try {
      ok = mseSupported() && MediaSource.isTypeSupported(t)
    } catch {
      ok = false
    }
    return `${n} ${ok ? '✓' : '✗'}`
  }).join('   ')
  return (
    <Screen id="settings" active={active} initialFocus="set-audioLang">
      <SideMenu owner="settings" current="settings" content="set-audioLang" />
      <SettingsList>
          <header className="page-head">
            <h1>Settings</h1>
          </header>
          {me.data && (
            <p className="lead">
              {me.data.name}
              {me.data.username ? ` · @${me.data.username}` : ''}
              {me.data.premium ? ' · Premium' : ''}
            </p>
          )}
          {OPTIONS.map((o) => (
            <OptionRow key={o.key} opt={o} value={s[o.key]} />
          ))}
          <div className="actions">
            <Button
              onPress={() => {
                clearImages()
                tg.clearCache()
                // lists and grids load again from Telegram
                void qc.resetQueries()
                void cleanDownloads().then(() => toast('Cache cleared: thumbnails, lists and the TV-player download.'))
              }}
            >
              Clear cache
            </Button>
            <Button onPress={() => setConfirmCont(true)}>Clear Continue watching</Button>
            <Button onPress={() => setConfirm(true)}>Log out</Button>
          </div>
          <Diagnostics>
            {[
              `Telegram: ${tg.kind === 'mock' ? 'TEST (fake Telegram)' : tg.state()}   socket ${socketStats.lastUrl || '-'} (opened ${socketStats.opened}, failed ${socketStats.failed}${socketStats.lastError ? ', ' + socketStats.lastError : ''})`,
              `Stream player (MSE): ${mseSupported() ? 'yes' : 'NO'}   TV player (AVPlay): ${avplayApi() ? 'yes' : 'no'}   TV storage: ${fsAvailable() ? (free === null ? '…' : free === Infinity ? 'yes' : size(free) + ' free') : 'no'}`,
              `Codecs: ${codecs}`,
              `Screen ${window.innerWidth}x${window.innerHeight}  ·  ${navigator.userAgent.slice(0, 110)}`,
              'Red key = log',
            ].join('\n')}
          </Diagnostics>
      </SettingsList>
      {confirmCont && (
        <Sheet
          id="clear-cont"
          title="Empty the Continue watching row?"
          note="Positions in the videos are forgotten too."
          actions={[
            { label: 'Cancel', onPress: () => undefined },
            { label: 'Empty it', onPress: () => (resume.clear(), toast('Continue watching is empty.')) },
          ]}
          onClose={() => setConfirmCont(false)}
        />
      )}
      {confirm && (
        <Sheet
          id="logout"
          title="Log out of Telegram on this TV?"
          actions={[
            { label: 'Cancel', onPress: () => undefined },
            {
              label: 'Log out',
              onPress: () => {
                void tg.logout().then(() => location.reload())
              },
            },
          ]}
          onClose={() => setConfirm(false)}
        />
      )}
    </Screen>
  )
}

function OptionRow({ opt, value }: { opt: Opt<keyof S>; value: S[keyof S] }) {
  const i = Math.max(0, opt.values.findIndex((x) => x.v === value))
  const next = () => settings.set({ [opt.key]: opt.values[(i + 1) % opt.values.length].v } as Partial<S>)
  const { ref, focused } = useFocusable({ focusKey: `set-${opt.key}`, onEnterPress: next, onFocus: () => reveal(ref.current as HTMLElement, { block: 'nearest' }) })
  return (
    <div ref={ref} className={`opt ${focused ? 'focused' : ''}`} onClick={next}>
      <div>
        <div className="opt-label">{opt.label}</div>
        {opt.note && <div className="opt-note">{opt.note}</div>}
      </div>
      <div className="opt-value">‹ {opt.values[i].label} ›</div>
    </div>
  )
}

// Not an action, but focusable: the remote can only scroll a page by moving focus, and this block is below the buttons.
function Diagnostics({ children }: { children: string }) {
  const { ref, focused } = useFocusable({ focusKey: 'set-diag', onFocus: () => reveal(ref.current as HTMLElement, { block: 'nearest' }) })
  return (
    <div ref={ref} className={`diag-block ${focused ? 'focused' : ''}`}>
      <h2 className="section">Diagnostics</h2>
      <pre className="diag">{children}</pre>
    </div>
  )
}

// Its own component so the group registers INSIDE the screen's focus boundary (a useFocusable in Settings itself would sit
// beside the screens, and ▲ on the first row escaped to the hidden Home screen below).
function SettingsList({ children }: { children: ReactNode }) {
  const { ref, focusKey } = useFocusable({ focusKey: 'settings-list', saveLastFocusedChild: true })
  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className="content scroll-page settings">
        {children}
      </div>
    </FocusContext.Provider>
  )
}
