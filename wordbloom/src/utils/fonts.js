// Aesthetic upright font stack for the words drawn on the flower.
// Playfair Display (upright, never italic) leads for Latin; Noto Sans families cover Devanagari,
// Bengali, Arabic, JP, SC and an emoji font, all shaped by the browser's own text shaper.

export const FONT_STACK =
  "'Playfair Display', 'Noto Sans Devanagari', 'Noto Sans Bengali', 'Noto Sans Arabic', 'Noto Sans JP', 'Noto Sans SC', 'Noto Sans', 'Noto Color Emoji', 'Segoe UI Emoji', 'Apple Color Emoji', serif"

const FAMILIES = [
  'Playfair Display',
  'Noto Sans',
  'Noto Sans Devanagari',
  'Noto Sans Bengali',
  'Noto Sans Arabic',
  'Noto Sans JP',
  'Noto Sans SC',
]

// Detect RTL scripts (Arabic, Hebrew, Syriac, Thaana, NKo)
const RTL_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/

export function isRTLText(text) {
  return RTL_RE.test(text || '')
}

export async function loadFontsForText(text) {
  if (typeof document === 'undefined' || !document.fonts?.load) return FONT_STACK
  const sample = (text || 'WordBloom').slice(0, 60)
  await Promise.allSettled(
    FAMILIES.map((fam) => document.fonts.load(`normal 600 96px "${fam}"`, sample))
  )
  await document.fonts.ready
  return FONT_STACK
}
