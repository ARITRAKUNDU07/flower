// Shared photo pre-processing (cut-out clean-up, CLAHE 8x8 clip 2.0, S-curve,
// split-toning, soft-quantised tonal bands, sigma 10px structure tensor, edge/fold contour chains)
// and procedural stem/leaf surfaces hinged directly to the stem.

import * as THREE from 'three'
import { CONFIG } from '../../config'
import { v3, COMP, lerpColor, layLine, pack } from '../typographyPlacement'

export const DEG = Math.PI / 180
export const GOLDEN = 137.507764 * DEG
export const clamp = THREE.MathUtils.clamp
export const smooth = THREE.MathUtils.smoothstep

export const STEM = {
  P0: v3(0, 0, -0.04),
  P1: v3(0.36, 1.28, -0.24),
  P2: v3(-0.28, 2.62, -0.22),
  P3: v3(0.02, 3.72, -0.24),
}

export function hexToRgb01(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export function hash2(ix, iy) {
  let n = (ix * 374761393 + iy * 668265263) | 0
  n = (n ^ (n >>> 13)) * 1274126177
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

export function noise2(x, y) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)
  const a = hash2(ix, iy)
  const b = hash2(ix + 1, iy)
  const c = hash2(ix, iy + 1)
  const d = hash2(ix + 1, iy + 1)
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

/* ------------------------------------------------------------------
   1. Cut-out Clean-Up:
      alpha >= 0.6, erode 1px, ignore green stem/leaves, drop low-sat grey,
      keep connected components >= 0.5% area (largest bloom head), fill holes.
------------------------------------------------------------------ */
export function cleanBloomMask(rgba, W, H, { keepGreen = false } = {}) {
  const N = W * H
  const raw = new Uint8Array(N)
  const alphaThresh = Math.round(0.6 * 255) // 153

  for (let i = 0; i < N; i++) {
    const p = i * 4
    const a = rgba[p + 3]
    if (a < alphaThresh) continue
    const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2]
    const maxC = Math.max(r, g, b)
    const minC = Math.min(r, g, b)
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0
    const isGreen = g > r * 1.12 && g > b * 1.10 && g > 30
    // Ignore stem/leaves in photo and drop stray low-saturation grey background fragments
    if (!keepGreen && isGreen) continue
    if (sat < 0.11 && maxC < 215 && maxC > 22) continue
    raw[i] = 1
  }

  // Erode by 1 px (4-connected) to eliminate background fringe halos
  const eroded = new Uint8Array(N)
  for (let y = 1; y < H - 1; y++) {
    const row = y * W
    for (let x = 1; x < W - 1; x++) {
      const i = row + x
      if (raw[i] && raw[i - 1] && raw[i + 1] && raw[i - W] && raw[i + W]) {
        eroded[i] = 1
      }
    }
  }

  // Connected components (4-connected BFS) — keep components >= 0.5% of total mask area
  const labels = new Int32Array(N)
  const sizes = [0]
  const queue = new Int32Array(N)
  let nextLabel = 1
  let totalForeground = 0

  for (let i = 0; i < N; i++) {
    if (!eroded[i] || labels[i]) continue
    const lbl = nextLabel++
    let head = 0, tail = 0
    queue[tail++] = i
    labels[i] = lbl
    while (head < tail) {
      const cur = queue[head++]
      const x = cur % W
      const y = (cur - x) / W
      if (x > 0 && eroded[cur - 1] && !labels[cur - 1]) { labels[cur - 1] = lbl; queue[tail++] = cur - 1 }
      if (x < W - 1 && eroded[cur + 1] && !labels[cur + 1]) { labels[cur + 1] = lbl; queue[tail++] = cur + 1 }
      if (y > 0 && eroded[cur - W] && !labels[cur - W]) { labels[cur - W] = lbl; queue[tail++] = cur - W }
      if (y < H - 1 && eroded[cur + W] && !labels[cur + W]) { labels[cur + W] = lbl; queue[tail++] = cur + W }
    }
    sizes.push(tail)
    totalForeground += tail
  }

  // Keep only the largest bloom component plus any component >= 0.5% area near the bloom
  let maxLbl = 1
  for (let l = 2; l < sizes.length; l++) {
    if (sizes[l] > sizes[maxLbl]) maxLbl = l
  }
  const minComp = Math.max(40, totalForeground * 0.005)
  const mask = new Uint8Array(N)
  for (let i = 0; i < N; i++) {
    const l = labels[i]
    if (l && (l === maxLbl || sizes[l] >= minComp * 3)) mask[i] = 1
  }

  // Fill interior holes via border flood-fill on background
  const outside = new Uint8Array(N)
  let head = 0, tail = 0
  for (let x = 0; x < W; x++) {
    if (!mask[x]) { outside[x] = 1; queue[tail++] = x }
    const b = (H - 1) * W + x
    if (!mask[b]) { outside[b] = 1; queue[tail++] = b }
  }
  for (let y = 1; y < H - 1; y++) {
    const l = y * W
    const r = l + W - 1
    if (!mask[l]) { outside[l] = 1; queue[tail++] = l }
    if (!mask[r]) { outside[r] = 1; queue[tail++] = r }
  }
  while (head < tail) {
    const cur = queue[head++]
    const x = cur % W
    const y = (cur - x) / W
    if (x > 0 && !mask[cur - 1] && !outside[cur - 1]) { outside[cur - 1] = 1; queue[tail++] = cur - 1 }
    if (x < W - 1 && !mask[cur + 1] && !outside[cur + 1]) { outside[cur + 1] = 1; queue[tail++] = cur + 1 }
    if (y > 0 && !mask[cur - W] && !outside[cur - W]) { outside[cur - W] = 1; queue[tail++] = cur - W }
    if (y < H - 1 && !mask[cur + W] && !outside[cur + W]) { outside[cur + W] = 1; queue[tail++] = cur + W }
  }
  for (let i = 0; i < N; i++) {
    if (!outside[i]) mask[i] = 1
  }

  return mask
}

