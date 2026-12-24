// Generates the small raster assets MistDock needs before a design pass:
// - resources/tray.png (32px, colored, Windows tray) + tray@2x.png (64px)
// - resources/icon.png (512px, placeholder app icon for the window / future packaging)
//
// No dependencies: encodes PNG directly with zlib.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.resolve(__dirname, '..', 'resources')
mkdirSync(outDir, { recursive: true })

// ---------- PNG encoding ----------

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

// ---------- SDF drawing helpers (normalized 0..1 coordinates) ----------

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const mix = (a, b, t) => a + (b - a) * t

function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r)
  const qy = Math.abs(py - cy) - (hh - r)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax
  const pay = py - ay
  const bax = bx - ax
  const bay = by - ay
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay || 1), 0, 1)
  return Math.hypot(pax - bax * h, pay - bay * h)
}

const M_POINTS = [
  [0.3, 0.7],
  [0.3, 0.3],
  [0.5, 0.52],
  [0.7, 0.3],
  [0.7, 0.7]
]
const M_STROKE = 0.092

function inM(x, y) {
  for (let i = 0; i < M_POINTS.length - 1; i++) {
    const [ax, ay] = M_POINTS[i]
    const [bx, by] = M_POINTS[i + 1]
    if (sdSegment(x, y, ax, ay, bx, by) <= M_STROKE / 2) return true
  }
  return false
}

/**
 * Draw the icon (blue rounded tile + white M) at 4x supersampling and
 * box-filter down to the target size.
 */
function renderIcon(size) {
  const ss = 4
  const big = size * ss
  const hi = Buffer.alloc(big * big * 4)

  for (let y = 0; y < big; y++) {
    for (let x = 0; x < big; x++) {
      const nx = (x + 0.5) / big
      const ny = (y + 0.5) / big
      const i = (y * big + x) * 4

      const tile = sdRoundRect(nx, ny, 0.5, 0.5, 0.46, 0.46, 0.26)
      if (tile <= 0) {
        // Diagonal light-blue gradient + a soft specular lift in the top-left.
        const t = clamp((nx + ny) / 2, 0, 1)
        let r = mix(160, 86, t)
        let g = mix(190, 108, t)
        let b = mix(255, 255, t)
        const sheen = clamp(1 - Math.hypot(nx - 0.28, ny - 0.2) / 0.6, 0, 1) * 0.35
        r = mix(r, 255, sheen)
        g = mix(g, 255, sheen)
        b = mix(b, 255, sheen)
        // Subtle inner rim at the bottom.
        const rim = clamp((tile + 0.06) / 0.06, 0, 1) * 0.22
        r *= 1 - rim * 0.35
        g *= 1 - rim * 0.3
        b *= 1 - rim * 0.1
        hi[i] = Math.round(clamp(r, 0, 255))
        hi[i + 1] = Math.round(clamp(g, 0, 255))
        hi[i + 2] = Math.round(clamp(b, 0, 255))
        hi[i + 3] = 255
      }

      if (inM(nx, ny)) {
        hi[i] = 255
        hi[i + 1] = 255
        hi[i + 2] = 255
        hi[i + 3] = 255
      }
    }
  }

  // Downsample in premultiplied alpha space.
  const out = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const i = ((y * ss + sy) * big + (x * ss + sx)) * 4
          const alpha = hi[i + 3] / 255
          r += hi[i] * alpha
          g += hi[i + 1] * alpha
          b += hi[i + 2] * alpha
          a += alpha
        }
      }
      const n = ss * ss
      const o = (y * size + x) * 4
      const alpha = a / n
      if (alpha > 0) {
        out[o] = Math.round(clamp(r / a, 0, 255))
        out[o + 1] = Math.round(clamp(g / a, 0, 255))
        out[o + 2] = Math.round(clamp(b / a, 0, 255))
      }
      out[o + 3] = Math.round(alpha * 255)
    }
  }
  return out
}

function writeIcon(file, size) {
  const rgba = renderIcon(size)
  const filePath = path.join(outDir, file)
  writeFileSync(filePath, encodePng(size, size, rgba))
  console.log(`generated ${file} (${size}x${size})`)
}

writeIcon('tray.png', 32)
writeIcon('tray@2x.png', 64)
writeIcon('icon.png', 512)

// ---------- Windows .ico (multi-size, PNG-compressed entries) ----------
// Used by electron-builder for the executable, installer and shortcuts.
// Each size is rendered from the same vector-ish definition (4x supersampled)
// instead of downscaling the 512px bitmap, so 16/24/32px stay crisp.

function encodeIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(entries.length, 4)
  const dir = Buffer.alloc(16 * entries.length)
  let offset = 6 + dir.length
  entries.forEach((entry, index) => {
    const o = index * 16
    dir[o] = entry.size >= 256 ? 0 : entry.size // 0 means 256
    dir[o + 1] = entry.size >= 256 ? 0 : entry.size
    dir[o + 2] = 0 // palette size
    dir[o + 3] = 0 // reserved
    dir.writeUInt16LE(1, o + 4) // colour planes
    dir.writeUInt16LE(32, o + 6) // bits per pixel
    dir.writeUInt32LE(entry.png.length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += entry.png.length
  })
  return Buffer.concat([header, dir, ...entries.map((entry) => entry.png)])
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const buildDir = path.resolve(__dirname, '..', 'build')
mkdirSync(buildDir, { recursive: true })
const icoEntries = icoSizes.map((size) => ({
  size,
  png: encodePng(size, size, renderIcon(size))
}))
writeFileSync(path.join(buildDir, 'icon.ico'), encodeIco(icoEntries))
console.log(`generated build/icon.ico (${icoSizes.join(', ')} px)`)
