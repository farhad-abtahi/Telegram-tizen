// localStorage wrapper that can never throw: private windows, cleared site data and quota errors
// fall back to an in-memory map, so the app renders and works (without persistence) either way.
const mem = new Map<string, string>()
// keys whose last write did not reach localStorage (quota): read from memory
const failedWrites = new Set<string>()

function ls(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export const storage = {
  /** Test helper: forget everything, including the in-memory copy. */
  clearAll(): void {
    mem.clear()
    try {
      ls()?.clear()
    } catch {
      /* ignore */
    }
  },
  get(key: string): string | null {
    // localStorage is the truth when it works (a key removed there must not come back from the memory copy);
    // the memory copy only covers a missing / blocked / full localStorage
    try {
      const l = ls()
      if (l) {
        const v = l.getItem(key)
        if (v !== null) return v
        return mem.has(key) && failedWrites.has(key) ? mem.get(key)! : null
      }
    } catch {
      /* fall through to memory */
    }
    return mem.get(key) ?? null
  },
  set(key: string, value: string): void {
    mem.set(key, value)
    try {
      ls()?.setItem(key, value)
      failedWrites.delete(key)
    } catch {
      /* quota or blocked: memory copy stays */
      failedWrites.add(key)
    }
  },
  remove(key: string): void {
    mem.delete(key)
    try {
      ls()?.removeItem(key)
    } catch {
      /* ignore */
    }
  },
}

export function getJSON<T>(key: string, fallback: T): T {
  const raw = storage.get(key)
  if (raw === null) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function setJSON(key: string, value: unknown): void {
  try {
    storage.set(key, JSON.stringify(value))
  } catch {
    /* unserialisable: ignore */
  }
}

// A small bounded key→value map persisted as JSON (least recently written entries are dropped).
export class BoundedMap<V> {
  constructor(
    private readonly key: string,
    private readonly max: number,
    private readonly valid: (v: unknown) => v is V,
  ) {}

  private read(): [string, V][] {
    const raw = getJSON<unknown>(this.key, [])
    if (!Array.isArray(raw)) return []
    return raw.filter((e): e is [string, V] => Array.isArray(e) && typeof e[0] === 'string' && this.valid(e[1]))
  }

  get(k: string): V | undefined {
    return this.read().find((e) => e[0] === k)?.[1]
  }

  /** All values, oldest write first. */
  values(): V[] {
    return this.read().map((e) => e[1])
  }

  set(k: string, v: V): void {
    const rest = this.read().filter((e) => e[0] !== k)
    rest.push([k, v])
    setJSON(this.key, rest.slice(-this.max))
  }

  delete(k: string): void {
    setJSON(
      this.key,
      this.read().filter((e) => e[0] !== k),
    )
  }
}
