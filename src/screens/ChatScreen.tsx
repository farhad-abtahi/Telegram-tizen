import { useState } from 'react'
import { Avatar } from '../components/Avatar'
import { LinkList } from '../components/LinkList'
import { MediaGrid } from '../components/MediaGrid'
import { Screen } from '../components/Screen'
import { SideMenu } from '../components/SideMenu'
import { Tabs } from '../components/Tabs'
import { useStack } from '../nav/stack'
import { tg } from '../tg'
import { linkToItem } from '../tg/links'
import type { Chat, LinkItem, MediaFilter } from '../tg/types'
import { openItem } from './open'
import { LinkPanel, openLink } from './openLink'

type Tab = MediaFilter | 'links'

const TABS: { id: Tab; label: string }[] = [
  { id: 'video', label: 'Videos' },
  { id: 'links', label: 'Links' },
  { id: 'photo', label: 'Photos' },
  { id: 'audio', label: 'Music' },
  { id: 'file', label: 'Files' },
]

export function ChatScreen({ chat, active, initial }: { chat: Chat; active: boolean; initial?: MediaFilter }) {
  const { push } = useStack()
  const [filter, setFilter] = useState<Tab>(initial ?? 'video')
  const [page, setPage] = useState<{ link: LinkItem; note: string } | null>(null)
  const id = `chat-${chat.id}`
  return (
    <Screen id={id} active={active} initialFocus={`${id}-grid-${filter}-0`}>
      <SideMenu owner={id} current={chat.kind === 'saved' ? 'saved' : 'home'} content={`${id}-tabs-${filter}`} />
      <div className="content scroll-page">
        <header className="page-head">
          <Avatar chat={chat} size={72} />
          <h1 dir="auto">{chat.title}</h1>
        </header>
        <Tabs tabs={TABS} value={filter} onChange={setFilter} focusKey={`${id}-tabs`} />
        {filter === 'links' ? (
          <LinkList
            focusKey={`${id}-grid-links`}
            queryKey={['links', chat.id]}
            fetchPage={(c) => tg.links(chat, c)}
            onOpen={(l) => void openLink(push, l, (link, note) => setPage({ link, note }))}
          />
        ) : (
          TABS.map((t) =>
            t.id === filter ? (
              <MediaGrid
                key={t.id}
                focusKey={`${id}-grid-${t.id}`}
                queryKey={['media', chat.id, t.id]}
                fetchPage={(cursor) => tg.media(chat, t.id as MediaFilter, cursor)}
                onOpen={(it, _i, all) => openItem(push, it, all)}
                empty={`No ${t.label.toLowerCase()} in this chat.`}
              />
            ) : null,
          )
        )}
      </div>
      {page && (
        <LinkPanel
          link={page.link}
          note={page.note}
          onClose={() => setPage(null)}
          onTry={() => {
            setPage(null)
            push({ name: 'player', item: linkToItem(page.link) })
          }}
        />
      )}
    </Screen>
  )
}
