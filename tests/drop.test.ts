import { describe, expect, it, vi } from 'vitest'
import {
  MAX_WEB_IMAGE_BYTES,
  type DropEntry
} from '@shared/library'
import {
  collectDropEntries,
  decodeHtmlEntities,
  decodeImageDataUrl,
  extractImageUrls,
  httpUrlsFromUriList,
  imgSrcsFromHtml,
  type DataTransferLike,
  type FileLike
} from '@shared/drop'

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9])

function fakeFile(overrides: Partial<FileLike> & { bytes?: Uint8Array; failRead?: boolean } = {}): FileLike {
  const data = overrides.bytes ?? PNG_BYTES
  return {
    name: overrides.name ?? 'photo.png',
    type: overrides.type ?? 'image/png',
    size: overrides.size ?? data.byteLength,
    arrayBuffer: async () => {
      if (overrides.failRead) throw new Error('read failed')
      return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    }
  }
}

function fakeTransfer(options: {
  files?: FileLike[]
  uriList?: string
  html?: string
  plain?: string
  throwOnGetData?: boolean
}): DataTransferLike {
  return {
    files: options.files ?? [],
    getData: (format: string) => {
      if (options.throwOnGetData) throw new Error('denied')
      if (format === 'text/uri-list') return options.uriList ?? ''
      if (format === 'text/html') return options.html ?? ''
      if (format === 'text/plain') return options.plain ?? ''
      return ''
    }
  }
}

describe('text payload parsing', () => {
  it('decodes html entities', () => {
    expect(decodeHtmlEntities('a&amp;b &lt;c&gt; &quot;d&quot; &#39;e&#39; &#x2F;f')).toBe(
      'a&b <c> "d" \'e\' /f'
    )
    expect(decodeHtmlEntities('&#x1F600; &#0;')).toBe('😀 ')
  })

  it('reads http(s) URLs from uri lists and skips comments / other schemes', () => {
    expect(
      httpUrlsFromUriList(
        '# comment\r\nhttps://example.com/a.png#x\r\n  http://example.com/b.jpg \nfile:///C:/c.png\nftp://x/y\n'
      )
    ).toEqual(['https://example.com/a.png', 'http://example.com/b.jpg'])
  })

  it('extracts img src attributes with either quote style', () => {
    const html =
      '<div><img class="x" src="https://example.com/a.png?x=1&amp;y=2"><img src=\'https://example.com/b.png\'><img data-src="no.png" src=c.png></div>'
    expect(imgSrcsFromHtml(html)).toEqual([
      'https://example.com/a.png?x=1&y=2',
      'https://example.com/b.png',
      'c.png'
    ])
  })

  it('extracts url() references from inline styles', () => {
    const html =
      '<div style="background-image:url(&quot;https://example.com/bg.jpg&quot;), url(https://example.com/other.png)"></div>'
    const extracted = extractImageUrls({ html })
    expect(extracted.http).toEqual(['https://example.com/bg.jpg', 'https://example.com/other.png'])
  })

  it('orders and deduplicates image URL candidates', () => {
    const extracted = extractImageUrls({
      uriList: 'https://example.com/page\nhttps://example.com/a.png',
      html: '<img src="https://example.com/a.png"><img src="http://example.com/b.png"><img src="data:image/png;base64,AAAA">',
      plain: 'https://example.com/plain.png'
    })
    expect(extracted.http).toEqual([
      'https://example.com/page',
      'https://example.com/a.png',
      'http://example.com/b.png',
      'https://example.com/plain.png'
    ])
    expect(extracted.data).toEqual(['data:image/png;base64,AAAA'])
  })

  it('treats plain text as a URL only when it is a single token', () => {
    expect(extractImageUrls({ plain: 'https://example.com/a.png' }).http).toEqual([
      'https://example.com/a.png'
    ])
    expect(extractImageUrls({ plain: 'look at https://example.com/a.png' }).http).toEqual([])
    expect(extractImageUrls({ html: '<img src="javascript:alert(1)">' }).http).toEqual([])
    expect(extractImageUrls({}).http).toEqual([])
  })

  it('decodes base64 and percent-encoded image data URLs', () => {
    const base64 = decodeImageDataUrl('data:image/png;base64,iVBORw0KGgo=')
    expect(base64?.mime).toBe('image/png')
    expect(base64?.ext).toBe('png')
    expect(Array.from(base64?.bytes ?? [])).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(base64?.name).toBe('网页图片.png')

    const svg = decodeImageDataUrl('data:image/svg+xml,%3Csvg%20xmlns%3D%22x%22%3E%3C%2Fsvg%3E')
    expect(svg?.ext).toBe('svg')
    expect(new TextDecoder().decode(svg?.bytes)).toBe('<svg xmlns="x"></svg>')

    expect(decodeImageDataUrl('data:text/plain;base64,AAAA')).toBeNull()
    expect(decodeImageDataUrl('data:image/png;base64,')).toBeNull()
    expect(decodeImageDataUrl('not a data url')).toBeNull()
  })
})

