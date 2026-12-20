// Rose module (dense, photo-accurate):
// - Cut-out of the user's deep-crimson rose photo drives every word's colour (two colours per word) and the
//   direction of every row (structure-tensor eigenvectors blended with a concentric swirl prior), so rows
//   follow the real petal folds.
// - Two independent, tightly packed word sheets (front 100%, back 62% shifted half a row) so black shows
//   only in true shadows, plus dark contour chains along petal edges and folds.
// - Procedural stem with thorns and 3 compound leaves (5 serrated leaflets each) hinged to the stem.

import * as THREE from 'three'
import { CONFIG } from '../../config'
import { v3, COMP, rng32, Picker, lerpColor, layLine } from '../typographyPlacement'
import {
  DEG,
  clamp,
  cleanBloomMask,
  preprocessPhotoColors,
  computeFields,
  sampleEnhancedRGB,
  makeCalibratedColor,
  addProceduralStem,
  addLeafBlade,
  traceStreamlines,
  finalizeBuild,
} from './common'

const ROSE_STEM_PAL = [[0, '#183d22'], [0.5, '#2b6132'], [1, '#4c8745']]
const ROSE_LEAF_PAL = [[0, '#1f4d2b'], [0.5, '#2f6633'], [1, '#3f7d3a']]

// Rose-specific stem: shorter than the shared one so the large bloom stays prominent in the default framing
export const ROSE_STEM = [
  v3(0, 0, -0.04),
  v3(0.3, 0.95, -0.14),
  v3(-0.24, 1.98, -0.10),
  v3(0.0, 2.88, -0.06),
]

function addRoseStemAndCompoundLeaves(ctx, stemCurve, density) {
  const headY = stemCurve.getPoint(1).y

  // Stem + 7 small triangular thorns (#7a3b2a)
  addProceduralStem(ctx, stemCurve, {
    rBase: 0.056,
    rTop: 0.04,
    palette: ROSE_STEM_PAL,
    density,
    thorns: { count: 7, color: '#7a3b2a' },
    tMax: 0.97,
  })

  // Serrated oval rose leaflet silhouette
  const serratedOval = (u) => {
    const base = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(clamp(u, 0, 1), 0.72))), 0.82)
    const serration = 1 + 0.09 * Math.sin(u * Math.PI * 18)
    return base * serration
  }

  const branches = [
    { t: 0.3, az: 202, len: 1.15, elev: 26 },
    { t: 0.52, az: 22, len: 1.05, elev: 30 },
    { t: 0.72, az: 138, len: 0.86, elev: 36 },
  ]

  branches.forEach((br, bi) => {
    const attach = stemCurve.getPoint(br.t)
    const dir = v3(Math.cos(br.az * DEG), Math.sin(br.elev * DEG) * 0.45, Math.sin(br.az * DEG)).normalize()
    const lat = dir.clone().cross(v3(0, 1, 0)).normalize()
    const swayVal = clamp(attach.y / headY, 0.2, 1.1)

    // Petiole
    const petioleEnd = attach.clone().addScaledVector(dir, br.len * 0.72)
    const petioleS = (u, v) => attach.clone().lerp(petioleEnd, clamp(u, 0, 1)).add(v3(0, v * 0.015, 0))
    layLine(ctx, {
      S: petioleS,
      line: (u) => [u, 0],
      t0: 0.02,
      t1: 0.98,
      minH: 0.009,
      maxH: 0.018,
      maxAspectCap: 4.5,
      hScale: () => 0.014,
      decorate: (w) => {
        const c = lerpColor(ROSE_STEM_PAL, 0.4 + w.tc * 0.4)
        Object.assign(w, {
          comp: COMP.LEAF,
          color: c,
          colorB: c,
          hinge: attach.clone(),
          sway: swayVal,
          delay: clamp(bi * 0.14 + w.tc * 0.15, 0, 1),
          open: bi * 0.15,
        })
      },
    })

    // 5 leaflets: 2 basal pairs + 1 terminal
    const leaflets = [
      { pos: 0.34, side: -1, L: br.len * 0.38, W: 0.17, angle: -0.95 },
      { pos: 0.34, side: 1, L: br.len * 0.38, W: 0.17, angle: 0.95 },
      { pos: 0.68, side: -1, L: br.len * 0.44, W: 0.19, angle: -0.78 },
      { pos: 0.68, side: 1, L: br.len * 0.44, W: 0.19, angle: 0.78 },
      { pos: 0.98, side: 0, L: br.len * 0.52, W: 0.23, angle: 0.0 },
    ]
    leaflets.forEach((lf, li) => {
      const basePt = attach.clone().lerp(petioleEnd, lf.pos)
      const lfDir = dir.clone().multiplyScalar(Math.cos(lf.angle)).addScaledVector(lat, Math.sin(lf.angle)).normalize()
      addLeafBlade(ctx, {
        basePt,
        dirVec: lfDir,
        L: lf.L,
        W: lf.W,
        elev: [72, 18],
        droop: [4, 28],
        fold: [0.8, 0.22],
        twist: lf.side * 0.15,
        shapeFn: serratedOval,
        palette: ROSE_LEAF_PAL,
        veinColor: '#8fbf6a',
        marginTint: '#6b3a2a',
        veinCount: 16,
        leafIndex: bi + li * 0.15,
        swayVal,
        density,
        gain: 1.12,
      })
    })
  })
}

