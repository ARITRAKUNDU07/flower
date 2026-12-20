/**
 * WordBloom — Parametric Flower Geometry & Flow-Line Word Placement
 *
 * Every flower is built mathematically (Bezier contours, polar envelopes,
 * golden-angle 137.5° phyllotaxis, spiral rose layering) and filled along
 * organic vein/contour flow lines using a spatial hash grid to prevent
 * messy overlap while keeping text legible at up to 40x zoom.
 */

import { CONFIG, hexToRgb, sampleGradient, shadeColor, lerp, clamp, createRng } from './config.js';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // ~137.507764° in radians

/* ------------------------------------------------------------------
   Text Sanitization & Adaptive Word Sizing
------------------------------------------------------------------ */

export function sanitizeText(raw) {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, CONFIG.maxInputLength);
  return cleaned;
}

/**
 * Measure approximate width-to-height aspect ratio of the user's text
 * (works with Latin, Hindi, Bengali, CJK, and emoji).
 */
let _measureCtx = null;
export function measureTextAspect(text) {
  if (!_measureCtx) {
    const c = document.createElement('canvas');
    _measureCtx = c.getContext('2d');
  }
  _measureCtx.font = `600 20px ${CONFIG.fontFamily}`;
  const w = _measureCtx.measureText(text).width;
  return clamp(w / 20, 0.75, 22);
}

/**
 * Compute adaptive font-size scale & density budget based on text length
 * and device capability so word counts stay within 4,000–14,000.
 */
function computeLayoutProfile(text, preview = false) {
  const displayText = text.length <= 2 ? `${text} ` : text;
  const aspect = measureTextAspect(displayText);
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;

  if (preview) {
    return {
      displayText: text || '✿',
      aspect: Math.min(aspect, 4),
      sizeScale: 1.45,
      density: 0.24,
      maxPoints: 650,
    };
  }

  // Longer sentences scale font slightly smaller so words trace curves cleanly
  const lengthFactor = clamp(1.18 - Math.log2(Math.max(1.5, aspect)) * 0.19, 0.44, 1.15);
  const deviceFactor = isMobile ? CONFIG.mobileWordFactor : 1.0;

  // Target total points: 4,000–14,000 adaptive
  const targetMax = Math.round(
    clamp(lerp(CONFIG.maxWords, CONFIG.minWords, clamp((aspect - 1.5) / 14, 0, 1)) * deviceFactor,
      CONFIG.minWords * deviceFactor,
      CONFIG.maxWords)
  );

  return {
    displayText,
    aspect,
    sizeScale: lengthFactor,
    density: deviceFactor,
    maxPoints: targetMax,
  };
}

/* ------------------------------------------------------------------
   Spatial Hash Grid for Non-Messy Word Placement
------------------------------------------------------------------ */

class SpatialGrid {
  constructor(cellSize = 10) {
    this.cellSize = cellSize;
    this.cells = new Map();
  }

  _key(cx, cy) {
    return ((cx + 4096) << 13) | (cy + 4096);
  }

  /**
   * Returns true if (x, y) is far enough from existing points in neighboring cells.
   * allowOverlap in [0..1] lets dense centers/folds pack slightly tighter.
   */
  canPlace(x, y, radius, allowOverlap = 0) {
    const minDist = radius * (1 - allowOverlap * 0.48);
    const minDistSq = minDist * minDist;
    const cs = this.cellSize;
    const cx = Math.floor(x / cs);
    const cy = Math.floor(y / cs);
    const span = Math.max(1, Math.ceil(minDist / cs));

    for (let dx = -span; dx <= span; dx++) {
      for (let dy = -span; dy <= span; dy++) {
        const bucket = this.cells.get(this._key(cx + dx, cy + dy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 3) {
          const px = bucket[i];
          const py = bucket[i + 1];
          const pr = bucket[i + 2];
          const ddx = x - px;
          const ddy = y - py;
          const req = Math.max(minDist, pr * (1 - allowOverlap * 0.45));
          if (ddx * ddx + ddy * ddy < req * req) return false;
        }
      }
    }
    return true;
  }

  insert(x, y, radius) {
    const cs = this.cellSize;
    const key = this._key(Math.floor(x / cs), Math.floor(y / cs));
    let bucket = this.cells.get(key);
    if (!bucket) {
      bucket = [];
      this.cells.set(key, bucket);
    }
    bucket.push(x, y, radius);
  }
}

/* ------------------------------------------------------------------
   Shared Botanical Palettes
------------------------------------------------------------------ */

const STEM_PALETTE = [hexToRgb('#1b5e20'), hexToRgb('#2e7d32'), hexToRgb('#43a047'), hexToRgb('#66bb6a')];
const LEAF_PALETTE = [hexToRgb('#144a18'), hexToRgb('#256d29'), hexToRgb('#388e3c'), hexToRgb('#66bb6a')];
const BRANCH_PALETTE = [hexToRgb('#2d190e'), hexToRgb('#4e2e1a'), hexToRgb('#6d4329'), hexToRgb('#8b5a3c')];

/* ------------------------------------------------------------------
   Reusable Parametric Builder Context
------------------------------------------------------------------ */

class FlowerBuilder {
  constructor(profile, seed) {
    this.profile = profile;
    this.rng = createRng(seed);
    this.grid = new SpatialGrid(9);
    this.points = [];
    this.wordSpanFactor = clamp(Math.sqrt(profile.aspect) * 0.58, 0.72, 2.35);
  }

  addWord(x, y, rot, size, rgb, phase, opts = {}) {
    if (this.points.length >= this.profile.maxPoints) return false;

    const finalSize = clamp(size * this.profile.sizeScale, 2.1, 18);
    const radius = finalSize * (opts.tight ? 0.52 : 0.72) * (opts.aspectWeight ?? this.wordSpanFactor * 0.65);

    if (!opts.ignoreGrid) {
      if (!this.grid.canPlace(x, y, radius, opts.overlap ?? 0)) return false;
      this.grid.insert(x, y, radius);
    }

    // Normalize rotation so text is never upside-down when reading left-to-right
    let r = rot;
    while (r > Math.PI) r -= Math.PI * 2;
    while (r < -Math.PI) r += Math.PI * 2;
    if (r > Math.PI * 0.5) r -= Math.PI;
    else if (r < -Math.PI * 0.5) r += Math.PI;

    // Wind sway amplitude grows smoothly from bottom of stem (y=+420) to flower head (y=-280)
    const swayAmp = opts.swayAmp ?? clamp((400 - y) / 680, 0, 1) * 1.0;

    this.points.push({
      x,
      y,
      rot: r,
      size: finalSize,
      r: rgb[0],
      g: rgb[1],
      b: rgb[2],
      alpha: opts.alpha ?? 0.94,
      phase: clamp(phase, 0, 1),
      glow: opts.glow ? 1 : 0,
      swayAmp,
    });
    return true;
  }

