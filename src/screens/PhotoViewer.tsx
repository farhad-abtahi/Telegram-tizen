import { useEffect, useState } from 'react'
import { loadImage } from '../lib/images'
import { strippedToJpeg } from '../lib/stripped'
import { is } from '../lib/tv'
import type { MediaItem } from '../tg/types'
import { tg } from '../tg'

// Full-screen photo; Left / Right = previous / next photo of the list.
export function PhotoViewer({ item, list, active }: { item: MediaItem; list?: MediaItem[]; active: boolean }) {
  const items = list && list.length ? list : [item]
  const [i, setI] = useState(Math.max(0, items.findIndex((x) => x.key === item.key)))
  const cur = items[i]
  const [url, setUrl] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    setUrl('')
    setErr('')
    tg.smallFile(cur.file, cur.size)
      .then((b) => live && setUrl(URL.createObjectURL(new Blob([b as BlobPart], { type: cur.mime || 'image/jpeg' }))))
      .catch(() => live && setErr('Could not load this photo.'))
    // preload the next one
    const n = items[i + 1]
    if (n) void loadImage(n.thumb ?? n.file)
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur.key])
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (is(e, 'Left')) setI((x) => Math.max(0, x - 1))
      else if (is(e, 'Right')) setI((x) => Math.min(items.length - 1, x + 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, items.length])
  const blur = cur.stripped ? strippedToJpeg(cur.stripped) : ''
  return (
    <div className="photo-view">
      {!url && blur && <img className="photo blur" src={blur} alt="" />}
      {url && <img className="photo" src={url} alt="" />}
      {!url && !err && <div className="spinner center" />}
      {err && <p className="error center">{err}</p>}
      <div className="photo-bar">
        <span dir="auto">{cur.caption || cur.name}</span>
        <span className="muted">
          {i + 1} / {items.length} · ◀ ▶
        </span>
      </div>
    </div>
  )
}
