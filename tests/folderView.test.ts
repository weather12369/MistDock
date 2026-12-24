import { describe, expect, it } from 'vitest'
import type { LibraryFolder, LibraryItem } from '@shared/library'
import {
  buildEntries,
  buildFolderTree,
  collectSubtreeIds,
  compareItems,
  folderBreadcrumb,
  folderPathLabel,
  folderStats,
  parseSortMode,
  SORT_LABELS,
  SORT_MODES,
  sortFolders,
  sortItems,
  type LibraryEntry
} from '@renderer/lib/libraryView'

function folder(id: string, name: string, parentId: string | null = null): LibraryFolder {
  return { id, name, parentId, createdAt: 1, updatedAt: 1 }
}

function item(
  id: string,
  name: string,
  overrides: Partial<LibraryItem> & { folderId?: string | null } = {}
): LibraryItem {
  const dot = name.lastIndexOf('.')
  return {
    id,
    name,
    ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : '',
    kind: 'image',
    mime: 'image/png',
    source: 'local',
    storage: 'reference',
    size: 100,
    createdAt: 1,
    updatedAt: 1,
    thumbState: 'ready',
    thumbVersion: 1,
    thumbUrl: null,
    missing: false,
    sourceHost: null,
    folderId: null,
    ...overrides
  }
}

// Root
//  ├─ 设计 (design)
//  │   ├─ 海报 (poster)
//  │   └─ 品牌 (brand)
//  └─ 参考 (refs)
const folders: LibraryFolder[] = [
  folder('refs', '参考'),
  folder('design', '设计'),
  folder('poster', '海报', 'design'),
  folder('brand', '品牌', 'design')
]

const items: LibraryItem[] = [
  item('i1', '封面终稿.png', { folderId: 'design', createdAt: 10, size: 300 }),
  item('i2', '封面草图.png', { folderId: 'design', createdAt: 20, size: 100 }),
  item('i3', '海报 01.jpg', { folderId: 'poster', createdAt: 30, size: 200, ext: 'jpg' }),
  item('i4', 'root-note.txt', { folderId: null, createdAt: 40, size: 50, ext: 'txt', kind: 'document' }),
  item('i5', 'banner 2.png', { folderId: null, createdAt: 5, size: 400 }),
  item('i6', 'banner 10.png', { folderId: null, createdAt: 6, size: 500 })
]

describe('libraryView — sorting', () => {
  it('parses sort modes with a safe default', () => {
    expect(SORT_MODES.every((mode) => typeof SORT_LABELS[mode] === 'string')).toBe(true)
    expect(parseSortMode('oldest')).toBe('oldest')
    expect(parseSortMode('size-asc')).toBe('size-asc')
    expect(parseSortMode('bogus')).toBe('newest')
    expect(parseSortMode(null)).toBe('newest')
    expect(parseSortMode(3)).toBe('newest')
  })

  it('sorts folders by localized, numeric-aware name', () => {
    // zh-Hans-CN collator: numeric order for "2" < "10" and pinyin order for Chinese names.
    const list = [folder('a', '文件夹 10'), folder('b', '文件夹 2'), folder('c', 'Alpha')]
    const sorted = sortFolders(list)
    expect(sorted.map((entry) => entry.id).slice(0, 2)).toEqual(['b', 'a'])
    expect(sorted.map((entry) => entry.id)).toContain('c')
    // Input is not mutated.
    expect(list[0].name).toBe('文件夹 10')
  })

  it('sorts items in every mode', () => {
    const base = [items[0], items[1], items[2], items[3], items[4], items[5]]
    expect(sortItems(base, 'newest').map((entry) => entry.id)).toEqual(['i4', 'i3', 'i2', 'i1', 'i6', 'i5'])
    expect(sortItems(base, 'oldest').map((entry) => entry.id)).toEqual(['i5', 'i6', 'i1', 'i2', 'i3', 'i4'])
    expect(sortItems(base, 'size-desc').map((entry) => entry.id)).toEqual(['i6', 'i5', 'i1', 'i3', 'i2', 'i4'])
    expect(sortItems(base, 'size-asc').map((entry) => entry.id)).toEqual(['i4', 'i2', 'i3', 'i1', 'i5', 'i6'])
    // Names use the zh numeric collator: "banner 2" sorts before "banner 10".
    expect(sortItems([items[5], items[4]], 'name-asc').map((entry) => entry.id)).toEqual(['i5', 'i6'])
    expect(sortItems([items[5], items[4]], 'name-desc').map((entry) => entry.id)).toEqual(['i6', 'i5'])
  })

  it('breaks ties deterministically', () => {
    const a = item('a', 'same.png', { createdAt: 5, size: 10 })
    const b = item('b', 'same.png', { createdAt: 5, size: 10 })
    expect(compareItems(a, b, 'newest')).toBeGreaterThan(0) // newest sort: larger id first (b before a)
    expect(compareItems(a, b, 'oldest')).toBeLessThan(0) // oldest sort: smaller id first (a before b)
    expect(compareItems(a, b, 'name-asc')).toBe(0)
    expect(compareItems(a, b, 'size-desc')).toBe(0)
  })
})

