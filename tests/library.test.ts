import { describe, expect, it } from 'vitest'
import {
  MAX_DROP_ENTRIES,
  MAX_LIBRARY_NAME_LENGTH,
  MAX_WEB_IMAGE_BYTES,
  buildThumbUrl,
  classifyKind,
  extensionFromName,
  formatFileSize,
  fuzzyMatchScore,
  imageExtForMime,
  itemMatchesSearch,
  looksLikeImageExt,
  mimeForExt,
  mimeIsImage,
  MAX_FOLDER_NAME_LENGTH,
  nextAvailableName,
  normalizeHttpUrl,
  parseDropEntries,
  sanitizeFileName,
  sanitizeFolderName,
  sanitizeItemName,
  sniffImageExt,
  sourceHostOf,
  webImageNameFromUrl
} from '@shared/library'

describe('file naming helpers', () => {
  it('extracts lowercase extensions and ignores dotfiles / non extensions', () => {
    expect(extensionFromName('Photo.JPG')).toBe('jpg')
    expect(extensionFromName('archive.tar.gz')).toBe('gz')
    expect(extensionFromName('C:\\dir\\file.WebP')).toBe('webp')
    expect(extensionFromName('.gitignore')).toBe('')
    expect(extensionFromName('noext')).toBe('')
    expect(extensionFromName('trailing.')).toBe('')
    expect(extensionFromName('name.tooooooolong')).toBe('')
  })

  it('sanitizes unsafe names for the library folder', () => {
    expect(sanitizeFileName('../../secret.png')).toBe('secret.png')
    expect(sanitizeFileName('a<b>c:d"e|f?g*h.png')).toBe('a_b_c_d_e_f_g_h.png')
    expect(sanitizeFileName('tab\there\nnewline.txt')).toBe('tabherenewline.txt')
    expect(sanitizeFileName('trailing dots... ')).toBe('trailing dots')
    expect(sanitizeFileName('   ')).toBe('file')
    expect(sanitizeFileName('..', 'fallback.bin')).toBe('fallback.bin')
    expect(sanitizeFileName('CON')).toBe('_CON')
    expect(sanitizeFileName('com1.txt')).toBe('_com1.txt')
    expect(sanitizeFileName('console.txt')).toBe('console.txt')
    expect(sanitizeFileName('灵感 示例.txt')).toBe('灵感 示例.txt')
  })

  it('bounds long names while keeping the extension', () => {
    const long = sanitizeFileName('a'.repeat(400) + '.png')
    expect(long.length).toBeLessThanOrEqual(MAX_LIBRARY_NAME_LENGTH + 4)
    expect(long.endsWith('.png')).toBe(true)
    const longExt = sanitizeFileName('b'.repeat(400) + '.tar.gz')
    expect(longExt.endsWith('.gz')).toBe(true)
    expect(longExt.length).toBeLessThanOrEqual(MAX_LIBRARY_NAME_LENGTH)
  })

  it('formats file sizes for display', () => {
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(1024)).toBe('1.0 KB')
    expect(formatFileSize(38765)).toBe('37.9 KB')
    expect(formatFileSize(1024 * 1024)).toBe('1.0 MB')
    expect(formatFileSize(5.5 * 1024 * 1024 * 1024)).toBe('5.5 GB')
    expect(formatFileSize(Number.NaN)).toBe('—')
  })

  it('sanitizes folder names and rejects empty results', () => {
    expect(sanitizeFolderName('  灵感 / 收集  ')).toBe('灵感 收集')
    expect(sanitizeFolderName('a<b>c:d"e|f?g*h')).toBe('a b c d e f g h')
    expect(sanitizeFolderName('trailing dots... ')).toBe('trailing dots')
    expect(sanitizeFolderName('CON')).toBe('_CON')
    expect(sanitizeFolderName('nul')).toBe('_nul')
    expect(sanitizeFolderName('..')).toBe('')
    expect(sanitizeFolderName('   ')).toBe('')
    expect(sanitizeFolderName(42)).toBe('')
    expect(sanitizeFolderName('文件夹'.repeat(40)).length).toBeLessThanOrEqual(MAX_FOLDER_NAME_LENGTH)

    expect(sanitizeItemName('  改名 后.png ')).toBe('改名 后.png')
    expect(sanitizeItemName('a/b\\c.png')).toBe('a_b_c.png')
    expect(sanitizeItemName('...')).toBe('')
    expect(sanitizeItemName(null)).toBe('')
  })

  it('auto-numbers names on collision, keeping extensions and existing counters', () => {
    const taken = new Set(['工作', 'photo.png', 'photo (2).png'])
    expect(nextAvailableName('灵感', new Set(['工作']))).toBe('灵感')
    expect(nextAvailableName('工作', taken, { maxLength: MAX_FOLDER_NAME_LENGTH })).toBe('工作 (2)')
    expect(nextAvailableName('工作 (2)', new Set(['工作', '工作 (2)']), { maxLength: MAX_FOLDER_NAME_LENGTH })).toBe(
      '工作 (3)'
    )
    expect(nextAvailableName('会议 (2024)', new Set(['会议 (2024)']))).toBe('会议 (2025)')
    expect(nextAvailableName('PHOTO.PNG', new Set(['photo.png']), { ext: 'png' })).toBe('PHOTO (2).png')
    expect(nextAvailableName('photo.png', taken, { ext: 'png' })).toBe('photo (3).png')
    expect(nextAvailableName('photo (2).png', taken, { ext: 'png' })).toBe('photo (3).png')
    expect(nextAvailableName('noext', new Set(['noext']))).toBe('noext (2)')
    const long = nextAvailableName('长'.repeat(200) + '.png', new Set([('长'.repeat(200) + '.png').toLowerCase()]), {
      ext: 'png'
    })
    expect(long.length).toBeLessThanOrEqual(MAX_LIBRARY_NAME_LENGTH)
    expect(long.endsWith(' (2).png')).toBe(true)
  })

  it('matches searches by substring or scattered subsequence across name and extension', () => {
    expect(fuzzyMatchScore('Landing Page.png', 'land')).toBeGreaterThan(900)
    expect(fuzzyMatchScore('Landing Page.png', 'land')).toBeGreaterThan(fuzzyMatchScore('MyLanding.png', 'land') ?? 0)
    expect(fuzzyMatchScore('Landing Page.png', 'lpg')).not.toBeNull()
    expect(fuzzyMatchScore('Landing Page.png', 'xyz')).toBeNull()
    expect(fuzzyMatchScore('anything', '  ')).toBe(0)

    const item = { name: '品牌视觉稿.pdf', ext: 'pdf' }
    expect(itemMatchesSearch(item, '')).toBe(true)
    expect(itemMatchesSearch(item, '品牌')).toBe(true)
    expect(itemMatchesSearch(item, 'pf')).toBe(true)
    expect(itemMatchesSearch(item, 'pdf 品牌')).toBe(true)
    expect(itemMatchesSearch(item, '品牌 png')).toBe(false)
    expect(itemMatchesSearch({ name: 'photo', ext: 'png' }, 'png')).toBe(true)
  })
})

