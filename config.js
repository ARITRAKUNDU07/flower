/**
 * WordBloom — Global Configuration & Color/Lighting Utilities
 */

export const CONFIG = {
  // Adaptive word count bounds (automatically scaled by text length & device capability)
  minWords: 4000,
  maxWords: 14000,
  mobileWordFactor: 0.62,

  // Text constraints
  maxInputLength: 60,
  fontFamily: "'Inter', 'Noto Sans', 'Segoe UI Emoji', 'Apple Color Emoji', sans-serif",

  // Animation timings (milliseconds)
  introDurationMs: 7400,     // Total creation animation (~6–9 seconds)
  reverseDurationMs: 2100,   // Reverse scatter animation ("Create Another")
  bloomPulseMs: 1100,        // Soft bloom pulse at completion

  // Zoom & Pan limits
  minZoom: 0.5,
  maxZoom: 40.0,
  zoomWheelSensitivity: 0.0016,
  panInertia: 0.90,
  zoomEase: 0.16,

  // Level-of-detail threshold (effective screen px font size)
  lodTextThresholdPx: 2.3,

  // Interactive physics
  repelRadius: 95,           // Screen px radius for mouse/touch force field
  repelStrength: 24,
  springStiffness: 0.12,
  springDamping: 0.78,
  rippleSpeed: 520,          // World units per second
  rippleStrength: 28,
  rippleBandWidth: 75,

  // High-res PNG export size
  exportSizePx: 4096,

  // World coordinate system
  worldSize: 960,

  // 3D Lighting direction (top-left key light)
  lightDir: { x: -0.62, y: -0.72, z: 0.31 },
};

export const FLOWERS = [
  {
    id: 'sunflower',
    name: 'Sunflower',
    accent: '#ffc300',
    glow: 'rgba(255, 195, 0, 0.55)',
    tagline: 'Golden phyllotaxis',
  },
  {
    id: 'rose',
    name: 'Rose',
    accent: '#e6193c',
    glow: 'rgba(230, 25, 60, 0.55)',
    tagline: 'Crimson spiral',
  },
  {
    id: 'lily',
    name: 'Lily',
    accent: '#ff9ebb',
    glow: 'rgba(255, 158, 187, 0.55)',
    tagline: 'Blush recurved',
  },
  {
    id: 'orchid',
    name: 'Orchid',
    accent: '#d946ef',
    glow: 'rgba(217, 70, 239, 0.55)',
    tagline: 'Phalaenopsis bloom',
  },
  {
    id: 'lotus',
    name: 'Lotus',
    accent: '#ff6ba9',
    glow: 'rgba(255, 107, 169, 0.55)',
    tagline: 'Sacred layered',
  },
  {
    id: 'hibiscus',
    name: 'Hibiscus',
    accent: '#ff3d2e',
    glow: 'rgba(255, 61, 46, 0.55)',
    tagline: 'Tropical flame',
  },
  {
    id: 'cherry-blossom',
    name: 'Cherry Blossom',
    accent: '#ffb3c6',
    glow: 'rgba(255, 179, 198, 0.55)',
    tagline: 'Sakura branch',
  },
  {
    id: 'bird-of-paradise',
    name: 'Bird of Paradise',
    accent: '#ff7b00',
    glow: 'rgba(255, 123, 0, 0.55)',
    tagline: 'Exotic crest',
  },
  {
    id: 'tulip',
    name: 'Tulip',
    accent: '#ff477e',
    glow: 'rgba(255, 71, 126, 0.55)',
    tagline: 'Velvet chalice',
  },
];

/* ------------------------------------------------------------------
   Color & 3D Shading Helpers
------------------------------------------------------------------ */

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Sample a multi-stop RGB gradient at t in [0, 1].
 * stops: array of [r, g, b]
 */
export function sampleGradient(stops, t) {
  const u = clamp(t, 0, 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(u));
  const f = u - i;
  const a = stops[i];
  const b = stops[i + 1];
  return [
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f,
  ];
}

/**
 * Apply top-left 3D directional lighting, fold occlusion, specular highlight,
 * and subtle organic color jitter so every word feels alive against #000.
 */
export function shadeColor(rgb, nx, ny, nz, foldShadow = 0, specular = 0, rng = Math.random) {
  const L = CONFIG.lightDir;
  const dot = nx * L.x + ny * L.y + nz * L.z;
  // Ambient + diffuse lighting boosted for vivid look on black background
  let lum = 0.72 + clamp(dot, -0.55, 0.85) * 0.42;
  lum *= 1 - foldShadow * 0.48;

  // Slight organic per-word variation
  const jitter = (rng() - 0.5) * 16;
  const r = clamp(Math.round(rgb[0] * lum + specular * 95 + jitter), 12, 255);
  const g = clamp(Math.round(rgb[1] * lum + specular * 90 + jitter * 0.8), 10, 255);
  const b = clamp(Math.round(rgb[2] * lum + specular * 85 + jitter * 0.7), 10, 255);
  return [r, g, b];
}

/**
 * Deterministic seeded PRNG (Mulberry32) so flower geometry & previews are consistent
 */
export function createRng(seed = 1337) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