describe('collectDropEntries', () => {
  it('turns disk-backed files into path entries', async () => {
    const files = [
      fakeFile({ name: 'a.png', bytes: PNG_BYTES }),
      fakeFile({ name: 'b.txt', type: 'text/plain', bytes: new TextEncoder().encode('hi') })
    ]
    const paths: Record<string, string> = {
      'a.png': 'D:\\pics\\a.png',
      'b.txt': 'D:\\docs\\b.txt'
    }
    const result = await collectDropEntries(
      fakeTransfer({ files }),
      (file) => paths[file.name] ?? ''
    )
    expect(result.skipped).toEqual([])
    expect(result.entries).toEqual([
      { kind: 'path', path: 'D:\\pics\\a.png' },
      { kind: 'path', path: 'D:\\docs\\b.txt' }
    ])
  })

  it('turns browser image files without a disk path into byte entries', async () => {
    const result = await collectDropEntries(
      fakeTransfer({
        files: [fakeFile({ name: 'shot.webp', type: 'image/webp', bytes: new Uint8Array([1, 2, 3]) })],
        uriList: 'https://cdn.example.com/shot.webp',
        html: '<img src="https://cdn.example.com/shot.webp">'
      }),
      () => ''
    )
    expect(result.skipped).toEqual([])
    expect(result.entries).toHaveLength(1)
    const entry = result.entries[0] as Extract<DropEntry, { kind: 'bytes' }>
    expect(entry.kind).toBe('bytes')
    expect(entry.name).toBe('shot.webp')
    expect(entry.mime).toBe('image/webp')
    expect(Array.from(entry.bytes)).toEqual([1, 2, 3])
    expect(entry.sourceUrl).toBe('https://cdn.example.com/shot.webp')
  })

  it('skips virtual files that are not images or cannot be read', async () => {
    const result = await collectDropEntries(
      fakeTransfer({
        files: [
          fakeFile({ name: 'archive.zip', type: 'application/zip', bytes: new Uint8Array([1]) }),
          fakeFile({ name: 'empty.png', type: 'image/png', bytes: new Uint8Array(0), size: 0 }),
          fakeFile({ name: 'broken.png', type: 'image/png', failRead: true }),
          fakeFile({ name: 'huge.png', type: 'image/png', size: MAX_WEB_IMAGE_BYTES + 1 }),
          fakeFile({ name: 'weird.bin', type: 'application/octet-stream', bytes: new Uint8Array([1, 2]) })
        ]
      }),
      () => ''
    )
    expect(result.entries).toEqual([])
    expect(result.skipped).toEqual([
      'archive.zip',
      'empty.png（内容为空）',
      'broken.png（读取失败）',
      'huge.png（超过大小上限）',
      'weird.bin'
    ])
  })

  it('keeps only image-like virtual files when mixed with disk files', async () => {
    const result = await collectDropEntries(
      fakeTransfer({
        files: [
          fakeFile({ name: 'local.txt', type: 'text/plain', bytes: new Uint8Array([1]) }),
          fakeFile({ name: 'photo.png', type: 'image/png', bytes: PNG_BYTES }),
          fakeFile({ name: 'notes.zip', type: 'application/zip', bytes: new Uint8Array([1]) })
        ]
      }),
      (file) => (file.name === 'local.txt' ? 'C:\\tmp\\local.txt' : '')
    )
    expect(result.entries.map((entry) => entry.kind)).toEqual(['path', 'bytes'])
    expect(result.skipped).toEqual(['notes.zip'])
  })

  it('collects a single URL drop with fallbacks from uri-list and html', async () => {
    const result = await collectDropEntries(
      fakeTransfer({
        uriList: 'https://example.com/photo',
        html: '<img src="https://cdn.example.com/photo.jpg">'
      }),
      () => ''
    )
    expect(result.entries).toEqual([
      { kind: 'url', urls: ['https://example.com/photo', 'https://cdn.example.com/photo.jpg'] }
    ])
  })

  it('creates one entry per URL for multi-url uri lists', async () => {
    const result = await collectDropEntries(
      fakeTransfer({
        uriList: 'https://example.com/1.png\r\nhttps://example.com/2.png'
      }),
      () => ''
    )
    expect(result.entries).toEqual([
      { kind: 'url', urls: ['https://example.com/1.png', 'https://example.com/2.png'] },
      { kind: 'url', urls: ['https://example.com/2.png', 'https://example.com/1.png'] }
    ])
  })

  it('turns data: image URLs into byte entries', async () => {
    const result = await collectDropEntries(
      fakeTransfer({
        html: '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">'
      }),
      () => ''
    )
    expect(result.entries).toHaveLength(1)
    const entry = result.entries[0] as Extract<DropEntry, { kind: 'bytes' }>
    expect(entry.kind).toBe('bytes')
    expect(entry.name).toBe('网页图片.gif')
    expect(Array.from(entry.bytes.slice(0, 4))).toEqual([0x47, 0x49, 0x46, 0x38])
  })

  it('reports non-collectable text drops and tolerates throwing getData', async () => {
    const dropped = await collectDropEntries(
      fakeTransfer({ plain: 'just some text', uriList: 'not a url' }),
      () => ''
    )
    expect(dropped.entries).toEqual([])
    expect(dropped.skipped).toEqual(['拖入的内容不是图片或文件'])

    const throwing = await collectDropEntries(fakeTransfer({ throwOnGetData: true }), () => '')
    expect(throwing.entries).toEqual([])
    expect(throwing.skipped).toEqual([])
  })

  it('survives a throwing getPathForFile implementation', async () => {
    const getPath = vi.fn(() => {
      throw new Error('webUtils failed')
    })
    const result = await collectDropEntries(
      fakeTransfer({ files: [fakeFile({ name: 'photo.png', type: 'image/png', bytes: PNG_BYTES })] }),
      getPath
    )
    expect(getPath).toHaveBeenCalledTimes(1)
    expect(result.entries[0]?.kind).toBe('bytes')
  })
})