describe('libraryView — folders', () => {
  it('builds breadcrumbs from root to the current folder', () => {
    expect(folderBreadcrumb(folders, null)).toEqual([{ id: null, name: '收藏库' }])
    expect(folderBreadcrumb(folders, 'design')).toEqual([
      { id: null, name: '收藏库' },
      { id: 'design', name: '设计' }
    ])
    expect(folderBreadcrumb(folders, 'poster')).toEqual([
      { id: null, name: '收藏库' },
      { id: 'design', name: '设计' },
      { id: 'poster', name: '海报' }
    ])
  })

  it('returns null for missing folders or broken chains and falls back to the root label', () => {
    expect(folderBreadcrumb(folders, 'ghost')).toBeNull()
    const orphan = [folder('child', '孤儿', 'ghost')]
    expect(folderBreadcrumb(orphan, 'child')).toBeNull()
    const loop = [folder('a', 'A', 'b'), folder('b', 'B', 'a')]
    expect(folderBreadcrumb(loop, 'a')).toBeNull()
    expect(folderPathLabel(folders, 'poster')).toBe('收藏库 / 设计 / 海报')
    expect(folderPathLabel(folders, null)).toBe('收藏库')
    expect(folderPathLabel(folders, 'ghost')).toBe('收藏库')
  })

  it('builds a depth-first folder tree sorted at each level', () => {
    expect(
      buildFolderTree(folders).map((entry) => `${'  '.repeat(entry.depth)}${entry.folder.name}|${entry.pathLabel}`)
    ).toEqual([
      '参考|收藏库 / 参考',
      '设计|收藏库 / 设计',
      '  海报|收藏库 / 设计 / 海报',
      '  品牌|收藏库 / 设计 / 品牌'
    ])
    // Folders whose parent is unknown never crash the walk.
    expect(buildFolderTree([folder('orphan', '孤儿', 'ghost')])).toEqual([])
  })

  it('collects subtree ids and counts direct and nested contents', () => {
    expect([...collectSubtreeIds(folders, 'design')].sort()).toEqual(['brand', 'design', 'poster'])
    expect([...collectSubtreeIds(folders, 'refs')]).toEqual(['refs'])
    expect(folderStats(folders, items, 'design')).toEqual({
      folders: 2,
      items: 2,
      subtreeFolders: 3,
      subtreeItems: 3
    })
    expect(folderStats(folders, items, 'poster')).toEqual({
      folders: 0,
      items: 1,
      subtreeFolders: 1,
      subtreeItems: 1
    })
  })
})

