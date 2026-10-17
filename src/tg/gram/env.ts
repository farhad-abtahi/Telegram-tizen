// GramJS is written for Node: it uses a global Buffer (and reads process.env). Import this BEFORE 'telegram'.
import { Buffer } from 'buffer'

const w = window as unknown as Record<string, unknown>
if (!w.Buffer) w.Buffer = Buffer
if (!w.process) w.process = { env: {}, browser: true, nextTick: (f: () => void) => setTimeout(f, 0) }
