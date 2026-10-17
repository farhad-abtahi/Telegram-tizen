// config.json next to index.html in the .wgt (git-ignored, written by `npm run build:wgt` from the project folder):
//   { "apiId": 1234567, "apiHash": "0123456789abcdef0123456789abcdef" }
// fetch() refuses file:// on the TV, so it is read with XMLHttpRequest. Credentials typed on the TV (Settings) are
// stored in localStorage and win over the file.
import { getJSON, setJSON } from './storage'

export type Config = { apiId: number; apiHash: string }

function xhrJson(url: string): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const x = new XMLHttpRequest()
      x.open('GET', url, true)
      x.timeout = 4000
      x.onload = () => {
        try {
          resolve(JSON.parse(x.responseText))
        } catch {
          resolve(null)
        }
      }
      x.onerror = () => resolve(null)
      x.ontimeout = () => resolve(null)
      x.send()
    } catch {
      resolve(null)
    }
  })
}

export function validConfig(c: unknown): Config | null {
  const o = c as { apiId?: unknown; apiHash?: unknown; api_id?: unknown; api_hash?: unknown } | null
  if (!o) return null
  const id = Number(o.apiId ?? o.api_id)
  const hash = String(o.apiHash ?? o.api_hash ?? '').trim().toLowerCase()
  if (!(id > 0) || !/^[0-9a-f]{32}$/.test(hash)) return null
  return { apiId: id, apiHash: hash }
}

export async function loadConfig(): Promise<Config | null> {
  const saved = validConfig(getJSON('tv.credentials', null))
  if (saved) return saved
  const file = validConfig(await xhrJson('config.json'))
  if (file) return file
  const env = import.meta.env as Record<string, string | undefined>
  return validConfig({ apiId: env.VITE_TG_API_ID, apiHash: env.VITE_TG_API_HASH })
}

export function saveCredentials(c: Config) {
  setJSON('tv.credentials', c)
}
