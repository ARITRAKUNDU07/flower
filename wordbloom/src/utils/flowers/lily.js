// Oriental Stargazer Lily module (matched to the user's 2nd uploaded photo):
// - Broad, ruffled recurved petals with PURE CRISP WHITE outer margins and tips (#f7f6f4 -> #f0eaee)
// - Vivid hot crimson-magenta central stripe along each midrib (#b80d3d -> #d91e56 -> #e84878)
//   feathering smoothly into soft pink (#f28ab0) and pure white margins
// - Abundant, crisp dark burgundy-crimson speckles/freckles (#6b0a26 / #8f0f34) across the pink & inner white body
// - Pale lime-green star throat (#c6d97e -> #98b34e -> #6d8a2d), 100% filled core (no black hole)
// - 6 slender pale cream-green filaments arching boldly outward with thick deep rust-chocolate anthers
//   (#6e230d -> #9c3214 -> #bf4d1e)
// - 1 slender green style ending in a soft olive-grey rounded stigma (#6e7362)
// - Zero dark petal tips: crisp pure white wavy ruffled outer edges all the way around!
// - True sRGB -> linear conversion via THREE.SRGBColorSpace.

import * as THREE from 'three'
import { CONFIG } from '../../config'
import { v3, COMP, rng32, Picker, lerpColor, layLine } from '../typographyPlacement'
import {
  DEG,
  STEM,
  clamp,
  smooth,
  noise2,
  addProceduralStem,
  addLeafBlade,
  finalizeBuild,
} from './common'

const LILY_STEM_PAL = [[0, '#224f24'], [0.5, '#3b7333'], [1, '#689948']]
const LILY_LEAF_PAL = [[0, '#255224'], [0.55, '#3e7a34'], [1, '#659944']]

// Stargazer Lily exact colours
const MIDRIB_STRIPE = [[0, '#8f0a30'], [0.35, '#c41447'], [0.7, '#de2c61'], [1, '#ea5e88']]
const PINK_FEATHER  = [[0, '#dc3c6d'], [0.45, '#ed85a8'], [0.8, '#f5cedb'], [1, '#f7f5f6']]
const WHITE_MARGIN  = new THREE.Color('#f6f4f5')
const LILY_THROAT   = [[0, '#6a872c'], [0.45, '#9ab550'], [0.85, '#c9db84'], [1, '#e8efd0']]
const SPECKLE_DARK  = new THREE.Color('#6b0824')
const SPECKLE_MID   = new THREE.Color('#9c1038')
const FILAMENT_PAL  = [[0, '#a6bf78'], [0.55, '#d2e0b4'], [1, '#eef2e4']]
const ANTHER_PAL    = [[0, '#5c1a08'], [0.45, '#8c2b10'], [0.82, '#b84318'], [1, '#cf5b28']]
const STYLE_PAL     = [[0, '#7c9944'], [0.7, '#b4c986'], [1, '#dfe8cc']]
const STIGMA_COL    = new THREE.Color('#6d7362')

function toLinear(c, mult = 1.0) {
  const out = new THREE.Color()
  out.setRGB(
    clamp(c.r * mult, 0, 1),
    clamp(c.g * mult, 0, 1),
    clamp(c.b * mult, 0, 1),
    THREE.SRGBColorSpace
  )
  return out
}

function addLilyStemAndLeaves(ctx, density) {
  const stemCurve = new THREE.CubicBezierCurve3(STEM.P0, STEM.P1, STEM.P2, STEM.P3)
  const headY = STEM.P3.y

  addProceduralStem(ctx, stemCurve, {
    rBase: 0.044,
    rTop: 0.030,
    palette: LILY_STEM_PAL,
    density,
    tMax: 0.86,
  })

  const lanceolate = (u) => Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(clamp(u, 0, 1), 0.72))), 0.88)

  const leafCount = 7
  for (let i = 0; i < leafCount; i++) {
    const t = 0.14 + (i / (leafCount - 1)) * 0.66
    const az = (i % 2 === 0 ? 195 : 15) + (i - 3) * 14
    const attach = stemCurve.getPoint(t)
    const dir = v3(Math.cos(az * DEG), 0, Math.sin(az * DEG))
    addLeafBlade(ctx, {
      basePt: attach,
      dirVec: dir,
      L: 1.24 - i * 0.08,
      W: 0.18,
      elev: [80, 32 + i * 2],
      droop: [4, 42],
      fold: [0.6, 0.18],
      twist: (i % 2 === 0 ? 1 : -1) * 0.12,
      shapeFn: lanceolate,
      palette: LILY_LEAF_PAL,
      veinColor: '#8ec468',
      parallelVeins: 4,
      leafIndex: i * 0.55,
      swayVal: clamp(attach.y / headY, 0.15, 1.1),
      density,
      gain: 1.12,
    })
  }
}

