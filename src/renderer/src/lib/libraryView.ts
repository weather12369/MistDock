import {
  fuzzyMatchScore,
  itemMatchesSearch,
  type LibraryFolder,
  type LibraryItem
} from '@shared/library'

/** Pure view-model helpers for the library (sorting, folders, search). */

export type LibrarySortMode = 'newest' | 'oldest' | 'name-asc' | 'name-desc' | 'size-desc' | 'size-asc'

export const SORT_MODES: readonly LibrarySortMode[] = [
  'newest',
  'oldest',
  'name-asc',
  'name-desc',
  'size-desc',
  'size-asc'
]

export const SORT_LABELS: Record<LibrarySortMode, string> = {
  newest: '最新收藏',
  oldest: '最早收藏',
  'name-asc': '名称 A → Z',
  'name-desc': '名称 Z → A',
  'size-desc': '大小 大 → 小',
  'size-asc': '大小 小 → 大'
}

export function parseSortMode(raw: unknown): LibrarySortMode {
  return typeof raw === 'string' && (SORT_MODES as readonly string[]).includes(raw)
    ? (raw as LibrarySortMode)
    : 'newest'
}

const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })

export function compareNames(a: string, b: string): number {
  const result = collator.compare(a, b)
  if (result !== 0) return result
  return a < b ? -1 : a > b ? 1 : 0
}

