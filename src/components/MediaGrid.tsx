import { FocusContext, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { reveal } from '../lib/scroll'
import type { MediaItem, Page } from '../tg/types'
import { MediaCard } from './MediaCard'
import { ErrorBox } from './StateView'

const ROW_BEHIND = 2
const ROW_AHEAD = 3
export const CELL_H = 372

// A paged grid of media tiles, windowed by rows (fixed-height rows keep the spacers exact). The next page loads when
// focus nears the last row.
export function MediaGrid({ queryKey, fetchPage, onOpen, columns = 4, focusKey, empty, enabled = true, autoFocus = false, onEmpty }: {
  queryKey: QueryKey
  fetchPage: (cursor?: string) => Promise<Page<MediaItem>>
  onOpen: (item: MediaItem, index: number, all: MediaItem[]) => void
  columns?: number
  focusKey: string
  empty?: string
  enabled?: boolean
  autoFocus?: boolean
  // Called once the grid knows it has nothing to show (lets the screen put focus elsewhere at once).
  onEmpty?: () => void
}) {
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next,
    staleTime: 5 * 60_000,
    enabled,
  })
  const { ref, focusKey: key } = useFocusable({ focusKey, saveLastFocusedChild: true })
  const items = (query.data?.pages ?? []).reduce<MediaItem[]>((acc, p) => acc.concat(p.items), [])
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query
  const loaded = items.length > 0
  const isEmpty = query.isSuccess && !hasNextPage && items.length === 0
  const [at, setAt] = useState(0)

  // A filter can drop a whole page (e.g. no videos in 40 documents): keep loading until something shows.
  useEffect(() => {
    if (query.isSuccess && items.length < columns * 2 && hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [query.isSuccess, items.length, columns, hasNextPage, isFetchingNextPage, fetchNextPage])

  useEffect(() => {
    if (isEmpty && onEmpty) onEmpty()
  }, [isEmpty, onEmpty])

  useEffect(() => {
    if (!autoFocus || !loaded) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout>
    const tryFocus = () => {
      const el = ref.current as HTMLElement | null
      if (el && el.querySelector('.mcard.focused')) return
      setFocus(`${focusKey}-0`)
      if (++tries < 20) timer = setTimeout(tryFocus, 100)
    }
    timer = setTimeout(tryFocus, 0)
    return () => clearTimeout(timer)
  }, [autoFocus, loaded, focusKey, ref])

  const onCardFocus = useCallback(
    (el: HTMLElement, index: number) => {
      setAt(index)
      reveal(el, { block: 'center' })
      if (index >= items.length - columns * 2 && hasNextPage && !isFetchingNextPage) void fetchNextPage()
    },
    [items.length, columns, hasNextPage, isFetchingNextPage, fetchNextPage],
  )
  const open = useCallback((it: MediaItem, i: number) => onOpen(it, i, items), [onOpen, items])

  const totalRows = Math.ceil(items.length / columns)
  const focusRow = Math.floor(at / columns)
  const fromRow = Math.max(0, focusRow - ROW_BEHIND)
  const toRow = Math.min(totalRows, focusRow + ROW_AHEAD + 1)
  const from = fromRow * columns
  const to = Math.min(items.length, toRow * columns)

  return (
    <FocusContext.Provider value={key}>
      <div ref={ref} className="mgrid">
        {fromRow > 0 && <div className="grid-spacer" style={{ height: fromRow * CELL_H }} />}
        <div className="mgrid-rows">
          {items.slice(from, to).map((it, i) => (
            <div className="mgrid-cell" key={it.key}>
              <MediaCard item={it} index={from + i} onOpen={open} onFocusEl={onCardFocus} focusKey={`${focusKey}-${from + i}`} />
            </div>
          ))}
        </div>
        {toRow < totalRows && <div className="grid-spacer" style={{ height: (totalRows - toRow) * CELL_H }} />}
      </div>
      {query.isLoading && enabled && <div className="spinner grid-spinner" />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} focusKey={`${key}-retry`} />}
      {isFetchingNextPage && <div className="spinner grid-spinner" />}
      {isEmpty && <p className="note">{empty ?? 'Nothing here.'}</p>}
    </FocusContext.Provider>
  )
}
