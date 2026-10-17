import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { is } from '../lib/tv'
import type { Chat, MediaFilter, MediaItem } from '../tg/types'

export type Route =
  | { name: 'home' }
  | { name: 'search' }
  | { name: 'settings' }
  | { name: 'archived' }
  | { name: 'chat'; chat: Chat; filter?: MediaFilter }
  /** list = the items the viewer came from (Next / Previous video); at = resume position (seconds) */
  | { name: 'player'; item: MediaItem; list?: MediaItem[]; at?: number; noAsk?: boolean }
  | { name: 'photo'; item: MediaItem; list?: MediaItem[] }

// Destinations of the side menu. Each one sits directly on top of home.
export type Section = 'home' | 'search' | 'saved' | 'settings'

type Stack = {
  route: Route
  depth: number
  push: (r: Route) => void
  replace: (r: Route) => void
  back: () => void
  // Jump to a side-menu section, dropping anything stacked above home.
  navigate: (s: Section) => void
}

const StackContext = createContext<Stack | null>(null)
const PUSH_GUARD_MS = 350
let nextId = 1

const same = (a: Route, b: Route) => {
  if (a.name !== b.name) return false
  if (a.name === 'chat' && b.name === 'chat') return a.chat.id === b.chat.id
  if ((a.name === 'player' || a.name === 'photo') && (b.name === 'player' || b.name === 'photo')) return a.item.key === b.item.key
  return true
}

// Screens below the top stay mounted (hidden) so focus and scroll survive a Back press.
// `onRootBack` runs when Back is pressed on the bottom screen (Home): the app asks "Exit?".
export function StackProvider({ root, render, onRootBack, savedChat }: { root: Route; render: (r: Route, active: boolean) => ReactNode; onRootBack: () => void; savedChat: () => Chat | null }) {
  // every entry gets its own id (React key): replacing a screen with the same kind of screen remounts it
  const [entries, setEntries] = useState<{ r: Route; id: number }[]>(() => [{ r: root, id: nextId++ }])
  const routes = entries.map((e) => e.r)
  const setRoutes = useCallback((f: Route[] | ((s: Route[]) => Route[])) => {
    setEntries((cur) => {
      const old = cur.map((e) => e.r)
      const next = typeof f === 'function' ? f(old) : f
      if (next === old) return cur
      return next.map((r, i) => (cur[i] && cur[i].r === r ? cur[i] : { r, id: nextId++ }))
    })
  }, [])
  const depth = useRef(1)
  depth.current = routes.length
  const rootBack = useRef(onRootBack)
  rootBack.current = onRootBack

  // A double / held OK fires onEnterPress again before the new screen takes focus: never stack the same route twice,
  // and ignore a second push within a moment of the last one (it can only be a key repeat).
  const lastPush = useRef({ at: 0, name: '' })
  const push = useCallback((r: Route) => {
    const now = Date.now()
    if (now - lastPush.current.at < PUSH_GUARD_MS && lastPush.current.name === r.name) return
    lastPush.current = { at: now, name: r.name }
    setRoutes((s) => {
      const top = s[s.length - 1]
      if (same(top, r)) return s
      // never two players at once (each would keep its own video running)
      if ((r.name === 'player' || r.name === 'photo') && (top.name === 'player' || top.name === 'photo')) return [...s.slice(0, -1), r]
      return [...s, r]
    })
  }, [setRoutes])
  const replace = useCallback((r: Route) => setRoutes((s) => [...s.slice(0, -1), r]), [setRoutes])
  const back = useCallback(() => {
    // after Back, opening something again right away is a new choice, not a double press
    lastPush.current = { at: 0, name: '' }
    if (depth.current > 1) setRoutes((s) => (s.length > 1 ? s.slice(0, -1) : s))
    else rootBack.current()
  }, [setRoutes])
  const saved = useRef(savedChat)
  saved.current = savedChat
  const navigate = useCallback(
    (s: Section) => {
      if (s === 'home') return setRoutes([root])
      if (s === 'saved') {
        const c = saved.current()
        return setRoutes(c ? [root, { name: 'chat', chat: c }] : [root])
      }
      setRoutes([root, { name: s }])
    },
    [root, setRoutes],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!is(e, 'Back')) return
      // Text inputs need Backspace for editing.
      if (e.keyCode === 8 && (e.target as HTMLElement)?.tagName === 'INPUT') return
      e.preventDefault()
      back()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [back])

  // Test hook (mock / dev builds only): lets the headless tests jump between screens.
  if (import.meta.env.DEV || import.meta.env.VITE_MOCK) (window as unknown as { __nav?: unknown }).__nav = { push, replace, back, navigate, depth: () => depth.current, top: () => routes[routes.length - 1].name, routes: () => routes.map((r) => r.name).join(' > ') }

  const top = routes[routes.length - 1]!
  const value = useMemo(() => ({ route: top, depth: routes.length, push, replace, back, navigate }), [top, routes.length, push, replace, back, navigate])

  return (
    <StackContext.Provider value={value}>
      {entries.map(({ r, id }, i) => (
        <div key={id} className="screen" hidden={i !== routes.length - 1}>
          {/* A screen whose own render function throws would otherwise take the whole app down. */}
          <ErrorBoundary label={`route-${r.name}-${i}`} onBack={i > 0 ? back : undefined}>
            {render(r, i === routes.length - 1)}
          </ErrorBoundary>
        </div>
      ))}
    </StackContext.Provider>
  )
}

export function useStack(): Stack {
  const s = useContext(StackContext)
  if (!s) throw new Error('useStack outside StackProvider')
  return s
}
