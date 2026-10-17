// Chrome 56 (Tizen 4) ignores the options object of scrollIntoView (it always aligns to the top),
// so reveal() does the same job by hand. Works for horizontal and vertical scrollers.
type Mode = 'nearest' | 'center'

function scroller(el: HTMLElement, axis: 'x' | 'y'): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const cs = getComputedStyle(p)
    const o = axis === 'y' ? cs.overflowY : cs.overflowX
    if ((o === 'auto' || o === 'scroll') && (axis === 'y' ? p.scrollHeight > p.clientHeight : p.scrollWidth > p.clientWidth)) return p
  }
  return null
}

export function reveal(el: HTMLElement | null | undefined, opts: { block?: Mode; inline?: Mode } = {}): void {
  if (!el) return
  const r = el.getBoundingClientRect()
  if (opts.block) {
    const sc = scroller(el, 'y')
    if (sc) {
      const c = sc.getBoundingClientRect()
      if (opts.block === 'center') sc.scrollTop += r.top + r.height / 2 - (c.top + c.height / 2)
      else if (r.top < c.top) sc.scrollTop += r.top - c.top
      else if (r.bottom > c.bottom) sc.scrollTop += r.bottom - c.bottom
    }
  }
  if (opts.inline) {
    const sc = scroller(el, 'x')
    if (sc) {
      const c = sc.getBoundingClientRect()
      if (opts.inline === 'center') sc.scrollLeft += r.left + r.width / 2 - (c.left + c.width / 2)
      else if (r.left < c.left) sc.scrollLeft += r.left - c.left
      else if (r.right > c.right) sc.scrollLeft += r.right - c.right
    }
  }
}
