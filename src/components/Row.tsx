import { FocusContext, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useCallback } from 'react'
import { reveal } from '../lib/scroll'
import type { MediaItem } from '../tg/types'
import { MediaCard } from './MediaCard'

// A horizontal row of media tiles (e.g. Continue watching).
export function Row({ title, items, onOpen, focusKey }: { title: string; items: MediaItem[]; onOpen: (it: MediaItem, i: number, all: MediaItem[]) => void; focusKey: string }) {
  const { ref, focusKey: key } = useFocusable({ focusKey, saveLastFocusedChild: true })
  const onFocusEl = useCallback((el: HTMLElement) => {
    reveal(el, { inline: 'nearest' })
    reveal(ref.current as HTMLElement, { block: 'nearest' })
  }, [ref])
  const open = useCallback((it: MediaItem, i: number) => onOpen(it, i, items), [onOpen, items])
  if (!items.length) return null
  return (
    <FocusContext.Provider value={key}>
      <section ref={ref} className="row">
        <h2 className="row-title">{title}</h2>
        <div className="row-track">
          {items.map((it, i) => (
            <div className="row-cell" key={it.key}>
              <MediaCard item={it} index={i} onOpen={open} onFocusEl={onFocusEl} focusKey={`${focusKey}-${i}`} />
            </div>
          ))}
        </div>
      </section>
    </FocusContext.Provider>
  )
}
