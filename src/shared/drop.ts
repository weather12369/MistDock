/**
 * Turns an external drop's DataTransfer into validated library entries.
 * Structural types (instead of DOM `DataTransfer`) keep this testable in Node.
 */
import {
  MAX_URL_CANDIDATES,
  MAX_WEB_IMAGE_BYTES,
  extensionFromName,
  imageExtForMime,
  isImageDataUrl,
  looksLikeImageExt,
  mimeIsImage,
  normalizeHttpUrl,
  type DropEntry
} from './library'

export interface DropTextPayload {
  uriList?: string
  html?: string
  plain?: string
}

export interface ExtractedImageUrls {
  /** http(s) image candidates in priority order (deduplicated). */
  http: string[]
  /** inline data:image/... URLs in priority order. */
  data: string[]
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => safeFromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => safeFromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
}

function safeFromCodePoint(code: number): string {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return ''
  try {
    return String.fromCodePoint(code)
  } catch {
    return ''
  }
}

export function httpUrlsFromUriList(uriList: string): string[] {
  const urls: string[] = []
  for (const line of uriList.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const normalized = normalizeHttpUrl(trimmed)
    if (normalized) urls.push(normalized)
  }
  return urls
}

export function imgSrcsFromHtml(html: string): string[] {
  const found: string[] = []
  const tag = /<img\b[^>]*>/gi
  for (const match of html.matchAll(tag)) {
    // Require whitespace before `src` so `data-src` / `srcset` are not picked up.
    const srcMatch = /(?:\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(match[0])
    if (!srcMatch) continue
    const raw = srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? ''
    const decoded = decodeHtmlEntities(raw).trim()
    if (decoded) found.push(decoded)
  }
  return found
}

/** url(...) references inside inline styles, e.g. a dragged <div style="background-image:url(...)">. */
export function cssUrlsFromHtml(html: string): string[] {
  const found: string[] = []
  const pattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi
  for (const match of html.matchAll(pattern)) {
    const raw = decodeHtmlEntities(match[2] ?? '')
      .trim()
      .replace(/^['"]+|['"]+$/g, '')
      .trim()
    if (raw) found.push(raw)
  }
  return found
}

/**
 * Collects image URLs that can be fetched for a drop that carries no file
 * bytes: text/uri-list first, then <img src> / CSS url() from text/html, then
 * plain text.
 */
export function extractImageUrls(payload: DropTextPayload): ExtractedImageUrls {
  const http: string[] = []
  const data: string[] = []
  const add = (raw: string): void => {
    const value = raw.trim()
    if (!value) return
    const normalized = normalizeHttpUrl(value)
    if (normalized) {
      if (!http.includes(normalized)) http.push(normalized)
      return
    }
    if (isImageDataUrl(value) && !data.includes(value)) data.push(value)
  }

  if (payload.uriList) {
    for (const line of httpUrlsFromUriList(payload.uriList)) add(line)
  }
  if (payload.html) {
    for (const src of imgSrcsFromHtml(payload.html)) add(src)
    for (const src of cssUrlsFromHtml(payload.html)) add(src)
  }
  if (payload.plain) {
    const plain = payload.plain.trim()
    // Only treat plain text as a URL when the whole payload is one.
    if (!/\s/.test(plain)) add(plain)
  }
  return { http: http.slice(0, MAX_URL_CANDIDATES), data: data.slice(0, 2) }
}

/** Decodes a base64 or percent-encoded data:image/... URL. Returns null when invalid or too large. */
export function decodeImageDataUrl(
  dataUrl: string
): { mime: string; ext: string; bytes: Uint8Array; name: string } | null {
  const match = /^data:(image\/[a-z0-9.+-]+)((?:;[a-z0-9=._+-]+)*),(.*)$/is.exec(dataUrl.trim())
  if (!match) return null
  const mime = match[1].toLowerCase()
  const params = match[2].toLowerCase()
  const body = match[3]
  const ext = imageExtForMime(mime) ?? 'png'
  try {
    let bytes: Uint8Array
    if (params.split(';').includes('base64')) {
      const binary = atob(body.replace(/\s+/g, ''))
      if (binary.length > MAX_WEB_IMAGE_BYTES) return null
      bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    } else {
      const text = decodeURIComponent(body)
      const encoded = new TextEncoder().encode(text)
      if (encoded.byteLength > MAX_WEB_IMAGE_BYTES) return null
      bytes = encoded
    }
    if (bytes.byteLength === 0) return null
    return { mime, ext, bytes, name: `网页图片.${ext}` }
  } catch {
    return null
  }
}

export interface FileLike {
  name: string
  type: string
  size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface DataTransferLike {
  files: ArrayLike<FileLike> | null
  getData(format: string): string
}

export interface HarvestResult {
  entries: DropEntry[]
  /** Human-readable labels of things that were dragged but cannot be collected. */
  skipped: string[]
}

function safeGet(dt: DataTransferLike, format: string): string {
  try {
    return dt.getData(format) ?? ''
  } catch {
    return ''
  }
}

/**
 * Builds library entries from a drop:
 *  - files with a real disk path -> path entries (Explorer / Finder)
 *  - files without a path but with image bytes -> byte entries (browser images)
 *  - no files at all -> image URLs from uri-list / html / plain text, or data: URLs
 */
export async function collectDropEntries(
  dt: DataTransferLike,
  getPathForFile: (file: FileLike) => string
): Promise<HarvestResult> {
  const entries: DropEntry[] = []
  const skipped: string[] = []
  const files: FileLike[] = dt.files ? Array.from(dt.files as ArrayLike<FileLike>) : []
  const text: DropTextPayload = {
    uriList: safeGet(dt, 'text/uri-list'),
    html: safeGet(dt, 'text/html'),
    plain: safeGet(dt, 'text/plain')
  }
  const urls = extractImageUrls(text)
  const firstHttp = urls.http[0]

  for (const file of files) {
    let diskPath = ''
    try {
      diskPath = getPathForFile(file) || ''
    } catch {
      diskPath = ''
    }
    if (diskPath) {
      entries.push({ kind: 'path', path: diskPath })
      continue
    }
    const name = (file.name || '网页图片').trim()
    const ext = extensionFromName(name)
    const imageLike = mimeIsImage(file.type) || looksLikeImageExt(ext)
    if (!imageLike) {
      skipped.push(name)
      continue
    }
    if (file.size <= 0) {
      skipped.push(`${name}（内容为空）`)
      continue
    }
    if (file.size > MAX_WEB_IMAGE_BYTES) {
      skipped.push(`${name}（超过大小上限）`)
      continue
    }
    try {
      const buffer = await file.arrayBuffer()
      if (!buffer || buffer.byteLength === 0) {
        skipped.push(`${name}（内容为空）`)
        continue
      }
      if (buffer.byteLength > MAX_WEB_IMAGE_BYTES) {
        skipped.push(`${name}（超过大小上限）`)
        continue
      }
      entries.push({
        kind: 'bytes',
        name,
        mime: mimeIsImage(file.type) ? file.type.toLowerCase() : '',
        bytes: new Uint8Array(buffer),
        ...(firstHttp ? { sourceUrl: firstHttp } : {})
      })
    } catch {
      skipped.push(`${name}（读取失败）`)
    }
  }

  if (files.length === 0) {
    const uriHttp = text.uriList ? httpUrlsFromUriList(text.uriList).slice(0, MAX_URL_CANDIDATES) : []
    if (uriHttp.length > 1) {
      // Several distinct resources on the uri-list: one entry per URL, each
      // free to fall back to the remaining candidates if its own fetch fails.
      for (const url of uriHttp) {
        entries.push({
          kind: 'url',
          urls: [url, ...urls.http.filter((candidate) => candidate !== url)].slice(0, MAX_URL_CANDIDATES)
        })
      }
    } else if (urls.http.length > 0) {
      // A single dragged resource: uri-list URL first, <img src> from the
      // html payload as fallbacks (e.g. a link to a page wrapping the image).
      entries.push({ kind: 'url', urls: urls.http })
    }
    for (const dataUrl of urls.data) {
      const decoded = decodeImageDataUrl(dataUrl)
      if (decoded) {
        entries.push({ kind: 'bytes', name: decoded.name, mime: decoded.mime, bytes: decoded.bytes })
      } else {
        skipped.push('内嵌图片（无法解析或超过大小上限）')
      }
    }
    if (entries.length === 0 && skipped.length === 0 && (text.uriList || text.html || text.plain)) {
      skipped.push('拖入的内容不是图片或文件')
    }
  }

  return { entries, skipped }
}
