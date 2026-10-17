export class Emitter<T> {
  private ls = new Set<(v: T) => void>()
  on(fn: (v: T) => void): () => void {
    this.ls.add(fn)
    return () => this.ls.delete(fn)
  }
  emit(v: T) {
    for (const fn of [...this.ls]) {
      try {
        fn(v)
      } catch {
        /* a bad listener must not break the others */
      }
    }
  }
  get size() {
    return this.ls.size
  }
}

// Minimal observable value for useSyncExternalStore.
export class Store<T> {
  private ls = new Set<() => void>()
  constructor(private value: T) {}
  get = () => this.value
  set(v: T) {
    if (Object.is(v, this.value)) return
    this.value = v
    this.ls.forEach((l) => l())
  }
  subscribe = (l: () => void) => {
    this.ls.add(l)
    return () => {
      this.ls.delete(l)
    }
  }
}
