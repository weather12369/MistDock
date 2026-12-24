/**
 * Phase 2 — shared library contracts and pure helpers.
 *
 * Kept free of Node / DOM imports so both the main process, the renderer and
 * the Vitest suite can use the same validation and naming rules.
 */

export const LIBRARY_SCHEME = 'mistdock'

export const MAX_DROP_ENTRIES = 64
export const MAX_DRAG_OUT_ITEMS = 64
/** Largest file copied into the library in "copy" mode. */
export const MAX_COPY_FILE_BYTES = 2 * 1024 * 1024 * 1024
/** Largest browser image (dropped bytes or downloaded URL) stored in the library. */
export const MAX_WEB_IMAGE_BYTES = 60 * 1024 * 1024
export const WEB_FETCH_TIMEOUT_MS = 15_000
export const MAX_URL_LENGTH = 4096
export const MAX_URL_CANDIDATES = 8
export const MAX_LIBRARY_NAME_LENGTH = 160
export const MAX_ITEM_PATH_LENGTH = 4096

/** Thumbnails are bounded to this many pixels on their longest side. */
export const THUMBNAIL_MAX_SIZE = 512
export const THUMBNAIL_JPEG_QUALITY = 82
export const THUMBNAIL_CONCURRENCY = 2

/** How long the panel stays after a successful drop when the hotkey is already released. */
export const DROP_GRACE_MS = 1200
/** If no dragover arrives for this long, assume the drag left the window. */
export const DRAG_IN_FAILSAFE_MS = 30_000

export type LibraryItemSource = 'local' | 'web'
export type LibraryItemStorage = 'reference' | 'copy' | 'fetched'
export type LibraryThumbState = 'pending' | 'ready' | 'failed' | 'none'
export type LibraryItemKind =
  | 'image'
  | 'document'
  | 'design'
  | 'video'
  | 'audio'
  | 'archive'
  | 'other'

export interface LibraryFolder {
  id: string
  name: string
  /** null = direct child of the library root. */
  parentId: string | null
  createdAt: number
  updatedAt: number
}

export interface LibraryItem {
  id: string
  name: string
  ext: string
  kind: LibraryItemKind
  mime: string
  source: LibraryItemSource
  storage: LibraryItemStorage
  size: number
  createdAt: number
  updatedAt: number
  thumbState: LibraryThumbState
  /** Changes whenever the thumbnail changes; used to bust the protocol cache. */
  thumbVersion: number
  /** `mistdock://thumb/<id>?v=<version>` once a thumbnail is ready, else null. */
  thumbUrl: string | null
  /** True when the backing file (original in reference mode, copy otherwise) is gone. */
  missing: boolean
  /** Host name for web images, e.g. "dribbble.com". */
  sourceHost: string | null
  /** Owning folder id, or null for the library root. */
  folderId: string | null
}

export type DropEntry =
  | { kind: 'path'; path: string }
  | { kind: 'bytes'; name: string; mime: string; bytes: Uint8Array; sourceUrl?: string }
  | { kind: 'url'; urls: string[] }

export interface DropDuplicate {
  name: string
  itemId: string
}

export interface DropFailure {
  name: string
  reason: string
}

export interface AddDroppedResult {
  added: LibraryItem[]
  duplicates: DropDuplicate[]
  failed: DropFailure[]
}

export interface DragOutResult {
  ok: boolean
  error?: string
}

export interface LibraryListPayload {
  folders: LibraryFolder[]
  items: LibraryItem[]
  error: string | null
}

export interface LibraryItemUpdatedPayload {
  item: LibraryItem
}

// ---------------------------------------------------------------------------
// Phase 3 — folders, renaming, moving, deleting, opening
// ---------------------------------------------------------------------------

export type FolderMutationResult =
  | { ok: true; folder: LibraryFolder }
  | { ok: false; error: string }

export type ItemMutationResult = { ok: true; item: LibraryItem } | { ok: false; error: string }