/* ------------------------------------------------------------------
   2. CLAHE (8x8 tiles, clip 2.0) + Soft S-Curve + Split-Toning + Soft Band Quantisation
------------------------------------------------------------------ */
export function preprocessPhotoColors(rgba, mask, W, H, spec) {
  const N = W * H
  const lum = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const p = i * 4
    lum[i] = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) / 255
  }

  // CLAHE on luminance L: 8x8 tiles, 64 bins, clip limit 2.0
  const TX = 8, TY = 8, BINS = 64
  const cdfs = Array.from({ length: TX * TY }, () => new Float32Array(BINS))
  const tileW = W / TX
  const tileH = H / TY

  for (let ty = 0; ty < TY; ty++) {
    const y0 = Math.floor(ty * tileH)
    const y1 = Math.min(H, Math.ceil((ty + 1) * tileH))
    for (let tx = 0; tx < TX; tx++) {
      const x0 = Math.floor(tx * tileW)
      const x1 = Math.min(W, Math.ceil((tx + 1) * tileW))
      const hist = new Float32Array(BINS)
      let count = 0
      for (let y = y0; y < y1; y++) {
        const row = y * W
        for (let x = x0; x < x1; x++) {
          const i = row + x
          if (!mask[i]) continue
          const bin = Math.min(BINS - 1, Math.floor(lum[i] * BINS))
          hist[bin]++
          count++
        }
      }
      const cdf = cdfs[ty * TX + tx]
      if (count < 16) {
        for (let b = 0; b < BINS; b++) cdf[b] = (b + 0.5) / BINS
        continue
      }
      const clipLim = (count / BINS) * 2.0
      let excess = 0
      for (let b = 0; b < BINS; b++) {
        if (hist[b] > clipLim) {
          excess += hist[b] - clipLim
          hist[b] = clipLim
        }
      }
      const redist = excess / BINS
      let acc = 0
      for (let b = 0; b < BINS; b++) {
        acc += hist[b] + redist
        cdf[b] = acc / count
      }
    }
  }

  const claheMix = spec.claheMix ?? 0.55
  const quantMix = spec.quantMix ?? 0.52
  const splitShadow = spec.splitShadow ?? 0.34
  const shadowRgb = hexToRgb01(spec.shadowTint || '#3a0510')
  const highRgb = hexToRgb01(spec.highlightTint || '#ffd2cc')
  const bands = (spec.toneBands || []).map((hex) => {
    const rgb = hexToRgb01(hex)
    const l = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
    return { rgb, l }
  }).sort((a, b) => a.l - b.l)

  const enhanced = new Float32Array(N * 3)
  const enhLum = new Float32Array(N)

  for (let y = 0; y < H; y++) {
    const gy = clamp((y + 0.5) / tileH - 0.5, 0, TY - 1.001)
    const ty0 = Math.floor(gy), ty1 = Math.min(TY - 1, ty0 + 1), fy = gy - ty0
    const row = y * W
    for (let x = 0; x < W; x++) {
      const i = row + x
      if (!mask[i]) continue
      const p = i * 4
      const gx = clamp((x + 0.5) / tileW - 0.5, 0, TX - 1.001)
      const tx0 = Math.floor(gx), tx1 = Math.min(TX - 1, tx0 + 1), fx = gx - tx0
      const bin = Math.min(BINS - 1, Math.floor(lum[i] * BINS))

      const c00 = cdfs[ty0 * TX + tx0][bin]
      const c10 = cdfs[ty0 * TX + tx1][bin]
      const c01 = cdfs[ty1 * TX + tx0][bin]
      const c11 = cdfs[ty1 * TX + tx1][bin]
      const claheL = (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy

      // Blend CLAHE with the original L (flower-specific strength), then a soft S-curve for shadow/mid/highlight separation
      let L = lum[i] * (1 - claheMix) + claheL * claheMix
      L = clamp(L * 0.78 + (L * L * (3 - 2 * L)) * 0.22, 0.01, 0.99)
      enhLum[i] = L

      // limit the luminance change so saturated reds/pinks keep their hue instead of washing out toward salmon
      const ratio = clamp(L / Math.max(0.03, lum[i]), 0.7, 1.4)
      let r = clamp((rgba[p] / 255) * ratio, 0, 1)
      let g = clamp((rgba[p + 1] / 255) * ratio, 0, 1)
      let b = clamp((rgba[p + 2] / 255) * ratio, 0, 1)

      // Split-toning: shadows -> shadowTint, highlights -> highlightTint
      const shW = Math.pow(clamp(1 - L * 2.1, 0, 1), 1.4) * splitShadow
      const hiW = Math.pow(clamp((L - 0.58) / 0.42, 0, 1), 1.5) * 0.30
      r = r * (1 - shW) + shadowRgb[0] * shW
      g = g * (1 - shW) + shadowRgb[1] * shW
      b = b * (1 - shW) + shadowRgb[2] * shW
      r = r * (1 - hiW) + highRgb[0] * hiW
      g = g * (1 - hiW) + highRgb[1] * hiW
      b = b * (1 - hiW) + highRgb[2] * hiW

      // Soft-quantise into >= 6 tonal bands without hard banding artefacts
      if (bands.length >= 6) {
        const idxF = clamp(L * (bands.length - 1), 0, bands.length - 1)
        const b0 = Math.floor(idxF)
        const b1 = Math.min(bands.length - 1, b0 + 1)
        const f = idxF - b0
        // Smooth stepped blend (soft quantisation)
        const qf = f * f * (3 - 2 * f)
        const qr = bands[b0].rgb[0] * (1 - qf) + bands[b1].rgb[0] * qf
        const qg = bands[b0].rgb[1] * (1 - qf) + bands[b1].rgb[1] * qf
        const qb = bands[b0].rgb[2] * (1 - qf) + bands[b1].rgb[2] * qf
        const qAmt = quantMix
        r = r * (1 - qAmt) + qr * qAmt
        g = g * (1 - qAmt) + qg * qAmt
        b = b * (1 - qAmt) + qb * qAmt
      }

      const o = i * 3
      enhanced[o] = clamp(r, 0, 1)
      enhanced[o + 1] = clamp(g, 0, 1)
      enhanced[o + 2] = clamp(b, 0, 1)
    }
  }

  return { enhanced, enhLum }
}