  /**
   * Cubic Bezier stem filled with parallel contour-following text streams.
   */
  fillStem(p0, p1, p2, p3, widthBase, widthTop, palette = STEM_PALETTE, phaseStart = 0.0, phaseEnd = 0.16) {
    const steps = Math.round(78 * this.profile.density);
    const strands = Math.max(3, Math.round(widthBase / 3.4));

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x;
      const y = mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y;

      const dx = 3 * mt * mt * (p1.x - p0.x) + 6 * mt * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x);
      const dy = 3 * mt * mt * (p1.y - p0.y) + 6 * mt * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y);
      const angle = Math.atan2(dy, dx);
      const nx = -Math.sin(angle);
      const ny = Math.cos(angle);
      const halfW = lerp(widthBase, widthTop, t) * 0.5;

      for (let s = 0; s < strands; s++) {
        const u = strands === 1 ? 0 : (s / (strands - 1)) * 2 - 1;
        const px = x + nx * u * halfW + (this.rng() - 0.5) * 1.2;
        const py = y + ny * u * halfW + (this.rng() - 0.5) * 1.2;

        // Cylindrical normal across stem width
        const baseRgb = sampleGradient(palette, clamp(0.25 + (1 - Math.abs(u)) * 0.4 + t * 0.25, 0, 1));
        const lit = shadeColor(baseRgb, nx * u, ny * u, Math.sqrt(Math.max(0.1, 1 - u * u)), 0, u < -0.5 ? 0.18 : 0, this.rng);
        const size = lerp(5.4, 4.2, Math.abs(u));
        this.addWord(px, py, angle, size, lit, lerp(phaseStart, phaseEnd, t), {
          overlap: 0.28,
          tight: true,
        });
      }
    }
  }

  /**
   * Parametric leaf (shapes: 'heart', 'lance', 'serrated', 'round')
   * with midrib and branching lateral vein flow lines.
   */
  fillLeaf(opts) {
    const {
      bx, by, angle, length, width,
      shape = 'lance',
      curve = 0.25,
      palette = LEAF_PALETTE,
      phaseStart = 0.08,
      phaseEnd = 0.22,
    } = opts;

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const uCount = Math.max(7, Math.round((width / 6.2) * this.profile.density));
    const tSteps = Math.max(16, Math.round((length / 5.5) * this.profile.density));

    for (let iu = 0; iu < uCount; iu++) {
      const u = (iu / (uCount - 1)) * 2 - 1; // -1..1 across leaf width
      for (let it = 0; it <= tSteps; it++) {
        const t = it / tSteps;
        if (t < 0.02 || t > 0.99) continue;

        let env;
        if (shape === 'heart') {
          // Heart-shaped sunflower leaf: wide lobed base, pointed tip
          env = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.75) * (1 + 0.35 * Math.exp(-t * 5));
        } else if (shape === 'serrated') {
          // Rose leaf with serrated edge modulation
          const saw = 1 + 0.12 * Math.sin(t * Math.PI * 16);
          env = Math.sin(Math.PI * Math.pow(t, 0.78)) * saw;
        } else if (shape === 'round') {
          // Broad circular lotus pad
          env = Math.sqrt(Math.max(0, 1 - Math.pow(t * 2 - 1, 2)));
        } else {
          // Lance-shaped (lily, tulip, orchid)
          env = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.85);
        }

        const lx = t * length;
        const bend = curve * length * t * t;
        const ly = bend + u * env * width * 0.5;

        // Tangent along vein flow line
        const dt = 0.02;
        const t2 = Math.min(1, t + dt);
        const lx2 = t2 * length;
        const ly2 = curve * length * t2 * t2 + u * env * width * 0.5;
        // Slight outward chevron angle for lateral veins
        const veinAngle = Math.atan2(ly2 - ly, lx2 - lx) + u * 0.22 * (1 - t * 0.5);

        const wx = bx + lx * cosA - ly * sinA;
        const wy = by + lx * sinA + ly * cosA;
        const worldRot = angle + veinAngle;

        // Highlight midrib & veins
        const isMidrib = Math.abs(u) < 0.14;
        const gradT = clamp(0.15 + t * 0.45 + (isMidrib ? 0.32 : (1 - Math.abs(u)) * 0.2), 0, 1);
        const baseRgb = sampleGradient(palette, gradT);
        const nx = (wx - bx) / Math.max(40, length);
        const ny = (wy - by) / Math.max(40, length);
        const lit = shadeColor(baseRgb, nx * 0.7, ny * 0.7 - 0.3, 0.65, Math.abs(u) * 0.2, isMidrib ? 0.22 : 0, this.rng);
        const size = lerp(5.8, 3.2, Math.abs(u) * 0.6 + t * 0.4);

        this.addWord(wx, wy, worldRot, size, lit, lerp(phaseStart, phaseEnd, t), {
          overlap: 0.22,
        });
      }
    }
  }

  /**
   * Parametric Petal Generator along curved vein flow lines.
   * Supports pointed/rounded/notched/ruffled envelopes, 3D lighting, fold shadow,
   * specular rim words, and optional speckles (for Lily).
   */
  fillPetalFlow(opts) {
    const {
      bx, by, angle, length, width,
      curve = 0.0,
      power = 0.78,           // Controls widest point along petal
      tipSharpness = 1.0,     // >1 sharper tip, <1 rounder tip
      notch = 0,              // >0 creates Sakura emarginate tip notch
      ruffle = 0,             // >0 creates ruffled wave edges (Hibiscus, Orchid)
      palette,
      specklePalette = null,
      speckleChance = 0,
      phaseStart = 0.35,
      phaseEnd = 0.75,
      foldShadow = 0.0,       // Extra shadow for inner/underneath petals
      sizeBase = 6.2,
      sizeTip = 3.0,
      overlap = 0.24,
      radialLines = null,
      tStepsOverride = null,
    } = opts;

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const uCount = radialLines ?? Math.max(7, Math.round((width / 5.2) * this.profile.density));
    const tSteps = tStepsOverride ?? Math.max(18, Math.round((length / 4.8) * this.profile.density));

    for (let iu = 0; iu < uCount; iu++) {
      const u = uCount === 1 ? 0 : (iu / (uCount - 1)) * 2 - 1; // -1..1
      for (let it = 0; it <= tSteps; it++) {
        const t = it / tSteps;
        if (t < 0.03) continue;

        // Petal tip notch (Cherry Blossom)
        if (notch > 0 && t > 1 - notch && Math.abs(u) < 0.28 * ((t - (1 - notch)) / notch + 0.35)) {
          continue;
        }

        // Width envelope W(t)
        let env = Math.pow(Math.sin(Math.PI * Math.pow(t, power)), tipSharpness);
        if (ruffle > 0) {
          env *= 1 + ruffle * Math.sin(t * Math.PI * 7 + u * 3.2) * Math.pow(t, 1.1);
        }
        if (env < 0.04) continue;

        const lx = t * length;
        const bend = curve * length * t * t;
        const ly = bend + u * env * width * 0.5;

        // Compute tangent along this flow line
        const dt = 0.025;
        const t2 = Math.min(1, t + dt);
        let env2 = Math.pow(Math.sin(Math.PI * Math.pow(t2, power)), tipSharpness);
        const lx2 = t2 * length;
        const ly2 = curve * length * t2 * t2 + u * env2 * width * 0.5;
        const localAngle = Math.atan2(ly2 - ly, lx2 - lx);

        const wx = bx + lx * cosA - ly * sinA;
        const wy = by + lx * sinA + ly * cosA;
        const worldRot = angle + localAngle;

        // Color sampled along petal length & slight edge brightening
        let baseRgb = sampleGradient(palette, clamp(t * 0.92 + Math.abs(u) * 0.08, 0, 1));
        let isSpeckle = false;
        if (specklePalette && speckleChance > 0 && t > 0.12 && t < 0.72 && Math.abs(u) < 0.75) {
          if (this.rng() < speckleChance) {
            baseRgb = sampleGradient(specklePalette, this.rng());
            isSpeckle = true;
          }
        }

        // 3D normal from petal curvature & global angle
        const nx = cosA * (0.4 + t * 0.4) - sinA * u * 0.6;
        const ny = sinA * (0.4 + t * 0.4) + cosA * u * 0.6;
        const nz = Math.sqrt(Math.max(0.15, 1 - u * u * 0.55));

        // Base fold occlusion + rim specular highlight on top-left lit edges
        const baseOcclusion = Math.exp(-t * 5.2) * 0.42 + foldShadow;
        const rimLit = Math.abs(u) > 0.82 && (nx * CONFIG.lightDir.x + ny * CONFIG.lightDir.y) > 0.08;
        const spec = rimLit ? 0.55 * (0.4 + t * 0.6) : 0;

        const lit = isSpeckle
          ? shadeColor(baseRgb, nx, ny, nz, 0.05, 0, this.rng)
          : shadeColor(baseRgb, nx, ny, nz, baseOcclusion, spec, this.rng);

        // Larger toward center/mid-base, smaller toward tip & edges
        const size = lerp(sizeBase, sizeTip, t * 0.68 + Math.abs(u) * 0.32);

        this.addWord(wx, wy, worldRot, size, lit, lerp(phaseStart, phaseEnd, t), {
          overlap,
          glow: spec > 0.32,
        });
      }
    }
  }

  /**
   * Golden-angle Fibonacci phyllotaxis disc (Sunflower center, Lotus seed pod).
   * r(i) = R * sqrt(i / N), theta(i) = i * 137.507764°
   */
  fillPhyllotaxis(cx, cy, radius, count, palette, highlightRgb, phaseStart = 0.78, phaseEnd = 0.94, opts = {}) {
    const n = Math.round(count * this.profile.density);
    for (let i = 0; i < n; i++) {
      const f = i / n;
      const r = radius * Math.sqrt(f);
      const theta = i * GOLDEN_ANGLE;
      const x = cx + Math.cos(theta) * r;
      const y = cy + Math.sin(theta) * r;

      const isHighlight = highlightRgb && this.rng() < (opts.highlightChance ?? 0.07) && f > 0.25;
      const baseRgb = isHighlight ? highlightRgb : sampleGradient(palette, f);

      // Dome normal for 3D spherical disc shading
      const nx = (x - cx) / Math.max(1, radius);
      const ny = (y - cy) / Math.max(1, radius);
      const nz = Math.sqrt(Math.max(0.1, 1 - f));
      const lit = shadeColor(baseRgb, nx, ny, nz, (1 - nz) * 0.22, isHighlight ? 0.45 : 0, this.rng);

      const size = lerp(opts.centerSize ?? 5.6, opts.edgeSize ?? 3.3, f);
      this.addWord(x, y, theta + Math.PI * 0.5, size, lit, lerp(phaseStart, phaseEnd, f), {
        overlap: opts.overlap ?? 0.35,
        tight: true,
        glow: isHighlight,
      });
    }
  }

  /**
   * Curved stamen filament + glowing pollen anther tip.
   */
  fillStamen(bx, by, angle, length, curve, filamentPalette, antherPalette, phaseStart = 0.80, phaseEnd = 0.94) {
    const steps = Math.max(10, Math.round(20 * this.profile.density));
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    let tipX = bx;
    let tipY = by;
    let tipAngle = angle;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const lx = t * length;
      const ly = curve * length * t * t;
      const wx = bx + lx * cosA - ly * sinA;
      const wy = by + lx * sinA + ly * cosA;
      tipX = wx;
      tipY = wy;
      tipAngle = angle + Math.atan2(2 * curve * length * t, length);

      const rgb = shadeColor(sampleGradient(filamentPalette, t), -0.3, -0.4, 0.8, 0, 0.1, this.rng);
      this.addWord(wx, wy, tipAngle, lerp(3.4, 2.7, t), rgb, lerp(phaseStart, phaseEnd - 0.03, t), {
        overlap: 0.4,
        tight: true,
      });
    }

    // Pollen anther head (small cluster of glowing words)
    const antherCount = Math.max(4, Math.round(9 * this.profile.density));
    for (let k = 0; k < antherCount; k++) {
      const a = (k / antherCount) * Math.PI * 2;
      const rad = 2.5 + this.rng() * 6.5;
      const ax = tipX + Math.cos(a) * rad * 1.4;
      const ay = tipY + Math.sin(a) * rad * 0.8;
      const rgb = shadeColor(sampleGradient(antherPalette, this.rng()), -0.4, -0.5, 0.75, 0, 0.35, this.rng);
      this.addWord(ax, ay, tipAngle + Math.PI * 0.5, 3.8, rgb, phaseEnd, {
        overlap: 0.45,
        tight: true,
        glow: true,
      });
    }
  }
}