export type SimpleResult = { ok: true } | { ok: false; error: string }

export type PathResult = { ok: true; path: string } | { ok: false; error: string }

export type DeleteFolderResult =
  | { ok: true; removedFolders: number; removedItems: number }
  | { ok: false; error: string }

export type MoveItemsResult = { ok: true; moved: number } | { ok: false; error: string }

export interface CopyItemsResult {
  ok: boolean
  items: LibraryItem[]
  failed: DropFailure[]
  error?: string
}

export type MigrateLibraryResult =
  | { ok: true; libraryPath: string; copiedFiles: number }
  | { ok: false; canceled?: boolean; error?: string }

export interface DeleteFailure {
  id: string
  name: string
  reason: string
}

export interface DeleteItemsResult {
  ok: boolean
  deleted: number
  failed: DeleteFailure[]
  error?: string
}

/** Upper bound of ids accepted by one batch operation. */
export const MAX_BATCH_IDS = 500
export const MAX_FOLDER_NAME_LENGTH = 60
export const DEFAULT_FOLDER_NAME = '新建文件夹'

export function buildThumbUrl(id: string, version: number): string {
  return `${LIBRARY_SCHEME}://thumb/${encodeURIComponent(id)}?v=${Math.max(0, Math.trunc(version))}`
}

// ---------------------------------------------------------------------------
// URL helpers
// ---------------------------------------------------------------------------

/** Returns a canonical http(s) URL (hash stripped) or null. */
export function normalizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  parsed.hash = ''
  return parsed.toString()
}

export function sourceHostOf(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const host = new URL(raw).hostname
    return host || null
  } catch {
    return null
  }
}

/** A small raster image carried inline as a data: URL (e.g. dragged from a canvas). */
export function isImageDataUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  return /^data:image\/[a-z0-9.+-]+(;[a-z0-9=._+-]+)*,/i.test(raw) && raw.length <= MAX_WEB_IMAGE_BYTES * 2
}

// ---------------------------------------------------------------------------
// File naming and classification
// ---------------------------------------------------------------------------

const EXTENSION_MIME: Record<string, string> = {
  png: 'image/png',
  apng: 'image/apng',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  fig: 'application/octet-stream',
  sketch: 'application/octet-stream',
  psd: 'image/vnd.adobe.photoshop',
  ai: 'application/postscript',
  eps: 'application/postscript',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2'
}

const MIME_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/apng': 'apng',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/tiff': 'tif'
}

const KIND_SETS: Record<Exclude<LibraryItemKind, 'other'>, ReadonlySet<string>> = {
  image: new Set([
    'png', 'apng', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif', 'heic', 'heif',
    'tif', 'tiff'
  ]),
  document: new Set([
    'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt', 'md', 'rtf', 'csv', 'json', 'pages',
    'key', 'numbers', 'epub'
  ]),
  design: new Set(['fig', 'sketch', 'ai', 'psd', 'xd', 'eps', 'indd', 'afdesign', 'afphoto']),
  video: new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'wmv']),
  audio: new Set(['mp3', 'wav', 'm4a', 'flac', 'ogg', 'aac', 'aiff']),
  archive: new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'])
}

export function extensionFromName(name: string): string {
  const base = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1)
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return ''
  const ext = base.slice(dot + 1).toLowerCase()
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : ''
}

export function mimeForExt(ext: string): string {
  return EXTENSION_MIME[ext.toLowerCase()] ?? 'application/octet-stream'
}

export function mimeIsImage(mime: string | null | undefined): boolean {
  return typeof mime === 'string' && /^image\/[a-z0-9.+-]+/i.test(mime.trim())
}

/** Extension for an image MIME type, or null when it is not a known image type. */
export function imageExtForMime(mime: string | null | undefined): string | null {
  if (typeof mime !== 'string') return null
  const normalized = mime.split(';')[0].trim().toLowerCase()
  return MIME_EXTENSION[normalized] ?? null
}

