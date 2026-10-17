import './polyfills'
import { init } from '@noriginmedia/norigin-spatial-navigation'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { loadConfig } from './lib/config'
import { log, logStore } from './lib/log'
import { settings } from './lib/settings'
import { blockNativeArrowScroll, registerTvKeys } from './lib/tv'
import { tg } from './tg'

document.documentElement.lang = 'en'
document.documentElement.dir = 'ltr'
document.documentElement.classList.toggle('anim', settings.get().animations)
init({ throttle: 80, throttleKeypresses: true })
registerTvKeys()
blockNativeArrowScroll()

window.addEventListener('error', (e) => log('error', false, e.message))
window.addEventListener('unhandledrejection', (e) => log('promise', false, (e as PromiseRejectionEvent).reason))

async function boot() {
  // desktop tests: a fake TV (filesystem + AVPlay) when the URL asks for it
  if (import.meta.env.VITE_MOCK && /[?&]tizen=1/.test(location.search)) await import('./tg/mock/tizen')
  if (import.meta.env.VITE_MOCK) Object.assign(window, { __tg: tg, __log: () => logStore.snapshot().map((l) => `${l.ok ? '✓' : '✗'} ${l.step} ${l.detail ?? ''}`) })
  const cfg = await loadConfig()
  if (cfg) tg.configure(cfg)
  log('boot', true, `${tg.kind} client, ${cfg ? 'api_id ' + cfg.apiId : 'no api_id'}`)
  createRoot(document.getElementById('root')!).render(<App hasCredentials={!!cfg} />)
}
void boot()
