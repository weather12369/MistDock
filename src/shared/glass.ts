import type { GlassMode } from './types'

export const GLASS_MODES: readonly GlassMode[] = [
  'backdrop-glass',
  'transparent-acrylic',
  'native-acrylic',
  'css-fallback'
]

/** Default: a transparent window that blurs a live capture of the desktop behind it. */
export const DEFAULT_GLASS_MODE: GlassMode = 'backdrop-glass'

/**
 * Resolves the `MISTDOCK_GLASS_MODE` override. Unknown or empty values fall
 * back to the default liquid-glass implementation.
 */
export function resolveGlassModeValue(requested: string | undefined | null): GlassMode {
  const value = typeof requested === 'string' ? requested.trim() : ''
  return (GLASS_MODES as readonly string[]).includes(value) ? (value as GlassMode) : DEFAULT_GLASS_MODE
}