export function looksLikeImageExt(ext: string): boolean {
  return KIND_SETS.image.has(ext.toLowerCase())
}

export function classifyKind(ext: string): LibraryItemKind {
  const lower = ext.toLowerCase()
  if (KIND_SETS.image.has(lower)) return 'image'
  if (KIND_SETS.document.has(lower)) return 'document'
  if (KIND_SETS.design.has(lower)) return 'design'
  if (KIND_SETS.video.has(lower)) return 'video'
  if (KIND_SETS.audio.has(lower)) return 'audio'
  if (KIND_SETS.archive.has(lower)) return 'archive'
  return 'other'
}

/** Sniff common raster image signatures. Returns the extension or null. */
export function sniffImageExt(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]): boolean =>
    bytes.length >= sig.length && sig.every((value, index) => bytes[index] === value)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'png'
  if (starts(0xff, 0xd8, 0xff)) return 'jpg'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'gif'
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes.length >= 12) {
    const webp = [0x57, 0x45, 0x42, 0x50]
    if (webp.every((value, index) => bytes[8 + index] === value)) return 'webp'
  }
  if (starts(0x42, 0x4d)) return 'bmp'
  if (starts(0x00, 0x00, 0x01, 0x00)) return 'ico'
  // ISO-BMFF images (AVIF / HEIC): [size]['ftyp'][brand]
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(...bytes.slice(8, 12))
    if (brand === 'avif' || brand === 'avis') return 'avif'
    if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'mif1') return 'heic'
  }
  const head = bytes.slice(0, 256)
  const text = new TextDecoder('utf-8', { fatal: false }).decode(head).trimStart()
  if (text.startsWith('<svg') || (text.startsWith('<?xml') && text.includes('<svg'))) return 'svg'
  return null
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

/**
 * Makes a file name safe to create inside the library on Windows: strips
 * directories / control characters / reserved punctuation, avoids Windows
 * device names and trailing dots, and bounds the length while keeping the
 * extension.
 */