export function buildLily(_rgba, _W, _H, _spec, entries, density = 1, seed = 11) {
  const rnd = rng32(seed)
  const ctx = { rnd, picker: new Picker(entries, rnd), out: [] }

  const headBase = STEM.P3.clone()
  const centerWorld = v3(0, STEM.P3.y + 0.24, 0.14)
  const petalLenBase = CONFIG.headDiameterWorld * 0.56
  const dens = Math.sqrt(clamp(density, 0.4, 1.2))

  addLilyStemAndLeaves(ctx, density)

  const makeBudPose = (P1) => {
    const rel = P1.clone().sub(centerWorld)
    const radXY = Math.hypot(rel.x, rel.y)
    if (radXY < 1e-4) return P1.clone()
    const axis = v3(-rel.y / radXY, rel.x / radXY, 0)
    const angle = -70 * DEG * clamp(radXY / petalLenBase, 0.25, 1)
    return rel.applyAxisAngle(axis, angle).add(centerWorld)
  }

  // 1. 6 Broad Ruffled Stargazer Lily Petals (3 outer, 3 inner)
  for (let i = 0; i < 6; i++) {
    const isInner = i % 2 === 1
    const ang = (i / 6) * Math.PI * 2 - Math.PI * 0.38 // graceful natural tilt like photo
    const cosA = Math.cos(ang), sinA = Math.sin(ang)
    const pLen = petalLenBase * (isInner ? 1.04 : 0.96)
    const pWid = pLen * (isInner ? 0.68 : 0.58)
    const zLayer = isInner ? 0.05 : -0.02

    const makePetalS = (zOff = 0) => (u, v, pose) => {
      const uu = clamp(u, 0, 1)
      // Broad, softly rounded ruffled margin matching the Stargazer photo
      const ruffle = 1 + 0.065 * Math.sin(uu * Math.PI * 6 + i * 1.4) * Math.pow(uu, 0.8)
      const env = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(uu, 0.60))), 0.88) * ruffle
      const r = 0.012 + uu * pLen
      const lat = v * pWid * 0.5 * env
      const dx = cosA * r - sinA * lat
      const dy = sinA * r + cosA * lat
      const cupZ = 0.14 * Math.exp(-uu * 2.5)
      const recurveZ = -0.22 * Math.pow(Math.max(0, uu - 0.35), 2.0)
      const ruffleZ = 0.04 * Math.sin(uu * Math.PI * 7 + i) * v * v
      const P1 = v3(centerWorld.x + dx, centerWorld.y + dy, centerWorld.z + zLayer + cupZ + recurveZ + ruffleZ + zOff)
      return pose === 1 ? P1 : makeBudPose(P1)
    }

    // Stargazer petal shading: white ruffled outer edges, vivid crimson-pink center stripe, rich freckles, lime throat
    const stargazerColor = (u, v) => {
      const absV = Math.abs(v)

      // Pale lime-green star throat near the base (u < 0.22)
      if (u < 0.22 && absV < 0.65 * (1 - u / 0.26)) {
        const starT = clamp(u / 0.22, 0, 1)
        const tc = lerpColor(LILY_THROAT, starT * 0.85)
        if (u > 0.14) {
          return tc.lerp(lerpColor(MIDRIB_STRIPE, 0.3), (u - 0.14) / 0.08)
        }
        return tc
      }

      // Scattered dark burgundy-crimson speckles/freckles across the pink & inner white body!
      if (u > 0.14 && u < 0.78 && absV < 0.80) {
        const n1 = noise2(u * 38 + i * 7.1, v * 30 + i * 2.3)
        const n2 = noise2(u * 23 + i * 3.7 + 11, v * 19 + i * 5.9)
        const speckMask = Math.exp(-(((u - 0.42) / 0.30) ** 2)) * (1 - smooth(absV, 0.56, 0.82))
        if (n1 > 0.76 - speckMask * 0.14 && n2 > 0.38) {
          return SPECKLE_DARK.clone().lerp(SPECKLE_MID, rnd() * 0.65)
        }
      }

      // Crisp white ruffled outer margin & tip
      const marginW = smooth(absV, 0.50, 0.82)
      const tipW = smooth(u, 0.74, 0.96)
      const whiteAmt = clamp(Math.max(marginW, tipW), 0, 1)

      // Vivid hot crimson-magenta central midrib stripe running up the petal
      const stripeW = Math.exp(-(((absV / (0.14 + 0.06 * (1 - u))) ** 2)))
      const baseStreak = (1 - smooth(u, 0.18, 0.84)) * (1 - smooth(absV, 0.10, 0.66))
      const radialFeather = (noise2(u * 3.5 + i * 5, v * 14) - 0.5) * 0.18

      let col
      if (stripeW > 0.45 && u < 0.88) {
        col = lerpColor(MIDRIB_STRIPE, clamp(u * 0.72 + (1 - stripeW) * 0.3, 0, 1))
      } else {
        const pinkT = clamp(0.18 + absV * 0.62 + u * 0.25 + radialFeather - baseStreak * 0.22, 0, 1)
        col = lerpColor(PINK_FEATHER, pinkT)
      }

      // Blend cleanly into crisp pure white ruffled margins & tips
      return col.lerp(WHITE_MARGIN, whiteAmt)
    }

    const sheets = [
      { sheet: 0, zOff: 0,      bright: 1.04, shift: 0 },
      { sheet: 1, zOff: -0.022, bright: 0.86, shift: 0.5 },
    ]
    const lines = Math.max(22, Math.round(36 * dens))
    const dv = 1.88 / lines

    for (const sh of sheets) {
      const S = makePetalS(sh.zOff)
      for (let j = 0; j < lines; j++) {
        const v0 = -0.94 + (j + sh.shift) * dv
        const aV = Math.abs(v0)
        // Fill all the way to the tip in pure white — no hollow dark triangle gap at the tips
        const rowT1 = Math.min(0.99, 0.99 - Math.max(0, aV - 0.55) * 0.08)
        layLine(ctx, {
          S,
          line: (t) => [t, v0],
          next: (t) => [t, v0 + dv],
          t0: 0.01,
          t1: rowT1,
          fill: 1.22,
          minH: 0.0068,
          maxH: 0.022,
          maxAspectCap: CONFIG.maxPetalWordAspect,
          gap: 0.02,
          decorate: (w) => {
            const u = w.tc
            const c = toLinear(stargazerColor(u, v0), sh.bright)
            const cB = toLinear(stargazerColor(clamp(u + 0.05, 0, 1), v0), sh.bright)
            Object.assign(w, {
              comp: u < 0.18 ? COMP.CENTRE : COMP.PETAL,
              color: c,
              colorB: cB,
              sheet: sh.sheet,
              hinge: centerWorld.clone(),
              delay: clamp(0.24 + (isInner ? 0.12 : 0) + u * 0.48 + rnd() * 0.05, 0, 1),
              open: clamp((isInner ? 0.16 : 0.04) + u * 0.55, 0, 1),
              sway: 1.0,
              aux: u,
            })
          },
        })
      }
    }

    // Pure white ruffled tip fill cap so tips are snowy white (no dark gaps)
    const tipS = makePetalS(0.014)
    for (const vOff of [-0.5, -0.25, 0, 0.25, 0.5]) {
      layLine(ctx, {
        S: tipS,
        line: (t) => [0.76 + t * 0.22, vOff * (1 - t * 0.72)],
        t0: 0.0, t1: 0.98, gap: 0.02,
        minH: 0.008, maxH: 0.016, maxAspectCap: 3.5, hScale: () => 0.013,
        decorate: (w) => {
          const c = toLinear(WHITE_MARGIN, 1.04)
          Object.assign(w, {
            comp: COMP.PETAL, color: c, colorB: c, hinge: centerWorld.clone(),
            delay: clamp(0.68 + w.tc * 0.16, 0, 1), open: 0.5, sway: 1.0, aux: 0.9,
          })
        },
      })
    }

    // Crisp PURE WHITE ruffled edge rim (NO dark burgundy tips!)
    const rimS = makePetalS(0.012)
    for (const side of [-1, 1]) {
      layLine(ctx, {
        S: rimS,
        line: (t) => [t, side * 0.96],
        t0: 0.06,
        t1: 0.97,
        minH: 0.007,
        maxH: 0.014,
        maxAspectCap: 4.5,
        hScale: () => 0.010,
        gap: 0.02,
        decorate: (w) => {
          const c = toLinear(WHITE_MARGIN, 1.02)
          Object.assign(w, {
            comp: COMP.PETAL,
            color: c,
            colorB: c,
            hinge: centerWorld.clone(),
            delay: clamp(0.32 + w.tc * 0.45, 0, 1),
            open: clamp(0.2 + w.tc * 0.5, 0, 1),
            sway: 1.0,
            aux: w.tc,
          })
        },
      })
    }
  }

  // 2. Filled pale lime-green core disc (zero black center hole!)
  for (let ring = 0; ring < 5; ring++) {
    const rad = 0.015 + ring * 0.022
    const coreS = (t, _, pose) => {
      const a = t * Math.PI * 2
      const P1 = v3(centerWorld.x + Math.cos(a) * rad, centerWorld.y + Math.sin(a) * rad, centerWorld.z + 0.19 - ring * 0.012)
      return pose === 1 ? P1 : makeBudPose(P1)
    }
    layLine(ctx, {
      S: coreS, line: (t) => [t, 0], t0: 0, t1: 0.98,
      minH: 0.008, maxH: 0.014, maxAspectCap: 12, forceFit: true, hScale: () => 0.012, gap: 0.02,
      decorate: (w) => {
        const c = toLinear(lerpColor(LILY_THROAT, clamp(0.25 + ring * 0.16, 0, 1)), 1.05)
        Object.assign(w, {
          comp: COMP.CENTRE, color: c, colorB: c, hinge: centerWorld.clone(),
          delay: 0.16 + ring * 0.04, open: 0, sway: 1.0, aux: 0.1,
        })
      },
    })
  }

  // 3. 6 TRUE 3D STAMENS (cylindrical filaments + curved crescent ruby-rust anthers)
  // Built with full 3D tube cross-sections projecting boldly forward (+z up to +1.05) so they
  // are unmistakably visible from the front AND every 360° orbit angle, matching the diagram.
  const ANTHER_SHADOW = new THREE.Color('#6e120a')
  const ANTHER_BODY   = new THREE.Color('#b82814')
  const ANTHER_BRIGHT = new THREE.Color('#e04c24')

  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2 - Math.PI * 0.30
    const cosA = Math.cos(ang), sinA = Math.sin(ang)
    const filLen = 0.56 + (i % 2) * 0.06
    const archOut = 0.14 + (i % 2) * 0.05

    // Centerline of curved filament arcing boldly forward into +z space
    const filCenter = (uu) => {
      const r = 0.04 + uu * filLen
      const x = centerWorld.x + cosA * r
      const y = centerWorld.y + sinA * r + Math.sin(uu * Math.PI) * 0.06
      const z = centerWorld.z + 0.14 + uu * 0.78 + Math.sin(uu * Math.PI * 0.85) * archOut
      return v3(x, y, z)
    }

    // 3D cylindrical filament (4 strands around radius 0.022 so it reads solid from every angle)
    const filRadius = 0.022
    const filStrands = 4
    for (let s = 0; s < filStrands; s++) {
      const sa = (s / filStrands) * Math.PI * 2
      const ox = -sinA * Math.cos(sa) * filRadius
      const oy =  cosA * Math.cos(sa) * filRadius
      const oz = Math.sin(sa) * filRadius
      const filS = (u, _, pose) => {
        const uu = clamp(u, 0, 1)
        const P1 = filCenter(uu).add(v3(ox * (1 - uu * 0.25), oy * (1 - uu * 0.25), oz * (1 - uu * 0.25)))
        return pose === 1 ? P1 : makeBudPose(P1)
      }
      layLine(ctx, {
        S: filS, line: (t) => [t, 0], t0: 0.0, t1: 0.99,
        minH: 0.011, maxH: 0.018, maxAspectCap: 16, forceFit: true, hScale: () => 0.015, gap: 0.012,
        decorate: (w) => {
          const c = toLinear(lerpColor(FILAMENT_PAL, w.tc), 1.24)
          Object.assign(w, {
            comp: COMP.CENTRE, color: c, colorB: c, hinge: centerWorld.clone(),
            delay: clamp(0.55 + w.tc * 0.18, 0, 1), open: 0.5, sway: 1.0, aux: 1.0,
          })
        },
      })
    }

    // Iconic CURVED CRESCENT 3D ANTHER perched perpendicularly across each filament tip
    const tipP = filCenter(1.0)
    const tanDir = v3(-sinA, cosA, 0).normalize()
    const radDir = v3(cosA, sinA, 0.25).normalize()
    const anthHalfLen = 0.19
    const anthCenter = (uu) => {
      // s in [-1, 1] along curved crescent arch
      const s = uu * 2 - 1
      const arch = (1 - s * s) * 0.10
      return tipP.clone()
        .addScaledVector(tanDir, s * anthHalfLen)
        .addScaledVector(radDir, arch - 0.04)
        .add(v3(0, 0, (1 - s * s) * 0.06))
    }

    // 12-strand 3D capsule cross-section for a solid, velvety ruby-rust anther
    const anthStrands = 12
    for (let s = 0; s < anthStrands; s++) {
      const sa = (s / anthStrands) * Math.PI * 2
      const anthS = (u, _, pose) => {
        const uu = clamp(u, 0, 1)
        const ss = uu * 2 - 1
        const rTube = 0.036 * Math.sqrt(Math.max(0.22, 1 - ss * ss * 0.80))
        const P1 = anthCenter(uu)
          .addScaledVector(radDir, Math.cos(sa) * rTube)
          .add(v3(0, 0, Math.sin(sa) * rTube))
        return pose === 1 ? P1 : makeBudPose(P1)
      }
      layLine(ctx, {
        S: anthS, line: (t) => [t, 0], t0: 0.0, t1: 1.0,
        minH: 0.015, maxH: 0.024, maxAspectCap: 16, forceFit: true, hScale: () => 0.021, gap: 0.008,
        decorate: (w) => {
          const lit = Math.sin(sa) * 0.5 + 0.5
          const col = lit < 0.3 ? ANTHER_SHADOW : lit > 0.7 ? ANTHER_BRIGHT : ANTHER_BODY
          const c = toLinear(col, 1.28)
          Object.assign(w, {
            comp: COMP.CENTRE, color: c, colorB: c, hinge: centerWorld.clone(),
            delay: clamp(0.72 + rnd() * 0.08, 0, 1), open: 0.55, sway: 1.0, aux: 1.0,
          })
        },
      })
    }
  }

  // 4. Prominent central PISTIL: 3D cylindrical green style + rounded olive-brown stigma dome
  const styleLen = 1.08
  const styleR = 0.028
  for (let s = 0; s < 5; s++) {
    const sa = (s / 5) * Math.PI * 2
    const styleS = (u, _, pose) => {
      const uu = clamp(u, 0, 1)
      const ox = Math.cos(sa) * styleR * (1 - uu * 0.15)
      const oy = Math.sin(sa) * styleR * (1 - uu * 0.15)
      const P1 = v3(centerWorld.x + ox, centerWorld.y + oy + uu * 0.08, centerWorld.z + 0.12 + uu * styleLen)
      return pose === 1 ? P1 : makeBudPose(P1)
    }
    layLine(ctx, {
      S: styleS, line: (t) => [t, 0], t0: 0.0, t1: 0.98,
      minH: 0.011, maxH: 0.018, maxAspectCap: 16, forceFit: true, hScale: () => 0.016, gap: 0.012,
      decorate: (w) => {
        const c = toLinear(lerpColor(STYLE_PAL, w.tc), 1.18)
        Object.assign(w, {
          comp: COMP.CENTRE, color: c, colorB: c, hinge: centerWorld.clone(),
          delay: clamp(0.62 + w.tc * 0.16, 0, 1), open: 0.4, sway: 1.0, aux: 1.0,
        })
      },
    })
  }

  // Rounded 3D stigma dome (#6b5e4c -> #8f8068) at the very tip of the style
  const stigP = v3(centerWorld.x, centerWorld.y + 0.08, centerWorld.z + 0.14 + styleLen)
  const stigDark = new THREE.Color('#5c4f40')
  const stigLite = new THREE.Color('#968870')
  for (let ri = 0; ri < 4; ri++) {
    const phi = (ri / 3) * Math.PI * 0.72
    const rad = Math.max(0.018, Math.sin(phi) * 0.072)
    const zOff = Math.cos(phi) * 0.048
    const stigS = (t, _, pose) => {
      const a = t * Math.PI * 2
      const P1 = stigP.clone().add(v3(Math.cos(a) * rad, Math.sin(a) * rad, zOff))
      return pose === 1 ? P1 : makeBudPose(P1)
    }
    layLine(ctx, {
      S: stigS, line: (t) => [t, 0], t0: 0, t1: 0.98,
      minH: 0.010, maxH: 0.016, maxAspectCap: 16, forceFit: true, hScale: () => 0.014, gap: 0.012,
      decorate: (w) => {
        const c = toLinear(ri < 2 ? stigLite : stigDark, 1.18)
        Object.assign(w, {
          comp: COMP.CENTRE, color: c, colorB: c, hinge: centerWorld.clone(),
          delay: 0.86, open: 0.5, sway: 1.0, aux: 1.0,
        })
      },
    })
  }

  return finalizeBuild(ctx, rnd, headBase, centerWorld)
}
