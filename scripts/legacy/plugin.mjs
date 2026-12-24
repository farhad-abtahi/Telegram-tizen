// Makes the normal Vite build run on Tizen 2.3 / 2.4 (2015-16, a 2013-era WebKit) and 3.0 (2017, Chromium 47),
// besides the original target (4.0, Chromium 56). Runs on the finished bundle, so dependencies are covered too:
//   JavaScript : SWC -> ES5 (every .js file, also vendor/hls.min.js), checked with a strict ES5 parser, then minified
//   polyfills  : core-js modules the bundle uses -> polyfills-legacy.js, loaded ONLY by engines that need it
//   CSS        : var(--x) replaced by its value, -webkit- prefixes added
//   fonts      : a .woff next to every .woff2 (old WebKit has no WOFF2; files made by scripts/legacy/fonts.py)
import path from 'node:path'
import * as acorn from 'acorn'
import { minify, transform } from '@swc/core'
import autoprefixer from 'autoprefixer'
import postcss from 'postcss'
import customProperties from 'postcss-custom-properties'
import { rolldown } from 'rolldown'

/** Chromium 47 = Tizen 3.0. Safari 7 = closest named browser to the WebKit of Tizen 2.3 / 2.4. */
export const TARGETS = { chrome: '47', safari: '7' }
const BROWSERS = ['chrome 47', 'safari 7']
export const POLYFILLS = 'polyfills-legacy.js'

// Modules that make things worse or bigger without being needed:
//  - typed arrays: core-js replaces working native methods too, which made decryption 15x slower on Chromium 47
//    (measured: scripts/legacy/perf.sh). src/legacy/dom.ts adds only the missing methods instead;
//  - URL / structured clone / iterator helpers…: large, only feature-tested by the libraries, never required.
const SKIP = [
  /^es\.typed-array\./,
  /^es\.(array-buffer|data-view|uint8-array|iterator|async-iterator|suppressed-error|disposable-stack|async-disposable-stack|math|atomics|json|number\.constructor|regexp\.(dot-all|sticky|escape|constructor|flags|test))(\.|$)/,
  /^es\.(set|map)\..+/,
  /^web\.(url|url-search-params|structured-clone|dom-exception|self|btoa|atob|timers|immediate|queue-microtask)(\.|$)/,
  /^(esnext|proposal)\./,
]
// Used by hls.js / the app / the ES5 helpers through paths the scan can miss.
const ALWAYS = ['es.symbol', 'es.symbol.iterator', 'es.promise', 'es.promise.finally', 'es.map', 'es.set', 'es.weak-map', 'es.weak-set', 'es.object.assign', 'es.object.set-prototype-of', 'es.object.get-prototype-of', 'es.object.keys', 'es.object.values', 'es.object.entries', 'es.object.get-own-property-symbols', 'es.array.from', 'es.array.iterator', 'es.string.iterator', 'es.array.includes', 'es.array.find', 'es.array.find-index', 'es.array.fill', 'es.string.includes', 'es.string.starts-with', 'es.string.ends-with', 'es.string.repeat', 'es.number.is-finite', 'es.number.is-integer', 'es.number.is-safe-integer', 'es.number.is-nan', 'es.number.max-safe-integer', 'es.number.min-safe-integer', 'es.number.epsilon', 'es.function.name', 'es.regexp.flags' /* GramJS's TL parser */, 'es.math.imul', 'es.math.trunc', 'es.math.sign', 'es.math.clz32', 'es.math.log2', 'es.math.log10', 'es.math.fround', 'web.dom-collections.iterator', 'web.dom-collections.for-each', 'es.iterator.constructor']

/** Throws when the code is not plain ES5: a single arrow function would leave a blank screen on a 2015 TV. */
export function assertES5(code, name) {
  try {
    acorn.parse(code, { ecmaVersion: 5, sourceType: 'script' })
  } catch (e) {
    const near = e.pos ? code.slice(Math.max(0, e.pos - 60), e.pos + 60) : ''
    throw new Error(`${name} is not ES5 (${e.message}): …${near}…`)
  }
}

const SWC = { swcrc: false, configFile: false }
const parser = { syntax: 'ecmascript' }

async function shrink(code) {
  // No function inlining: it merges the hot crypto loops into functions too big for the old optimisers (10x slower)
  const r = await minify(code, { compress: { ecma: 5, inline: 0, reduce_funcs: false, reduce_vars: false }, mangle: { safari10: true }, format: { ecma: 5, asciiOnly: true, safari10: true, comments: false } })
  return r.code
}

// Syntax no transpiler can lower. GramJS's MarkdownV2 parser (unused here) has a regex lookbehind; old WebKit rejects
// the whole script for it. Same meaning without lookbehind:
const REWRITES = [
  [String.raw`message.replace(/(?<!\!)\[([^\]]+)\]\(([^)]+)\)/g, "<a href=\"$2\">$1</a>")`, String.raw`message.replace(/(^|[^!])\[([^\]]+)\]\(([^)]+)\)/g, "$1<a href=\"$3\">$2</a>")`],
]

