// UI strings. The app is English; Persian / Arabic chat names and captions render right-to-left on their own (dir="auto").
const en = {
  retry: 'Retry',
  back: 'Back',
  empty: 'Nothing here yet.',
  errCrash: 'This screen hit a problem.',
  kbSpace: 'Space',
  kbClear: 'Clear',
  kbHalfSpace: '½ space',
}
export type Key = keyof typeof en
export const t = (k: Key) => en[k]
export const useT = () => t