describe('classification helpers', () => {
  it('maps extensions to kinds, MIME types and image checks', () => {
    expect(classifyKind('png')).toBe('image')
    expect(classifyKind('HEIC')).toBe('image')
    expect(classifyKind('pdf')).toBe('document')
    expect(classifyKind('fig')).toBe('design')
    expect(classifyKind('mp4')).toBe('video')
    expect(classifyKind('mp3')).toBe('audio')
    expect(classifyKind('zip')).toBe('archive')
    expect(classifyKind('xyz')).toBe('other')
    expect(mimeForExt('jpg')).toBe('image/jpeg')
    expect(mimeForExt('unknown')).toBe('application/octet-stream')
    expect(imageExtForMime('image/jpeg; charset=binary')).toBe('jpg')
    expect(imageExtForMime('image/webp')).toBe('webp')
    expect(imageExtForMime('text/html')).toBeNull()
    expect(mimeIsImage('image/png')).toBe(true)
    expect(mimeIsImage('IMAGE/SVG+XML')).toBe(true)
    expect(mimeIsImage('application/pdf')).toBe(false)
    expect(mimeIsImage(undefined)).toBe(false)
    expect(looksLikeImageExt('SVG')).toBe(true)
    expect(looksLikeImageExt('txt')).toBe(false)
  })
})

describe('URL helpers', () => {
  it('normalizes only http(s) URLs and strips the hash', () => {
    expect(normalizeHttpUrl('  https://Example.com/a/b.png#frag  ')).toBe('https://example.com/a/b.png')
    expect(normalizeHttpUrl('http://localhost:8080/x.jpg?w=100')).toBe('http://localhost:8080/x.jpg?w=100')
    expect(normalizeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeHttpUrl('file:///C:/secret.png')).toBeNull()
    expect(normalizeHttpUrl('ftp://example.com/a.png')).toBeNull()
    expect(normalizeHttpUrl('not a url')).toBeNull()
    expect(normalizeHttpUrl(123)).toBeNull()
    expect(normalizeHttpUrl('https://example.com/' + 'a'.repeat(5000))).toBeNull()
  })

  it('extracts the source host and a fallback name from URLs', () => {
    expect(sourceHostOf('https://cdn.dribbble.com/users/1/shot.png')).toBe('cdn.dribbble.com')
    expect(sourceHostOf(null)).toBeNull()
    expect(sourceHostOf('nonsense')).toBeNull()
    expect(webImageNameFromUrl('https://example.com/path/%E7%81%B5%E6%84%9F.webp?x=1')).toBe('灵感.webp')
    expect(webImageNameFromUrl('https://example.com/')).toBe('')
    expect(webImageNameFromUrl('nonsense')).toBe('')
  })

  it('builds versioned thumbnail URLs', () => {
    expect(buildThumbUrl('abc', 12)).toBe('mistdock://thumb/abc?v=12')
    expect(buildThumbUrl('a b', -3)).toBe('mistdock://thumb/a%20b?v=0')
  })
})

