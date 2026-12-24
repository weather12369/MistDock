import { describe, expect, it } from 'vitest'
import {
  GRID_GAP,
  GRID_META_HEIGHT,
  GRID_MIN_COLUMN_WIDTH,
  LIST_GAP,
  LIST_ROW_HEIGHT,
  chunkRows,
  computeGridMetrics,
  computeListMetrics,
  computeVisibleWindow
} from '@renderer/lib/virtual'

describe('computeGridMetrics', () => {
  it('derives columns, card size and total height from the container width', () => {
    const metrics = computeGridMetrics({
      containerWidth: 500,
      itemCount: 7,
      minColumnWidth: 132,
      gap: 12,
      metaHeight: 50
    })
    expect(metrics.columns).toBe(3)
    expect(metrics.columnWidth).toBe(158)
    expect(metrics.cardHeight).toBe(208)
    expect(metrics.rowStride).toBe(220)
    expect(metrics.rows).toBe(3)
    expect(metrics.totalHeight).toBe(3 * 220 - 12)
  })

  it('uses the module defaults consistently', () => {
    const metrics = computeGridMetrics({
      containerWidth: 800,
      itemCount: 10,
      minColumnWidth: GRID_MIN_COLUMN_WIDTH,
      gap: GRID_GAP,
      metaHeight: GRID_META_HEIGHT
    })
    expect(metrics.columns).toBe(Math.floor((800 + GRID_GAP) / (GRID_MIN_COLUMN_WIDTH + GRID_GAP)))
    expect(metrics.rows).toBe(Math.ceil(10 / metrics.columns))
  })

  it('always keeps at least one column, even in a zero-width container', () => {
    const metrics = computeGridMetrics({
      containerWidth: 0,
      itemCount: 3,
      minColumnWidth: 132,
      gap: 12,
      metaHeight: 50
    })
    expect(metrics.columns).toBe(1)
    expect(metrics.columnWidth).toBe(0)
    expect(metrics.rows).toBe(3)
  })

  it('caps the column count and handles empty lists', () => {
    const wide = computeGridMetrics({
      containerWidth: 4000,
      itemCount: 100,
      minColumnWidth: 100,
      gap: 10,
      metaHeight: 40,
      maxColumns: 6
    })
    expect(wide.columns).toBe(6)
    const empty = computeGridMetrics({
      containerWidth: 500,
      itemCount: 0,
      minColumnWidth: 132,
      gap: 12,
      metaHeight: 50
    })
    expect(empty.rows).toBe(0)
    expect(empty.totalHeight).toBe(0)
  })
})

describe('computeListMetrics', () => {
  it('uses fixed row height and gap', () => {
    expect(computeListMetrics(0)).toEqual({ rowHeight: LIST_ROW_HEIGHT, rowStride: LIST_ROW_HEIGHT + LIST_GAP, rows: 0, totalHeight: 0 })
    const three = computeListMetrics(3)
    expect(three.rows).toBe(3)
    expect(three.totalHeight).toBe(3 * (LIST_ROW_HEIGHT + LIST_GAP) - LIST_GAP)
  })
})

describe('computeVisibleWindow', () => {
  it('returns the rows intersecting the viewport plus overscan', () => {
    expect(
      computeVisibleWindow({ scrollTop: 0, viewportHeight: 300, totalRows: 20, rowStride: 100, overscan: 0 })
    ).toEqual({ startRow: 0, endRow: 3 })
    expect(
      computeVisibleWindow({ scrollTop: 250, viewportHeight: 200, totalRows: 20, rowStride: 100, overscan: 1 })
    ).toEqual({ startRow: 1, endRow: 6 })
  })

  it('clamps to the available rows', () => {
    expect(
      computeVisibleWindow({ scrollTop: 0, viewportHeight: 300, totalRows: 3, rowStride: 100, overscan: 5 })
    ).toEqual({ startRow: 0, endRow: 3 })
    expect(
      computeVisibleWindow({ scrollTop: 10_000, viewportHeight: 300, totalRows: 5, rowStride: 100, overscan: 2 })
    ).toEqual({ startRow: 5, endRow: 5 })
  })

  it('handles empty lists, invalid numbers and negative scroll offsets', () => {
    expect(
      computeVisibleWindow({ scrollTop: 0, viewportHeight: 300, totalRows: 0, rowStride: 100 })
    ).toEqual({ startRow: 0, endRow: 0 })
    expect(
      computeVisibleWindow({ scrollTop: 0, viewportHeight: 300, totalRows: 5, rowStride: 0 })
    ).toEqual({ startRow: 0, endRow: 0 })
    expect(
      computeVisibleWindow({ scrollTop: -50, viewportHeight: Number.NaN, totalRows: 5, rowStride: 100, overscan: 0 })
    ).toEqual({ startRow: 0, endRow: 0 })
  })
})

describe('chunkRows', () => {
  it('slices items into the visible rows', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    expect(chunkRows(items, 3, 0, 2)).toEqual([
      { rowIndex: 0, items: ['a', 'b', 'c'] },
      { rowIndex: 1, items: ['d', 'e', 'f'] }
    ])
    expect(chunkRows(items, 3, 1, 5)).toEqual([
      { rowIndex: 1, items: ['d', 'e', 'f'] },
      { rowIndex: 2, items: ['g'] }
    ])
    expect(chunkRows(items, 1, 0, 2)).toEqual([
      { rowIndex: 0, items: ['a'] },
      { rowIndex: 1, items: ['b'] }
    ])
    expect(chunkRows([], 3, 0, 5)).toEqual([])
  })
})
