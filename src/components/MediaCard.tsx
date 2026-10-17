import { useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { memo, useMemo, useSyncExternalStore } from 'react'
import { duration, size, title } from '../lib/format'
import { useImage } from '../lib/images'
import { resume } from '../lib/resume'
import { strippedToJpeg } from '../lib/stripped'
import type { MediaItem } from '../tg/types'

const ICON: Record<string, string> = { audio: '♪', file: '📄' }

// One media tile. Memoised: grids re-render often while pages load, tiles must not.
export const MediaCard = memo(function MediaCard({ item, index, onOpen, onFocusEl, focusKey, onArrow }: {
  item: MediaItem
  index: number
  onOpen: (item: MediaItem, index: number) => void
  onFocusEl?: (el: HTMLElement, index: number) => void
  focusKey?: string
  /** return false to stop the library's own move (rows move one card at a time themselves) */
  onArrow?: (direction: string, index: number) => boolean
}) {
  const { ref, focused } = useFocusable({
    focusKey,
    onEnterPress: () => onOpen(item, index),
    onFocus: () => onFocusEl?.(ref.current as HTMLElement, index),
    onArrowPress: onArrow ? (d: string) => onArrow(d, index) : undefined,
  })
  const url = useImage(item.thumb)
  const blur = useMemo(() => (item.stripped ? strippedToJpeg(item.stripped) : ''), [item.stripped])
  useSyncExternalStore(resume.subscribe, resume.version)
  const r = item.kind === 'video' ? resume.get(item.key) : undefined
  const sub = [item.kind === 'video' || item.kind === 'audio' ? duration(item.duration) : '', size(item.size)].filter(Boolean).join(' · ')
  return (
    <div ref={ref} className={`mcard mcard-${item.kind} ${focused ? 'focused' : ''}`} onClick={() => onOpen(item, index)}>
      <div className="mcard-thumb">
        {blur && !url && <img className="blur" src={blur} alt="" />}
        {url && <img src={url} alt="" />}
        {!url && !blur && <span className="mcard-icon">{ICON[item.kind] ?? '▶'}</span>}
        {item.kind === 'video' && <span className="mcard-play">▶</span>}
        {r && (
          <div className="mcard-progress">
            <div style={{ width: `${Math.min(100, (r.time / r.duration) * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="mcard-name" dir="auto">
        {item.kind === 'audio' && item.title ? [item.performer, item.title].filter(Boolean).join(' – ') : title(item.name)}
      </div>
      <div className="mcard-sub">{sub}</div>
    </div>
  )
})
