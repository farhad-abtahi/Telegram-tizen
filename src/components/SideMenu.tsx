import { doesFocusableExist, FocusContext, getCurrentFocusKey, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useEffect, useRef, type MutableRefObject, type ReactNode } from 'react'
import { useStack, type Section } from '../nav/stack'

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
)

const items: { section: Section; label: string; icon: ReactNode }[] = [
  { section: 'home', label: 'Chats', icon: icon(<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-5A8 8 0 1 1 21 12z" />) },
  { section: 'search', label: 'Search', icon: icon(<><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5" /></>) },
  { section: 'saved', label: 'Saved', icon: icon(<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" />) },
  { section: 'settings', label: 'Settings', icon: icon(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>) },
]

// A rail on the start edge of every top-level screen; it widens to show labels while focused.
// `content`: the screen's main item, the way out of the menu when there is no remembered item to return to
// (e.g. focus started on the menu because the screen loaded slowly).
export function SideMenu({ current, content }: { current: Section; content?: string }) {
  const { ref, focusKey, hasFocusedChild } = useFocusable({ focusKey: `menu-${current}`, trackChildren: true, saveLastFocusedChild: false })
  // Where the viewer came from, so Left/Right out of the menu returns to that exact item.
  const from = useRef('')
  useEffect(() => {
    const onKey = () => {
      const k = getCurrentFocusKey()
      const screen = ref.current && ref.current.closest('.screen')
      if (k && !k.startsWith('menu-') && screen && !screen.hasAttribute('hidden')) from.current = k
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [ref])
  return (
    <FocusContext.Provider value={focusKey}>
      <nav ref={ref} className={`rail ${hasFocusedChild ? 'open' : ''}`}>
        <BrandMark />
        {items.map((it) => (
          <MenuItem key={it.section} {...it} owner={current} from={from} content={content} active={it.section === current} badge={0} />
        ))}
      </nav>
    </FocusContext.Provider>
  )
}

function MenuItem({ section, label, icon, active, badge, owner, from, content }: {
  section: Section
  label: string
  icon: ReactNode
  active: boolean
  badge: number
  owner: Section
  from: MutableRefObject<string>
  content?: string
}) {
  const { navigate } = useStack()
  const go = () => {
    if (!active) navigate(section)
  }
  // Screens below the top stay mounted, so keys are scoped by the screen that owns the menu.
  const { ref, focused } = useFocusable({
    focusKey: `menu-${owner}-${section}`,
    onEnterPress: go,
    // The menu is on the start edge (right in Persian, left in English): the key pointing away from it goes back to the content.
    onArrowPress: (direction) => {
      const away = document.documentElement.dir === 'rtl' ? 'left' : 'right'
      if (direction !== away) return true
      const to = from.current && doesFocusableExist(from.current) ? from.current : content && doesFocusableExist(content) ? content : ''
      if (!to) return true
      setFocus(to)
      return false
    },
  })
  return (
    <div ref={ref} className={`rail-item ${focused ? 'focused' : ''} ${active ? 'active' : ''}`} onClick={go}>
      <span className="rail-icon">
        {icon}
        {badge > 0 && <span className="rail-badge">{badge}</span>}
      </span>
      <span className="rail-label">{label}</span>
    </div>
  )
}

/** App mark (paper plane), not focusable. */
function BrandMark() {
  return (
    <div className="rail-brand" aria-hidden="true">
      <svg viewBox="0 0 48 48" width="56" height="56">
        <circle cx="24" cy="24" r="23" fill="#2AABEE" />
        <path d="M11 23.5l22-8.6c1-.4 1.9.3 1.6 1.8l-3.8 17.6c-.3 1.3-1 1.6-2.1 1l-5.8-4.3-2.8 2.7c-.3.3-.6.6-1.2.6l.4-5.9 10.7-9.7c.5-.4-.1-.6-.7-.2l-13.2 8.3-5.7-1.8c-1.2-.4-1.3-1.2.6-1.5z" fill="#fff" />
      </svg>
    </div>
  )
}
