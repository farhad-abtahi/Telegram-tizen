// Minimal Chrome DevTools Protocol driver (Node 22 global WebSocket, no dependencies).
// Works with ancient Chromium (56) where Playwright/Puppeteer do not.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export class Page {
  constructor(ws, port) {
    this.ws = ws
    this.port = port
    this.id = 0
    this.pending = new Map()
    this.listeners = new Map()
    this.errors = []
    this.logs = []
    ws.addEventListener('message', (m) => {
      const msg = JSON.parse(m.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        msg.error ? reject(new Error(`${msg.error.message}`)) : resolve(msg.result)
      } else if (msg.method) (this.listeners.get(msg.method) ?? []).forEach((f) => f(msg.params))
    })
  }

  static async connect(port, timeout = 20000) {
    const t0 = Date.now()
    let target
    while (Date.now() - t0 < timeout) {
      try {
        // New Chromium wants PUT for /json/new, Chromium 56 answers GET.
        let res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })
        if (!res.ok) res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`)
        if (!res.ok) res = await fetch(`http://127.0.0.1:${port}/json`)
        const j = await res.json()
        target = Array.isArray(j) ? j.find((x) => x.type === 'page') : j
        if (target?.webSocketDebuggerUrl) break
      } catch {
        /* browser not up yet */
      }
      await sleep(300)
    }
    if (!target?.webSocketDebuggerUrl) throw new Error(`no Chrome on port ${port}`)
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = () => rej(new Error('ws failed')))))
    const page = new Page(ws, port)
    page.targetId = target.id
    await page.send('Page.enable')
    await page.send('Runtime.enable')
    await page.send('Network.enable')
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false, fitWindow: false }).catch(() => {})
    const v = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).catch(() => ({}))
    page.major = Number(/Chrome\/(\d+)/.exec(v.Browser ?? '')?.[1] ?? 0)
    page.noAwait = page.major > 0 && page.major < 52
    if (page.noAwait) {
      // no Runtime.exceptionThrown yet: errors arrive on the old Console domain
      await page.send('Console.enable').catch(() => {})
      page.on('Console.messageAdded', ({ message: m }) => {
        page.logs.push(`${m.level}: ${m.text}`)
        if (m.level === 'error' && !/Failed to load resource/.test(m.text)) page.errors.push(`${m.source === 'javascript' ? 'pageerror' : 'console.error'}: ${m.text}`)
      })
    }
    page.on('Runtime.exceptionThrown', (p) => page.errors.push(`pageerror: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`))
    page.on('Runtime.consoleAPICalled', (p) => {
      const text = p.args.map((a) => a.value ?? a.description ?? '').join(' ')
      page.logs.push(`${p.type}: ${text}`)
      if (p.type === 'error' && !/Failed to load resource/.test(text)) page.errors.push(`console.error: ${text}`)
    })
    page.on('Network.responseReceived', (p) => {
      if (p.response.status >= 400 && !/webapis|favicon|mock-hls/.test(p.response.url)) page.errors.push(`http ${p.response.status}: ${p.response.url}`)
    })
    return page
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, [])
    this.listeners.get(event).push(fn)
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async goto(url) {
    const loaded = new Promise((r) => this.on('Page.loadEventFired', r))
    await this.send('Page.navigate', { url })
    await Promise.race([loaded, sleep(20000)])
  }
  async reload() {
    const loaded = new Promise((r) => this.on('Page.loadEventFired', r))
    await this.send('Page.reload', {})
    await Promise.race([loaded, sleep(20000)])
  }
  // evaluate(fn, arg) runs `fn(arg)` in the page and returns its (awaited, JSON-able) result.
  async evaluate(fn, arg) {
    const expression = `Promise.resolve(${typeof fn === "function" ? `(${fn.toString()})(${JSON.stringify(arg === undefined ? null : arg)})` : String(fn)})`
    if (this.noAwait) return this.evaluatePolling(expression)
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  // Chromium 47 (Tizen 3.0): DevTools cannot await a promise, so the result is parked on window and polled.
  async evaluatePolling(expression) {
    const k = '__cdp' + ++this.id
    const run = await this.send('Runtime.evaluate', { expression: `(function(){var o=window.${k}={};try{${expression}.then(function(v){o.v=v===undefined?'null':JSON.stringify(v);o.d=1},function(e){o.e=String(e&&e.stack||e);o.d=1})}catch(e){o.e=String(e&&e.stack||e);o.d=1}})()`, returnByValue: true })
    if (run.wasThrown) throw new Error(run.result?.description ?? 'evaluate failed')
    for (let i = 0; i < 3000; i++) {
      const r = await this.send('Runtime.evaluate', { expression: `window.${k}&&window.${k}.d?JSON.stringify(window.${k}):''`, returnByValue: true })
      if (r.result?.value) {
        const o = JSON.parse(r.result.value)
        if (o.e) throw new Error(o.e)
        return o.v === undefined ? null : JSON.parse(o.v)
      }
      await sleep(10)
    }
    throw new Error('evaluate: no answer')
  }
  count(selector, re) {
    return this.evaluate(([s, src]) => [...document.querySelectorAll(s)].filter((e) => !src || new RegExp(src).test(e.textContent)).length, [selector, re ? re.source : null])
  }
  text(selector) {
    return this.evaluate((s) => (document.querySelector(s) || {}).textContent || '', selector)
  }
  attr(selector, name) {
    return this.evaluate(([s, n]) => (document.querySelector(s) || { getAttribute: () => null }).getAttribute(n), [selector, name])
  }
  clickText(selector, re) {
    return this.evaluate(([s, src]) => { const e = [...document.querySelectorAll(s)].find((x) => new RegExp(src).test(x.textContent)); if (!e) throw new Error('no element ' + s + ' ' + src); e.click() }, [selector, re.source])
  }
  async screenshot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'))
  }
  setOffline(offline) {
    return this.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  }
  // Live JS-reachable DOM nodes (after a forced GC). Memory.getDOMCounters also counts nodes the browser
  // keeps for its own reasons (media pipelines etc.) and drifts, so tests use the live count.
  async counters() {
    await this.send('HeapProfiler.collectGarbage').catch(() => {})
    await sleep(150)
    let live = 0
    try {
      const proto = await this.send('Runtime.evaluate', { expression: 'Node.prototype' })
      const q = await this.send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId })
      const c = await this.send('Runtime.callFunctionOn', { objectId: q.objects.objectId, functionDeclaration: 'function(){ return this.length }', returnByValue: true })
      live = c.result.value
    } catch {
      /* very old/odd browser: fall back to the raw counter */
    }
    const c = await this.send('Memory.getDOMCounters').catch(() => ({}))
    const heap = await this.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0))
    return { nodes: live || c.nodes || 0, listeners: c.jsEventListeners ?? 0, heap }
  }
  userAgent() {
    return this.evaluate(() => navigator.userAgent)
  }
  async close() {
    try {
      this.ws.close()
    } catch {
      /* ignore */
    }
  }
}

// Starts a modern Chromium (headless) on a free-ish port, or attaches to CDP_PORT (e.g. Chromium 56 in the chroot).
export async function launchBrowser({ exe, port = 9444 } = {}) {
  if (process.env.CDP_PORT) {
    const page = await Page.connect(Number(process.env.CDP_PORT))
    return { page, close: async () => page.close(), external: true }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-'))
  const child = spawn(exe, ['--headless=new', '--no-sandbox', '--disable-gpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' })
  const page = await Page.connect(port)
  return { page, close: async () => { await page.close(); child.kill('SIGKILL') } }
}
