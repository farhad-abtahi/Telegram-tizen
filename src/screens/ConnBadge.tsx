import { useEffect, useState } from 'react'
import { tg } from '../tg'

// Shown only when Telegram cannot be reached.
export function ConnBadge() {
  const [s, setS] = useState(tg.state())
  useEffect(() => tg.onState(setS), [])
  if (s === 'online') return null
  return <span className={`conn conn-${s}`}>{s === 'offline' ? 'Waiting for network…' : 'Connecting…'}</span>
}
