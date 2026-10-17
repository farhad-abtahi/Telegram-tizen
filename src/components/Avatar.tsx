import { useImage } from '../lib/images'
import type { Chat } from '../tg/types'

const COLORS = ['#e17076', '#7bc862', '#65aadd', '#a695e7', '#ee7aae', '#6ec9cb', '#faa774']

export function Avatar({ chat, size = 88 }: { chat: Chat; size?: number }) {
  const url = useImage(chat.photo)
  const n = Math.abs(parseInt(chat.id.slice(-4), 10) || 0)
  const letters = chat.kind === 'saved' ? '' : initials(chat.title)
  return (
    <div className="avatar" style={{ width: size, height: size, background: chat.kind === 'saved' ? '#2AABEE' : COLORS[n % COLORS.length], fontSize: size * 0.4 }}>
      {chat.kind === 'saved' ? (
        <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} fill="#fff">
          <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" />
        </svg>
      ) : (
        <span>{letters}</span>
      )}
      {url && <img src={url} alt="" />}
    </div>
  )
}

function initials(t: string): string {
  const w = t.trim().split(/\s+/).filter(Boolean)
  const a = w[0] ? w[0][0] : '?'
  const b = w[1] ? w[1][0] : ''
  return (a + b).toUpperCase()
}
