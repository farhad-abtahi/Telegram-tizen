// Static compatibility check for Chromium 56 (Tizen 4.0, 2018 TVs): flags JS APIs and CSS features newer than
// Chrome 56 in src/. TypeScript cannot do this (dependency typings pull in newer libs), the real proof is
// `npm run test:chrome56`; this catches the usual mistakes early.   Exempt a line with the comment: chrome56-ok
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.join(import.meta.dirname, '..', 'src')
const SKIP = new Set(['polyfills.ts', 'mock.ts', 'mockAvplay.ts'])
const JS = [
  [/\.flat\(|\.flatMap\(/, 'Array.flat/flatMap (Chrome 69)'],
  [/\.trimStart\(|\.trimEnd\(/, 'trimStart/trimEnd (Chrome 66)'],
  [/Object\.fromEntries/, 'Object.fromEntries (Chrome 73)'],
  [/\.replaceAll\(/, 'replaceAll (Chrome 85)'],
  [/\.at\(\s*-?\d/, 'Array/String.at (Chrome 92)'],
  [/Object\.hasOwn\(/, 'Object.hasOwn (Chrome 93)'],
  [/structuredClone\(/, 'structuredClone (Chrome 98)'],
  [/\.matchAll\(/, 'matchAll (Chrome 73)'],
  [/Promise\.(allSettled|any|withResolvers)\(/, 'newer Promise statics'],
  [/queueMicrotask\(/, 'queueMicrotask (Chrome 71)'],
  [/ResizeObserver|IntersectionObserver/, 'Resize/IntersectionObserver (Chrome 64 / 51)'],
  [/scrollIntoView\(\s*\{|\.scrollTo\(\s*\{|\.scrollBy\(\s*\{/, 'scroll options object (Chrome 61): use lib/scroll.ts'],
  [/\(\?<[=!]/, 'regex lookbehind (Chrome 62)'],
  [/\\p\{/, 'regex unicode property escapes (Chrome 64)'],
  [/\?\?=|\|\|=|&&=/, 'logical assignment (Chrome 85; transpiled by the build, but avoid)'],
  [/globalThis/, 'globalThis (Chrome 71)'],
  [/\bnew EventTarget\b|\.toSorted\(|\.findLast\(/, 'newer built-ins'],
  [/\.padStart\(|\.padEnd\(/, 'padStart/padEnd (Chrome 57): polyfilled, but prefer lib/time helpers'],
]
const CSS = [
  [/display:\s*(inline-)?grid\b|(^|[;{\s])grid-(template|column|row|area|gap)[a-z-]*\s*:/, 'CSS Grid (Chrome 57)'],
  [/(^|[;{\s])(column-|row-)?gap\s*:/, 'flex gap (Chrome 84): use margins'],
  [/(^|[;{\s])inset\s*:/, 'inset (Chrome 87): use top/right/bottom/left'],
  [/(margin|padding|border)-inline|inset-inline|inset-block|margin-block|padding-block/, 'logical properties (Chrome 69/87): use html[dir] rules'],
  [/aspect-ratio/, 'aspect-ratio (Chrome 88)'],
  [/:has\(|:is\(|:where\(|:focus-visible|:focus-within/, 'newer selectors'],
  [/\b(min|max|clamp)\(/, 'CSS min()/max()/clamp() (Chrome 79)'],
  [/backdrop-filter|scroll-snap|@container|display:\s*contents|position:\s*sticky/, 'newer CSS (backdrop-filter 76, snap 69, contents 65, sticky 56 with prefix)'],
  [/scroll-padding|overscroll-behavior/, 'scroll-padding (69) / overscroll-behavior (63): harmless but ignored'],
]

let bad = 0
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
for (const f of walk(ROOT)) {
  const base = path.basename(f)
  if (SKIP.has(base)) continue
  const rules = f.endsWith('.css') ? CSS : /\.(ts|tsx)$/.test(f) ? JS : null
  if (!rules) continue
  fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    if (/chrome56-ok/.test(line) || /^\s*(\/\/|\/\*|\*)/.test(line)) return
    for (const [re, why] of rules) if (re.test(line)) {
      // the harmless "ignored" CSS notes only warn
      const warn = /ignored/.test(why)
      console.log(`${warn ? 'warn' : 'FAIL'}  ${path.relative(path.join(ROOT, '..'), f)}:${i + 1}  ${why}\n      ${line.trim().slice(0, 110)}`)
      if (!warn) bad++
    }
  })
}
console.log(bad ? `\n${bad} Chromium-56 incompatibility(ies) found` : 'Chromium 56 static check: OK')
process.exit(bad ? 1 : 0)