/* ------------------------------------------------------------------
   Per-Flower Parametric Generators (9 Distinct Flowers)
------------------------------------------------------------------ */

/**
 * 1. SUNFLOWER
 * Dense Fibonacci-spiral dark brown/black disc (#3b2314 -> #1a0f08) with golden highlights,
 * 2 staggered layers of long golden-yellow petals (#ffd000 -> #ff9f00),
 * sturdy green stem and 2 large heart-shaped veined leaves.
 */
function buildSunflower(b) {
  const cx = 0;
  const cy = -115;

  // Stem & heart-shaped leaves
  b.fillStem({ x: -12, y: 425 }, { x: -24, y: 260 }, { x: 18, y: 80 }, { x: cx, y: cy + 70 }, 26, 20, STEM_PALETTE, 0.0, 0.16);
  b.fillLeaf({ bx: -8, by: 235, angle: 2.52, length: 165, width: 120, shape: 'heart', curve: -0.18, phaseStart: 0.09, phaseEnd: 0.22 });
  b.fillLeaf({ bx: 4, by: 165, angle: 0.55, length: 155, width: 112, shape: 'heart', curve: 0.18, phaseStart: 0.12, phaseEnd: 0.24 });

  // Outer petal ring (20 petals, deeper amber-gold)
  const outerPalette = [hexToRgb('#e87a00'), hexToRgb('#ff9f00'), hexToRgb('#ffc300'), hexToRgb('#ffe566')];
  const innerPalette = [hexToRgb('#ff9500'), hexToRgb('#ffb703'), hexToRgb('#ffd000'), hexToRgb('#fff199')];

  const outerCount = 20;
  for (let i = 0; i < outerCount; i++) {
    const a = (i / outerCount) * Math.PI * 2 + 0.08;
    const len = 178 + Math.sin(i * 2.3) * 14;
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * 76,
      by: cy + Math.sin(a) * 76,
      angle: a,
      length: len,
      width: 44,
      curve: Math.sin(i * 1.7) * 0.06,
      power: 0.72,
      tipSharpness: 1.15,
      palette: outerPalette,
      phaseStart: 0.30,
      phaseEnd: 0.56,
      foldShadow: 0.18,
      sizeBase: 5.5,
      sizeTip: 2.9,
      radialLines: 7,
    });
  }

  // Inner staggered petal ring (20 brighter golden petals)
  const innerCount = 20;
  for (let i = 0; i < innerCount; i++) {
    const a = ((i + 0.5) / innerCount) * Math.PI * 2 + 0.08;
    const len = 160 + Math.cos(i * 1.9) * 12;
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * 72,
      by: cy + Math.sin(a) * 72,
      angle: a,
      length: len,
      width: 42,
      curve: Math.cos(i * 2.1) * 0.05,
      power: 0.74,
      tipSharpness: 1.2,
      palette: innerPalette,
      phaseStart: 0.52,
      phaseEnd: 0.78,
      foldShadow: 0.0,
      sizeBase: 5.7,
      sizeTip: 3.0,
      radialLines: 7,
    });
  }

  // Fibonacci phyllotaxis seed disc center
  const discPalette = [hexToRgb('#1a0f08'), hexToRgb('#2a180d'), hexToRgb('#3b2314'), hexToRgb('#5c3416')];
  b.fillPhyllotaxis(cx, cy, 88, 1750, discPalette, hexToRgb('#ffcc33'), 0.78, 0.96, {
    highlightChance: 0.11,
    centerSize: 5.2,
    edgeSize: 3.4,
    overlap: 0.42,
  });
}

