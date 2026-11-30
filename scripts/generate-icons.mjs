// Génère les icônes PWA (PNG) sans dépendance : fond vert + trois barres montantes.
// Usage : node scripts/generate-icons.mjs
import { writeFileSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'

const GREEN = [0x00, 0xa1, 0x55]
const WHITE = [0xff, 0xff, 0xff]

// Barres en coordonnées unitaires [0, 1] (x, largeur, bas, hauteur).
const BARS = [
  { x: 0.26, w: 0.12, bottom: 0.74, h: 0.22 },
  { x: 0.44, w: 0.12, bottom: 0.74, h: 0.34 },
  { x: 0.62, w: 0.12, bottom: 0.74, h: 0.48 }
]

function insideRoundedSquare(x, y, radius) {
  const cx = Math.min(Math.max(x, radius), 1 - radius)
  const cy = Math.min(Math.max(y, radius), 1 - radius)
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2
}

function insideBars(x, y, scale) {
  // Mise à l'échelle autour du centre (zone de sécurité des icônes « maskable »).
  const ux = (x - 0.5) / scale + 0.5
  const uy = (y - 0.5) / scale + 0.5
  return BARS.some(b => ux >= b.x && ux <= b.x + b.w && uy <= b.bottom && uy >= b.bottom - b.h)
}

function render(size, { radius, glyphScale }) {
  const SS = 4 // sur-échantillonnage pour l'anticrénelage
  const rows = []
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4) // octet de filtre (0) + RGBA
    for (let px = 0; px < size; px++) {
      let bg = 0
      let fg = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size
          const y = (py + (sy + 0.5) / SS) / size
          if (radius === 0 || insideRoundedSquare(x, y, radius)) {
            bg++
            if (insideBars(x, y, glyphScale)) fg++
          }
        }
      }
      const total = SS * SS
      const alpha = bg / total
      const mix = bg === 0 ? 0 : fg / bg
      const o = 1 + px * 4
      for (let c = 0; c < 3; c++) {
        row[o + c] = Math.round(GREEN[c] * (1 - mix) + WHITE[c] * mix)
      }
      row[o + 3] = Math.round(alpha * 255)
    }
    rows.push(row)
  }
  return encodePng(size, size, Buffer.concat(rows))
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function encodePng(width, height, raw) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // profondeur
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const out = new URL('../public/', import.meta.url)
const icons = [
  ['pwa-192x192.png', 192, { radius: 0.22, glyphScale: 1 }],
  ['pwa-512x512.png', 512, { radius: 0.22, glyphScale: 1 }],
  ['pwa-maskable-512x512.png', 512, { radius: 0, glyphScale: 0.8 }],
  ['apple-touch-icon.png', 180, { radius: 0, glyphScale: 0.9 }]
]
for (const [name, size, opts] of icons) {
  writeFileSync(new URL(name, out), render(size, opts))
  console.log(`✔ public/${name}`)
}