/* ------------------------------------------------------------------
   3. Fields: SDF, Sobel Gradient, Smooth Structure Tensor (sigma ~10px)
------------------------------------------------------------------ */
export function computeFields(mask, enhLum, W, H, cx, cy, priorMode = 'radial') {
  const N = W * H

  // 2-pass Chamfer SDF
  const sdf = new Float32Array(N)
  const INF = 1e6
  for (let i = 0; i < N; i++) sdf[i] = mask[i] ? INF : 0
  for (let y = 1; y < H - 1; y++) {
    const row = y * W
    for (let x = 1; x < W - 1; x++) {
      const i = row + x
      if (!mask[i]) continue
      let d = sdf[i]
      if (sdf[i - 1] + 1 < d) d = sdf[i - 1] + 1
      if (sdf[i - W] + 1 < d) d = sdf[i - W] + 1
      if (sdf[i - W - 1] + 1.414 < d) d = sdf[i - W - 1] + 1.414
      if (sdf[i - W + 1] + 1.414 < d) d = sdf[i - W + 1] + 1.414
      sdf[i] = d
    }
  }
  for (let y = H - 2; y >= 1; y--) {
    const row = y * W
    for (let x = W - 2; x >= 1; x--) {
      const i = row + x
      if (!mask[i]) continue
      let d = sdf[i]
      if (sdf[i + 1] + 1 < d) d = sdf[i + 1] + 1
      if (sdf[i + W] + 1 < d) d = sdf[i + W] + 1
      if (sdf[i + W + 1] + 1.414 < d) d = sdf[i + W + 1] + 1.414
      if (sdf[i + W - 1] + 1.414 < d) d = sdf[i + W - 1] + 1.414
      sdf[i] = d
    }
  }

  // Sobel gradient & structure tensor
  const grad = new Float32Array(N)
  const jxx = new Float32Array(N)
  const jxy = new Float32Array(N)
  const jyy = new Float32Array(N)
  for (let y = 1; y < H - 1; y++) {
    const row = y * W
    for (let x = 1; x < W - 1; x++) {
      const i = row + x
      if (!mask[i]) continue
      const gx =
        -enhLum[i - W - 1] + enhLum[i - W + 1] -
        2 * enhLum[i - 1] + 2 * enhLum[i + 1] -
        enhLum[i + W - 1] + enhLum[i + W + 1]
      const gy =
        -enhLum[i - W - 1] - 2 * enhLum[i - W] - enhLum[i - W + 1] +
        enhLum[i + W - 1] + 2 * enhLum[i + W] + enhLum[i + W + 1]
      grad[i] = Math.hypot(gx, gy)
      jxx[i] = gx * gx
      jxy[i] = gx * gy
      jyy[i] = gy * gy
    }
  }

  // 2-pass separable box blur (R = 8 => effective Gaussian sigma ~10 px at 1280px scale)
  const boxBlur = (src, R) => {
    const tmp = new Float32Array(N)
    const dst = new Float32Array(N)
    const inv = 1 / (2 * R + 1)
    for (let y = 0; y < H; y++) {
      const row = y * W
      let sum = 0
      for (let x = -R; x <= R; x++) sum += src[row + clamp(x, 0, W - 1)]
      for (let x = 0; x < W; x++) {
        tmp[row + x] = sum * inv
        sum += src[row + clamp(x + R + 1, 0, W - 1)] - src[row + clamp(x - R, 0, W - 1)]
      }
    }
    for (let x = 0; x < W; x++) {
      let sum = 0
      for (let y = -R; y <= R; y++) sum += tmp[clamp(y, 0, H - 1) * W + x]
      for (let y = 0; y < H; y++) {
        dst[y * W + x] = sum * inv
        sum += tmp[clamp(y + R + 1, 0, H - 1) * W + x] - tmp[clamp(y - R, 0, H - 1) * W + x]
      }
    }
    return dst
  }

  const sJxx = boxBlur(boxBlur(jxx, 8), 8)
  const sJxy = boxBlur(boxBlur(jxy, 8), 8)
  const sJyy = boxBlur(boxBlur(jyy, 8), 8)
  const sGrad = boxBlur(grad, 3)

  const dirX = new Float32Array(N)
  const dirY = new Float32Array(N)

  for (let y = 0; y < H; y++) {
    const row = y * W
    for (let x = 0; x < W; x++) {
      const i = row + x
      if (!mask[i]) continue
      const dxC = x - cx
      const dyC = y - cy
      const rC = Math.hypot(dxC, dyC) + 1e-4
      const rx = dxC / rC
      const ry = dyC / rC
      const tx = -ry
      const ty = rx

      const a = sJxx[i], b = sJxy[i], c = sJyy[i]
      const coh = Math.hypot(a - c, 2 * b) / (a + c + 1e-5)
      const ang = 0.5 * Math.atan2(2 * b, a - c) + Math.PI * 0.5
      const ex = Math.cos(ang)
      const ey = Math.sin(ang)

      const baseX = priorMode === 'swirl' ? tx : rx
      const baseY = priorMode === 'swirl' ? ty : ry
      const sign = ex * baseX + ey * baseY >= 0 ? 1 : -1
      const w = priorMode === 'swirl' ? clamp(coh * 1.15, 0.25, 0.85) : clamp(coh * 0.45, 0.05, 0.45)
      const vx = baseX * (1 - w) + ex * sign * w
      const vy = baseY * (1 - w) + ey * sign * w
      const len = Math.hypot(vx, vy) || 1
      dirX[i] = vx / len
      dirY[i] = vy / len
    }
  }

  return { sdf, grad: sGrad, rawGrad: grad, dirX, dirY }
}

