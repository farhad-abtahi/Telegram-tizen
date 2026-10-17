import { useEffect, useState } from 'react'
import { Keyboard } from '../components/Keyboard'
import { MediaGrid } from '../components/MediaGrid'
import { Screen } from '../components/Screen'
import { SideMenu } from '../components/SideMenu'
import { Tabs } from '../components/Tabs'
import { useStack } from '../nav/stack'
import { tg } from '../tg'
import type { MediaFilter } from '../tg/types'
import { openItem } from './open'

const TABS: { id: MediaFilter; label: string }[] = [
  { id: 'video', label: 'Videos' },
  { id: 'file', label: 'Files' },
  { id: 'audio', label: 'Music' },
  { id: 'photo', label: 'Photos' },
]

// Telegram's global search (all chats and channels you are in), by file name / caption.
export function Search({ active }: { active: boolean }) {
  const { push } = useStack()
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<MediaFilter>('video')
  // search a moment after typing stops (each request costs a round trip to Telegram)
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 700)
    return () => clearTimeout(t)
  }, [text])
  return (
    <Screen id="search" active={active} initialFocus="search-kb-first">
      <SideMenu owner="search" current="search" content="search-kb-first" />
      <div className="content search-page">
        <div className="search-left">
          <div className="input" dir="auto">
            {text || <span className="placeholder">Search videos, files, music…</span>}
          </div>
          <Keyboard focusKey="search-kb" value={text} onChange={setText} layouts={['en', 'fa', 'num']} />
        </div>
        <div className="search-right scroll-page">
          <Tabs tabs={TABS} value={filter} onChange={setFilter} focusKey="search-tabs" />
          {q.length >= 2 ? (
            <MediaGrid key={filter + q} columns={3} focusKey={`search-grid-${filter}`} queryKey={['search', q, filter]} fetchPage={(c) => tg.search(q, filter, c)} onOpen={(it, _i, all) => openItem(push, it, all)} empty="No results." />
          ) : (
            <p className="note">Type at least two letters.</p>
          )}
        </div>
      </div>
    </Screen>
  )
}
