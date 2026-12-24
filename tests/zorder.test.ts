import { describe, expect, it } from 'vitest'
import { getNativeZOrder, readHwnd } from '../src/main/native/zorder'

describe('native z-order helper', () => {
  it('decodes 64-bit and 32-bit window handles from Electron buffers', () => {
    const h64 = Buffer.alloc(8)
    h64.writeBigUInt64LE(0x0000123456789abcn)
    expect(readHwnd(h64)).toBe(0x0000123456789abcn)

    const h32 = Buffer.alloc(4)
    h32.writeUInt32LE(0x00c0ffee)
    expect(readHwnd(h32)).toBe(0x00c0ffeen)
  })

  it('loads user32 and refuses an invalid window', () => {
    const zorder = getNativeZOrder()
    expect(zorder.available).toBe(true)
    expect(zorder.isTopmost(0n)).toBe(false)
    expect(zorder.raise(0n)).toBe(false)
    zorder.stopGuard()
  })
})