describe('libraryView — buildEntries', () => {
  it('browses the root: child folders first, then root items sorted', () => {
    const result = buildEntries({ folders, items, currentFolderId: null, query: '', sort: 'newest' })
    expect(result.searching).toBe(false)
    expect(result.folderMissing).toBe(false)
    expect(result.effectiveFolderId).toBeNull()
    expect(result.entries.map((entry) => (entry.kind === 'folder' ? `f:${entry.folder.name}` : `i:${entry.item.name}`))).toEqual([
      'f:参考',
      'f:设计',
      'i:root-note.txt',
      'i:banner 10.png',
      'i:banner 2.png'
    ])
    const design = result.entries[1]
    expect(design).toMatchObject({ kind: 'folder', childFolderCount: 2, itemCount: 2, locationLabel: null })
    expect(result.entries.every((entry) => entry.locationLabel === null)).toBe(true)
  })

  it('browses a nested folder with the selected sort order', () => {
    const result = buildEntries({ folders, items, currentFolderId: 'design', query: '  ', sort: 'oldest' })
    expect(result.effectiveFolderId).toBe('design')
    expect(result.searching).toBe(false)
    // Folders are sorted by pinyin (海报 before 品牌); items by the selected sort.
    expect(result.entries.map((entry) => (entry.kind === 'folder' ? entry.folder.id : entry.item.id))).toEqual([
      'poster',
      'brand',
      'i1',
      'i2'
    ])
    const poster = result.entries[0]
    expect(poster).toMatchObject({ kind: 'folder', childFolderCount: 0, itemCount: 1 })

    const byName = buildEntries({ folders, items, currentFolderId: 'design', query: '', sort: 'name-asc' })
    expect(byName.entries.slice(2).map((entry) => (entry.kind === 'item' ? entry.item.id : ''))).toEqual(['i2', 'i1'])
  })

  it('falls back to the root when the current folder is gone or its chain is broken', () => {
    const missing = buildEntries({ folders, items, currentFolderId: 'ghost', query: '', sort: 'newest' })
    expect(missing.folderMissing).toBe(true)
    expect(missing.effectiveFolderId).toBeNull()
    expect(missing.entries).toHaveLength(5)

    const brokenFolders = [folder('child', '孤儿', 'ghost')]
    const broken = buildEntries({
      folders: brokenFolders,
      items: [item('x', 'x.png')],
      currentFolderId: 'child',
      query: '',
      sort: 'newest'
    })
    expect(broken.folderMissing).toBe(true)
    expect(broken.effectiveFolderId).toBeNull()
    expect(broken.entries.map((entry) => entry.kind)).toEqual(['item'])
  })

  it('searches folders and items across the whole library with location labels', () => {
    const result = buildEntries({ folders, items, currentFolderId: 'refs', query: '封面', sort: 'newest' })
    expect(result.searching).toBe(true)
    expect(result.folderMissing).toBe(false)
    // Equal scores fall back to the selected sort (newest first: i2 was created later).
    expect(result.entries.map((entry) => (entry.kind === 'item' ? entry.item.id : entry.folder.id))).toEqual(['i2', 'i1'])
    expect(result.entries.map((entry) => entry.locationLabel)).toEqual(['收藏库 / 设计', '收藏库 / 设计'])

    // Folders are matched too, with their parent location and counts.
    const folderHit = buildEntries({ folders, items, currentFolderId: null, query: '海报', sort: 'newest' })
    expect(folderHit.entries[0]).toMatchObject({
      kind: 'folder',
      folder: { id: 'poster' },
      childFolderCount: 0,
      itemCount: 1,
      locationLabel: '收藏库 / 设计'
    })
    expect(folderHit.entries[1]).toMatchObject({ kind: 'item', item: { id: 'i3' }, locationLabel: '收藏库 / 设计 / 海报' })
  })

  it('matches item extensions, fuzzy subsequences and multiple space-separated tokens', () => {
    const byExt = buildEntries({ folders, items, currentFolderId: null, query: 'txt', sort: 'newest' })
    expect(byExt.entries.map((entry) => (entry.kind === 'item' ? entry.item.id : ''))).toEqual(['i4'])
    const multi = buildEntries({ folders, items, currentFolderId: null, query: '海报 jpg', sort: 'newest' })
    expect(multi.entries.some((entry) => entry.kind === 'item' && entry.item.id === 'i3')).toBe(true)
    const fuzzy = buildEntries({ folders, items, currentFolderId: null, query: 'bnr', sort: 'newest' })
    expect(fuzzy.entries.filter((entry) => entry.kind === 'item').map((entry) => (entry as Extract<LibraryEntry, { kind: 'item' }>).item.id).sort()).toEqual(['i5', 'i6'])
    const none = buildEntries({ folders, items, currentFolderId: null, query: '完全不存在的关键词', sort: 'newest' })
    expect(none.entries).toEqual([])
    expect(none.searching).toBe(true)
  })
})