export function sampleEnhancedRGB(enhanced, mask, W, H, px, py, radiusPx = 2) {
  const r = Math.max(1, Math.min(5, Math.round(radiusPx)))
  let sr = 0, sg = 0, sb = 0, cnt = 0
  const x0 = clamp(Math.round(px) - r, 0, W - 1)
  const x1 = clamp(Math.round(px) + r, 0, W - 1)
  const y0 = clamp(Math.round(py) - r, 0, H - 1)
  const y1 = clamp(Math.round(py) + r, 0, H - 1)
  for (let y = y0; y <= y1; y++) {
    const row = y * W
    for (let x = x0; x <= x1; x++) {
      const i = row + x
      if (!mask[i]) continue
      const o = i * 3
      sr += enhanced[o]
      sg += enhanced[o + 1]
      sb += enhanced[o + 2]
      cnt++
    }
  }
  if (cnt === 0) {
    const ix = clamp(Math.round(px), 0, W - 1)
    const iy = clamp(Math.round(py), 0, H - 1)
    const o = (iy * W + ix) * 3
    return [enhanced[o], enhanced[o + 1], enhanced[o + 2]]
  }
  return [sr / cnt, sg / cnt, sb / cnt]
}

export function makeCalibratedColor(rgb01, rnd, brightnessScale = 1.0, gain = CONFIG.inkGain) {
  const jit = 1 + (rnd() * 2 - 1) * CONFIG.lightnessJitter
  const mult = gain * brightnessScale * jit
  // Convert sRGB photo values to linear RGB so EffectComposer's sRGB output preserves true hue
  // (without this, low green/blue channels in deep crimson lift into bright pink/magenta!)
  const sr = clamp(rgb01[0] * mult, 0, 1)
  const sg = clamp(rgb01[1] * mult, 0, 1)
  const sb = clamp(rgb01[2] * mult, 0, 1)
  const c = new THREE.Color()
  c.setRGB(sr, sg, sb, THREE.SRGBColorSpace)
  return c
}