/**
 * 2. ROSE
 * Tightly spiraled layered petals (golden-angle phyllotaxis spiral) from
 * deep crimson center (#7a0019) to vivid red (#d90429) to soft pink-red rims,
 * green sepals, thorned green stem, and serrated leaves.
 */
function buildRose(b) {
  const cx = 0;
  const cy = -110;

  // Stem + thorns + serrated leaves
  b.fillStem({ x: -8, y: 425 }, { x: 18, y: 260 }, { x: -16, y: 110 }, { x: cx, y: cy + 95 }, 20, 14, STEM_PALETTE, 0.0, 0.16);
  b.fillLeaf({ bx: -6, by: 230, angle: 2.58, length: 140, width: 64, shape: 'serrated', curve: -0.15, phaseStart: 0.08, phaseEnd: 0.20 });
  b.fillLeaf({ bx: 5, by: 165, angle: 0.48, length: 135, width: 62, shape: 'serrated', curve: 0.15, phaseStart: 0.11, phaseEnd: 0.22 });

  // Small thorns along stem
  const thornRgb = hexToRgb('#5a7d32');
  for (const [tx, ty, ta] of [[-4, 300, 2.7], [5, 210, 0.35], [-7, 130, 2.8]]) {
    for (let k = 0; k < 5; k++) {
      b.addWord(tx + Math.cos(ta) * k * 4.5, ty + Math.sin(ta) * k * 4.5, ta, 3.6 - k * 0.35, thornRgb, 0.18, { overlap: 0.4, tight: true });
    }
  }

  // Green sepals underneath rose bloom
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * 0.2 + (i / 4) * Math.PI * 0.6;
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * 58,
      by: cy + 52 + Math.sin(a) * 24,
      angle: a,
      length: 76,
      width: 24,
      curve: 0.14,
      palette: STEM_PALETTE,
      phaseStart: 0.22,
      phaseEnd: 0.32,
      sizeBase: 4.5,
      sizeTip: 2.6,
      radialLines: 5,
    });
  }

  // Spiraled rose petals (outer to inner build order)
  const outerRose = [hexToRgb('#8a001e'), hexToRgb('#c90428'), hexToRgb('#e61c3d'), hexToRgb('#ff6b8b')];
  const midRose = [hexToRgb('#6e0017'), hexToRgb('#b30024'), hexToRgb('#d90429'), hexToRgb('#ff4d6d')];
  const innerRose = [hexToRgb('#4d0010'), hexToRgb('#7a0019'), hexToRgb('#a80222'), hexToRgb('#d90429')];

  // Outer wide petals (8)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI * 0.5;
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * 48,
      by: cy + Math.sin(a) * 46,
      angle: a,
      length: 145,
      width: 118,
      curve: 0.12,
      power: 0.62,
      tipSharpness: 0.65,
      palette: outerRose,
      phaseStart: 0.32,
      phaseEnd: 0.54,
      foldShadow: 0.16,
      sizeBase: 5.8,
      sizeTip: 3.1,
      radialLines: 11,
      overlap: 0.28,
    });
  }

  // Middle cupped spiral petals (10)
  for (let i = 0; i < 10; i++) {
    const a = i * GOLDEN_ANGLE + 0.4;
    const rad = 32 + (i / 10) * 26;
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * rad,
      by: cy + Math.sin(a) * rad,
      angle: a + 0.35,
      length: 108,
      width: 88,
      curve: 0.22,
      power: 0.64,
      tipSharpness: 0.68,
      palette: midRose,
      phaseStart: 0.52,
      phaseEnd: 0.76,
      foldShadow: 0.22,
      sizeBase: 5.5,
      sizeTip: 3.0,
      radialLines: 9,
      overlap: 0.32,
    });
  }

  // Tight crimson spiral heart (Logarithmic spiral flow lines)
  const heartRings = 11;
  for (let rIdx = 0; rIdx < heartRings; rIdx++) {
    const f = rIdx / heartRings;
    const radius = lerp(64, 7, f);
    const steps = Math.max(14, Math.round((46 - f * 24) * b.profile.density));
    const startA = rIdx * 1.15;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const a = startA + t * Math.PI * 1.75;
      const rad = radius * (1 - t * 0.24);
      const x = cx + Math.cos(a) * rad;
      const y = cy + Math.sin(a) * rad * 0.94;
      const isRim = t > 0.72;
      const baseRgb = sampleGradient(innerRose, clamp(0.15 + (1 - f) * 0.55 + (isRim ? 0.3 : 0), 0, 1));
      const lit = shadeColor(baseRgb, Math.cos(a), Math.sin(a), 0.7, f * 0.28, isRim ? 0.42 : 0, b.rng);
      b.addWord(x, y, a + Math.PI * 0.5, lerp(5.4, 3.3, f), lit, lerp(0.76, 0.95, f), {
        overlap: 0.38,
        tight: true,
        glow: isRim,
      });
    }
  }
}

