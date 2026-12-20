// Single-phrase high-resolution texture atlas for WordBloom.
// Renders the user's phrase, individual words, and 2-3 word chunks into large cells
// (CELL 288 px, ATLAS_W 4096), shelf-packed, mipmapped, anisotropy 8.
//
// Dense-ink layout: every entry shares ONE font size and ONE baseline (derived from the full phrase),
// sized so the phrase's ascender-to-descender ink fills ~88% of the cell height. Words therefore carry
// far more ink per quad than before and sit on a consistent baseline within a row.

import * as THREE from 'three'
import { CONFIG } from '../config'
import { FONT_STACK, isRTLText } from './fonts'

export function sanitizePhrase(raw) {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, CONFIG.maxInputLength)
}

/**
 * Build atlas phrase entries:
 * - Full phrase (always first, marked isFull: true)
 * - Single-letter input repeats with spacing ("A  A  A")
 * - Every unique single word
 * - For phrases > 3 words, also 2- and 3-word chunks
 */
export function buildPhraseVariants(rawText) {
  const clean = sanitizePhrase(rawText) || 'WordBloom'
  const rtl = isRTLText(clean)

  const chars = [...clean]
  if (chars.length === 1) {
    const ch = chars[0]
    return {
      rtl,
      clean,
      items: [
        { text: `${ch}  ${ch}  ${ch}`, isFull: true },
        { text: `${ch}  ${ch}`, isFull: false },
        { text: ch, isFull: false },
      ],
    }
  }

  const words = clean.split(' ').filter(Boolean)
  const seen = new Set()
  const items = []
  const push = (text, isFull = false) => {
    if (!text || seen.has(text)) return
    seen.add(text)
    items.push({ text, isFull })
  }

  push(clean, true)

  if (words.length > 3) {
    for (let i = 0; i < words.length - 1; i++) push(`${words[i]} ${words[i + 1]}`, false)
    for (let i = 0; i < words.length - 2; i++) push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`, false)
  }
  if (words.length > 1) {
    for (const w of words) push(w, false)
  }

  return { rtl, clean, items }
}

export function buildAtlas(rawText, fontStack = FONT_STACK) {
  const { rtl, clean, items } = buildPhraseVariants(rawText)
  const CELL = CONFIG.atlasCell
  const PAD = CONFIG.atlasPad
  const ATLAS_W = CONFIG.atlasWidth
  const WEIGHT = CONFIG.atlasWeight

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  const setFont = (px) => {
    ctx.font = `normal ${WEIGHT} ${px}px ${fontStack}`
    ctx.direction = rtl ? 'rtl' : 'ltr'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
  }

  // 1. One font size for every entry: ascender-to-descender ink of the FULL phrase fills ~88% of the cell.
  const fullText = items[0].text
  const targetInkH = CELL - PAD * 1.2
  let px0 = Math.round(CELL * 0.7)
  for (let i = 0; i < 4; i++) {
    setFont(px0)
    const m = ctx.measureText(fullText)
    const inkH = Math.max(1, (m.actualBoundingBoxAscent || px0 * 0.75) + (m.actualBoundingBoxDescent || px0 * 0.2))
    px0 = Math.max(24, px0 * (targetInkH / inkH))
  }
  setFont(px0)
  const mFull = ctx.measureText(fullText)
  const asc = mFull.actualBoundingBoxAscent || px0 * 0.75
  const desc = mFull.actualBoundingBoxDescent || px0 * 0.2
  // shared baseline inside every cell: full-phrase ink box centred vertically
  const baseOffset = (CELL - (asc + desc)) / 2 + asc

  // 2. Measure every entry at the shared size (shrink only an entry that cannot fit the atlas width).
  const measured = items.map((item) => {
    let px = px0
    setFont(px)
    let m = ctx.measureText(item.text)
    const maxW = ATLAS_W - PAD * 2.5
    let inkW = Math.ceil((m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || m.width))
    if (inkW > maxW) {
      px = Math.max(18, px * (maxW / inkW) * 0.97)
      setFont(px)
      m = ctx.measureText(item.text)
      inkW = Math.ceil((m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || m.width))
    }
    const small = px / px0
    return { ...item, px, small, w: Math.min(ATLAS_W, Math.max(24, inkW) + PAD * 2) }
  })

  // 3. Shelf packing
  let x = 0
  let y = 0
  for (const e of measured) {
    if (x + e.w > ATLAS_W) {
      x = 0
      y += CELL
    }
    e.x = x
    e.y = y
    x += e.w
  }
  const H = THREE.MathUtils.ceilPowerOfTwo(Math.max(CELL, y + CELL))
  canvas.width = ATLAS_W
  canvas.height = H
  ctx.clearRect(0, 0, ATLAS_W, H)
  ctx.fillStyle = '#ffffff'

  const entries = measured.map((e, id) => {
    setFont(e.px)
    const m = ctx.measureText(e.text)
    const left = e.x + PAD + (m.actualBoundingBoxLeft || 0)
    // entries shrunk to fit the width keep their ink centred; the rest share the common baseline
    const base = e.small < 0.999
      ? e.y + CELL / 2 + ((m.actualBoundingBoxAscent || e.px * 0.72) - (m.actualBoundingBoxDescent || e.px * 0.2)) / 2
      : e.y + baseOffset
    ctx.fillText(e.text, left, base)
    return {
      id,
      text: e.text,
      isFull: e.isFull,
      aspect: e.w / CELL,
      // UV rect (u0, vBottom, u1, vTop) — texture uses default flipY = true
      uv: [e.x / ATLAS_W, 1 - (e.y + CELL) / H, (e.x + e.w) / ATLAS_W, 1 - e.y / H],
    }
  })

  const texture = new THREE.CanvasTexture(canvas)
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.anisotropy = 8
  texture.needsUpdate = true

  return { texture, entries, canvas, rtl, clean }
}
