// Sunflower module (matched to the user's uploaded golden sunflower reference photo):
// - COMPLETELY FILLED centre disc (zero empty black hole anywhere):
//     * 0.00..0.34  dense olive-green immature floret dome (#4e5e19 -> #3d4912 -> #2c330d)
//     * 0.34..0.72  deep dark reddish-chocolate floret ring (#2d0e06 -> #4b180a -> #6c280c)
//     * 0.72..0.92  rich russet-amber ring (#85370a -> #b8600c)
//     * 0.92..1.00  golden-amber pollen edge (#d6840b -> #f0b214)
//   Built from concentric packed centre rings + interlocking 34/55 Fibonacci spiral arms + dense back sheet.
// - Two overlapping rows of lush golden-amber ray petals (#cc6d00 -> #ee9a00 -> #ffc608 -> #ffe042)
//   with subtle parallel veins and natural tip taper.
// - Procedural sturdy green stem (#4d7830 -> #6c9640) with 4 large heart-shaped serrated leaves.
// - All colours convert sRGB -> linear via THREE.SRGBColorSpace for true photo fidelity.

import * as THREE from 'three'
import { CONFIG } from '../../config'
import { v3, COMP, rng32, Picker, lerpColor, layLine } from '../typographyPlacement'
import {
  DEG,
  GOLDEN,
  STEM,
  clamp,
  noise2,
  cleanBloomMask,
  preprocessPhotoColors,
  sampleEnhancedRGB,
  addProceduralStem,
  addLeafBlade,
  finalizeBuild,
} from './common'

const SF_STEM_PAL = [[0, '#36541e'], [0.45, '#4d7830'], [0.8, '#6c9640'], [1, '#8eb354']]
const SF_LEAF_PAL = [[0, '#274f1e'], [0.55, '#3f7329'], [1, '#5d9139']]
const SF_PETAL_PAL = [[0, '#d47400'], [0.22, '#f2a400'], [0.58, '#ffca0a'], [0.86, '#ffde2e'], [1, '#ffe860']]

function toLinearSRGB(c, mult = 1.0) {
  const out = new THREE.Color()
  out.setRGB(
    clamp(c.r * mult, 0, 1),
    clamp(c.g * mult, 0, 1),
    clamp(c.b * mult, 0, 1),
    THREE.SRGBColorSpace
  )
  return out
}

function discZoneColorSRGB(rn, latticeLight, rnd) {
  let c
  if (rn < 0.30) {
    // Olive-green immature floret dome in the very middle (matching user's photo!)
    const t = rn / 0.30
    c = new THREE.Color('#5a6e1c').lerp(new THREE.Color('#2d360d'), t * 0.85)
    if (latticeLight) c.lerp(new THREE.Color('#869c2c'), 0.55)
  } else if (rn < 0.76) {
    // Prominent DARK mahogany-chocolate floret ring with crisp alternating light/dark diamond texture
    const t = (rn - 0.30) / 0.46
    if (latticeLight) {
      c = new THREE.Color('#6b2009').lerp(new THREE.Color('#9e3810'), t * 0.7)
    } else {
      c = new THREE.Color('#140402').lerp(new THREE.Color('#2b0a04'), t)
    }
  } else if (rn < 0.92) {
    // Rich russet-amber mid floret ring
    const t = (rn - 0.76) / 0.16
    c = latticeLight
      ? new THREE.Color('#a84d0a').lerp(new THREE.Color('#df8512'), t)
      : new THREE.Color('#3b1405').lerp(new THREE.Color('#692808'), t)
  } else {
    // Open golden-amber pollen rim where petals begin
    const t = (rn - 0.92) / 0.08
    c = new THREE.Color('#d4840a').lerp(new THREE.Color('#f7bc18'), t)
    if (latticeLight || rnd() < 0.35) c.lerp(new THREE.Color('#ffe042'), 0.65)
  }
  const jit = 0.92 + rnd() * 0.16
  return toLinearSRGB(c, jit * (latticeLight ? 1.38 : 1.05))
}

