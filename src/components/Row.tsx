import { FocusContext, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useCallback, useState } from 'react'
import { reveal } from '../lib/scroll'
import type { MediaItem } from '../tg/types'
import { MediaCard } from './MediaCard'

const CELL_W = 424 // .row-cell width + margin (index.css)
const VISIBLE = 4

// A horizontal row of media tiles (e.g. Continue watching). Left / Right move exactly one card and the track is moved
// by the row itself (transform), so it never depends on the browser scrolling a focused element into view: on the
// owner's TV the library's own left/right search jumped between the first and the last card.
export function Row({ title, items, onOpen, focusKey }: { title: string; items: MediaItem[]; onOpen: (it: MediaItem, i: number, all: MediaItem[]) => void; focusKey: string }) {
  const { ref, focusKey: key } = useFocusable({ focusKey, saveLastFocusedChild: true })
  const [at, setAt] = useState(0)
  const onFocusEl = useCallback(
    (_el: HTMLElement, i: number) => {
      setAt(i)
      reveal(ref.current as HTMLElement, { block: 'nearest' })
    },
    [ref],
  )
  const onArrow = useCallback(
    (d: string, i: number) => {
      if (d === 'right') {
        if (i < items.length - 1) setFocus(`${focusKey}-${i + 1}`)
        return false
      }
      if (d === 'left' && i > 0) {
        setFocus(`${focusKey}-${i - 1}`)
        return false
      }
      return true // up / down / left of the first card: normal navigation (menu, chat list)
    },
    [items.length, focusKey],
  )
  const open = useCallback((it: MediaItem, i: number) => onOpen(it, i, items), [onOpen, items])
  if (!items.length) return null
  // keep the focused card in view: scroll in steps once it passes the third visible slot
  const first = Math.max(0, Math.min(at - (VISIBLE - 2), items.length - VISIBLE))
  return (
    <FocusContext.Provider value={key}>
      <section ref={ref} className="row">
        <h2 className="row-title">
          {title}
          {items.length > VISIBLE && <span className="row-count"> · {Math.min(at + 1, items.length)} / {items.length}</span>}
        </h2>
        <div className="row-window">
          <div className="row-track" style={{ transform: `translateX(${-first * CELL_W}px)`, WebkitTransform: `translateX(${-first * CELL_W}px)` }}>
            {items.map((it, i) => (
              <div className="row-cell" key={it.key}>
                <MediaCard item={it} index={i} onOpen={open} onFocusEl={onFocusEl} onArrow={onArrow} focusKey={`${focusKey}-${i}`} />
              </div>
            ))}
          </div>
        </div>
      </section>
    </FocusContext.Provider>
  )
}
