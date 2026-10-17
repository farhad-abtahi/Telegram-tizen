import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { strippedToJpeg } from '../../src/lib/stripped'

// A stripped thumbnail made the way Telegram makes them (JPEG with Telegram's fixed tables, header removed) must
// decode again after strippedToJpeg re-attaches the header. Python + Pillow build the sample (skipped without them).
function sample(): string | null {
  try {
    const py = `
import io,base64,re
from PIL import Image
h=bytes.fromhex(re.search(r"'([0-9a-f]{100,})'", open('src/lib/stripped.ts').read()).group(1))
zz=[0,1,8,16,9,2,3,10,17,24,32,25,18,11,4,5,12,19,26,33,40,48,41,34,27,20,13,6,7,14,21,28,35,42,49,56,57,50,43,36,29,22,15,23,30,37,44,51,58,59,52,45,38,31,39,46,53,60,61,54,47,55,62,63]
def nat(q):
  o=[0]*64
  for i,z in enumerate(zz): o[z]=q[i]
  return o
img=Image.new('RGB',(40,30),(200,40,90))
b=io.BytesIO(); img.save(b,'JPEG',qtables=[nat(list(h[25:89])),nat(list(h[94:158]))],subsampling=2,optimize=False)
j=b.getvalue(); s=j.index(b'\\xff\\xda'); L=(j[s+2]<<8)|j[s+3]
print(base64.b64encode(bytes([1,30,40])+j[s+2+L:-2]).decode())`
    return execFileSync('python3', ['-c', py], { encoding: 'utf8', cwd: path.join(import.meta.dirname, '..', '..') }).trim()
  } catch {
    return null
  }
}

const b64 = sample()
describe.skipIf(!b64)('stripped thumbnails', () => {
  it('decode to a real 40x30 JPEG', () => {
    const url = strippedToJpeg(b64!)
    expect(url.startsWith('data:image/jpeg;base64,')).toBe(true)
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'st-')), 'a.jpg')
    fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'))
    const out = execFileSync('python3', ['-c', `from PIL import Image; im=Image.open('${file}'); im.load(); print(im.size, im.getpixel((20,15)))`], { encoding: 'utf8' })
    expect(out).toMatch(/^\(40, 30\)/)
  })
  it('rejects other data', () => {
    expect(strippedToJpeg('AAAA')).toBe('')
  })
})