function addSunflowerStemAndLeaves(ctx, density) {
  const stemCurve = new THREE.CubicBezierCurve3(STEM.P0, STEM.P1, STEM.P2, STEM.P3)
  const headY = STEM.P3.y

  addProceduralStem(ctx, stemCurve, {
    rBase: 0.088,
    rTop: 0.064,
    palette: SF_STEM_PAL,
    density,
    streaks: true,
    tMax: 0.88,
  })

  const heartSerrated = (u) => {
    const base = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(clamp(u, 0, 1), 0.56))), 0.72) * (1 + 0.34 * Math.exp(-u * 4.5))
    const saw = 1 + 0.09 * Math.sin(u * Math.PI * 14)
    return base * saw
  }

  // 4 large heart-shaped rough leaves hinged cleanly to the stem (matching reference silhouette)
  const leaves = [
    { t: 0.20, az: 198, L: 1.38, W: 0.58, elev: [72, 18], droop: [4, 38], twist: 0.2 },
    { t: 0.34, az: 16,  L: 1.45, W: 0.60, elev: [74, 20], droop: [4, 36], twist: -0.2 },
    { t: 0.54, az: 186, L: 1.24, W: 0.52, elev: [76, 24], droop: [4, 34], twist: 0.18 },
    { t: 0.70, az: 24,  L: 1.10, W: 0.46, elev: [78, 28], droop: [4, 30], twist: -0.18 },
  ]

  leaves.forEach((lf, li) => {
    const attach = stemCurve.getPoint(lf.t)
    const dir = v3(Math.cos(lf.az * DEG), 0, Math.sin(lf.az * DEG))
    addLeafBlade(ctx, {
      basePt: attach,
      dirVec: dir,
      L: lf.L,
      W: lf.W,
      elev: lf.elev,
      droop: lf.droop,
      fold: [0.95, 0.24],
      twist: lf.twist,
      shapeFn: heartSerrated,
      palette: SF_LEAF_PAL,
      veinColor: '#9dc25e',
      veinCount: 22,
      leafIndex: li,
      swayVal: clamp(attach.y / headY, 0.2, 1.15),
      density,
      gain: 1.12,
    })
  })
}

