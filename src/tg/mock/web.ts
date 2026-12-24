// The mock must also run on Tizen 2.3 / 2.4 (no fetch, no URLSearchParams).
export function param(name: string): string | null {
  const m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search)
  return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : null
}

export function get(url: string, range?: string): Promise<{ ok: boolean; status: number; bytes: Uint8Array }> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('GET', url, true)
    x.responseType = 'arraybuffer'
    if (range) x.setRequestHeader('Range', range)
    x.onload = () => resolve({ ok: x.status >= 200 && x.status < 300, status: x.status, bytes: new Uint8Array((x.response as ArrayBuffer) || new ArrayBuffer(0)) })
    x.onerror = () => reject(new Error('network'))
    x.send()
  })
}
