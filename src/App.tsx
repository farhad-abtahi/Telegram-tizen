import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { setFocus } from '@noriginmedia/norigin-spatial-navigation'
import { useCallback, useEffect, useState } from 'react'
import { ErrorBoundary } from './components/ErrorBoundary'
import { LogOverlay } from './components/LogOverlay'
import { Sheet } from './components/Sheet'
import { ToastHost } from './components/Toast'
import { Button } from './components/Button'
import { log } from './lib/log'
import { exitApp } from './lib/tv'
import { StackProvider, type Route } from './nav/stack'
import { Player } from './player/Player'
import { ChatScreen } from './screens/ChatScreen'
import { Archived, Home } from './screens/Home'
import { Login } from './screens/Login'
import { PhotoViewer } from './screens/PhotoViewer'
import { Search } from './screens/Search'
import { Settings } from './screens/Settings'
import { Setup } from './screens/Setup'
import { tg } from './tg'
import { describeTgError, toTgError } from './tg/errors'
import type { Chat } from './tg/types'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // The Telegram client already retries network trouble; a few more tries here cover the rest.
      retry: (n, e) => n < 3 && toTgError(e).kind !== 'auth' && toTgError(e).kind !== 'gone',
      retryDelay: (n) => Math.min(8000, 1000 * 2 ** n),
      refetchOnWindowFocus: false,
      // tracking which fields a screen reads needs Proxy, which Tizen 2.3 - 3.0 lack (it cannot be polyfilled)
      ...(typeof Proxy === 'undefined' ? { notifyOnChangeProps: 'all' as const } : {}),
    },
  },
})

const ROOT: Route = { name: 'home' }

type Boot = 'starting' | 'setup' | 'login' | 'ready' | 'failed'

export default function App({ hasCredentials }: { hasCredentials: boolean }) {
  const [boot, setBoot] = useState<Boot>(hasCredentials ? 'starting' : 'setup')
  const [err, setErr] = useState('')
  const [exit, setExit] = useState(false)

  const start = useCallback(() => {
    setBoot('starting')
    tg.start().then(
      (r) => setBoot(r === 'ready' ? 'ready' : 'login'),
      (e) => {
        log('start', false, e)
        setErr(describeTgError(e))
        setBoot('failed')
      },
    )
  }, [])
  useEffect(() => {
    if (hasCredentials) start()
  }, [hasCredentials, start])
  useEffect(() => {
    if (boot === 'failed') setTimeout(() => setFocus('boot-retry'), 50)
  }, [boot])

  const savedChat = useCallback((): Chat | null => {
    const pages = queryClient.getQueryData<{ pages: { items: Chat[] }[] }>(['dialogs', false])
    for (const p of pages?.pages ?? []) for (const c of p.items) if (c.kind === 'saved') return c
    return null
  }, [])

  const render = useCallback((r: Route, active: boolean) => {
    switch (r.name) {
      case 'home':
        return <Home active={active} />
      case 'archived':
        return <Archived active={active} />
      case 'search':
        return <Search active={active} />
      case 'settings':
        return <Settings active={active} />
      case 'chat':
        return <ChatScreen chat={r.chat} active={active} initial={r.filter} />
      case 'player':
        return <Player item={r.item} list={r.list} at={r.at} noAsk={r.noAsk} active={active} />
      case 'photo':
        return <PhotoViewer item={r.item} list={r.list} active={active} />
    }
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary label="app">
        {boot === 'setup' && <Setup />}
        {boot === 'starting' && (
          <div className="boot">
            <div className="spinner" />
            <p className="muted">Connecting to Telegram…</p>
          </div>
        )}
        {boot === 'failed' && (
          <div className="state-box centered">
            <p className="error">{err}</p>
            <Button focusKey="boot-retry" variant="primary" onPress={start}>
              Try again
            </Button>
          </div>
        )}
        {boot === 'login' && <Login onDone={() => setBoot('ready')} />}
        {boot === 'ready' && <StackProvider root={ROOT} render={render} onRootBack={() => setExit(true)} savedChat={savedChat} />}
        {exit && (
          <Sheet
            id="exit"
            title="Exit Telegram?"
            actions={[
              { label: 'Stay', onPress: () => undefined },
              { label: 'Exit', onPress: exitApp },
            ]}
            onClose={() => setExit(false)}
          />
        )}
        <ToastHost />
        <LogOverlay />
      </ErrorBoundary>
    </QueryClientProvider>
  )
}
