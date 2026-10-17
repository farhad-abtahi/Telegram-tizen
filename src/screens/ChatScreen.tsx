import { useState } from 'react'
import { Avatar } from '../components/Avatar'
import { MediaGrid } from '../components/MediaGrid'
import { Screen } from '../components/Screen'
import { SideMenu } from '../components/SideMenu'
import { Tabs } from '../components/Tabs'
import { useStack } from '../nav/stack'
import { tg } from '../tg'
import type { Chat, MediaFilter } from '../tg/types'
import { openItem } from './open'

const TABS: { id: MediaFilter; label: string }[] = [
  { id: 'video', label: 'Videos' },
  { id: 'photo', label: 'Photos' },
  { id: 'audio', label: 'Music' },
  { id: 'file', label: 'Files' },
]

export function ChatScreen({ chat, active, initial }: { chat: Chat; active: boolean; initial?: MediaFilter }) {
  const { push } = useStack()
  const [filter, setFilter] = useState<MediaFilter>(initial ?? 'video')
  const id = `chat-${chat.id}`
  return (
    <Screen id={id} active={active} initialFocus={`${id}-grid-${filter}-0`}>
      <SideMenu current={chat.kind === 'saved' ? 'saved' : 'home'} content={`${id}-tabs-${filter}`} />
      <div className="content scroll-page">
        <header className="page-head">
          <Avatar chat={chat} size={72} />
          <h1 dir="auto">{chat.title}</h1>
        </header>
        <Tabs tabs={TABS} value={filter} onChange={setFilter} focusKey={`${id}-tabs`} />
        {TABS.map((t) =>
          t.id === filter ? (
            <MediaGrid
              key={t.id}
              focusKey={`${id}-grid-${t.id}`}
              queryKey={['media', chat.id, t.id]}
              fetchPage={(cursor) => tg.media(chat, t.id, cursor)}
              onOpen={(it, _i, all) => openItem(push, it, all)}
              empty={`No ${t.label.toLowerCase()} in this chat.`}
            />
          ) : null,
        )}
      </div>
    </Screen>
  )
}
