import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { normalizeHttpUrl } from '@shared/library'

export interface LibraryLayout {
  /** Absolute library root (config.storage.libraryPath). */
  root: string
  dbPath: string
  filesDir: string
  thumbsDir: string
  tmpDir: string
}

export function getLibraryLayout(root: string): LibraryLayout {
  const resolved = path.resolve(root)
  return {
    root: resolved,
    dbPath: path.join(resolved, 'library.db'),
    filesDir: path.join(resolved, 'files'),
    thumbsDir: path.join(resolved, 'thumbs'),
    tmpDir: path.join(resolved, 'tmp')
  }
}

export function ensureLibraryDirs(layout: LibraryLayout): void {
  for (const dir of [layout.root, layout.filesDir, layout.thumbsDir, layout.tmpDir]) {
    mkdirSync(dir, { recursive: true })
  }
}

/** Removes leftovers from imports that were interrupted by a crash or quit. */
export function cleanLibraryTmp(layout: LibraryLayout): number {
  let removed = 0
  if (!existsSync(layout.tmpDir)) return 0
  for (const entry of readdirSync(layout.tmpDir)) {
    try {
      rmSync(path.join(layout.tmpDir, entry), { recursive: true, force: true })
      removed += 1
    } catch {
      // A locked leftover is harmless; try again on the next start.
    }
  }
  return removed
}

/** Relative path (posix separators) of a stored copy: files/<id>/<name>. */
export function itemRelPath(id: string, fileName: string): string {
  return `files/${id}/${fileName}`
}

export function thumbRelPath(id: string, ext: 'jpg' | 'png'): string {
  return `thumbs/${id}.${ext}`
}

/** Resolves a DB-stored relative path inside the library, refusing to escape it. */
export function resolveLibraryRelPath(layout: LibraryLayout, relPath: string): string | null {
  if (!relPath || relPath.includes('\u0000')) return null
  const parts = relPath.split('/').filter((part) => part.length > 0)
  if (parts.some((part) => part === '..' || part === '.' || part.includes('\\') || part.includes(':'))) {
    return null
  }
  const resolved = path.resolve(layout.root, ...parts)
  return isPathInside(layout.root, resolved) ? resolved : null
}

/** True when `child` is strictly inside `parent`. */
export function isPathInside(parent: string, child: string): boolean {
  const from = path.resolve(parent)
  const to = path.resolve(child)
  const rel = path.relative(from, to)
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return false
  return true
}

// ---------------------------------------------------------------------------
// Source keys (dedupe)
// ---------------------------------------------------------------------------

/** Windows paths are case-insensitive, so the key is lower-cased. */
export function localPathKey(filePath: string): string {
  return path.resolve(filePath).toLowerCase()
}

export function localSourceKey(filePath: string): string {
  return `local:${localPathKey(filePath)}`
}

export function urlSourceKey(url: string): string {
  const normalized = normalizeHttpUrl(url) ?? url.trim()
  return `web:${normalized}`
}

export function bytesSourceKey(sha256Hex: string): string {
  return `bytes:${sha256Hex}`
}

// ---------------------------------------------------------------------------
// Cloud-sync / network path detection (WAL safety)
// ---------------------------------------------------------------------------

/**
 * Returns a human-readable reason when the database lives in a folder that a
 * sync client or network share may concurrently touch, where WAL is unsafe.
 */
export function detectSyncedPath(dbPath: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const resolved = path.resolve(dbPath)
  const lower = resolved.toLowerCase()
  if (resolved.startsWith('\\\\') || resolved.startsWith('//')) {
    return '收藏库位于网络路径'
  }
  const oneDriveVars = ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']
  for (const name of oneDriveVars) {
    const value = env[name]
    if (value && prefixMatch(lower, path.resolve(value).toLowerCase(), path.sep)) return 'OneDrive 同步目录'
  }
  const home = env.USERPROFILE
  if (home) {
    for (const folder of ['OneDrive', 'Dropbox', 'Google Drive', 'iCloudDrive']) {
      if (prefixMatch(lower, path.resolve(home, folder).toLowerCase(), path.sep)) {
        return `${folder} 同步目录`
      }
    }
  }
  return null
}

function prefixMatch(lowerPath: string, lowerPrefix: string, sep: string): boolean {
  if (lowerPath === lowerPrefix) return true
  const withSep = lowerPrefix.endsWith(sep) ? lowerPrefix : lowerPrefix + sep
  return lowerPath.startsWith(withSep)
}
