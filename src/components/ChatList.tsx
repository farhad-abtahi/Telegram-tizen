import { FocusContext, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useInfiniteQuery } from '@tanstack/react-query'
import { memo, useCallback, useEffect, useState } from 'react'
import { date } from '../lib/format'
import { reveal } from '../lib/scroll'
import { tg } from '../tg'
import type { Chat } from '../tg/types'
import { Avatar } from './Avatar'
import { ErrorBox } from './StateView'

const ROW_H = 124
const BEHIND = 8
const AHEAD = 12

export function useDialogs(archived = false) {
  return useInfiniteQuery({
    queryKey: ['dialogs', archived],
    queryFn: ({ pageParam }) => tg.dialogs(pageParam, archived),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next,
    staleTime: 60_000,
  })
}

// The chat list, windowed (only rows near the focus exist in the DOM).
export function ChatList({ onOpen, focusKey, archived = false, extra, autoFocus = true }: { onOpen: (c: Chat) => void; focusKey: string; archived?: boolean; extra?: { label: string; onPress: () => void }; autoFocus?: boolean }) {
  const q = useDialogs(archived)
  const { ref, focusKey: key } = useFocusable({ focusKey, saveLastFocusedChild: true })
  const chats = (q.data?.pages ?? []).reduce<Chat[]>((a, p) => a.concat(p.items), [])
  const [at, setAt] = useState(0)
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q
  const onRow = useCallback(
    (el: HTMLElement, i: number) => {
      setAt(i)
      reveal(el, { block: 'nearest' })
      if (i > chats.length - 10 && hasNextPage && !isFetchingNextPage) void fetchNextPage()
    },
    [chats.length, hasNextPage, isFetchingNextPage, fetchNextPage],
  )
  const loaded = chats.length > 0
  useEffect(() => {
    if (!loaded || !autoFocus) return
    const t = setTimeout(() => {
      if (!(ref.current as HTMLElement | null)?.querySelector('.chat-row.focused')) setFocus(`${focusKey}-0`)
    }, 50)
    return () => clearTimeout(t)
  }, [loaded, focusKey, ref, autoFocus])
  const from = Math.max(0, at - BEHIND)
  const to = Math.min(chats.length, at + AHEAD)
  return (
    <FocusContext.Provider value={key}>
      <div ref={ref} className="chat-list">
        {from > 0 && <div style={{ height: from * ROW_H }} />}
        {chats.slice(from, to).map((c, i) => (
          <ChatRow key={c.id} chat={c} index={from + i} focusKey={`${focusKey}-${from + i}`} onOpen={onOpen} onFocusEl={onRow} />
        ))}
        {to < chats.length && <div style={{ height: (chats.length - to) * ROW_H }} />}
        {q.isSuccess && !hasNextPage && extra && <ExtraRow {...extra} focusKey={`${focusKey}-extra`} />}
        {(q.isLoading || isFetchingNextPage) && <div className="spinner grid-spinner" />}
        {q.isError && <ErrorBox error={q.error} onRetry={() => void q.refetch()} focusKey={`${focusKey}-retry`} />}
        {q.isSuccess && !chats.length && <p className="note">No chats.</p>}
      </div>
    </FocusContext.Provider>
  )
}

const ChatRow = memo(function ChatRow({ chat, index, focusKey, onOpen, onFocusEl }: { chat: Chat; index: number; focusKey: string; onOpen: (c: Chat) => void; onFocusEl: (el: HTMLElement, i: number) => void }) {
  const { ref, focused } = useFocusable({ focusKey, onEnterPress: () => onOpen(chat), onFocus: () => onFocusEl(ref.current as HTMLElement, index) })
  return (
    <div ref={ref} className={`chat-row ${focused ? 'focused' : ''}`} onClick={() => onOpen(chat)}>
      <Avatar chat={chat} />
      <div className="chat-main">
        <div className="chat-top">
          <span className="chat-title" dir="auto">
            {chat.kind === 'channel' ? '📢 ' : chat.kind === 'group' ? '👥 ' : ''}
            {chat.title}
          </span>
          <span className="chat-date">{date(chat.lastDate)}</span>
        </div>
        <div className="chat-bottom">
          <span className="chat-text" dir="auto">
            {chat.lastText ?? ''}
          </span>
          {chat.unread > 0 && <span className="chat-unread">{chat.unread > 999 ? '999+' : chat.unread}</span>}
        </div>
      </div>
    </div>
  )
})

function ExtraRow({ label, onPress, focusKey }: { label: string; onPress: () => void; focusKey: string }) {
  const { ref, focused } = useFocusable({ focusKey, onEnterPress: onPress, onFocus: () => reveal(ref.current as HTMLElement, { block: 'nearest' }) })
  return (
    <div ref={ref} className={`chat-row extra ${focused ? 'focused' : ''}`} onClick={onPress}>
      <div className="avatar" style={{ width: 88, height: 88, background: '#3a4250', fontSize: 36 }}>
        <span>🗄</span>
      </div>
      <div className="chat-main">
        <div className="chat-title">{label}</div>
      </div>
    </div>
  )
}