export function sanitizeFileName(raw: string, fallback = 'file'): string {
  let name = String(raw ?? '')
  name = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1)
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f]/g, '')
  name = name.replace(/[<>:"/\\|?*]/g, '_')
  name = name.replace(/\s+/g, ' ').trim()
  name = name.replace(/[. ]+$/g, '')
  if (!name || name === '.' || name === '..') name = fallback
  if (WINDOWS_RESERVED.test(name)) name = `_${name}`

  if (name.length > MAX_LIBRARY_NAME_LENGTH) {
    const dot = name.lastIndexOf('.')
    const ext = dot > 0 && name.length - dot <= 17 ? name.slice(dot) : ''
    const base = ext ? name.slice(0, dot) : name
    const keep = Math.max(1, MAX_LIBRARY_NAME_LENGTH - ext.length)
    name = base.slice(0, keep).replace(/[. ]+$/g, '') + ext
    if (!name.trim()) name = fallback
  }
  return name
}

/**
 * Makes a folder name safe on Windows: strips control characters and
 * reserved punctuation, avoids device names and trailing dots and bounds the
 * length. Returns '' when nothing usable is left.
 */
export function sanitizeFolderName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  // Intentional: Windows folder names must not contain control characters.
  // eslint-disable-next-line no-control-regex
  let name = raw.replace(/[\u0000-\u001f\u007f]/g, '')
  name = name.replace(/[<>:"/\\|?*]/g, ' ')
  name = name.replace(/\s+/g, ' ').trim()
  name = name.replace(/[. ]+$/g, '').trim()
  if (!name || name === '.' || name === '..') return ''
  if (WINDOWS_RESERVED.test(name)) name = `_${name}`
  if (name.length > MAX_FOLDER_NAME_LENGTH) {
    name = name.slice(0, MAX_FOLDER_NAME_LENGTH).replace(/[. ]+$/g, '').trim()
  }
  return name
}

/**
 * Sanitizes a user-typed item name. Unlike `sanitizeFileName` (which takes the
 * last path segment of a dropped file), path separators are replaced so a
 * typed "a/b" becomes "a_b" instead of silently turning into "b".
 * Returns '' when nothing usable is left.
 */
export function sanitizeItemName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let name = raw.slice(0, MAX_LIBRARY_NAME_LENGTH * 2)
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f]/g, '')
  name = name.replace(/[<>:"/\\|?*]/g, '_')
  name = name.replace(/\s+/g, ' ').trim()
  name = name.replace(/[. ]+$/g, '')
  if (!name || name === '.' || name === '..') return ''
  if (WINDOWS_RESERVED.test(name)) name = `_${name}`
  if (name.length > MAX_LIBRARY_NAME_LENGTH) {
    const dot = name.lastIndexOf('.')
    const ext = dot > 0 && name.length - dot <= 17 ? name.slice(dot) : ''
    const base = ext ? name.slice(0, dot) : name
    const keep = Math.max(1, MAX_LIBRARY_NAME_LENGTH - ext.length)
    name = base.slice(0, keep).replace(/[. ]+$/g, '') + ext
    if (!name.trim()) name = '_'
  }
  return name
}

/**
 * Returns `desired`, or the first free "name (2)", "name (3)"… variant when it
 * collides (case-insensitively) with a name in `takenLower`. `ext` is kept at
 * the end for file names; leave it empty for folder names.
 */
export function nextAvailableName(
  desired: string,
  takenLower: ReadonlySet<string>,
  options: { ext?: string; maxLength?: number } = {}
): string {
  if (!takenLower.has(desired.toLowerCase())) return desired
  const ext = options.ext ?? ''
  const maxLength = options.maxLength ?? MAX_LIBRARY_NAME_LENGTH
  const suffix = ext ? `.${ext}` : ''
  let base = desired
  if (suffix && desired.toLowerCase().endsWith(suffix.toLowerCase())) {
    base = desired.slice(0, desired.length - suffix.length)
  }
  let stem = base
  let start = 2
  const counter = /^(.*) \((\d+)\)$/.exec(base)
  if (counter && Number(counter[2]) >= 2) {
    stem = counter[1]
    start = Number(counter[2]) + 1
  }
  for (let n = start; n <= start + 9999; n += 1) {
    const tail = ` (${n})${suffix}`
    const keep = Math.max(1, maxLength - tail.length)
    const head = stem.slice(0, keep).replace(/[. ]+$/g, '') || 'file'.slice(0, keep)
    const candidate = `${head}${tail}`
    if (!takenLower.has(candidate.toLowerCase())) return candidate
  }
  return `${stem.slice(0, 40)} (${Date.now()})${suffix}`
}

/**
 * Fuzzy match score of `query` against `text` (case-insensitive): a substring
 * hit scores highest (earlier and longer is better), a scattered subsequence
 * hit scores lower, no match returns null.
 */
export function fuzzyMatchScore(text: string, query: string): number | null {
  const haystack = text.toLowerCase()
  const needle = query.toLowerCase().trim()
  if (!needle) return 0
  if (needle.length > haystack.length) return null
  const direct = haystack.indexOf(needle)
  if (direct >= 0) return 1000 - Math.min(direct, 200) + needle.length
  let score = 0
  let index = 0
  let previous = -2
  for (const ch of needle) {
    if (ch === ' ') continue
    let found = -1
    while (index < haystack.length) {
      if (haystack[index] === ch) {
        found = index
        break
      }
      index += 1
    }
    if (found < 0) return null
    score += found === previous + 1 ? 8 : 2
    if (found === 0 || /[\s\-_./\\()[\]]/.test(haystack[found - 1] ?? '')) score += 6
    previous = found
    index = found + 1
  }
  return score
}

/**
 * True when every whitespace-separated token of `query` matches the item name
 * or extension (fuzzy). An empty query matches everything.
 */
export function itemMatchesSearch(
  item: { name: string; ext: string },
  query: string
): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  const ext = item.ext.toLowerCase()
  return tokens.every(
    (token) =>
      fuzzyMatchScore(item.name, token) !== null ||
      (ext.length > 0 && (ext.includes(token) || fuzzyMatchScore(ext, token) !== null))
  )
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = value >= 100 ? 0 : 1
  return `${value.toFixed(digits)} ${units[unit]}`
}