/**
 * 3. LILY
 * 6 graceful recurved petals (white to blush pink with deep pink/orange word speckles),
 * 6 prominent curved stamens with orange-brown anthers, tall green stem & lance leaves.
 */
function buildLily(b) {
  const cx = 0;
  const cy = -105;

  // Long graceful green stem & lance-shaped leaves
  b.fillStem({ x: -10, y: 425 }, { x: 14, y: 250 }, { x: -12, y: 90 }, { x: cx, y: cy + 50 }, 18, 13, STEM_PALETTE, 0.0, 0.16);
  b.fillLeaf({ bx: -4, by: 280, angle: 2.38, length: 180, width: 42, shape: 'lance', curve: -0.22, phaseStart: 0.08, phaseEnd: 0.20 });
  b.fillLeaf({ bx: 4, by: 225, angle: 0.72, length: 175, width: 40, shape: 'lance', curve: 0.22, phaseStart: 0.10, phaseEnd: 0.22 });
  b.fillLeaf({ bx: -5, by: 150, angle: 2.52, length: 145, width: 34, shape: 'lance', curve: -0.18, phaseStart: 0.12, phaseEnd: 0.24 });

  const lilyPalette = [hexToRgb('#ffd6e4'), hexToRgb('#ffebf2'), hexToRgb('#ffffff'), hexToRgb('#ffb3c6')];
  const specklePalette = [hexToRgb('#c9184a'), hexToRgb('#e85d04'), hexToRgb('#9d0208')];

  // 3 outer tepals + 3 inner wider recurved petals (6 total)
  for (let i = 0; i < 6; i++) {
    const isInner = i % 2 === 1;
    const a = (i / 6) * Math.PI * 2 - Math.PI * 0.5;
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * 16,
      by: cy + Math.sin(a) * 16,
      angle: a,
      length: isInner ? 215 : 202,
      width: isInner ? 94 : 78,
      curve: (i % 2 === 0 ? 1 : -1) * 0.14,
      power: 0.70,
      tipSharpness: 1.25,
      palette: lilyPalette,
      specklePalette,
      speckleChance: 0.15,
      phaseStart: isInner ? 0.52 : 0.30,
      phaseEnd: isInner ? 0.78 : 0.55,
      foldShadow: isInner ? 0.0 : 0.12,
      sizeBase: 5.6,
      sizeTip: 2.8,
      radialLines: isInner ? 15 : 13,
      tStepsOverride: Math.round(52 * b.profile.density),
      overlap: 0.34,
    });
  }

  // Lime-green throat glow
  const throatRgb = hexToRgb('#c7f9cc');
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const rad = 6 + b.rng() * 20;
    b.addWord(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, a, 3.8, throatRgb, 0.78, { overlap: 0.35, tight: true });
  }

  // 6 prominent curved stamens with orange-brown anthers
  const filPal = [hexToRgb('#d8f3dc'), hexToRgb('#fff3b0')];
  const anthPal = [hexToRgb('#9a3412'), hexToRgb('#d97706'), hexToRgb('#f59e0b')];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI * 0.35;
    b.fillStamen(cx, cy, a, 108 + (i % 2) * 14, (i % 2 === 0 ? 0.2 : -0.2), filPal, anthPal, 0.80, 0.96);
  }
}

/**
 * 4. ORCHID (Phalaenopsis)
 * 2 wide butterfly lateral petals, 3 narrower sepals, ruffled magenta-to-deep-purple
 * lip (#e040fb -> #6a1b9a), white & lavender wings, yellow center, arched stem with buds.
 */
function buildOrchid(b) {
  const cx = 10;
  const cy = -95;

  // Arched green stem with side buds
  b.fillStem({ x: -115, y: 420 }, { x: -135, y: 170 }, { x: -70, y: -30 }, { x: cx - 15, y: cy + 35 }, 16, 11, STEM_PALETTE, 0.0, 0.18);
  b.fillLeaf({ bx: -115, by: 365, angle: 2.8, length: 145, width: 58, shape: 'lance', curve: -0.25, phaseStart: 0.06, phaseEnd: 0.18 });
  b.fillLeaf({ bx: -105, by: 355, angle: 0.3, length: 155, width: 60, shape: 'lance', curve: 0.25, phaseStart: 0.08, phaseEnd: 0.20 });

  // Small lavender buds along the arch
  const budPal = [hexToRgb('#9d4edd'), hexToRgb('#e0aaff')];
  for (const [bx, by, ba] of [[-98, 95, -2.4], [-72, 15, -2.2]]) {
    b.fillPetalFlow({
      bx, by, angle: ba, length: 48, width: 32, power: 0.65, tipSharpness: 0.8,
      palette: budPal, phaseStart: 0.20, phaseEnd: 0.30, sizeBase: 4.4, sizeTip: 2.8, radialLines: 6,
    });
  }

  const sepalPal = [hexToRgb('#e9d5ff'), hexToRgb('#f5f3ff'), hexToRgb('#ffffff')];
  const wingPal = [hexToRgb('#c084fc'), hexToRgb('#e9d5ff'), hexToRgb('#faf5ff'), hexToRgb('#ffffff')];
  const lipPal = [hexToRgb('#6a1b9a'), hexToRgb('#a21caf'), hexToRgb('#e040fb'), hexToRgb('#ff77ff')];

  // 3 narrower sepals (top vertical, bottom-left, bottom-right)
  const sepalAngles = [-Math.PI * 0.5, Math.PI * 0.72, Math.PI * 0.28];
  for (const a of sepalAngles) {
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * 14,
      by: cy + Math.sin(a) * 14,
      angle: a,
      length: 175,
      width: 82,
      curve: 0,
      power: 0.66,
      tipSharpness: 0.85,
      palette: sepalPal,
      phaseStart: 0.30,
      phaseEnd: 0.50,
      foldShadow: 0.14,
      sizeBase: 5.5,
      sizeTip: 2.9,
      radialLines: 13,
      tStepsOverride: Math.round(46 * b.profile.density),
      overlap: 0.34,
    });
  }

  // 2 wide butterfly-like upper lateral petals (white & lavender wings)
  for (const dir of [-1, 1]) {
    const a = dir < 0 ? Math.PI + 0.14 : -0.14;
    b.fillPetalFlow({
      bx: cx + dir * 10,
      by: cy - 6,
      angle: a,
      length: 218,
      width: 178,
      curve: dir * -0.08,
      power: 0.58,
      tipSharpness: 0.62,
      ruffle: 0.06,
      palette: wingPal,
      phaseStart: 0.48,
      phaseEnd: 0.76,
      foldShadow: 0.0,
      sizeBase: 5.8,
      sizeTip: 2.9,
      radialLines: 19,
      tStepsOverride: Math.round(54 * b.profile.density),
      overlap: 0.34,
    });
  }

  // Ruffled central lip (labellum) — magenta to deep purple
  b.fillPetalFlow({
    bx: cx,
    by: cy + 8,
    angle: Math.PI * 0.5,
    length: 118,
    width: 92,
    ruffle: 0.16,
    power: 0.62,
    tipSharpness: 0.85,
    palette: lipPal,
    phaseStart: 0.76,
    phaseEnd: 0.90,
    sizeBase: 5.5,
    sizeTip: 3.0,
    radialLines: 10,
    overlap: 0.34,
  });

  // Glowing golden-yellow throat/column center
  const yellowPal = [hexToRgb('#ffb703'), hexToRgb('#ffd60a'), hexToRgb('#fff3b0')];
  b.fillPhyllotaxis(cx, cy + 12, 34, 240, yellowPal, hexToRgb('#ffffff'), 0.88, 0.96, {
    highlightChance: 0.15,
    centerSize: 4.5,
    edgeSize: 3.0,
    overlap: 0.42,
  });
}