export function buildRose(rgba, W, H, spec, entries, density = 1, seed = 11) {
  const rnd = rng32(seed)
  const ctx = { rnd, picker: new Picker(entries, rnd), out: [] }
  const gain = spec.inkGain ?? CONFIG.inkGain

  const stemCurve = new THREE.CubicBezierCurve3(...ROSE_STEM)
  const headBase = ROSE_STEM[3].clone()

  // 1. Procedural stem, thorns and 3 compound 5-leaflet leaves
  addRoseStemAndCompoundLeaves(ctx, stemCurve, density)

  // 2. Clean bloom mask from the photo (ignores any green and grey fragments)
  const mask = rgba ? cleanBloomMask(rgba, W, H, { keepGreen: false }) : null
  if (!mask) {
    return finalizeBuild(ctx, rnd, headBase, headBase.clone().add(v3(0, 1, 0.1)), ROSE_STEM)
  }

  let minX = W, maxX = 0, minY = H, maxY = 0, sumX = 0, sumY = 0, cnt = 0
  for (let y = 0; y < H; y++) {
    const row = y * W
    for (let x = 0; x < W; x++) {
      if (!mask[row + x]) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      sumX += x
      sumY += y
      cnt++
    }
  }
  const cx = cnt > 0 ? sumX / cnt : W * 0.5
  const cy = cnt > 0 ? sumY / cnt : H * 0.5
  const span = Math.max(1, maxX - minX, maxY - minY)
  const worldPerPx = CONFIG.headDiameterWorld / span
  const headRWorld = CONFIG.headDiameterWorld * 0.5

  // Seat the bloom on the stem: bottom-centre of the photo bloom meets the stem tip
  let bx = 0, bn = 0
  const bandTop = maxY - (maxY - minY) * 0.12
  for (let y = Math.floor(bandTop); y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (mask[y * W + x]) { bx += x; bn++ }
    }
  }
  const bottomX = bn > 0 ? bx / bn : cx
  const centerWorld = v3(
    headBase.x - (bottomX - cx) * worldPerPx,
    headBase.y - 0.04 + (maxY - cy) * worldPerPx,
    0.16
  )

  // 2b. TRUE 3D VOLUMETRIC ROSE BODY (so 90° side and 180° back views look like a real plump 3D rose!)
  // Builds a rounded green calyx/receptacle seated right on headBase, 5 curved green sepals,
  // and 3 overlapping rings of cupped 3D crimson petals wrapping around the full 360° back & sides.
  const receptacleCenter = v3(headBase.x, headBase.y + 0.14, headBase.z - 0.06)
  const sepPal = [[0, '#14381e'], [0.55, '#2b6132'], [1, '#4f8c46']]

  // Green calyx/receptacle cup seated flush on the stem tip, slightly behind the front petal face
  const calyxRings = Math.max(16, Math.round(22 * Math.sqrt(density)))
  for (let ri = 0; ri < calyxRings; ri++) {
    const t = ri / (calyxRings - 1)
    const r = 0.048 + 0.28 * Math.pow(t, 0.72)
    const y = headBase.y - 0.12 + t * 0.48
    const cz = headBase.z - 0.02 - t * 0.08
    const calS = (u, _, pose) => {
      const a = u * Math.PI * 2
      const P1 = v3(headBase.x + Math.cos(a) * r, y, cz + Math.sin(a) * r)
      return pose === 1 ? P1 : P1.clone()
    }
    layLine(ctx, {
      S: calS, line: (u) => [u, 0], t0: 0, t1: 0.99, gap: 0.02,
      minH: 0.010, maxH: 0.020, maxAspectCap: 4.0, hScale: () => 0.016,
      decorate: (w) => {
        const c = makeCalibratedColor([0.14 + 0.10 * t, 0.34 + 0.14 * t, 0.15 + 0.06 * t], rnd, 1.0, 1.08)
        Object.assign(w, {
          comp: COMP.STEM, color: c, colorB: c, hinge: headBase.clone(),
          delay: 0.25 + t * 0.2, open: 0, sway: 0.95, aux: t,
        })
      },
    })
  }

  // 5 curved pointed 3D green sepals flaring outward under the rose petals
  for (let si = 0; si < 5; si++) {
    const sa = (si / 5) * Math.PI * 2 + 0.25
    const cosS = Math.cos(sa), sinS = Math.sin(sa)
    const sepS = (u, v, pose) => {
      const uu = clamp(u, 0, 1)
      const env = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(uu, 0.58))), 1.1)
      const r = 0.26 + uu * 0.64
      const y = headBase.y + 0.28 + Math.sin(uu * 0.9) * 0.12 - Math.pow(uu, 2) * 0.34
      const lat = v * 0.18 * env
      const P1 = v3(headBase.x + cosS * r - sinS * lat, y, receptacleCenter.z + sinS * r + cosS * lat)
      return pose === 1 ? P1 : P1.clone()
    }
    for (const sv of [-0.55, 0, 0.55]) {
      layLine(ctx, {
        S: sepS, line: (u) => [u, sv], t0: 0.03, t1: 0.96, gap: 0.04,
        minH: 0.009, maxH: 0.018, maxAspectCap: 4.0, hScale: () => 0.014,
        decorate: (w) => {
          const c = lerpColor(sepPal, clamp(0.25 + w.tc * 0.65, 0, 1))
          Object.assign(w, {
            comp: COMP.LEAF, color: c, colorB: c, hinge: receptacleCenter.clone(),
            delay: clamp(0.32 + w.tc * 0.25, 0, 1), open: 0.2, sway: 0.98, aux: w.tc,
          })
        },
      })
    }
  }

  // 3D volumetric cupped crimson petals wrapping the sides & back of the rose (full 360° silhouette!)
  const cupLayers = [
    { count: 10, baseR: 0.22, len: 1.02, wid: 0.86, tiltStart: 0.68, tiltCurl: -0.35, yOff: -0.52, bright: 0.72 },
    { count: 8,  baseR: 0.16, len: 0.96, wid: 0.80, tiltStart: 0.48, tiltCurl: -0.25, yOff: -0.36, bright: 0.86 },
  ]
  for (const lay of cupLayers) {
    for (let pi = 0; pi < lay.count; pi++) {
      const a = (pi / lay.count) * Math.PI * 2 + (lay.count === 8 ? 0.39 : 0.0)
      const cosA = Math.cos(a), sinA = Math.sin(a)
      // Skip front-facing petals so the photo-guided crimson front face stays clean
      if (sinA > 0.42) continue
      const pS = (u, v, pose) => {
        const uu = clamp(u, 0, 1)
        const env = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(uu, 0.58))), 0.78)
        const tilt = lay.tiltStart + lay.tiltCurl * uu * uu
        const r = lay.baseR + Math.sin(tilt) * uu * lay.len + 0.18 * (1 - v * v) * uu
        const y = centerWorld.y + lay.yOff + Math.cos(tilt) * uu * lay.len
        const lat = v * lay.wid * 0.5 * env
        const px = centerWorld.x + cosA * r - sinA * lat
        const pz = (centerWorld.z - 0.18) + sinA * r + cosA * lat
        const P1 = v3(px, y, pz)
        return pose === 1 ? P1 : P1.clone()
      }
      const pLines = Math.max(8, Math.round(13 * Math.sqrt(density)))
      for (let j = 0; j < pLines; j++) {
        const v0 = -0.92 + (j / Math.max(1, pLines - 1)) * 1.84
        layLine(ctx, {
          S: pS, line: (u) => [u, v0], next: (u) => [u, v0 + 1.84 / pLines],
          t0: 0.03, t1: 0.96, fill: 1.24, gap: 0.03,
          minH: 0.0085, maxH: 0.024, maxAspectCap: 4.5,
          decorate: (w) => {
            const c = makeCalibratedColor(
              [
                clamp(0.18 + w.tc * 0.60, 0, 1),
                clamp(0.015 + w.tc * 0.06, 0, 1),
                clamp(0.04 + w.tc * 0.10, 0, 1),
              ],
              rnd,
              lay.bright * (0.78 + 0.28 * Math.abs(v0)),
              gain
            )
            Object.assign(w, {
              comp: COMP.PETAL, color: c, colorB: c, hinge: centerWorld.clone(),
              delay: clamp(0.42 + w.tc * 0.42, 0, 1), open: 0.3, sway: 1.0, aux: w.tc,
            })
          },
        })
      }
    }
  }

  // 3. Photo colour: gentle CLAHE + S-curve + split-tone + soft tonal bands (deep crimson preserved)
  const { enhanced, enhLum } = preprocessPhotoColors(rgba, mask, W, H, spec)
  const { sdf, grad, rawGrad, dirX, dirY } = computeFields(mask, enhLum, W, H, cx, cy, 'swirl')
  const bounds = { minX, maxX, minY, maxY }

  const pxToWorld = (px, py, zOff = 0) => {
    const dx = (px - cx) * worldPerPx
    const dy = (cy - py) * worldPerPx
    const rn = clamp(Math.hypot(dx, dy) / Math.max(0.2, headRWorld), 0, 1.3)
    const ang = Math.atan2(dy, dx)
    const z = 0.52 * Math.cos(rn * Math.PI * 0.58) + 0.07 * Math.sin(rn * 16 + ang * 3) * rn + zOff
    return v3(centerWorld.x + dx, centerWorld.y + dy, centerWorld.z + z)
  }

  const makeBudPose = (P1) => {
    const rel = P1.clone().sub(centerWorld)
    const radXY = Math.hypot(rel.x, rel.y)
    if (radXY < 1e-4) return P1.clone()
    const axis = v3(-rel.y / radXY, rel.x / radXY, 0)
    const angle = -70 * DEG * clamp(radXY / (headRWorld * 1.1), 0.25, 1)
    return rel.applyAxisAngle(axis, angle).add(centerWorld)
  }

  // Word height (world): small at petal edges, folds and dew detail, slightly larger in smooth open petal areas
  const hScaleD = 1 / Math.sqrt(clamp(density, 0.35, 1.25))
  const hWorldAt = (px, py) => {
    const ix = clamp(Math.round(px), 0, W - 1)
    const iy = clamp(Math.round(py), 0, H - 1)
    const idx = iy * W + ix
    const rn = clamp(Math.hypot(px - cx, py - cy) / (span * 0.5), 0, 1)
    const edgeF = clamp(sdf[idx] / (span * 0.05), 0.4, 1.0)
    const detailF = clamp(1.0 - grad[idx] * 2.6, 0.45, 1.0)
    const radialF = 0.72 + 0.28 * rn // inner petals smaller and tighter
    return clamp((0.0062 + 0.0088 * edgeF * detailF * radialF) * hScaleD, 0.0062, 0.0155)
  }
  const hPxAt = (px, py) => hWorldAt(px, py) / worldPerPx

  // 4. Two independent dense sheets of rows that follow the petal folds
  const maxDist = Math.max(1, span * 0.52)
  const limit = CONFIG.targetWordsMax * density
  const seedStep = Math.max(2, Math.round(3 / Math.sqrt(density)))
  const sheets = [
    { id: 0, zOff: 0, bright: 1.0, sep: CONFIG.streamlineSep, hMul: 1.0, shift: 0 },
    { id: 1, zOff: -0.03, bright: CONFIG.backSheetBrightness, sep: CONFIG.streamlineSep * 1.05, hMul: 1.1, shift: 1.6 },
  ]

  for (const sh of sheets) {
    const lines = traceStreamlines({
      mask, dirX, dirY, W, H, bounds, cx, cy,
      heightPx: (px, py) => hPxAt(px, py) * sh.hMul,
      sepFactor: sh.sep,
      seedStep,
      rnd,
      offset: sh.shift,
    })

    for (let li = 0; li < lines.length; li++) {
      if (ctx.out.length >= limit) break
      const spline = new THREE.SplineCurve(lines[li].map(([x, y]) => new THREE.Vector2(x, y)))
      const S = (px, py, pose) => {
        const P1 = pxToWorld(px, py, sh.zOff)
        return pose === 1 ? P1 : makeBudPose(P1)
      }
      const lineFn = (t) => { const p = spline.getPoint(clamp(t, 0, 1)); return [p.x, p.y] }

      layLine(ctx, {
        S,
        line: lineFn,
        t0: 0.004,
        t1: 0.996,
        gap: 0.02,
        minH: 0.0062,
        maxH: 0.02,
        maxAspectCap: CONFIG.maxPetalWordAspect,
        hScale: (t) => {
          const [px, py] = lineFn(t)
          return hWorldAt(px, py) * sh.hMul
        },
        decorate: (w) => {
          const [ac, bc] = w.ab
          const p1 = w.pose[1]
          const pxA = cx + (p1.Pa.x - centerWorld.x) / worldPerPx
          const pyA = cy - (p1.Pa.y - centerWorld.y) / worldPerPx
          const pxB = cx + (p1.Pb.x - centerWorld.x) / worldPerPx
          const pyB = cy - (p1.Pb.y - centerWorld.y) / worldPerPx
          const radPx = Math.max(1.4, (w.h * 0.5) / worldPerPx)

          const rn = clamp(Math.hypot(ac - cx, bc - cy) / maxDist, 0, 1)
          const shade = sh.bright * (0.95 + 0.07 * rn)
          const color = makeCalibratedColor(sampleEnhancedRGB(enhanced, mask, W, H, pxA, pyA, radPx), rnd, shade, gain)
          const colorB = makeCalibratedColor(sampleEnhancedRGB(enhanced, mask, W, H, pxB, pyB, radPx), rnd, shade, gain)

          Object.assign(w, {
            comp: rn < 0.2 ? COMP.CENTRE : COMP.PETAL,
            color,
            colorB,
            sheet: sh.id,
            hinge: centerWorld.clone(),
            delay: clamp(rn * 0.86 + rnd() * 0.08, 0, 1),
            open: clamp(rn * 0.72 + rnd() * 0.06, 0, 1),
            sway: 1.0,
            aux: rn,
          })
        },
      })
    }
  }

  // 5. Dark contour chains along petal edges and strong fold lines
  const visitedEdge = new Uint8Array(W * H)
  const edgeStep = Math.max(3, Math.round(4 / Math.sqrt(density)))
  for (let y = minY + 2; y <= maxY - 2; y += edgeStep) {
    for (let x = minX + 2; x <= maxX - 2; x += edgeStep) {
      if (ctx.out.length >= limit) break
      const idx = y * W + x
      if (!mask[idx] || visitedEdge[idx]) continue
      const isEdge = sdf[idx] <= 3.0 || rawGrad[idx] > 0.42
      if (!isEdge) continue

      const pts = [[x, y]]
      let px = x, py = y, pdx = 0, pdy = 0
      for (let s = 0; s < 30; s++) {
        const ix = clamp(Math.round(px), 0, W - 1)
        const iy = clamp(Math.round(py), 0, H - 1)
        const ii = iy * W + ix
        visitedEdge[ii] = 1
        let vx = dirX[ii], vy = dirY[ii]
        if (s > 0 && vx * pdx + vy * pdy < 0) { vx = -vx; vy = -vy }
        pdx = vx; pdy = vy
        px += vx * 3.4
        py += vy * 3.4
        const nx = clamp(Math.round(px), 0, W - 1)
        const ny = clamp(Math.round(py), 0, H - 1)
        const ni = ny * W + nx
        if (!mask[ni] || visitedEdge[ni] || (sdf[ni] > 4.5 && rawGrad[ni] < 0.3)) break
        pts.push([px, py])
      }
      if (pts.length < 4) continue
      const spline = new THREE.SplineCurve(pts.map(([ex, ey]) => new THREE.Vector2(ex, ey)))
      const S = (px2, py2, pose) => {
        const P1 = pxToWorld(px2, py2, 0.014)
        return pose === 1 ? P1 : makeBudPose(P1)
      }
      const lineFn = (t) => { const p = spline.getPoint(clamp(t, 0, 1)); return [p.x, p.y] }
      layLine(ctx, {
        S,
        line: lineFn,
        t0: 0.02,
        t1: 0.98,
        gap: 0.03,
        minH: 0.0062,
        maxH: 0.012,
        maxAspectCap: 4.5,
        hScale: () => 0.0085,
        decorate: (w) => {
          const [ac, bc] = w.ab
          const rgb = sampleEnhancedRGB(enhanced, mask, W, H, ac, bc, 2)
          const c = makeCalibratedColor(rgb, rnd, CONFIG.contourBrightness, gain)
          const rn = clamp(Math.hypot(ac - cx, bc - cy) / maxDist, 0, 1)
          Object.assign(w, {
            comp: COMP.PETAL,
            color: c,
            colorB: c,
            hinge: centerWorld.clone(),
            delay: clamp(rn * 0.88 + 0.04, 0, 1),
            open: clamp(rn * 0.72, 0, 1),
            sway: 1.0,
            aux: rn,
          })
        },
      })
    }
  }

  return finalizeBuild(ctx, rnd, headBase, centerWorld, ROSE_STEM)
}