export function buildSunflower(rgba, W, H, spec, entries, density = 1, seed = 11) {
  const rnd = rng32(seed)
  const ctx = { rnd, picker: new Picker(entries, rnd), out: [] }

  const headBase = STEM.P3.clone()
  const centerWorld = v3(0, STEM.P3.y + 0.30, 0.12)
  const headR = CONFIG.headDiameterWorld * 0.54 // ~1.27 world units
  const discR = headR * 0.38                     // matches uploaded photo disc proportion

  // Optional subtle photo tinting
  let photo = null
  if (rgba && W > 0 && H > 0) {
    const mask = cleanBloomMask(rgba, W, H, { keepGreen: false })
    const { enhanced } = preprocessPhotoColors(rgba, mask, W, H, spec)
    let minX = W, maxX = 0, minY = H, maxY = 0
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!mask[y * W + x]) continue
        if (x < minX) minX = x; if (x > maxX) maxX = x
        if (y < minY) minY = y; if (y > maxY) maxY = y
      }
    }
    photo = {
      mask, enhanced,
      cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5,
      halfSpan: Math.max(1, Math.max(maxX - minX, maxY - minY) * 0.5),
    }
  }

  const blendPhoto = (baseLinear, dx, dy, w) => {
    if (!photo) return baseLinear
    const px = photo.cx + (dx / headR) * photo.halfSpan
    const py = photo.cy - (dy / headR) * photo.halfSpan
    if (px < 1 || px >= W - 1 || py < 1 || py >= H - 1) return baseLinear
    if (!photo.mask[Math.round(py) * W + Math.round(px)]) return baseLinear
    const rgb = sampleEnhancedRGB(photo.enhanced, photo.mask, W, H, px, py, 2)
    const pLin = new THREE.Color().setRGB(clamp(rgb[0] * 1.1, 0, 1), clamp(rgb[1] * 1.1, 0, 1), clamp(rgb[2] * 1.1, 0, 1), THREE.SRGBColorSpace)
    return baseLinear.clone().lerp(pLin, w)
  }

  // 1. Procedural sturdy stem & 4 heart-shaped serrated leaves
  addSunflowerStemAndLeaves(ctx, density)

  const makeBudPose = (P1) => {
    const rel = P1.clone().sub(centerWorld)
    const radXY = Math.hypot(rel.x, rel.y)
    if (radXY < 1e-4) return P1.clone()
    const axis = v3(-rel.y / radXY, rel.x / radXY, 0)
    const angle = -70 * DEG * clamp(radXY / headR, 0.25, 1)
    return rel.applyAxisAngle(axis, angle).add(centerWorld)
  }

  // 2. SOLID, COMPLETELY FILLED CENTRE DISC (zero empty black hole!)
  const discDomeZ = (r) => 0.16 * Math.sqrt(Math.max(0, 1 - Math.min(1, (r / discR) ** 2)))
  const discS = (r, ang, pose) => {
    const P1 = v3(centerWorld.x + Math.cos(ang) * r, centerWorld.y + Math.sin(ang) * r, centerWorld.z + discDomeZ(r) + 0.04)
    return pose === 1 ? P1 : makeBudPose(P1)
  }

  // 2a. Concentric tightly packed rings from r = 0.008 ALL the way to r = discR (guarantees ZERO empty middle!)
  const dens = Math.sqrt(clamp(density, 0.45, 1.15))
  const ringCount = Math.round(30 * dens)
  for (let ri = 0; ri < ringCount; ri++) {
    const rn = (ri + 0.4) / ringCount
    const r = rn * discR
    const segs = rn < 0.16 ? 1 : rn < 0.45 ? 2 : 4
    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * Math.PI * 2 + ri * 0.42
      const a1 = ((s + 1) / segs) * Math.PI * 2 + ri * 0.42
      layLine(ctx, {
        S: (ang, _, pose) => discS(r, ang, pose),
        line: (t) => [a0 + (a1 - a0) * t, 0],
        t0: 0.0,
        t1: 0.99,
        gap: 0.02,
        minH: 0.009,
        maxH: 0.017,
        maxAspectCap: 3.4,
        hScale: () => 0.0125 + 0.003 * rn,
        decorate: (w) => {
          const ang = w.ab[0]
          const latticeLight = Math.sin(ang * 34 + rn * 18) * Math.cos(ang * 21 - rn * 14) > 0.05
          const c = discZoneColorSRGB(rn, latticeLight, rnd)
          const cB = discZoneColorSRGB(rn, !latticeLight, rnd)
          Object.assign(w, {
            comp: COMP.CENTRE,
            color: c,
            colorB: cB,
            hinge: centerWorld.clone(),
            delay: clamp(rn * 0.30 + rnd() * 0.04, 0, 1),
            open: 0,
            sway: 1.0,
            aux: rn,
          })
        },
      })
    }
  }

  // 2b. Interlocking Fibonacci 34-arm spiral florets overlaid cleanly for the diamond lattice texture
  const arms34 = 34
  const arms55 = 55
  const spiralTwist = 0.60 * Math.PI
  const spiralS = (r, ang, pose) => {
    const P1 = v3(centerWorld.x + Math.cos(ang) * r, centerWorld.y + Math.sin(ang) * r, centerWorld.z + discDomeZ(r) + 0.058)
    return pose === 1 ? P1 : makeBudPose(P1)
  }
  for (let a = 0; a < arms34; a++) {
    const a0 = (a / arms34) * Math.PI * 2
    layLine(ctx, {
      S: spiralS,
      line: (t) => [discR * (0.01 + 0.98 * t), a0 + spiralTwist * t * t],
      t0: 0.0,
      t1: 0.99,
      gap: 0.05,
      minH: 0.0075,
      maxH: 0.013,
      maxAspectCap: 3.0,
      hScale: (t) => 0.0088 + 0.0035 * t,
      decorate: (w) => {
        const r = w.ab[0]
        const ang = w.ab[1]
        const rn = clamp(r / discR, 0, 1)
        const phase55 = ((ang + spiralTwist * rn * rn * 1.618) / (Math.PI * 2)) * arms55
        const latticeLight = Math.sin(phase55 * Math.PI * 2) * Math.sin(rn * Math.PI * 28) > 0.08
        let c = discZoneColorSRGB(rn, latticeLight, rnd)
        let cB = discZoneColorSRGB(rn, !latticeLight, rnd)
        c = blendPhoto(c, Math.cos(ang) * r, Math.sin(ang) * r, 0.20)
        Object.assign(w, {
          comp: COMP.CENTRE,
          color: c,
          colorB: cB,
          hinge: centerWorld.clone(),
          delay: clamp(rn * 0.34 + rnd() * 0.03, 0, 1),
          open: 0,
          sway: 1.0,
          aux: rn,
        })
      },
    })
  }

  // 2c. Dead-centre olive-green plug (fills r = 0..0.06 with horizontal crossed mini words)
  const plugCol = toLinearSRGB(new THREE.Color('#5a6b1e'), 1.1)
  const plugColB = toLinearSRGB(new THREE.Color('#424f15'), 1.05)
  for (let py = -3; py <= 3; py++) {
    const oy = py * 0.014
    const maxW = Math.sqrt(Math.max(0.0001, 0.055 * 0.055 - oy * oy))
    const pS = (u, _, pose) => {
      const P1 = v3(centerWorld.x + (u - 0.5) * 2 * maxW, centerWorld.y + oy, centerWorld.z + discDomeZ(0) + 0.068)
      return pose === 1 ? P1 : makeBudPose(P1)
    }
    layLine(ctx, {
      S: pS,
      line: (t) => [t, 0],
      t0: 0.02, t1: 0.98, gap: 0.02,
      minH: 0.009, maxH: 0.014, maxAspectCap: 2.8, hScale: () => 0.012,
      decorate: (w) => {
        Object.assign(w, {
          comp: COMP.CENTRE,
          color: py % 2 === 0 ? plugCol.clone() : plugColB.clone(),
          colorB: plugCol.clone(),
          hinge: centerWorld.clone(),
          delay: 0.04 + Math.abs(py) * 0.02,
          open: 0, sway: 1.0, aux: 0.0,
        })
      },
    })
  }

  // 2d. Prominent dark mahogany-chocolate floret tufts across the 0.32..0.76 ring (Fibonacci golden angle!)
  // Gives unmistakable real-life dark floret texture at both 1x and 6x zoom.
  const floretCount = 260
  const darkFloretBase = toLinearSRGB(new THREE.Color('#1f0703'), 1.0)
  const darkFloretTip  = toLinearSRGB(new THREE.Color('#7c2c0e'), 1.35)
  for (let n = 0; n < floretCount; n++) {
    const f = n / floretCount
    const rn = Math.sqrt(0.32 * 0.32 + f * (0.76 * 0.76 - 0.32 * 0.32))
    const r = rn * discR
    const ang = n * GOLDEN
    const fx = centerWorld.x + Math.cos(ang) * r
    const fy = centerWorld.y + Math.sin(ang) * r
    const fz = centerWorld.z + discDomeZ(r) + 0.082
    const tuftS = (t, _, pose) => {
      const a = t * Math.PI * 2
      const rad = 0.012
      const P1 = v3(fx + Math.cos(a) * rad, fy + Math.sin(a) * rad, fz)
      return pose === 1 ? P1 : makeBudPose(P1)
    }
    layLine(ctx, {
      S: tuftS, line: (t) => [t, 0], t0: 0, t1: 0.9,
      minH: 0.0085, maxH: 0.013, maxAspectCap: 2.6, hScale: () => 0.011, gap: 0.02,
      decorate: (w) => {
        const isTip = rnd() < 0.32
        const c = isTip ? darkFloretTip.clone() : darkFloretBase.clone()
        Object.assign(w, {
          comp: COMP.CENTRE, color: c, colorB: c, hinge: centerWorld.clone(),
          delay: clamp(0.18 + rn * 0.25, 0, 1), open: 0, sway: 1.0, aux: rn,
        })
      },
    })
  }

  // 3. PETALS: 28 overlapping lush golden-amber rays (front) + 28 staggered back rays
  const rayRows = [
    { count: 28, offset: 0.0, lenScale: 1.02, zBase: 0.0,   bright: 1.08, phaseOff: 0.0 },
    { count: 28, offset: 0.5, lenScale: 0.90, zBase: -0.04, bright: 0.80, phaseOff: 0.08 },
  ]
  const grooveCol = toLinearSRGB(new THREE.Color('#c26800'), 1.05)

  for (const row of rayRows) {
    for (let i = 0; i < row.count; i++) {
      const ang = ((i + row.offset) / row.count) * Math.PI * 2 + (rnd() - 0.5) * 0.03
      const petalLen = (headR - discR) * row.lenScale * (0.94 + rnd() * 0.14)
      const petalW = (2 * Math.PI * discR) / (row.count * 0.52) // fuller overlapping petals like photo
      const twistAmt = (rnd() - 0.5) * 0.10
      const cosA = Math.cos(ang), sinA = Math.sin(ang)

      const S = (u, v, pose) => {
        const uu = clamp(u, 0, 1)
        const env = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(uu, 0.64))), 0.92)
        const r = discR * 0.93 + uu * petalLen
        const lat = v * petalW * 0.5 * env
        const dx = cosA * r - sinA * lat
        const dy = sinA * r + cosA * lat
        const curlZ = -0.10 * Math.pow(uu, 2.2)
        const grooveZ = -0.02 * Math.exp(-v * v * 12) * Math.sin(uu * Math.PI)
        const twistZ = twistAmt * lat * uu
        const P1 = v3(centerWorld.x + dx, centerWorld.y + dy, centerWorld.z + row.zBase + curlZ + grooveZ + twistZ)
        return pose === 1 ? P1 : makeBudPose(P1)
      }

      const lines = Math.max(8, Math.round(12 * dens))
      for (let j = 0; j < lines; j++) {
        const v0 = -0.90 + (j / Math.max(1, lines - 1)) * 1.80
        const isGroove = Math.abs(v0) < 0.14
        const rowT1 = Math.min(0.98, 0.98 - Math.max(0, Math.abs(v0) - 0.42) * 0.25)
        layLine(ctx, {
          S,
          line: (t) => [t, v0],
          next: (t) => [t, v0 + 1.80 / lines],
          t0: 0.02,
          t1: rowT1,
          fill: 1.24,
          minH: 0.0075,
          maxH: 0.024,
          maxAspectCap: CONFIG.maxPetalWordAspect,
          gap: 0.02,
          decorate: (w) => {
            const u = w.tc
            const m = (noise2(u * 4 + i * 3.1, v0 * 5) - 0.5) * 0.12
            const cA = toLinearSRGB(lerpColor(SF_PETAL_PAL, clamp(u * 0.94 + m, 0, 1)), row.bright)
            const cB = toLinearSRGB(lerpColor(SF_PETAL_PAL, clamp(u * 0.94 + 0.07 + m, 0, 1)), row.bright)
            if (isGroove) {
              cA.lerp(grooveCol, 0.40)
              cB.lerp(grooveCol, 0.34)
            }
            const p1 = w.pose[1]
            const c = blendPhoto(cA, p1.P.x - centerWorld.x, p1.P.y - centerWorld.y, 0.25)
            const cB2 = blendPhoto(cB, p1.Pb.x - centerWorld.x, p1.Pb.y - centerWorld.y, 0.25)
            Object.assign(w, {
              comp: COMP.PETAL,
              color: c,
              colorB: cB2,
              hinge: centerWorld.clone(),
              delay: clamp(0.38 + row.phaseOff + u * 0.44 + rnd() * 0.05, 0, 1),
              open: clamp(0.24 + row.phaseOff + u * 0.44, 0, 1),
              sway: 1.0,
              aux: u,
            })
          },
        })
      }
    }
  }

  return finalizeBuild(ctx, rnd, headBase, centerWorld)
}
