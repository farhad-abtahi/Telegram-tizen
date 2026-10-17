import { useEffect, useState, useSyncExternalStore } from 'react'
import { logStore } from '../lib/log'
import { is } from '../lib/tv'

// Red key (or "r"): the on-screen log, for a photo when something goes wrong on the TV.
export function LogOverlay() {
  const [open, setOpen] = useState(false)
  const lines = useSyncExternalStore(logStore.subscribe, logStore.snapshot)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if (is(e, 'Red')) {
        e.preventDefault()
        setOpen((o) => !o)
      } else if (open && is(e, 'Back')) {
        e.preventDefault()
        e.stopImmediatePropagation()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])
  if (!open) return null
  return (
    <div className="log-overlay">
      <h3>Log (Red = close) · v{__APP_VERSION__}</h3>
      {lines.slice(-34).map((l, i) => (
        <div key={i} className={l.ok ? 'ok' : 'bad'}>
          {l.at} {l.ok ? '✓' : '✗'} {l.step} {l.detail ?? ''}
        </div>
      ))}
    </div>
  )
}
