import { FocusContext, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useEffect } from 'react'
import { Button } from '../components/Button'
import { QrCode } from '../components/QrCode'
import { toast } from '../components/Toast'
import { isVideoType, probe } from '../lib/http'
import { log } from '../lib/log'
import { is } from '../lib/tv'
import type { Route } from '../nav/stack'
import { tg } from '../tg'
import { describeTgError } from '../tg/errors'
import { classify, linkToItem } from '../tg/links'
import type { LinkItem } from '../tg/types'
import { openItem } from './open'

/** What OK on a link does. `showPage` opens the "open it on your phone" panel. */
export async function openLink(push: (r: Route) => void, link: LinkItem, showPage: (l: LinkItem, note: string) => void) {
  const kind = classify(link.url)
  if (kind === 'telegram') {
    toast('Opening the Telegram post…')
    try {
      const it = await tg.resolvePost(link.url)
      if (it && (it.kind === 'video' || it.kind === 'audio' || it.kind === 'photo')) return openItem(push, it, [it])
      showPage(link, it ? 'That post has no video. Open it on your phone:' : 'That post has no video or is not available. Open it on your phone:')
    } catch (e) {
      log('link', false, e)
      showPage(link, describeTgError(e) + ' Open it on your phone:')
    }
    return
  }
  if (kind === 'video' || kind === 'stream') return push({ name: 'player', item: linkToItem(link) })
  // a page, or a player address without a file extension: look at what the server sends
  toast('Checking the link…')
  try {
    const p = await probe(link.url)
    log('link', p.ok, `${link.url.slice(0, 60)}: HTTP ${p.status} ${p.type} ${p.size}`)
    if (p.ok && isVideoType(p.type)) return push({ name: 'player', item: { ...linkToItem(link), mime: p.type, size: p.size } })
    showPage(link, 'This link is a web page, not a video file. A TV app cannot play web players. Open it on your phone:')
  } catch (e) {
    log('link', false, e)
    showPage(link, 'Could not check this link from the TV. Open it on your phone:')
  }
}

/** QR code of a link, to open it on the phone. */
export function LinkPanel({ link, note, onClose, onTry }: { link: LinkItem; note: string; onClose: () => void; onTry: () => void }) {
  const { ref, focusKey } = useFocusable({ focusKey: 'link-panel', isFocusBoundary: true })
  useEffect(() => {
    const t = setTimeout(() => setFocus('link-close'), 30)
    const onKey = (e: KeyboardEvent) => {
      if (!is(e, 'Back')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      clearTimeout(t)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose])
  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className="sheet-backdrop">
        <div className="sheet link-panel">
          <div className="qr-box small">
            <QrCode text={link.url} size={360} />
          </div>
          <div className="link-panel-main">
            <h2 dir="auto">{link.title}</h2>
            <p className="sheet-note">{note}</p>
            <p className="link-url" dir="ltr">{link.url.slice(0, 140)}</p>
            <div className="sheet-actions">
              <Button focusKey="link-close" variant="primary" onPress={onClose}>
                Close
              </Button>
              <Button onPress={onTry}>Try to play it anyway</Button>
            </div>
          </div>
        </div>
      </div>
    </FocusContext.Provider>
  )
}

export { linkToItem }
