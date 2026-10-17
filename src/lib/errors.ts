import { describeTgError } from '../tg/errors'

// Viewer-facing text for any error. Technical detail stays in the debug log (Red key).
export function describeError(e: unknown): string {
  return describeTgError(e)
}
