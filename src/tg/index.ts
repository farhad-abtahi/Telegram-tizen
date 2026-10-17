// The app's Telegram client. The mock build (VITE_MOCK) replaces './gram/client' with the fake Telegram (vite.config.ts).
import { createClient } from './gram/client'
import type { TgClient } from './api'

export const tg: TgClient = createClient()
