// One error type for everything the Telegram layer can throw, so callers decide by `kind`, never by message text.
export type TgErrorKind =
  | 'timeout' // no answer in time (dead connection that has not noticed yet)
  | 'network' // socket closed / unreachable
  | 'flood' // FLOOD_WAIT_x: wait `wait` seconds
  | 'ref' // FILE_REFERENCE_EXPIRED / _INVALID: fetch the message again for a fresh reference
  | 'migrate' // FILE_MIGRATE_x etc.: `dc` holds the right data center
  | 'auth' // session revoked / not logged in
  | 'password' // SESSION_PASSWORD_NEEDED (2FA)
  | 'badInput' // PHONE_CODE_INVALID, PASSWORD_HASH_INVALID, PHONE_NUMBER_INVALID …
  | 'gone' // message / file deleted, MESSAGE_ID_INVALID, CHANNEL_PRIVATE
  | 'cancelled'
  | 'other'

export class TgError extends Error {
  constructor(
    readonly kind: TgErrorKind,
    message: string,
    readonly wait = 0,
    readonly dc = 0,
  ) {
    super(message)
    // ES5-compatible subclassing of Error (the build targets Chrome 56, but TS helpers may be shared with tests)
    Object.setPrototypeOf(this, TgError.prototype)
    this.name = 'TgError'
  }
}

export const isTgError = (e: unknown, kind?: TgErrorKind): e is TgError => e instanceof TgError && (!kind || e.kind === kind)

/** Maps an RPC error message (GramJS errorMessage, e.g. "FLOOD_WAIT_17") or any thrown value to a TgError. */
export function toTgError(e: unknown): TgError {
  if (e instanceof TgError) return e
  const err = e as { errorMessage?: string; message?: string; seconds?: number; newDc?: number; code?: number }
  const msg = String(err?.errorMessage ?? err?.message ?? e ?? 'error')
  const num = (re: RegExp) => {
    const m = re.exec(msg)
    return m ? Number(m[1]) : 0
  }
  if (/FLOOD_WAIT_(\d+)|FLOOD_PREMIUM_WAIT_(\d+)|SLOWMODE_WAIT_(\d+)/.test(msg) || typeof err?.seconds === 'number')
    return new TgError('flood', msg, err?.seconds ?? (num(/WAIT_(\d+)/) || 5))
  if (/FILE_REFERENCE_(EXPIRED|INVALID|EMPTY)|FILE_REFERENCE_\d+_EXPIRED/.test(msg)) return new TgError('ref', msg)
  if (/(FILE|PHONE|NETWORK|USER|STATS)_MIGRATE_(\d+)/.test(msg) || typeof err?.newDc === 'number') return new TgError('migrate', msg, 0, err?.newDc ?? num(/MIGRATE_(\d+)/))
  if (/SESSION_PASSWORD_NEEDED/.test(msg)) return new TgError('password', msg)
  if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED|AUTH_KEY_DUPLICATED/.test(msg)) return new TgError('auth', msg)
  if (/PHONE_CODE_(INVALID|EMPTY|EXPIRED)|PASSWORD_HASH_INVALID|PHONE_NUMBER_(INVALID|BANNED|UNOCCUPIED)|API_ID_INVALID|API_ID_PUBLISHED_FLOOD|AUTH_TOKEN_(INVALID|EXPIRED)/.test(msg))
    return new TgError('badInput', msg)
  if (/MESSAGE_ID_INVALID|CHANNEL_PRIVATE|CHANNEL_INVALID|PEER_ID_INVALID|MEDIA_EMPTY|LOCATION_INVALID|FILE_ID_INVALID|CHAT_FORWARDS_RESTRICTED/.test(msg))
    return new TgError('gone', msg)
  if (/timeout|timed out/i.test(msg)) return new TgError('timeout', msg)
  if (/WebSocket|closed|Not connected|disconnect|network|connection/i.test(msg)) return new TgError('network', msg)
  return new TgError('other', msg)
}

/** Viewer-facing text for an error (technical detail stays in the log, Red key). */
export function describeTgError(e: unknown): string {
  const t = toTgError(e)
  switch (t.kind) {
    case 'timeout':
    case 'network':
      return 'Cannot reach Telegram. Check the TV\'s internet connection.'
    case 'flood':
      return `Telegram asks to wait ${t.wait} s before the next request.`
    case 'auth':
      return 'Your Telegram session has ended. Please log in again.'
    case 'gone':
      return 'This message or file is no longer available.'
    case 'badInput':
      if (/PHONE_CODE/.test(t.message)) return 'That code is not correct (or it expired).'
      if (/PASSWORD_HASH/.test(t.message)) return 'Wrong password.'
      if (/PHONE_NUMBER/.test(t.message)) return 'That phone number is not valid for Telegram.'
      if (/API_ID/.test(t.message)) return 'The api_id / api_hash in config.json are not valid.'
      return 'Telegram did not accept that.'
    default:
      return 'Something went wrong: ' + t.message.slice(0, 80)
  }
}
