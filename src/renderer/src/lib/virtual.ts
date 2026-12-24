/** Pure layout math for the virtualised grid / list. Unit-tested in tests/virtual.test.ts. */

export interface GridOptions {
  containerWidth: number
  itemCount: number
  minColumnWidth: number
  gap: number
  /** Fixed height of the card's text area below the square thumbnail. */
  metaHeight: number
  maxColumns?: number
}

export interface GridMetrics {
  columns: number
  columnWidth: number
  cardHeight: number
  rowStride: number
  rows: number
  totalHeight: number
}

export const GRID_GAP = 12
export const GRID_MIN_COLUMN_WIDTH = 132
export const GRID_META_HEIGHT = 50

export const LIST_ROW_HEIGHT = 60
export const LIST_GAP = 6

export function computeGridMetrics(options: GridOptions): GridMetrics {
  const width = Math.max(0, options.containerWidth)
  const gap = Math.max(0, options.gap)
  const minColumn = Math.max(40, options.minColumnWidth)
  const maxColumns = Math.max(1, options.maxColumns ?? 10)
  const columns = Math.max(1, Math.min(maxColumns, Math.floor((width + gap) / (minColumn + gap))))
  const columnWidth = Math.max(0, Math.floor((width - gap * (columns - 1)) / columns))
  const cardHeight = columnWidth + Math.max(0, options.metaHeight)
  const rowStride = cardHeight + gap
  const rows = options.itemCount <= 0 ? 0 : Math.ceil(options.itemCount / columns)
  const totalHeight = rows > 0 ? rows * rowStride - gap : 0
  return { columns, columnWidth, cardHeight, rowStride, rows, totalHeight }
}

export function computeListMetrics(itemCount: number): Omit<GridMetrics, 'columns' | 'columnWidth' | 'cardHeight'> & {
  rowHeight: number
} {
  const rows = Math.max(0, itemCount)
  const rowStride = LIST_ROW_HEIGHT + LIST_GAP
  const totalHeight = rows > 0 ? rows * rowStride - LIST_GAP : 0
  return { rowHeight: LIST_ROW_HEIGHT, rowStride, rows, totalHeight }
}

export interface VisibleWindowInput {
  scrollTop: number
  viewportHeight: number
  totalRows: number
  rowStride: number
  overscan?: number
}

/** Half-open row range [startRow, endRow) that intersects the viewport plus overscan. */
export function computeVisibleWindow(input: VisibleWindowInput): { startRow: number; endRow: number } {
  const totalRows = Math.max(0, Math.floor(input.totalRows))
  const rowStride = input.rowStride
  if (totalRows === 0 || !(rowStride > 0) || !Number.isFinite(rowStride)) {
    return { startRow: 0, endRow: 0 }
  }
  const overscan = Math.max(0, Math.floor(input.overscan ?? 2))
  const scrollTop = Number.isFinite(input.scrollTop) ? Math.max(0, input.scrollTop) : 0
  const viewport = Number.isFinite(input.viewportHeight) ? Math.max(0, input.viewportHeight) : 0
  const startRow = Math.max(0, Math.min(totalRows, Math.floor(scrollTop / rowStride) - overscan))
  const endRow = Math.max(
    startRow,
    Math.min(totalRows, Math.ceil((scrollTop + viewport) / rowStride) + overscan)
  )
  return { startRow, endRow }
}

export function chunkRows<T>(
  items: readonly T[],
  columns: number,
  startRow: number,
  endRow: number
): Array<{ rowIndex: number; items: T[] }> {
  const cols = Math.max(1, Math.floor(columns))
  const rows: Array<{ rowIndex: number; items: T[] }> = []
  for (let rowIndex = startRow; rowIndex < endRow; rowIndex += 1) {
    const from = rowIndex * cols
    if (from >= items.length) break
    rows.push({ rowIndex, items: items.slice(from, from + cols) })
  }
  return rows
}