/** Host + path's last segment, used as a readable fallback name for web images. */
export function webImageNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const last = parsed.pathname.split('/').filter(Boolean).pop() ?? ''
    let decoded = last
    try {
      decoded = decodeURIComponent(last)
    } catch {
      // keep raw segment
    }
    return decoded.trim()
  } catch {
    return ''
  }
}

// ---------------------------------------------------------------------------
// IPC payload validation (main process never trusts the renderer)
// ---------------------------------------------------------------------------

export interface ParsedDropEntries {
  entries: DropEntry[]
  rejected: string[]
}

export function parseDropEntries(raw: unknown): ParsedDropEntries {
  const entries: DropEntry[] = []
  const rejected: string[] = []
  if (!Array.isArray(raw)) {
    return { entries, rejected: ['拖入内容格式无效'] }
  }
  if (raw.length > MAX_DROP_ENTRIES) {
    rejected.push(`一次最多收藏 ${MAX_DROP_ENTRIES} 项，多余的已忽略`)
  }
  for (const item of raw.slice(0, MAX_DROP_ENTRIES)) {
    if (!item || typeof item !== 'object') {
      rejected.push('无法识别的拖入内容')
      continue
    }
    const record = item as Record<string, unknown>
    if (record.kind === 'path') {
      const value = typeof record.path === 'string' ? record.path.trim() : ''
      if (!value || value.length > MAX_ITEM_PATH_LENGTH || value.includes('\u0000')) {
        rejected.push('文件路径无效')
        continue
      }
      entries.push({ kind: 'path', path: value })
    } else if (record.kind === 'bytes') {
      const name = typeof record.name === 'string' ? record.name.trim() : ''
      let bytes: Uint8Array | null = null
      if (record.bytes instanceof Uint8Array) bytes = record.bytes
      else if (record.bytes instanceof ArrayBuffer) bytes = new Uint8Array(record.bytes)
      const mime = typeof record.mime === 'string' ? record.mime.trim().toLowerCase() : ''
      if (!name || name.length > 512) {
        rejected.push('图片名称无效')
        continue
      }
      if (!bytes || bytes.byteLength === 0) {
        rejected.push(`${name}：内容为空`)
        continue
      }
      if (bytes.byteLength > MAX_WEB_IMAGE_BYTES) {
        rejected.push(`${name}：超过 ${formatFileSize(MAX_WEB_IMAGE_BYTES)} 上限`)
        continue
      }
      const sourceUrl = typeof record.sourceUrl === 'string' ? normalizeHttpUrl(record.sourceUrl) : null
      entries.push({
        kind: 'bytes',
        name,
        mime: mimeIsImage(mime) ? mime : '',
        bytes,
        ...(sourceUrl ? { sourceUrl } : {})
      })
    } else if (record.kind === 'url') {
      const rawUrls = Array.isArray(record.urls) ? record.urls : []
      const urls: string[] = []
      for (const candidate of rawUrls) {
        const normalized = normalizeHttpUrl(candidate)
        if (normalized && !urls.includes(normalized)) urls.push(normalized)
        if (urls.length >= MAX_URL_CANDIDATES) break
      }
      if (urls.length === 0) {
        rejected.push('拖入的链接不是可下载的图片地址')
        continue
      }
      entries.push({ kind: 'url', urls })
    } else {
      rejected.push('无法识别的拖入内容')
    }
  }
  return { entries, rejected }
}