describe('sniffImageExt', () => {
  const bytes = (...values: number[]): Uint8Array => new Uint8Array(values)

  it('detects common raster signatures', () => {
    expect(sniffImageExt(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a))).toBe('png')
    expect(sniffImageExt(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpg')
    expect(sniffImageExt(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe('gif')
    const webp = new Uint8Array(16)
    webp.set([0x52, 0x49, 0x46, 0x46], 0)
    webp.set([0x57, 0x45, 0x42, 0x50], 8)
    expect(sniffImageExt(webp)).toBe('webp')
    expect(sniffImageExt(bytes(0x42, 0x4d, 0x00))).toBe('bmp')
    expect(sniffImageExt(bytes(0x00, 0x00, 0x01, 0x00))).toBe('ico')
  })

  it('detects svg text and iso-bmff brands', () => {
    const enc = new TextEncoder()
    expect(sniffImageExt(enc.encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('svg')
    expect(sniffImageExt(enc.encode('<?xml version="1.0"?><svg></svg>'))).toBe('svg')
    const iso = (brand: string): Uint8Array => {
      const out = new Uint8Array(16)
      out.set(enc.encode('ftyp'), 4)
      out.set(enc.encode(brand), 8)
      return out
    }
    expect(sniffImageExt(iso('avif'))).toBe('avif')
    expect(sniffImageExt(iso('heic'))).toBe('heic')
    expect(sniffImageExt(enc.encode('hello world'))).toBeNull()
    expect(sniffImageExt(new Uint8Array())).toBeNull()
  })
})

describe('parseDropEntries', () => {
  const png = (): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

  it('rejects non-arrays', () => {
    expect(parseDropEntries(null)).toEqual({ entries: [], rejected: ['拖入内容格式无效'] })
    expect(parseDropEntries({ kind: 'path' }).entries).toHaveLength(0)
  })

  it('accepts valid path, bytes and url entries', () => {
    const parsed = parseDropEntries([
      { kind: 'path', path: '  C:\\tmp\\a.png  ' },
      {
        kind: 'bytes',
        name: 'photo.png',
        mime: 'IMAGE/PNG',
        bytes: png(),
        sourceUrl: 'https://example.com/a.png#x'
      },
      { kind: 'bytes', name: 'raw', mime: '', bytes: png().buffer },
      { kind: 'url', urls: ['https://example.com/a.png#one', 'https://example.com/a.png', 'ftp://no', 42] }
    ])
    expect(parsed.rejected).toEqual([])
    expect(parsed.entries).toEqual([
      { kind: 'path', path: 'C:\\tmp\\a.png' },
      {
        kind: 'bytes',
        name: 'photo.png',
        mime: 'image/png',
        bytes: expect.any(Uint8Array),
        sourceUrl: 'https://example.com/a.png'
      },
      { kind: 'bytes', name: 'raw', mime: '', bytes: expect.any(Uint8Array) },
      { kind: 'url', urls: ['https://example.com/a.png'] }
    ])
  })

  it('drops malformed entries with reasons', () => {
    const parsed = parseDropEntries([
      { kind: 'path', path: '' },
      { kind: 'path', path: 'a\u0000b' },
      { kind: 'path', path: 42 },
      { kind: 'bytes', name: '', mime: 'image/png', bytes: png() },
      { kind: 'bytes', name: 'empty.png', mime: 'image/png', bytes: new Uint8Array() },
      { kind: 'bytes', name: 'bad.png', mime: 'image/png', bytes: 'not bytes' },
      { kind: 'url', urls: ['file:///C:/x.png', 'javascript:1'] },
      { kind: 'url', urls: 'https://example.com/a.png' },
      { kind: 'unknown' },
      null
    ])
    expect(parsed.entries).toHaveLength(0)
    expect(parsed.rejected.length).toBe(10)
  })

  it('caps the number of entries and the candidate URLs', () => {
    const many = Array.from({ length: MAX_DROP_ENTRIES + 5 }, (_v, i) => ({
      kind: 'path',
      path: `C:\\tmp\\${i}.png`
    }))
    const parsed = parseDropEntries(many)
    expect(parsed.entries).toHaveLength(MAX_DROP_ENTRIES)
    expect(parsed.rejected.some((reason) => reason.includes(String(MAX_DROP_ENTRIES)))).toBe(true)

    const urls = Array.from({ length: 20 }, (_v, i) => `https://example.com/${i}.png`)
    const urlEntry = parseDropEntries([{ kind: 'url', urls }]).entries[0]
    expect(urlEntry.kind).toBe('url')
    if (urlEntry.kind === 'url') {
      expect(urlEntry.urls).toHaveLength(8)
      expect(urlEntry.urls[0]).toBe('https://example.com/0.png')
    }
  })

  it('rejects byte payloads above the web image limit', () => {
    const oversized = new Uint8Array(MAX_WEB_IMAGE_BYTES + 1)
    const parsed = parseDropEntries([{ kind: 'bytes', name: 'huge.png', mime: 'image/png', bytes: oversized }])
    expect(parsed.entries).toHaveLength(0)
    expect(parsed.rejected[0]).toContain('huge.png')
  })
})
