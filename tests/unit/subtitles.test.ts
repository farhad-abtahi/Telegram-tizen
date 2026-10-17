import fs from 'node:fs'
import path from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { baseName, loadSubtitleBytes, nameScore } from '../../src/player/subtitles/load'
import { MEDIA, haveMedia } from './helpers'

describe('subtitle files from a chat', () => {
  it.skipIf(!haveMedia('subs.zip'))('a .zip with a Windows-1256 Persian .srt (and a readme) is read', () => {
    const r = loadSubtitleBytes('The Long Test 2024 Persian.zip', new Uint8Array(fs.readFileSync(path.join(MEDIA, 'subs.zip'))), 'The Long Test (2024) 480p.mkv')
    expect(r.file).toBe('The.Long.Test.2024.Fa.srt')
    expect(r.encoding).toBe('windows-1256')
    expect(r.cues[0]).toMatchObject({ start: 1, end: 4 })
    expect(r.cues[0].text).toContain('سلام')
  })

  it('UTF-8 SRT with BOM and sloppy numbering', () => {
    const srt = '﻿1\r\n00:00:01,500 --> 00:00:03,000\r\nHello\r\n\r\n00:00:04,000 --> 00:00:05,000\r\nNo number before me\r\n'
    const r = loadSubtitleBytes('x.srt', new TextEncoder().encode(srt))
    expect(r.cues.map((c) => c.text)).toEqual(['Hello', 'No number before me'])
  })

  it('ASS', () => {
    const ass = '[Script Info]\nTitle: x\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\i1}Hi{\\i0}\\Nthere, friend\n'
    const r = loadSubtitleBytes('x.ass', new TextEncoder().encode(ass))
    expect(r.cues).toEqual([{ track: -2, start: 1, end: 2.5, text: 'Hi\nthere, friend' }])
  })

  it('zip built by hand (deflate) with two subtitles: Persian preferred', () => {
    const entry = (name: string, data: Buffer) => ({ name: Buffer.from(name), raw: data, comp: deflateRawSync(data) })
    const files = [entry('Movie.en.srt', Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nEnglish\n')), entry('Movie.fa.srt', Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nفارسی\n'))]
    const parts: Buffer[] = []
    const central: Buffer[] = []
    let off = 0
    for (const f of files) {
      const h = Buffer.alloc(30)
      h.writeUInt32LE(0x04034b50, 0)
      h.writeUInt16LE(8, 8)
      h.writeUInt32LE(f.comp.length, 18)
      h.writeUInt32LE(f.raw.length, 22)
      h.writeUInt16LE(f.name.length, 26)
      parts.push(h, f.name, f.comp)
      const c = Buffer.alloc(46)
      c.writeUInt32LE(0x02014b50, 0)
      c.writeUInt16LE(8, 10)
      c.writeUInt32LE(f.comp.length, 20)
      c.writeUInt32LE(f.raw.length, 24)
      c.writeUInt16LE(f.name.length, 28)
      c.writeUInt32LE(off, 42)
      central.push(c, f.name)
      off += 30 + f.name.length + f.comp.length
    }
    const cd = Buffer.concat(central)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(files.length, 8)
    end.writeUInt16LE(files.length, 10)
    end.writeUInt32LE(cd.length, 12)
    end.writeUInt32LE(off, 16)
    const zip = new Uint8Array(Buffer.concat([...parts, cd, end]))
    const r = loadSubtitleBytes('subs.zip', zip, 'Movie.mkv')
    expect(r.file).toBe('Movie.fa.srt')
    expect(r.cues[0].text).toBe('فارسی')
  })

  it('names: matching a subtitle to the video', () => {
    expect(baseName('The.Long.Test.2024.1080p.Fa.srt')).toBe('the long test 2024 1080p')
    expect(nameScore('The Long Test (2024) 1080p.mkv', 'The.Long.Test.2024.1080p.Persian.srt')).toBe(1)
    expect(nameScore('Movie A 2020.mkv', 'Other Film 2019.srt')).toBeLessThan(0.5)
  })

  it('an empty / broken file is an error, not a crash', () => {
    expect(() => loadSubtitleBytes('x.srt', new Uint8Array([1, 2, 3]))).toThrow()
    expect(() => loadSubtitleBytes('x.zip', new Uint8Array([0x50, 0x4b, 3, 4]))).toThrow()
  })
})
