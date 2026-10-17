// Viewer settings, kept on the TV (localStorage). Invalid stored values fall back to defaults.
import { Store } from './emitter'
import { getJSON, setJSON } from './storage'

export type Settings = {
  /** preferred audio language order, ISO 639-2 */
  audioLang: 'original' | 'per' | 'eng'
  /** which player to try first */
  engine: 'auto' | 'mse' | 'avplay'
  /** parallel download requests per file */
  parallel: 2 | 3 | 4
  subSize: 'small' | 'normal' | 'large' | 'xl'
  /** where the lines sit */
  subPos: 'bottom' | 'raised' | 'top'
  /** dark box behind the text, outline only, or nothing */
  subBg: 'box' | 'outline' | 'none'
  animations: boolean
}

const DEFAULTS: Settings = { audioLang: 'original', engine: 'auto', parallel: 3, subSize: 'normal', subPos: 'bottom', subBg: 'box', animations: false }
const KEY = 'tv.settings'

function valid(s: Partial<Settings>): Settings {
  const d = DEFAULTS
  return {
    audioLang: s.audioLang === 'per' || s.audioLang === 'eng' ? s.audioLang : d.audioLang,
    engine: s.engine === 'mse' || s.engine === 'avplay' ? s.engine : d.engine,
    parallel: s.parallel === 2 || s.parallel === 4 ? s.parallel : d.parallel,
    subSize: s.subSize === 'small' || s.subSize === 'large' || s.subSize === 'xl' ? s.subSize : d.subSize,
    subPos: s.subPos === 'raised' || s.subPos === 'top' ? s.subPos : d.subPos,
    subBg: s.subBg === 'outline' || s.subBg === 'none' ? s.subBg : d.subBg,
    animations: typeof s.animations === 'boolean' ? s.animations : d.animations,
  }
}

const store = new Store<Settings>(valid(getJSON<Partial<Settings>>(KEY, {})))

export const settings = {
  get: store.get,
  subscribe: store.subscribe,
  set(patch: Partial<Settings>) {
    const next = valid({ ...store.get(), ...patch })
    setJSON(KEY, next)
    store.set(next)
  },
}

/** Audio languages to prefer, best first. 'original' = no preference (the file's default track). */
export function audioLangs(): string[] {
  const l = settings.get().audioLang
  if (l === 'per') return ['per', 'fas', 'fa']
  if (l === 'eng') return ['eng', 'en']
  return []
}
