// WordBloom Revision 2 — Central Configuration for Rose, Sunflower, and Lily.

export const CONFIG = {
  // Master timeline duration (seconds)
  duration: 9.0,
  reducedDuration: 3.0,

  // Input constraints
  maxInputLength: 60,

  // Atlas settings (razor-sharp up to 40x zoom)
  atlasWidth: 4096,
  atlasCell: 288,
  atlasPad: 28,
  atlasWeight: 600,

  // Photo-guided layout settings (Revision 2: 1280px analysis, up to 80k words, aspect <= 6 in petals)
  analysisSize: 1280,
  headDiameterWorld: 2.35,
  hMin: 0.0065,
  hMax: 0.024,
  maxPetalWordAspect: 6.0,
  streamlineSep: 0.80,
  targetWordsMin: 18000,
  targetWordsMax: 80000,
  mobileDensity: 0.45,
  adaptiveDropFactor: 0.85,
  adaptiveFrameMsLimit: 20,
  adaptiveWindowMs: 2000,

  // Colour calibration (ink now covers far more of each quad, so the gain is lower than before)
  inkGain: 1.22,
  saturationBoost: 0.12,
  contrastBoost: 1.08,
  lightnessJitter: 0.04,
  backSheetBrightness: 0.62,
  contourBrightness: 0.62,

  // Free camera & zoom controls
  fov: 38,
  near: 0.01,
  far: 250,
  minDistance: 0.10,
  maxDistanceFactor: 2.2,
  doubleClickZoom: 6.0,
  maxAzimuthDeg: 35,
  minPolarDeg: 55,
  maxPolarDeg: 125,

  // High-resolution PNG export
  exportSize: 4096,

  // Interactive force-field & ripple
  pointerRadiusFactor: 0.14,
  pointerStrength: 0.22,
  rippleSpeed: 2.8,
  rippleAmplitude: 0.16,
  rippleDuration: 1.8,
}

export const FLOWER_LIST = [
  {
    id: 'rose',
    name: 'Rose',
    tagline: 'Velvet crimson folds',
    dominantColor: '#b0122a',
    center: [0.505, 0.48],
    headRadius: 0.5,
    orientation: 'tensor',
    relief: 'rose',
    shadowTint: '#1e0105',
    highlightTint: '#ff7070',
    // Faithful deep crimson: minimal CLAHE/quant pull so the user's photo colours dominate
    claheMix: 0.08,
    quantMix: 0.10,
    splitShadow: 0.16,
    inkGain: 1.32,
    toneBands: ['#2a030a', '#7a0a1c', '#c4122a', '#e8283a', '#ff8a8a', '#ffd2cc'],
  },
  {
    id: 'sunflower',
    name: 'Sunflower',
    tagline: 'Fibonacci 34/55 spiral',
    dominantColor: '#f5b800',
    center: [0.5, 0.49],
    headRadius: 0.40,
    orientation: 'mix',
    relief: 'sunflower',
    shadowTint: '#2b1709',
    highlightTint: '#fff0a0',
    toneBands: ['#1c0f06', '#4a2a0f', '#9c6212', '#d9820a', '#f5b800', '#ffd93a', '#ffe266'],
  },
  {
    id: 'lily',
    name: 'Lily',
    tagline: 'Stargazer pink & white',
    dominantColor: '#d91e56',
    center: [0.5, 0.50],
    headRadius: 0.16,
    orientation: 'radial',
    relief: 'recurve',
    shadowTint: '#4a0618',
    highlightTint: '#ffffff',
    toneBands: ['#6b0a26', '#9e123c', '#cd2558', '#e6638c', '#f4a8c0', '#f7f4f6'],
  },
]

export const FLOWER_BY_ID = Object.fromEntries(FLOWER_LIST.map((f) => [f.id, f]))