/**
 * 5. LOTUS
 * Layered pointed petals from pale pink tips to creamy white-yellow base,
 * golden-yellow seed-pod center, and a broad round green lotus pad below.
 */
function buildLotus(b) {
  const cx = 0;
  const cy = -45;

  // Broad round green lotus pad below
  const padPalette = [hexToRgb('#114b2f'), hexToRgb('#1b6b3a'), hexToRgb('#2d9348'), hexToRgb('#52b788')];
  const padRadiusX = 275;
  const padRadiusY = 82;
  const padCy = 225;
  const padRings = Math.round(14 * b.profile.density);
  for (let r = 1; r <= padRings; r++) {
    const f = r / padRings;
    const steps = Math.max(18, Math.round(f * 84 * b.profile.density));
    for (let s = 0; s < steps; s++) {
      const a = (s / steps) * Math.PI * 2;
      // Characteristic small notch at front of lotus pad
      if (Math.abs(a - Math.PI * 0.5) < 0.14 && f > 0.35) continue;
      const wx = cx + Math.cos(a) * padRadiusX * f;
      const wy = padCy + Math.sin(a) * padRadiusY * f;
      const rgb = shadeColor(sampleGradient(padPalette, clamp(0.2 + f * 0.7, 0, 1)), Math.cos(a) * 0.4, -0.5, 0.75, (1 - f) * 0.25, f > 0.9 ? 0.22 : 0, b.rng);
      b.addWord(wx, wy, a, lerp(5.4, 3.6, f), rgb, lerp(0.0, 0.24, f), { overlap: 0.25 });
    }
  }

  // Short sturdy stem connecting pad to lotus bloom
  b.fillStem({ x: 0, y: 220 }, { x: -4, y: 150 }, { x: 4, y: 80 }, { x: cx, y: cy + 55 }, 20, 16, STEM_PALETTE, 0.12, 0.24);

  const lotusPalOuter = [hexToRgb('#fff3b0'), hexToRgb('#ffe5ec'), hexToRgb('#ff9ebb'), hexToRgb('#ff4d8d')];
  const lotusPalInner = [hexToRgb('#fff7cc'), hexToRgb('#fff0f5'), hexToRgb('#ffb3c6'), hexToRgb('#ff6ba9')];

  // Layer 1: Wide spreading outer petals (9 petals)
  for (let i = 0; i < 9; i++) {
    const t = i / 8; // 0..1 from left to right
    const a = lerp(Math.PI + 0.18, -0.18, t);
    const len = 215 - Math.abs(t - 0.5) * 45;
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * 28,
      by: cy + 45 + Math.sin(a) * 14,
      angle: a,
      length: len,
      width: 78,
      curve: (t - 0.5) * -0.22,
      power: 0.72,
      tipSharpness: 1.35,
      palette: lotusPalOuter,
      phaseStart: 0.26,
      phaseEnd: 0.50,
      foldShadow: 0.16,
      sizeBase: 5.8,
      sizeTip: 3.0,
      radialLines: 9,
    });
  }

  // Layer 2: Mid cupped petals (7 petals)
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    const a = lerp(-Math.PI * 0.86, -Math.PI * 0.14, t);
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * 22,
      by: cy + 32 + Math.sin(a) * 12,
      angle: a,
      length: 198,
      width: 76,
      curve: (t - 0.5) * -0.18,
      power: 0.70,
      tipSharpness: 1.35,
      palette: lotusPalInner,
      phaseStart: 0.48,
      phaseEnd: 0.72,
      foldShadow: 0.06,
      sizeBase: 5.8,
      sizeTip: 3.0,
      radialLines: 9,
    });
  }

  // Layer 3: Innermost upright crown petals (5 petals)
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const a = lerp(-Math.PI * 0.72, -Math.PI * 0.28, t);
    b.fillPetalFlow({
      bx: cx + (t - 0.5) * 24,
      by: cy + 20,
      angle: a,
      length: 162,
      width: 64,
      curve: (t - 0.5) * -0.14,
      power: 0.70,
      tipSharpness: 1.3,
      palette: lotusPalInner,
      phaseStart: 0.68,
      phaseEnd: 0.84,
      sizeBase: 5.4,
      sizeTip: 3.0,
      radialLines: 8,
    });
  }

  // Golden-yellow seed pod center
  const podPal = [hexToRgb('#e9c46a'), hexToRgb('#f4a261'), hexToRgb('#ffd166')];
  b.fillPhyllotaxis(cx, cy + 4, 46, 360, podPal, hexToRgb('#5c3d0e'), 0.82, 0.96, {
    highlightChance: 0.14,
    centerSize: 4.8,
    edgeSize: 3.2,
    overlap: 0.40,
  });
}

/**
 * 6. HIBISCUS
 * 5 big overlapping ruffled petals in vivid red-orange with a deep crimson throat,
 * long curved stamen column tipped with yellow pollen dots, green stem & leaves.
 */
