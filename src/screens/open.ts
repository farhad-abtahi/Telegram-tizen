import { toast } from '../components/Toast'
import type { Route } from '../nav/stack'
import type { MediaItem } from '../tg/types'
import { resume } from '../lib/resume'

/** What OK on a media tile does. */
export function openItem(push: (r: Route) => void, item: MediaItem, list: MediaItem[]) {
  if (item.kind === 'photo') return push({ name: 'photo', item, list: list.filter((x) => x.kind === 'photo') })
  if (item.kind === 'video' || item.kind === 'audio') {
    const r = resume.get(item.key)
    return push({ name: 'player', item, list: list.filter((x) => x.kind === item.kind), at: r ? r.time : 0 })
  }
  if (/\.(srt|ass|ssa|vtt)$/i.test(item.name)) return toast('Subtitle file: open a video and choose it in the player menu (Down key).')
  toast('This file type cannot be opened on the TV.')
}
