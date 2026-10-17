import { doesFocusableExist, setFocus } from '@noriginmedia/norigin-spatial-navigation'
import { useState, useSyncExternalStore } from 'react'
import { ChatList } from '../components/ChatList'
import { Row } from '../components/Row'
import { Screen } from '../components/Screen'
import { Sheet } from '../components/Sheet'
import { SideMenu } from '../components/SideMenu'
import { title } from '../lib/format'
import { resume } from '../lib/resume'
import { clock } from '../lib/time'
import { useStack } from '../nav/stack'
import type { MediaItem } from '../tg/types'
import { ConnBadge } from './ConnBadge'

export function Home({ active }: { active: boolean }) {
  const { push } = useStack()
  useSyncExternalStore(resume.subscribe, resume.version)
  const cont = resume.list().map((r) => r.item).slice(0, 20)
  // OK on a Continue-watching card: resume, start over, or remove it from the row
  const [pick, setPick] = useState<MediaItem | null>(null)
  const r = pick ? resume.get(pick.key) : undefined
  return (
    <Screen id="home" active={active} initialFocus={cont.length ? 'home-cont-0' : 'home-chats-0'}>
      <SideMenu owner="home" current="home" content={cont.length ? 'home-cont-0' : 'home-chats-0'} />
      <div className="content scroll-page">
        <header className="page-head">
          <h1>Chats</h1>
          <ConnBadge />
        </header>
        <Row title="Continue watching" items={cont} focusKey="home-cont" onOpen={(it) => setPick(it)} />
        <ChatList focusKey="home-chats" autoFocus={!cont.length} onOpen={(chat) => push({ name: 'chat', chat })} extra={{ label: 'Archived chats', onPress: () => push({ name: 'archived' }) }} />
      </div>
      {pick && (
        <Sheet
          id="cont-sheet"
          title={title(pick.name)}
          note={[pick.chatTitle, r ? `${clock(r.time)} of ${clock(r.duration)}` : ''].filter(Boolean).join(' · ')}
          progress={r ? r.time / r.duration : undefined}
          column
          actions={[
            { label: r ? `Resume from ${clock(r.time)}` : 'Play', variant: 'primary', onPress: () => push({ name: 'player', item: pick, at: r ? r.time : 0, noAsk: true }) },
            { label: 'Start over', onPress: () => push({ name: 'player', item: pick, at: 0, noAsk: true }) },
            {
              label: 'Remove from Continue watching',
              onPress: () => {
                resume.remove(pick.key)
                // the card that had focus is gone: land on the row's first card, or the chat list
                setTimeout(() => setFocus(doesFocusableExist('home-cont-0') ? 'home-cont-0' : 'home-chats-0'), 120)
              },
            },
          ]}
          onClose={() => setPick(null)}
        />
      )}
    </Screen>
  )
}

export function Archived({ active }: { active: boolean }) {
  const { push } = useStack()
  return (
    <Screen id="archived" active={active} initialFocus="arch-chats-0">
      <SideMenu owner="archived" current="home" content="arch-chats-0" />
      <div className="content scroll-page">
        <header className="page-head">
          <h1>Archived chats</h1>
        </header>
        <ChatList focusKey="arch-chats" archived onOpen={(chat) => push({ name: 'chat', chat })} />
      </div>
    </Screen>
  )
}