function buildHibiscus(b) {
  const cx = 0;
  const cy = -85;

  // Stem & broad tropical leaves
  b.fillStem({ x: -16, y: 425 }, { x: 10, y: 260 }, { x: -12, y: 120 }, { x: cx, y: cy + 85 }, 20, 14, STEM_PALETTE, 0.0, 0.16);
  b.fillLeaf({ bx: -8, by: 255, angle: 2.55, length: 150, width: 92, shape: 'serrated', curve: -0.16, phaseStart: 0.08, phaseEnd: 0.22 });
  b.fillLeaf({ bx: 6, by: 195, angle: 0.45, length: 145, width: 88, shape: 'serrated', curve: 0.16, phaseStart: 0.10, phaseEnd: 0.24 });

  // 5 big overlapping ruffled tropical red-orange petals with deep crimson throat
  const hibPalette = [hexToRgb('#590d22'), hexToRgb('#a4133c'), hexToRgb('#ff1e56'), hexToRgb('#ff4d00'), hexToRgb('#ff7b00')];

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI * 0.5;
    b.fillPetalFlow({
      bx: cx + Math.cos(a) * 14,
      by: cy + Math.sin(a) * 14,
      angle: a,
      length: 225,
      width: 198,
      curve: 0.08,
      power: 0.58,
      tipSharpness: 0.58,
      ruffle: 0.11,
      palette: hibPalette,
      phaseStart: 0.28 + i * 0.09,
      phaseEnd: 0.48 + i * 0.07,
      foldShadow: i % 2 === 0 ? 0.08 : 0.0,
      sizeBase: 6.2,
      sizeTip: 3.1,
      radialLines: 15,
      overlap: 0.26,
    });
  }

  // Deep crimson velvety throat ring
  const throatPal = [hexToRgb('#370617'), hexToRgb('#590d22'), hexToRgb('#800f2f')];
  b.fillPhyllotaxis(cx, cy, 46, 320, throatPal, hexToRgb('#ff4d6d'), 0.76, 0.86, {
    highlightChance: 0.08,
    centerSize: 4.8,
    edgeSize: 3.2,
    overlap: 0.42,
  });

  // Prominent long curved stamen column with golden yellow pollen dots
  const colPal = [hexToRgb('#c9184a'), hexToRgb('#ff4d6d'), hexToRgb('#ff9ebb')];
  const polPal = [hexToRgb('#ffd60a'), hexToRgb('#ffee32'), hexToRgb('#ffffff')];
  b.fillStamen(cx, cy, -0.62, 168, -0.18, colPal, polPal, 0.82, 0.96);

  // Additional golden pollen dots clustered along upper third of column
  for (let k = 0; k < 28; k++) {
    const t = 0.62 + (k / 28) * 0.34;
    const lx = t * 168;
    const ly = -0.18 * 168 * t * t;
    const cosA = Math.cos(-0.62);
    const sinA = Math.sin(-0.62);
    const px = cx + lx * cosA - ly * sinA + (b.rng() - 0.5) * 26;
    const py = cy + lx * sinA + ly * cosA + (b.rng() - 0.5) * 26;
    const rgb = shadeColor(sampleGradient(polPal, b.rng()), -0.4, -0.4, 0.8, 0, 0.45, b.rng);
    b.addWord(px, py, b.rng() * Math.PI, 3.6, rgb, 0.94, { overlap: 0.45, tight: true, glow: true });
  }
}

/**
 * 7. CHERRY BLOSSOM
 * Diagonal dark brown woody branch with twigs bearing 3 five-petal pale pink blossoms
 * with characteristic notched tips (emarginate curve) and deeper pink centers.
 */
function buildCherryBlossom(b) {
  // Main diagonal brown branch
  b.fillStem({ x: -370, y: 270 }, { x: -130, y: 120 }, { x: 110, y: -40 }, { x: 355, y: -210 }, 28, 12, BRANCH_PALETTE, 0.0, 0.22);
  // Secondary upper twig
  b.fillStem({ x: -90, y: 88 }, { x: -120, y: -40 }, { x: -140, y: -130 }, { x: -175, y: -230 }, 14, 7, BRANCH_PALETTE, 0.12, 0.25);
  // Secondary lower-right twig
  b.fillStem({ x: 85, y: -22 }, { x: 145, y: 35 }, { x: 205, y: 75 }, { x: 265, y: 120 }, 13, 7, BRANCH_PALETTE, 0.14, 0.26);

  const sakuraPal = [hexToRgb('#e05780'), hexToRgb('#ff8fab'), hexToRgb('#ffc2d1'), hexToRgb('#ffe5ec')];
  const centerPal = [hexToRgb('#a4133c'), hexToRgb('#d6336c'), hexToRgb('#ff4d6d')];
  const stamenFil = [hexToRgb('#ffb3c6'), hexToRgb('#fff0f3')];
  const stamenTip = [hexToRgb('#ffd166'), hexToRgb('#ffbe0b')];

  const blossoms = [
    { x: -15, y: -35, scale: 1.05, rot: 0.18, p0: 0.30, p1: 0.72 },
    { x: -165, y: -155, scale: 0.78, rot: -0.35, p0: 0.44, p1: 0.80 },
    { x: 195, y: -115, scale: 0.82, rot: 0.55, p0: 0.48, p1: 0.84 },
    { x: 175, y: 95, scale: 0.68, rot: -0.15, p0: 0.54, p1: 0.88 },
  ];

  for (const bl of blossoms) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + bl.rot;
      b.fillPetalFlow({
        bx: bl.x + Math.cos(a) * 10 * bl.scale,
        by: bl.y + Math.sin(a) * 10 * bl.scale,
        angle: a,
        length: 122 * bl.scale,
        width: 96 * bl.scale,
        power: 0.62,
        tipSharpness: 0.68,
        notch: 0.16, // Characteristic cherry blossom notched tip
        palette: sakuraPal,
        phaseStart: bl.p0,
        phaseEnd: bl.p1,
        sizeBase: 5.4 * Math.sqrt(bl.scale),
        sizeTip: 2.9,
        radialLines: Math.max(7, Math.round(10 * bl.scale)),
        overlap: 0.25,
      });
    }

    // Deep pink center + delicate stamens
    b.fillPhyllotaxis(bl.x, bl.y, 22 * bl.scale, 110 * bl.scale, centerPal, hexToRgb('#ffd166'), bl.p1, bl.p1 + 0.08, {
      highlightChance: 0.18,
      centerSize: 4.2,
      edgeSize: 2.8,
      overlap: 0.42,
    });

    for (let s = 0; s < 7; s++) {
      const sa = (s / 7) * Math.PI * 2 + bl.rot;
      b.fillStamen(bl.x, bl.y, sa, 36 * bl.scale, 0.12, stamenFil, stamenTip, bl.p1 + 0.03, 0.96);
    }
  }
}

/**
 * 8. BIRD OF PARADISE (Exotic)
 * Tall upright green stem, boat-shaped green/crimson-edged spathe (sheath),
 * 3 fiery orange pointed crest petals fanning upward like plumage,
 * and 2 electric cobalt-blue arrow-shaped tongue petals pointing forward.
 */