/* ------------------------------------------------------------------
   4. Shared Procedural Stem & Leaf Surfaces (hinged to stem, zero floating)
------------------------------------------------------------------ */
export function createStemFrameData(stemCurve, SEG = 200) {
  const normals = []
  const binormals = []
  let Nn = v3(1, 0, 0)
  for (let i = 0; i <= SEG; i++) {
    const T = stemCurve.getTangent(i / SEG).normalize()
    Nn = Nn.clone().addScaledVector(T, -Nn.dot(T)).normalize()
    normals.push(Nn)
    binormals.push(T.clone().cross(Nn).normalize())
  }
  return { normals, binormals, SEG }
}

export function addProceduralStem(ctx, stemCurve, { rBase = 0.06, rTop = 0.04, palette, density = 1, streaks = false, thorns = null, tMax = 0.96 }) {
  const { rnd } = ctx
  const { normals, binormals, SEG } = createStemFrameData(stemCurve, 200)
  const headY = stemCurve.getPoint(1).y
  const sway = (P) => clamp(P.y / Math.max(0.5, headY), 0, 1.25)

  const stemR = (t) => rTop + (rBase - rTop) * Math.pow(1 - t, 1.3) + 0.02 * Math.pow(1 - smooth(t, 0, 0.05), 2)
  const stemS = (rScale) => (t, ang) => {
    const tt = clamp(t, 0, 1)
    const C = stemCurve.getPoint(tt)
    const idx = Math.round(tt * SEG)
    const r = stemR(tt) * rScale
    return C.addScaledVector(normals[idx], Math.cos(ang) * r).addScaledVector(binormals[idx], Math.sin(ang) * r)
  }

  const strands = Math.max(6, Math.round(10 * Math.sqrt(density)))
  for (let s = 0; s < strands; s++) {
    const a0 = (s / strands) * Math.PI * 2 + rnd() * 0.15
    const S = stemS(1.0)
    const isLightStreak = streaks && s % 3 === 0
    layLine(ctx, {
      S,
      line: (t) => [t, a0 + 1.35 * Math.PI * 2 * t],
      next: (t) => [t, a0 + (Math.PI * 2) / strands + 1.35 * Math.PI * 2 * t],
      t0: 0.005,
      t1: tMax,
      fill: 1.3,
      minH: 0.011,
      maxH: 0.038,
      maxAspectCap: 5.5,
      decorate: (w) => {
        const c = lerpColor(palette, clamp(w.tc * 0.85 + (isLightStreak ? 0.22 : 0) + (rnd() - 0.5) * 0.1, 0, 1))
        const cB = lerpColor(palette, clamp(w.tc * 0.85 + 0.05 + (isLightStreak ? 0.22 : 0), 0, 1))
        Object.assign(w, {
          comp: COMP.STEM,
          color: c,
          colorB: cB,
          delay: w.tc,
          hinge: w.pose[1].P.clone(),
          sway: sway(w.pose[1].P),
        })
      },
    })
  }

  // Optional thorns along stem (Rose: 6..8 short triangular thorns made of words, #7a3b2a)
  if (thorns && thorns.count > 0) {
    const thornCol = new THREE.Color(thorns.color || '#7a3b2a')
    for (let k = 0; k < thorns.count; k++) {
      const t = 0.14 + (k / thorns.count) * 0.68
      const az = k * 2.15 + 0.4
      const C = stemCurve.getPoint(t)
      const idx = Math.round(t * SEG)
      const outDir = normals[idx].clone().multiplyScalar(Math.cos(az)).addScaledVector(binormals[idx], Math.sin(az)).normalize()
      const basePt = C.clone().addScaledVector(outDir, stemR(t) * 0.9)
      const tipPt = basePt.clone().addScaledVector(outDir, 0.14).add(v3(0, -0.04, 0))
      const S = (u, v) => basePt.clone().lerp(tipPt, clamp(u, 0, 1)).add(v3(0, v * (1 - u) * 0.055, 0))
      for (const vOff of [-0.5, 0, 0.5]) {
        layLine(ctx, {
          S,
          line: (u) => [u, vOff],
          t0: 0.05,
          t1: 0.95,
          minH: 0.010,
          maxH: 0.022,
          maxAspectCap: 3.5,
          hScale: (u) => 0.020 * (1 - u * 0.5),
          decorate: (w) => {
            Object.assign(w, {
              comp: COMP.STEM,
              color: thornCol.clone().multiplyScalar(0.85 + 0.3 * w.tc),
              colorB: thornCol.clone().multiplyScalar(1.05),
              delay: t,
              hinge: basePt.clone(),
              sway: sway(basePt),
            })
          },
        })
      }
    }
  }
}