export async function toES5(source, name) {
  let code = source
  for (const [from, to] of REWRITES) code = code.split(from).join(to)
  const es5 = await transform(code, { ...SWC, isModule: false, jsc: { parser }, env: { targets: TARGETS } })
  // same code again, only to learn which core-js modules it uses
  const scan = await transform(code, { ...SWC, isModule: true, jsc: { parser }, env: { targets: TARGETS, mode: 'usage', coreJs: '3.52' } })
  const used = new Set([...scan.code.matchAll(/["']core-js\/modules\/([^"']+?)(?:\.js)?["']/g)].map((m) => m[1]))
  const out = await shrink(es5.code)
  assertES5(out, name)
  return { code: out, used }
}

/** core-js (picked modules) + src/legacy/dom.ts as one ES5 script. */
async function polyfillBundle(modules, root) {
  const id = '\0legacy-polyfills'
  const list = [...modules].filter((m) => ALWAYS.includes(m) || !SKIP.some((re) => re.test(m))).sort((a, b) => (a === 'es.symbol' ? -1 : b === 'es.symbol' ? 1 : a < b ? -1 : 1))
  const src = [...list.map((m) => `import 'core-js/modules/${m}.js'`), `import ${JSON.stringify(path.join(root, 'src/legacy/dom.ts'))}`].join('\n')
  const b = await rolldown({
    input: id,
    cwd: root,
    plugins: [{ name: 'virtual', resolveId: (s) => (s === id ? id : null), load: (s) => (s === id ? src : null) }],
  })
  const { output } = await b.generate({ format: 'iife' })
  await b.close()
  const es5 = await transform(output[0].code, { ...SWC, isModule: false, jsc: { parser }, env: { targets: TARGETS } })
  const code = await shrink(es5.code)
  assertES5(code, POLYFILLS)
  return { code, count: list.length }
}

export async function legacyCss(css) {
  const flat = await postcss([customProperties({ preserve: false }), autoprefixer({ overrideBrowserslist: BROWSERS, remove: false, flexbox: true })]).process(css, { from: undefined })
  let out = flat.css
  // old WebKit takes the .woff; everything newer keeps the smaller .woff2 (first format it knows)
  out = out.replace(/url\((['"]?)([^'")]+)\.woff2\1\)\s*format\((['"]?)woff2\3\)/g, (m, q, p) => `${m},url(${q}${p}.woff${q}) format("woff")`)
  // the :root block only held the variables
  out = out.replace(/:root\s*\{[^}]*\}/g, (m) => (/:root\s*\{\s*(--[^}]*)?\}/.test(m) ? '' : m))
  if (/var\(--/.test(out)) throw new Error('CSS still uses var(--…) that could not be resolved: ' + /.{0,60}var\(--.{0,40}/.exec(out)[0])
  return out
}

// Decides on the TV itself. ES5, first thing in <head>. document.write keeps the order: polyfills, then the app.
const LOADER = `<script>(function(w){var ok=w.Promise&&w.Symbol&&w.Symbol.iterator&&w.Map&&w.WeakMap&&Object.assign&&Object.entries&&Array.from&&Array.prototype.includes&&w.Uint8Array&&Uint8Array.prototype.slice&&Uint8Array.from&&w.NodeList&&NodeList.prototype.forEach&&Element.prototype.closest;if(!ok)document.write('<script src="./${POLYFILLS}"><\\/script>')})(window)</script>`

export function legacyTv() {
  let root = process.cwd()
  return {
    name: 'legacy-tv',
    apply: 'build',
    enforce: 'post',
    configResolved(c) {
      root = c.root
    },
    transformIndexHtml: {
      order: 'post',
      handler: (html) => html.replace(/<head>/, `<head>\n    ${LOADER}`),
    },
    generateBundle: {
      order: 'post',
      async handler(_o, bundle) {
        const used = new Set(ALWAYS)
        for (const f of Object.values(bundle)) {
          const js = /\.js$/.test(f.fileName)
          if (js) {
            const { code, used: u } = await toES5(f.type === 'chunk' ? f.code : Buffer.from(f.source).toString('utf8'), f.fileName)
            if (f.type === 'chunk') f.code = code
            else f.source = code
            u.forEach((m) => used.add(m))
          } else if (/\.css$/.test(f.fileName)) f.source = await legacyCss(Buffer.from(f.source).toString('utf8'))
        }
        const here = path.basename(root) === 'smoke' ? path.join(root, '..', '..') : root
        const p = await polyfillBundle(used, here)
        this.emitFile({ type: 'asset', fileName: POLYFILLS, source: p.code })
        if (process.env.LEGACY_VERBOSE) console.log(`legacy: ${p.count} core-js modules, ${Math.round(p.code.length / 1024)} KB`, [...used].filter((m) => ALWAYS.includes(m) || !SKIP.some((re) => re.test(m))).join(' '))
      },
    },
  }
}
