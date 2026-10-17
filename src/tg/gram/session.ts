// GramJS's StringSession keeps the auth key of the home data center only. Files often live on other DCs; without
// their keys every reconnect there starts with a new key exchange (seconds of big-number maths on a 2018 TV).
// TvSession also remembers those keys (in memory and localStorage). A key Telegram no longer accepts is dropped
// (forget()), so a bad stored key can never cause a loop.
import { StringSession } from 'telegram/sessions'
import { AuthKey } from 'telegram/crypto/AuthKey'
import { Buffer } from 'buffer'
import { getJSON, setJSON } from '../../lib/storage'

const KEY = 'tg.dckeys'

export class TvSession extends StringSession {
  private others = new Map<number, AuthKey>()

  /** Loads the saved keys of other data centers (AuthKey.setKey is async). */
  async loadOthers(): Promise<void> {
    const saved = getJSON<Record<string, string>>(KEY, {})
    for (const dc in saved) {
      try {
        const k = new AuthKey()
        await k.setKey(Buffer.from(saved[dc], 'hex'))
        this.others.set(Number(dc), k)
      } catch {
        /* ignore a broken entry */
      }
    }
  }

  getAuthKey(dcId?: number) {
    if (dcId && dcId !== this.dcId) return this.others.get(dcId)
    return super.getAuthKey(dcId)
  }

  setAuthKey(authKey?: AuthKey, dcId?: number) {
    if (dcId && dcId !== this.dcId) {
      // GramJS calls this with undefined when a download connection breaks; keep the key (it stays valid)
      // unless forget() said Telegram refused it.
      if (authKey && authKey.getKey()) {
        this.others.set(dcId, authKey)
        this.persist()
      }
      return
    }
    return super.setAuthKey(authKey, dcId)
  }

  forget(dcId: number) {
    if (this.others.delete(dcId)) this.persist()
  }

  clearOthers() {
    this.others.clear()
    this.persist()
  }

  private persist() {
    const out: Record<string, string> = {}
    this.others.forEach((k, dc) => {
      const b = k.getKey()
      if (b) out[dc] = Buffer.from(b).toString('hex')
    })
    setJSON(KEY, out)
  }
}