/**
 * Hinged, DENSE procedural leaf surface S(u, v, pose).
 * The whole blade is filled with word rows that follow the leaf length (rows converge toward the tip so
 * words shrink toward edges and tips), then overlaid with a pale midrib, lateral veins (or parallel veins for
 * lilies) lifted slightly off the blade, and a darker margin chain. Always hinged at basePt, so no leaf floats.
 */
export function addLeafBlade(ctx, {
  basePt,
  dirVec,
  L,
  W,
  elev = [76, 24],
  droop = [4, 38],
  fold = [1.0, 0.26],
  twist = 0.25,
  shapeFn,
  palette,
  veinColor,
  marginTint = null,
  parallelVeins = 0, // >0 for Lily lanceolate leaves (3..5 parallel veins)
  veinCount = 26,
  leafIndex = 0,
  swayVal = 0.5,
  density = 1,
  gain = 1.1,
}) {
  const { rnd } = ctx
  const D = dirVec.clone().normalize()
  const up = v3(0, 1, 0)
  const Lt = D.clone().cross(up)
  if (Lt.lengthSq() < 1e-4) Lt.set(1, 0, 0)
  else Lt.normalize()

  const N = 48
  const mid = [0, 1].map((pose) => {
    const arr = []
    let x = 0, y = 0
    for (let i = 0; i <= N; i++) {
      const e = (elev[pose] - droop[pose] * Math.pow(i / N, 1.35)) * DEG
      arr.push([x, y, e])
      x += (Math.cos(e) * L) / N
      y += (Math.sin(e) * L) / N
    }
    return arr
  })

  // off = distance lifted along the blade normal (used so vein words never z-fight the body rows)
  const surf = (u, v, pose, off = 0) => {
    const uu = clamp(u, 0, 1)
    const f = uu * N
    const i = Math.min(N - 1, Math.floor(f))
    const k = f - i
    const A = mid[pose][i], B = mid[pose][i + 1]
    const x = A[0] + (B[0] - A[0]) * k
    const y = A[1] + (B[1] - A[1]) * k
    const e = A[2] + (B[2] - A[2]) * k
    const nUp = D.clone().multiplyScalar(-Math.sin(e)).addScaledVector(up, Math.cos(e))
    const tw = twist * uu
    const lat = Lt.clone().multiplyScalar(Math.cos(tw)).addScaledVector(nUp, Math.sin(tw))
    const nn = Lt.clone().multiplyScalar(-Math.sin(tw)).addScaledVector(nUp, Math.cos(tw))
    const w = W * shapeFn(uu) * (pose === 0 ? 0.35 : 1)
    return basePt
      .clone()
      .addScaledVector(D, x)
      .addScaledVector(up, y)
      .addScaledVector(lat, v * w)
      .addScaledVector(nn, fold[pose] * Math.abs(v) * w * 0.65 + off)
  }
  const S = (u, v, pose) => surf(u, v, pose, 0)
  const Slift = (u, v, pose) => surf(u, v, pose, 0.006)

  const hinge = basePt.clone()
  const veinC = new THREE.Color(veinColor)
  const marginC = marginTint ? new THREE.Color(marginTint) : null
  const dens = Math.sqrt(clamp(density, 0.35, 1.25))

  const deco = (kind) => (w) => {
    const [u, v] = w.ab
    const absV = Math.abs(v)
    let c
    if (kind === 'vein') {
      c = veinC.clone().multiplyScalar(0.92 + rnd() * 0.16)
    } else if (kind === 'edge') {
      c = lerpColor(palette, 0.14 + u * 0.3).multiplyScalar(0.72)
      if (marginC) c.lerp(marginC, 0.3)
    } else {
      // body rows: base-to-tip gradient, darker margin, pale midrib, soft mottling so no flat green patches
      const mott = (noise2(u * 7 + leafIndex * 5.3, v * 11) - 0.5) * 0.22
      const tone = clamp(0.16 + u * 0.60 - absV * 0.26 + mott, 0, 1)
      c = lerpColor(palette, tone)
      if (absV < 0.07) c.lerp(veinC, 0.55)
      else if (absV > 0.86) {
        c.multiplyScalar(0.8)
        if (marginC && u < 0.5) c.lerp(marginC, 0.22)
      }
    }
    c.multiplyScalar(gain * (0.95 + rnd() * 0.1))
    const cB = c.clone().multiplyScalar(0.94 + rnd() * 0.12)
    Object.assign(w, {
      comp: COMP.LEAF,
      color: c,
      colorB: cB,
      hinge,
      sway: swayVal,
      delay: clamp(leafIndex * 0.10 + u * 0.48 + absV * 0.15 + rnd() * 0.05, 0, 1),
      open: clamp(leafIndex * 0.12, 0, 0.8),
    })
  }

  // 1. Dense body rows (spacing ~0.0095 world at the widest part)
  const rows = clamp(Math.round((1.92 * W * dens) / 0.0095), 9, 150)
  for (let j = 0; j < rows; j++) {
    const v0 = -0.96 + ((j + 0.5) / rows) * 1.92
    layLine(ctx, {
      S,
      line: (t) => [t, v0],
      next: (t) => [t, v0 + 1.92 / rows],
      t0: 0.025,
      t1: 0.985,
      fill: 1.18,
      minH: 0.0065,
      maxH: 0.02,
      gap: 0.02,
      maxAspectCap: 5.5,
      decorate: deco('body'),
    })
  }

  // 2. Veins lifted slightly above the body
  if (parallelVeins > 0) {
    const n = Math.max(3, Math.min(5, parallelVeins))
    for (let j = 0; j < n; j++) {
      const v0 = ((j + 0.5) / n - 0.5) * 1.5
      layLine(ctx, {
        S: Slift,
        line: (t) => [t, v0],
        t0: 0.06,
        t1: 0.95,
        minH: 0.0065,
        maxH: 0.012,
        hScale: () => 0.0085,
        gap: 0.02,
        maxAspectCap: 5.0,
        decorate: deco('vein'),
      })
    }
  } else {
    const veins = Math.max(10, Math.round((veinCount * dens) / 1.4))
    const kk = 0.36
    const du = 0.96 / veins
    for (const side of [-1, 1]) {
      for (let j = 0; j < veins; j++) {
        const u0 = j * du + 0.04
        layLine(ctx, {
          S: Slift,
          line: (t) => [u0 + kk * t, side * t * 0.94],
          t0: 0.06,
          t1: Math.min(0.94, (0.99 - u0) / kk),
          minH: 0.0065,
          maxH: 0.011,
          hScale: () => 0.0082,
          gap: 0.03,
          maxAspectCap: 4.5,
          decorate: deco('vein'),
        })
      }
    }
  }
  // pale midrib on top
  layLine(ctx, {
    S: Slift,
    line: (t) => [t, 0],
    t0: 0.02,
    t1: 0.97,
    minH: 0.0075,
    maxH: 0.016,
    maxAspectCap: 5.0,
    hScale: (t) => 0.0135 * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, t * 1.05))),
    gap: 0.02,
    decorate: deco('vein'),
  })

  // 3. Darker margin chain on both edges
  for (const side of [-1, 1]) {
    layLine(ctx, {
      S: Slift,
      line: (t) => [t, side * 0.985],
      t0: 0.03,
      t1: 0.98,
      minH: 0.0065,
      maxH: 0.014,
      maxAspectCap: 4.5,
      hScale: () => 0.0105,
      gap: 0.03,
      decorate: deco('edge'),
    })
  }
}

