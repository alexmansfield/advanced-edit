/**
 * Draws the app icon, a black dot on a white tile, and writes:
 *   build/icon.png      1024 px master
 *   build/icon.icns     the Mac icon electron-builder packages
 *   resources/icon.png  used for the Dock icon in development
 *
 * The tile follows Apple's icon grid: 824 px rounded square centred on a
 * 1024 px canvas, so it sits at the same size as other apps in the Dock.
 *
 * Usage: npm run make-icon
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const SIZE = 1024
const TILE = 824
const TILE_RADIUS = 185
const DOT_RADIUS = 180
/** Samples per pixel edge, for smooth anti-aliased curves. */
const SAMPLES = 4

const root = join(import.meta.dirname, '..')
const center = SIZE / 2

function insideTile(x, y) {
  const half = TILE / 2
  const dx = Math.max(Math.abs(x - center) - (half - TILE_RADIUS), 0)
  const dy = Math.max(Math.abs(y - center) - (half - TILE_RADIUS), 0)

  return dx * dx + dy * dy <= TILE_RADIUS * TILE_RADIUS
}

function insideDot(x, y) {
  return (x - center) ** 2 + (y - center) ** 2 <= DOT_RADIUS ** 2
}

const pixels = Buffer.alloc(SIZE * (SIZE * 4 + 1))

for (let y = 0; y < SIZE; y++) {
  const row = y * (SIZE * 4 + 1)
  pixels[row] = 0 // PNG filter: none

  for (let x = 0; x < SIZE; x++) {
    let tileHits = 0
    let dotHits = 0

    for (let sy = 0; sy < SAMPLES; sy++) {
      for (let sx = 0; sx < SAMPLES; sx++) {
        const px = x + (sx + 0.5) / SAMPLES
        const py = y + (sy + 0.5) / SAMPLES

        if (insideTile(px, py)) {
          tileHits++
          if (insideDot(px, py)) dotHits++
        }
      }
    }

    const total = SAMPLES * SAMPLES
    const alpha = tileHits / total
    // Within the tile, blend white towards black by how much of the pixel the dot covers.
    const shade = tileHits === 0 ? 255 : Math.round(255 * (1 - dotHits / tileHits))
    const offset = row + 1 + x * 4

    pixels[offset] = shade
    pixels[offset + 1] = shade
    pixels[offset + 2] = shade
    pixels[offset + 3] = Math.round(alpha * 255)
  }
}

const masterPath = join(root, 'build', 'icon.png')
writeFileSync(masterPath, png(SIZE, SIZE, pixels))
copyFileSync(masterPath, join(root, 'resources', 'icon.png'))

// Build the .icns from an iconset at Apple's standard sizes.
const workspace = mkdtempSync(join(tmpdir(), 'make-icon-'))
const iconset = join(workspace, 'icon.iconset')
mkdirSync(iconset)

for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const name = scale === 1 ? `icon_${size}x${size}.png` : `icon_${size}x${size}@2x.png`
    const pixelsWide = String(size * scale)
    execFileSync('sips', ['-z', pixelsWide, pixelsWide, masterPath, '--out', join(iconset, name)], {
      stdio: 'ignore'
    })
  }
}

execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(root, 'build', 'icon.icns')])
rmSync(workspace, { recursive: true, force: true })
console.log('Wrote build/icon.png, build/icon.icns and resources/icon.png')

/** Encode 8-bit RGBA rows (each prefixed with a filter byte) as a PNG. */
function png(width, height, rows) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8) // 8-bit, RGBA, deflate, no filter, no interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))

  return Buffer.concat([length, body, crc])
}

function crc32(buffer) {
  let crc = 0xffffffff

  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }

  return (crc ^ 0xffffffff) >>> 0
}
