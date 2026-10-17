import { useSyncExternalStore } from 'react'
import { ChatList } from '../components/ChatList'
import { Row } from '../components/Row'
import { Screen } from '../components/Screen'
import { SideMenu } from '../components/SideMenu'
import { resume } from '../lib/resume'
import { useStack } from '../nav/stack'
import { openItem } from './open'
import { ConnBadge } from './ConnBadge'

export function Home({ active }: { active: boolean }) {
  const { push } = useStack()
  useSyncExternalStore(resume.subscribe, resume.version)
  const cont = resume.list().map((r) => r.item).slice(0, 20)
  return (
    <Screen id="home" active={active} initialFocus={cont.length ? 'home-cont-0' : 'home-chats-0'}>
      <SideMenu current="home" content="home-chats-0" />
      <div className="content scroll-page">
        <header className="page-head">
          <h1>Chats</h1>
          <ConnBadge />
        </header>
        <Row title="Continue watching" items={cont} focusKey="home-cont" onOpen={(it, _i, all) => openItem(push, it, all)} />
        <ChatList focusKey="home-chats" onOpen={(chat) => push({ name: 'chat', chat })} extra={{ label: 'Archived chats', onPress: () => push({ name: 'archived' }) }} />
      </div>
    </Screen>
  )
}

export function Archived({ active }: { active: boolean }) {
  const { push } = useStack()
  return (
    <Screen id="archived" active={active} initialFocus="arch-chats-0">
      <SideMenu current="home" content="arch-chats-0" />
      <div className="content scroll-page">
        <header className="page-head">
          <h1>Archived chats</h1>
        </header>
        <ChatList focusKey="arch-chats" archived onOpen={(chat) => push({ name: 'chat', chat })} />
      </div>
    </Screen>
  )
}