/* ------------------------------------------------------------------
   Even-spacing streamline tracer (Jobard-Lefer) in photo space.
   heightPx(px, py) -> local word height in analysis pixels. Each call owns its own occupancy grid,
   so a second call produces an independent back sheet whose rows fall between the first sheet's rows.
------------------------------------------------------------------ */
export function traceStreamlines({
  mask, dirX, dirY, W, H, bounds, cx, cy, heightPx, sepFactor, seedStep, rnd, offset = 0, maxSteps = 190,
}) {
  const cellPx = 3
  const gw = Math.ceil(W / cellPx)
  const gh = Math.ceil(H / cellPx)
  const grid = new Map()
  const key = (gx, gy) => gy * 4096 + gx
  const sepAt = (px, py) => Math.max(1.8, heightPx(px, py) * sepFactor)

  const canPlace = (px, py, sepPx, ownId) => {
    const gx = Math.floor(px / cellPx)
    const gy = Math.floor(py / cellPx)
    const sp = Math.max(1, Math.ceil(sepPx / cellPx))
    for (let dy = -sp; dy <= sp; dy++) {
      const ny = gy + dy
      if (ny < 0 || ny >= gh) continue
      for (let dx = -sp; dx <= sp; dx++) {
        const nx = gx + dx
        if (nx < 0 || nx >= gw) continue
        const b = grid.get(key(nx, ny))
        if (!b) continue
        for (let k = 0; k < b.length; k += 4) {
          if (ownId !== null && b[k + 3] === ownId) continue
          const ddx = px - b[k], ddy = py - b[k + 1]
          const req = Math.min(sepPx, b[k + 2]) * 0.86
          if (ddx * ddx + ddy * ddy < req * req) return false
        }
      }
    }
    return true
  }
  const insertPt = (px, py, sepPx, lid) => {
    const k = key(Math.floor(px / cellPx), Math.floor(py / cellPx))
    let b = grid.get(k)
    if (!b) { b = []; grid.set(k, b) }
    b.push(px, py, sepPx, lid)
  }

  const traceHalf = (sx, sy, sign, lid) => {
    const pts = []
    let px = sx, py = sy, pdx = 0, pdy = 0
    for (let s = 0; s < maxSteps; s++) {
      const ix = clamp(Math.round(px), 0, W - 1)
      const iy = clamp(Math.round(py), 0, H - 1)
      const idx = iy * W + ix
      if (!mask[idx]) break
      let vx = dirX[idx] * sign, vy = dirY[idx] * sign
      if (s > 0 && vx * pdx + vy * pdy < 0) { vx = -vx; vy = -vy }
      pdx = vx; pdy = vy
      const sepPx = sepAt(px, py)
      const stepPx = clamp(sepPx * 0.6, 1.5, 6.0)
      px += vx * stepPx
      py += vy * stepPx
      if (px < 1 || px >= W - 1 || py < 1 || py >= H - 1) break
      if (!mask[Math.round(py) * W + Math.round(px)]) break
      if (!canPlace(px, py, sepPx, lid)) break
      pts.push([px, py])
      insertPt(px, py, sepPx, lid)
    }
    return pts
  }

  const seeds = []
  for (let y = bounds.minY + 2; y <= bounds.maxY - 2; y += seedStep) {
    for (let x = bounds.minX + 2; x <= bounds.maxX - 2; x += seedStep) {
      const sx = x + (rnd() - 0.5) * seedStep * 0.7 + offset
      const sy = y + (rnd() - 0.5) * seedStep * 0.7 + offset
      const ix = clamp(Math.round(sx), 0, W - 1)
      const iy = clamp(Math.round(sy), 0, H - 1)
      if (!mask[iy * W + ix]) continue
      seeds.push([sx, sy, Math.hypot(sx - cx, sy - cy)])
    }
  }
  seeds.sort((a, b) => a[2] - b[2])

  const lines = []
  let lid = 1
  for (let i = 0; i < seeds.length; i++) {
    const [sx, sy] = seeds[i]
    const sepPx = sepAt(sx, sy)
    if (!canPlace(sx, sy, sepPx, null)) continue
    const id = lid++
    insertPt(sx, sy, sepPx, id)
    const fwd = traceHalf(sx, sy, 1, id)
    const bwd = traceHalf(sx, sy, -1, id)
    bwd.reverse()
    const pts = [...bwd, [sx, sy], ...fwd]
    if (pts.length >= 4) lines.push(pts)
  }
  return lines
}


/* ------------------------------------------------------------------
   5. Finalize Build & Bounding Box
------------------------------------------------------------------ */
export function finalizeBuild(ctx, rnd, headBase, centerWorld, stemPts = null) {
  const attributes = pack(ctx.out, rnd)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity
  const pos1 = attributes.iPos1
  for (let i = 0; i < pos1.length; i += 3) {
    const x = pos1[i], y = pos1[i + 1], z = pos1[i + 2]
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  if (!isFinite(minX)) {
    minX = -1; maxX = 1; minY = 0; maxY = 4; minZ = -1; maxZ = 1
  }
  return {
    attributes,
    count: ctx.out.length,
    headBase: headBase.toArray(),
    centerWorld: centerWorld.toArray(),
    stem: stemPts ? stemPts.map((p) => p.toArray()) : null,
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
  }
}
