import { describe, expect, it } from 'vitest'
import {
  WHEEL_LINE_PX,
  isVerticalScroller,
  normalizeWheelDeltaY
} from '@renderer/lib/hotkeyWheel'

describe('normalizeWheelDeltaY', () => {
  it('keeps pixel-mode deltas as they are', () => {
    expect(normalizeWheelDeltaY({ deltaY: 100, deltaMode: 0 }, 348)).toBe(100)
    expect(normalizeWheelDeltaY({ deltaY: -100, deltaMode: 0 }, 348)).toBe(-100)
    expect(normalizeWheelDeltaY({ deltaY: 12.5, deltaMode: 0 }, 348)).toBe(12.5)
  })

  it('converts line-mode deltas to pixels', () => {
    expect(normalizeWheelDeltaY({ deltaY: 3, deltaMode: 1 }, 348)).toBe(3 * WHEEL_LINE_PX)
    expect(normalizeWheelDeltaY({ deltaY: -1, deltaMode: 1 }, 348)).toBe(-WHEEL_LINE_PX)
  })

  it('converts page-mode deltas using the scroller height', () => {
    expect(normalizeWheelDeltaY({ deltaY: 1, deltaMode: 2 }, 348)).toBe(348)
    expect(normalizeWheelDeltaY({ deltaY: -2, deltaMode: 2 }, 348)).toBe(-696)
    expect(normalizeWheelDeltaY({ deltaY: 1, deltaMode: 2 }, 0)).toBe(1)
    expect(normalizeWheelDeltaY({ deltaY: 1, deltaMode: 2 }, -10)).toBe(1)
  })

  it('ignores horizontal tilt wheels and non-finite deltas', () => {
    expect(normalizeWheelDeltaY({ deltaY: 0, deltaMode: 0 }, 348)).toBe(0)
    expect(normalizeWheelDeltaY({ deltaY: Number.NaN, deltaMode: 0 }, 348)).toBe(0)
    expect(normalizeWheelDeltaY({ deltaY: Number.POSITIVE_INFINITY, deltaMode: 0 }, 348)).toBe(0)
  })
})

describe('isVerticalScroller', () => {
  it('accepts overflowing elements with a scrollable overflow-y', () => {
    const size = { scrollHeight: 2048, clientHeight: 348 }
    expect(isVerticalScroller(size, 'auto')).toBe(true)
    expect(isVerticalScroller(size, 'scroll')).toBe(true)
    expect(isVerticalScroller(size, 'overlay')).toBe(true)
  })

  it('rejects clipped, visible and non-overflowing elements', () => {
    expect(isVerticalScroller({ scrollHeight: 2048, clientHeight: 348 }, 'hidden')).toBe(false)
    expect(isVerticalScroller({ scrollHeight: 2048, clientHeight: 348 }, 'visible')).toBe(false)
    expect(isVerticalScroller({ scrollHeight: 348, clientHeight: 348 }, 'auto')).toBe(false)
    expect(isVerticalScroller({ scrollHeight: 200, clientHeight: 348 }, 'auto')).toBe(false)
  })
})
