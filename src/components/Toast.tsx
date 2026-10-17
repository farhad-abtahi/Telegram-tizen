import { useEffect, useSyncExternalStore } from 'react'
import { Store } from '../lib/emitter'

const store = new Store<{ id: number; text: string } | null>(null)
let n = 0
let timer: ReturnType<typeof setTimeout> | undefined

export function toast(text: string, ms = 2800) {
  store.set({ id: ++n, text })
  clearTimeout(timer)
  timer = setTimeout(() => store.set(null), ms)
}

export function ToastHost() {
  const cur = useSyncExternalStore(store.subscribe, store.get)
  useEffect(() => () => clearTimeout(timer), [])
  return cur ? <div className="toast" role="status">{cur.text}</div> : null
}
