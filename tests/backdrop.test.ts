import { describe, expect, it } from 'vitest'
import type { BackdropInfo, GlassMode } from '@shared/types'
import { DEFAULT_GLASS_MODE, GLASS_MODES, resolveGlassModeValue } from '@shared/glass'
import { computeBackdropVideoLayout, computeCursorPadOrigin } from '@renderer/lib/backdrop'

function info(overrides: Partial<BackdropInfo> = {}): BackdropInfo {
  return {
    windowBounds: { x: 294, y: 130, width: 1040, height: 680 },
    displayBounds: { x: 0, y: 0, width: 1707, height: 1067 },
    displayId: 1,
    scaleFactor: 1.5,
    available: true,
    ...overrides
  }
}

describe('glass mode resolution', () => {
  it('defaults to backdrop-glass', () => {
    expect(DEFAULT_GLASS_MODE).toBe('backdrop-glass')
    expect(resolveGlassModeValue(undefined)).toBe('backdrop-glass')
    expect(resolveGlassModeValue('')).toBe('backdrop-glass')
    expect(resolveGlassModeValue('nonsense')).toBe('backdrop-glass')
  })

  it('accepts every known mode and trims whitespace', () => {
    for (const mode of GLASS_MODES) {
      expect(resolveGlassModeValue(mode)).toBe(mode)
      expect(resolveGlassModeValue(` ${mode} `)).toBe(mode)
    }
    expect(resolveGlassModeValue('css-fallback')).toBe('css-fallback')
    expect(resolveGlassModeValue('transparent-acrylic')).toBe('transparent-acrylic')
    expect(resolveGlassModeValue('native-acrylic')).toBe('native-acrylic')
    expect(resolveGlassModeValue('backdrop-glass' as GlassMode)).toBe('backdrop-glass')
  })
})

describe('computeBackdropVideoLayout', () => {
  it('anchors the display frame to the glass panel behind the shadow padding', () => {
    // Panel at (334, 170) with 40px padding → window at (294, 130).
    // The display origin is 334px left of and 170px above the panel origin.
    expect(computeBackdropVideoLayout(info(), 40)).toEqual({
      left: -334,
      top: -170,
      width: 1707,
      height: 1067
    })
  })

  it('is a pure screen-to-viewport offset when there is no padding', () => {
    const noPadding = info({ windowBounds: { x: 334, y: 170, width: 960, height: 600 } })
    expect(computeBackdropVideoLayout(noPadding, 0)).toEqual({
      left: -334,
      top: -170,
      width: 1707,
      height: 1067
    })
  })

  it('handles secondary displays with negative virtual-desktop origins', () => {
    const secondary = info({
      windowBounds: { x: -1556, y: -156, width: 1040, height: 680 },
      displayBounds: { x: -1920, y: -200, width: 1920, height: 1080 },
      displayId: 2
    })
    expect(computeBackdropVideoLayout(secondary, 56)).toEqual({
      left: -420,
      top: -100,
      width: 1920,
      height: 1080
    })
  })

  it('treats a non-finite padding as zero', () => {
    expect(computeBackdropVideoLayout(info(), Number.NaN).left).toBe(-294)
  })
})

describe('computeCursorPadOrigin', () => {
  const panel = { originX: 471, originY: 251, width: 1040, height: 680 }

  it('centers the lens on a cursor inside the panel', () => {
    expect(computeCursorPadOrigin({ x: 991, y: 591 }, panel, 120)).toEqual({
      left: 460,
      top: 280
    })
  })

  it('handles the panel edges inclusively and hides outside', () => {
    expect(computeCursorPadOrigin({ x: 471, y: 251 }, panel, 120)).toEqual({ left: -60, top: -60 })
    expect(computeCursorPadOrigin({ x: 1511, y: 931 }, panel, 120)).toEqual({ left: 980, top: 620 })
    expect(computeCursorPadOrigin({ x: 470, y: 591 }, panel, 120)).toBeNull()
    expect(computeCursorPadOrigin({ x: 991, y: 932 }, panel, 120)).toBeNull()
  })

  it('uses the panel origin rather than screen coordinates', () => {
    const secondary = { originX: -1500, originY: -100, width: 800, height: 600 }
    expect(computeCursorPadOrigin({ x: -1400, y: 0 }, secondary, 96)).toEqual({
      left: 52,
      top: 52
    })
  })
})