function buildBirdOfParadise(b) {
  const jx = -18;
  const jy = 25;

  // Tall upright green stem & large banana-like basal leaf
  b.fillStem({ x: -38, y: 430 }, { x: -34, y: 270 }, { x: -25, y: 140 }, { x: jx, y: jy + 10 }, 24, 18, STEM_PALETTE, 0.0, 0.18);
  b.fillLeaf({ bx: -32, by: 325, angle: -2.05, length: 245, width: 78, shape: 'lance', curve: 0.18, phaseStart: 0.08, phaseEnd: 0.22 });

  // Boat-shaped green sheath (spathe) with reddish-magenta rim
  const spathePal = [hexToRgb('#1b5e20'), hexToRgb('#2e7d32'), hexToRgb('#52b788'), hexToRgb('#d62828')];
  b.fillPetalFlow({
    bx: jx - 12,
    by: jy + 8,
    angle: -0.26,
    length: 235,
    width: 72,
    curve: -0.06,
    power: 0.62,
    tipSharpness: 1.35,
    palette: spathePal,
    phaseStart: 0.22,
    phaseEnd: 0.38,
    sizeBase: 5.4,
    sizeTip: 2.9,
    radialLines: 14,
    tStepsOverride: Math.round(58 * b.profile.density),
    overlap: 0.38,
  });

  // 3 fiery orange pointed crest petals fanning upward like bird plumage
  const orangePal = [hexToRgb('#e85d04'), hexToRgb('#ff6d00'), hexToRgb('#ff9e00'), hexToRgb('#ffd166')];
  const crestConfigs = [
    { ox: 12, oy: -4, angle: -1.85, len: 248, w: 66, curve: -0.10, p0: 0.40, p1: 0.60 },
    { ox: 42, oy: -14, angle: -1.42, len: 262, w: 68, curve: -0.04, p0: 0.48, p1: 0.68 },
    { ox: 75, oy: -22, angle: -0.98, len: 232, w: 60, curve: 0.08, p0: 0.56, p1: 0.76 },
  ];
  for (const c of crestConfigs) {
    b.fillPetalFlow({
      bx: jx + c.ox,
      by: jy + c.oy,
      angle: c.angle,
      length: c.len,
      width: c.w,
      curve: c.curve,
      power: 0.68,
      tipSharpness: 1.55,
      palette: orangePal,
      phaseStart: c.p0,
      phaseEnd: c.p1,
      sizeBase: 5.4,
      sizeTip: 2.7,
      radialLines: 14,
      tStepsOverride: Math.round(62 * b.profile.density),
      overlap: 0.38,
    });
  }

  // 2 electric cobalt-blue arrow-shaped tongue petals pointing forward
  const bluePal = [hexToRgb('#03045e'), hexToRgb('#0050ff'), hexToRgb('#0096ff'), hexToRgb('#48cae4')];
  b.fillPetalFlow({
    bx: jx + 54,
    by: jy - 18,
    angle: -0.58,
    length: 215,
    width: 56,
    curve: -0.06,
    power: 0.64,
    tipSharpness: 1.65,
    palette: bluePal,
    phaseStart: 0.74,
    phaseEnd: 0.92,
    sizeBase: 5.2,
    sizeTip: 2.7,
    radialLines: 12,
    tStepsOverride: Math.round(56 * b.profile.density),
    overlap: 0.38,
  });
  b.fillPetalFlow({
    bx: jx + 80,
    by: jy - 25,
    angle: -0.34,
    length: 172,
    width: 44,
    curve: 0.04,
    power: 0.66,
    tipSharpness: 1.65,
    palette: bluePal,
    phaseStart: 0.80,
    phaseEnd: 0.96,
    sizeBase: 5.0,
    sizeTip: 2.6,
    radialLines: 11,
    tStepsOverride: Math.round(48 * b.profile.density),
    overlap: 0.38,
  });
}

/**
 * 9. TULIP
 * Iconic smooth cupped chalice of 6 overlapping petals in luminous coral-magenta
 * to sunlit gold-amber base, upright green stem, and 2 tall embracing leaves.
 */
function buildTulip(b) {
  const cx = 0;
  const cy = -45;

  // Upright smooth green stem & 2 embracing upward-sweeping lance leaves
  b.fillStem({ x: 0, y: 425 }, { x: -8, y: 260 }, { x: 6, y: 120 }, { x: cx, y: cy + 65 }, 22, 16, STEM_PALETTE, 0.0, 0.16);
  b.fillLeaf({ bx: -8, by: 365, angle: -1.96, length: 345, width: 76, shape: 'lance', curve: 0.18, phaseStart: 0.06, phaseEnd: 0.24 });
  b.fillLeaf({ bx: 8, by: 355, angle: -1.18, length: 335, width: 74, shape: 'lance', curve: -0.18, phaseStart: 0.08, phaseEnd: 0.26 });

  const backPal = [hexToRgb('#c9184a'), hexToRgb('#ff2a6d'), hexToRgb('#ff758f'), hexToRgb('#ffb3c6')];
  const frontPal = [hexToRgb('#ffd166'), hexToRgb('#ff5c8a'), hexToRgb('#ff2a6d'), hexToRgb('#ff85a1')];

  // 3 inner/back cupped petals
  const backConfigs = [
    { ox: -16, angle: -Math.PI * 0.56, len: 245, w: 120, curve: 0.16 },
    { ox: 16, angle: -Math.PI * 0.44, len: 245, w: 120, curve: -0.16 },
    { ox: 0, angle: -Math.PI * 0.5, len: 258, w: 132, curve: 0 },
  ];
  for (const c of backConfigs) {
    b.fillPetalFlow({
      bx: cx + c.ox,
      by: cy + 58,
      angle: c.angle,
      length: c.len,
      width: c.w,
      curve: c.curve,
      power: 0.62,
      tipSharpness: 0.85,
      palette: backPal,
      phaseStart: 0.30,
      phaseEnd: 0.58,
      foldShadow: 0.22,
      sizeBase: 6.0,
      sizeTip: 3.1,
      radialLines: 11,
      overlap: 0.26,
    });
  }

  // 3 outer/front overlapping velvet chalice petals
  const frontConfigs = [
    { ox: -22, angle: -Math.PI * 0.60, len: 238, w: 118, curve: 0.24, p0: 0.56, p1: 0.82 },
    { ox: 22, angle: -Math.PI * 0.40, len: 238, w: 118, curve: -0.24, p0: 0.58, p1: 0.84 },
    { ox: 0, angle: -Math.PI * 0.50, len: 236, w: 136, curve: 0.0, p0: 0.68, p1: 0.94 },
  ];
  for (const c of frontConfigs) {
    b.fillPetalFlow({
      bx: cx + c.ox,
      by: cy + 62,
      angle: c.angle,
      length: c.len,
      width: c.w,
      curve: c.curve,
      power: 0.58,
      tipSharpness: 0.78,
      palette: frontPal,
      phaseStart: c.p0,
      phaseEnd: c.p1,
      foldShadow: 0.0,
      sizeBase: 6.2,
      sizeTip: 3.2,
      radialLines: 12,
      overlap: 0.28,
    });
  }
}

/* ------------------------------------------------------------------
   Public Entry Point: generateFlowerPoints(type, text, options)
------------------------------------------------------------------ */

const BUILDERS = {
  'sunflower': { fn: buildSunflower, seed: 101 },
  'rose': { fn: buildRose, seed: 202 },
  'lily': { fn: buildLily, seed: 303 },
  'orchid': { fn: buildOrchid, seed: 404 },
  'lotus': { fn: buildLotus, seed: 505 },
  'hibiscus': { fn: buildHibiscus, seed: 606 },
  'cherry-blossom': { fn: buildCherryBlossom, seed: 707 },
  'bird-of-paradise': { fn: buildBirdOfParadise, seed: 808 },
  'tulip': { fn: buildTulip, seed: 909 },
};

export function generateFlowerPoints(type, rawText, options = {}) {
  const text = sanitizeText(rawText) || 'WordBloom';
  const entry = BUILDERS[type] || BUILDERS['sunflower'];
  const profile = computeLayoutProfile(text, !!options.preview);
  const builder = new FlowerBuilder(profile, entry.seed);

  entry.fn(builder);

  return {
    points: builder.points,
    displayText: profile.displayText,
    count: builder.points.length,
  };
}
