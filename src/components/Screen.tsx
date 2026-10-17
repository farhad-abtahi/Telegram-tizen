import { doesFocusableExist, FocusContext, getCurrentFocusKey, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useEffect, useRef, type ReactNode } from 'react'
import { ErrorBoundary } from './ErrorBoundary'

const WAIT_STEP_MS = 100
const WAIT_MAX_MS = 4000
const LATE_MAX_MS = 30_000

// Every screen is a focus boundary, so arrows never wander into screens hidden below it, and every
// screen has its own error boundary.
export function Screen({ id, active, children, initialFocus, onBack }: { id: string; active: boolean; children: ReactNode; initialFocus?: string; onBack?: () => void }) {
  const { ref, focusKey, focusSelf } = useFocusable({ focusKey: id, isFocusBoundary: true, saveLastFocusedChild: true })
  // After the first visit, coming back (Back key) restores the last focused child instead.
  const visited = useRef(false)

  useEffect(() => {
    if (!active) return
    // The target often renders only after its data loads, so wait for it before falling back.
    let waited = 0
    let parked = ''
    let timer: ReturnType<typeof setTimeout>
    const place = () => {
      if (!initialFocus || visited.current) return focusSelf()
      if (doesFocusableExist(initialFocus)) {
        visited.current = true
        return setFocus(initialFocus)
      }
      if (waited === WAIT_MAX_MS) focusSelf()
      // setFocus settles asynchronously in this library version: note where focus was parked one step later.
      if (waited === WAIT_MAX_MS + WAIT_STEP_MS) parked = getCurrentFocusKey()
      if (waited > WAIT_MAX_MS + WAIT_STEP_MS) {
        // Slow TV / network: the target can arrive later. Keep watching and move there once it exists, but only if
        // the viewer has not moved since focus was parked (it lands on the side menu, the first thing on screen).
        if (waited >= LATE_MAX_MS || getCurrentFocusKey() !== parked) return (visited.current = true)
      }
      waited += WAIT_STEP_MS
      timer = setTimeout(place, WAIT_STEP_MS)
    }
    timer = setTimeout(place, 0)
    return () => clearTimeout(timer)
  }, [active, initialFocus, focusSelf, id])

  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className="screen-root">
        <ErrorBoundary label={id} onBack={onBack}>
          {children}
        </ErrorBoundary>
      </div>
    </FocusContext.Provider>
  )
}
