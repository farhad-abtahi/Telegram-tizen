// GramJS reports these in initConnection (shown in Telegram → Settings → Devices).
import { tizenVersion } from '../../../legacy/platform'

export const type = () => 'Samsung Tizen TV'
export const release = () => (tizenVersion() || 4).toFixed(1)
export default { type, release }