export function sortFolders(folders: readonly LibraryFolder[]): LibraryFolder[] {
  return [...folders].sort((a, b) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function compareItems(a: LibraryItem, b: LibraryItem, mode: LibrarySortMode): number {
  switch (mode) {
    case 'oldest':
      return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    case 'name-asc':
      return compareNames(a.name, b.name) || b.createdAt - a.createdAt
    case 'name-desc':
      return compareNames(b.name, a.name) || b.createdAt - a.createdAt
    case 'size-desc':
      return b.size - a.size || compareNames(a.name, b.name)
    case 'size-asc':
      return a.size - b.size || compareNames(a.name, b.name)
    case 'newest':
    default:
      return b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  }
}

export function sortItems(items: readonly LibraryItem[], mode: LibrarySortMode): LibraryItem[] {
  return [...items].sort((a, b) => compareItems(a, b, mode))
}

export interface FolderCrumb {
  /** null = the library root. */
  id: string | null
  name: string
}

/** Root → … → folder chain. Returns null when `folderId` no longer exists. */
export function folderBreadcrumb(
  folders: readonly LibraryFolder[],
  folderId: string | null
): FolderCrumb[] | null {
  const root: FolderCrumb = { id: null, name: '收藏库' }
  if (folderId === null) return [root]
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const chain: FolderCrumb[] = []
  const guard = new Set<string>()
  let cursor: string | null = folderId
  while (cursor !== null) {
    if (guard.has(cursor)) return null
    guard.add(cursor)
    const folder = byId.get(cursor)
    if (!folder) return null
    chain.push({ id: folder.id, name: folder.name })
    cursor = folder.parentId
  }
  chain.reverse()
  return [root, ...chain]
}

/** "收藏库 / A / B" display path for an item's or folder's parent. */
export function folderPathLabel(folders: readonly LibraryFolder[], folderId: string | null): string {
  const crumbs = folderBreadcrumb(folders, folderId)
  if (!crumbs) return '收藏库'
  return crumbs.map((crumb) => crumb.name).join(' / ')
}

export interface FolderTreeEntry {
  folder: LibraryFolder
  depth: number
  /** Full path label including the folder's own name, e.g. "收藏库 / A / B". */
  pathLabel: string
}

/** Depth-first folder tree (folders sorted by name at every level) for pickers. */
export function buildFolderTree(folders: readonly LibraryFolder[]): FolderTreeEntry[] {
  const children = new Map<string | null, LibraryFolder[]>()
  for (const folder of folders) {
    const list = children.get(folder.parentId) ?? []
    list.push(folder)
    children.set(folder.parentId, list)
  }
  const result: FolderTreeEntry[] = []
  const visited = new Set<string>()
  const walk = (parentId: string | null, depth: number, prefix: string): void => {
    for (const folder of sortFolders(children.get(parentId) ?? [])) {
      if (visited.has(folder.id)) continue
      visited.add(folder.id)
      const pathLabel = `${prefix} / ${folder.name}`
      result.push({ folder, depth, pathLabel })
      walk(folder.id, depth + 1, pathLabel)
    }
  }
  walk(null, 0, '收藏库')
  return result
}

/** All folder ids in the subtree rooted at `folderId`, including `folderId` itself. */
export function collectSubtreeIds(folders: readonly LibraryFolder[], folderId: string): Set<string> {
  const ids = new Set<string>([folderId])
  let grew = true
  while (grew) {
    grew = false
    for (const folder of folders) {
      if (folder.parentId !== null && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id)
        grew = true
      }
    }
  }
  return ids
}

export interface FolderStats {
  /** Direct child folders. */
  folders: number
  /** Items directly inside. */
  items: number
  /** Folders in the whole subtree, including this folder. */
  subtreeFolders: number
  /** Items in the whole subtree. */
  subtreeItems: number
}

export function folderStats(
  folders: readonly LibraryFolder[],
  items: readonly LibraryItem[],
  folderId: string
): FolderStats {
  const subtree = collectSubtreeIds(folders, folderId)
  return {
    folders: folders.filter((folder) => folder.parentId === folderId).length,
    items: items.filter((item) => item.folderId === folderId).length,
    subtreeFolders: subtree.size,
    subtreeItems: items.filter((item) => item.folderId !== null && subtree.has(item.folderId)).length
  }
}

export type LibraryEntry =
  | {
      kind: 'folder'
      folder: LibraryFolder
      childFolderCount: number
      itemCount: number
      /** Where the folder lives (search results only); null in normal browsing. */
      locationLabel: string | null
    }
  | {
      kind: 'item'
      item: LibraryItem
      /** Where the item lives (search results only); null in normal browsing. */
      locationLabel: string | null
    }

export interface BuildEntriesInput {
  folders: readonly LibraryFolder[]
  items: readonly LibraryItem[]
  currentFolderId: string | null
  query: string
  sort: LibrarySortMode
}

export interface BuildEntriesResult {
  entries: LibraryEntry[]
  searching: boolean
  /** The folder being browsed no longer exists (or the folder chain is broken). */
  folderMissing: boolean
  /** The id actually being browsed (falls back to the root when missing). */
  effectiveFolderId: string | null
}

function folderCounts(
  folders: readonly LibraryFolder[],
  items: readonly LibraryItem[]
): Map<string, { childFolders: number; items: number }> {
  const counts = new Map<string, { childFolders: number; items: number }>()
  for (const folder of folders) counts.set(folder.id, { childFolders: 0, items: 0 })
  for (const folder of folders) {
    if (folder.parentId === null) continue
    const entry = counts.get(folder.parentId)
    if (entry) entry.childFolders += 1
  }
  for (const item of items) {
    if (item.folderId === null) continue
    const entry = counts.get(item.folderId)
    if (entry) entry.items += 1
  }
  return counts
}

function searchScore(item: LibraryItem, tokens: readonly string[]): number {
  let total = 0
  for (const token of tokens) {
    let best = fuzzyMatchScore(item.name, token)
    if (item.ext) {
      const ext = item.ext.toLowerCase()
      if (ext === token) best = Math.max(best ?? 0, 1200)
      else if (ext.includes(token)) best = Math.max(best ?? 0, 900)
      else best = Math.max(best ?? 0, fuzzyMatchScore(ext, token) ?? -1)
    }
    if (best === null || best < 0) return -1
    total += best
  }
  return total
}

export function buildEntries(input: BuildEntriesInput): BuildEntriesResult {
  const { folders, items, sort } = input
  const query = input.query.trim()
  const counts = folderCounts(folders, items)

  if (query) {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
    const folderHits: Array<{ entry: LibraryEntry; score: number }> = []
    for (const folder of folders) {
      const name = folder.name.toLowerCase()
      if (!tokens.every((token) => fuzzyMatchScore(name, token) !== null)) continue
      const score = tokens.reduce((sum, token) => sum + (fuzzyMatchScore(name, token) ?? 0), 0)
      const count = counts.get(folder.id)
      folderHits.push({
        score,
        entry: {
          kind: 'folder',
          folder,
          childFolderCount: count?.childFolders ?? 0,
          itemCount: count?.items ?? 0,
          locationLabel: folderPathLabel(folders, folder.parentId)
        }
      })
    }
    folderHits.sort(
      (a, b) =>
        b.score - a.score ||
        (a.entry.kind === 'folder' && b.entry.kind === 'folder'
          ? compareNames(a.entry.folder.name, b.entry.folder.name)
          : 0)
    )

    const itemHits: Array<{ entry: LibraryEntry; score: number; item: LibraryItem }> = []
    for (const item of items) {
      if (!itemMatchesSearch(item, query)) continue
      itemHits.push({
        score: searchScore(item, tokens),
        item,
        entry: { kind: 'item', item, locationLabel: folderPathLabel(folders, item.folderId) }
      })
    }
    itemHits.sort((a, b) => b.score - a.score || compareItems(a.item, b.item, sort))

    return {
      entries: [...folderHits.map((hit) => hit.entry), ...itemHits.map((hit) => hit.entry)],
      searching: true,
      folderMissing: false,
      effectiveFolderId: null
    }
  }

  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  let effectiveFolderId: string | null = input.currentFolderId
  let folderMissing = false
  if (effectiveFolderId !== null) {
    // Walk up to make sure the chain is intact (guards against stale ids).
    const guard = new Set<string>()
    let cursor: string | null = effectiveFolderId
    let broken = false
    while (cursor !== null) {
      if (guard.has(cursor) || !byId.has(cursor)) {
        broken = true
        break
      }
      guard.add(cursor)
      cursor = byId.get(cursor)?.parentId ?? null
    }
    if (broken) {
      folderMissing = true
      effectiveFolderId = null
    }
  }

  const childFolders = sortFolders(folders.filter((folder) => folder.parentId === effectiveFolderId))
  const folderEntries: LibraryEntry[] = childFolders.map((folder) => {
    const count = counts.get(folder.id)
    return {
      kind: 'folder',
      folder,
      childFolderCount: count?.childFolders ?? 0,
      itemCount: count?.items ?? 0,
      locationLabel: null
    }
  })
  const itemEntries: LibraryEntry[] = sortItems(
    items.filter((item) => item.folderId === effectiveFolderId),
    sort
  ).map((item) => ({ kind: 'item', item, locationLabel: null }))

  return {
    entries: [...folderEntries, ...itemEntries],
    searching: false,
    folderMissing,
    effectiveFolderId
  }
}
