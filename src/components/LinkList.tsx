import { FocusContext, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useInfiniteQuery } from '@tanstack/react-query'
import { memo, useCallback, useEffect, useState } from 'react'
import { date } from '../lib/format'
import { host } from '../lib/http'
import { reveal } from '../lib/scroll'
import type { LinkItem, Page } from '../tg/types'
import { ErrorBox } from './StateView'

const ROW_H = 118
const BEHIND = 8
const AHEAD = 12
const ICON: Record<LinkItem['kind'], string> = { video: '🎬', stream: '📺', telegram: '✈', page: '🌐' }
const KIND: Record<LinkItem['kind'], string> = { video: 'Video file', stream: 'Video stream', telegram: 'Telegram post', page: 'Web page' }

// The links posted in a chat, windowed like the chat list.
export function LinkList({ queryKey, fetchPage, onOpen, focusKey }: { queryKey: unknown[]; fetchPage: (c?: string) => Promise<Page<LinkItem>>; onOpen: (l: LinkItem) => void; focusKey: string }) {
  const q = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next,
    staleTime: 5 * 60_000,
  })
  const { ref, focusKey: key } = useFocusable({ focusKey, saveLastFocusedChild: true })
  const items = (q.data?.pages ?? []).reduce<LinkItem[]>((a, p) => a.concat(p.items), [])
  const [at, setAt] = useState(0)
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q
  const onRow = useCallback(
    (el: HTMLElement, i: number) => {
      setAt(i)
      reveal(el, { block: 'nearest' })
      if (i > items.length - 8 && hasNextPage && !isFetchingNextPage) void fetchNextPage()
    },
    [items.length, hasNextPage, isFetchingNextPage, fetchNextPage],
  )
  // pages without links (text messages only) still count as pages: keep loading until something shows
  useEffect(() => {
    if (q.isSuccess && items.length < 6 && hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [q.isSuccess, items.length, hasNextPage, isFetchingNextPage, fetchNextPage])
  const loaded = items.length > 0
  useEffect(() => {
    if (!loaded) return
    const t = setTimeout(() => {
      if (!(ref.current as HTMLElement | null)?.querySelector('.link-row.focused')) setFocus(`${focusKey}-0`)
    }, 50)
    return () => clearTimeout(t)
  }, [loaded, focusKey, ref])
  const from = Math.max(0, at - BEHIND)
  const to = Math.min(items.length, at + AHEAD)
  return (
    <FocusContext.Provider value={key}>
      <div ref={ref} className="chat-list">
        {from > 0 && <div style={{ height: from * ROW_H }} />}
        {items.slice(from, to).map((l, i) => (
          <LinkRow key={l.key} link={l} index={from + i} focusKey={`${focusKey}-${from + i}`} onOpen={onOpen} onFocusEl={onRow} />
        ))}
        {to < items.length && <div style={{ height: (items.length - to) * ROW_H }} />}
        {(q.isLoading || isFetchingNextPage) && <div className="spinner grid-spinner" />}
        {q.isError && <ErrorBox error={q.error} onRetry={() => void q.refetch()} focusKey={`${focusKey}-retry`} />}
        {q.isSuccess && !hasNextPage && !items.length && <p className="note">No links in this chat.</p>}
      </div>
    </FocusContext.Provider>
  )
}

const LinkRow = memo(function LinkRow({ link, index, focusKey, onOpen, onFocusEl }: { link: LinkItem; index: number; focusKey: string; onOpen: (l: LinkItem) => void; onFocusEl: (el: HTMLElement, i: number) => void }) {
  const { ref, focused } = useFocusable({ focusKey, onEnterPress: () => onOpen(link), onFocus: () => onFocusEl(ref.current as HTMLElement, index) })
  return (
    <div ref={ref} className={`chat-row link-row ${focused ? 'focused' : ''}`} onClick={() => onOpen(link)}>
      <div className={`avatar link-icon link-${link.kind}`} style={{ width: 80, height: 80, fontSize: 36 }}>
        <span>{ICON[link.kind]}</span>
      </div>
      <div className="chat-main">
        <div className="chat-top">
          <span className="chat-title" dir="auto">
            {link.title}
          </span>
          <span className="chat-date">{date(link.date)}</span>
        </div>
        <div className="chat-bottom">
          <span className="chat-text" dir="ltr">
            {KIND[link.kind]} · {link.site || host(link.url)}
          </span>
        </div>
      </div>
    </div>
  )
})
