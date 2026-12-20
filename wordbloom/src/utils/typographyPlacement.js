// Generic machinery for "drawing with words" (kept from love-words-flower & upgraded for WordBloom):
// an invisible parametric surface S(a, b, pose) -> world point positions words end to end,
// each with 3D frames for two poses (0 = closed bud, 1 = open), bend, dual-endpoint colour,
// and screen-edge/corner spawn coordinates.

import * as THREE from 'three'

export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
export const COMP = { STEM: 0, LEAF: 1, CENTRE: 2, PETAL: 3, SEPAL: 4 }

export function rng32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * WordBloom Picker:
 * - Prefers the full user phrase for >= 75% of picks whenever it fits maxAspect.
 * - Falls back to shorter chunks / individual words by aspect ratio so long sentences
 *   still fit narrow petals, veins, and centre spirals cleanly.
 */
export class Picker {
  constructor(entries, rnd) {
    this.entries = entries
    this.rnd = rnd
    this.full = entries.find((e) => e.isFull) || entries[0]
    this.shorts = entries.filter((e) => !e.isFull)
    this.sortedAsc = entries.slice().sort((a, b) => a.aspect - b.aspect)
  }

  next(maxAspect = Infinity) {
    // At least 75% full phrase whenever it fits the row
    if (this.full && this.full.aspect <= maxAspect) {
      if (this.shorts.length === 0 || this.rnd() < 0.78) return this.full
    }
    // Otherwise pick a random fitting chunk/word
    const fit = []
    for (let i = 0; i < this.entries.length; i++) {
      if (this.entries[i].aspect <= maxAspect) fit.push(this.entries[i])
    }
    if (fit.length > 0) {
      return fit[Math.floor(this.rnd() * fit.length)]
    }
    // If row is very tight, allow the shortest entry with minor slack
    const shortest = this.sortedAsc[0]
    if (shortest && shortest.aspect <= maxAspect * 1.18) return shortest
    return null
  }
}

export const lerpColor = (stops, t) => {
  t = THREE.MathUtils.clamp(t, 0, 1)
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1]
      const [t1, c1] = stops[i]
      return new THREE.Color(c0).lerp(new THREE.Color(c1), (t - t0) / Math.max(1e-6, t1 - t0))
    }
  }
  return new THREE.Color(stops[stops.length - 1][1])
}

const E = 1e-3

/**
 * Lay words end to end along one line on a surface S(a, b, pose).
 */
export function layLine(
  ctx,
  {
    S,
    line,
    next,
    t0,
    t1,
    fill = 1.25,
    minH = 0.008,
    maxH = 0.044,
    gap = 0.14,
    maxAspectCap = 6.0,
    forceFit = false,
    hScale = () => 1,
    decorate,
  }
) {
  const { picker, rnd } = ctx
  const at = (t, pose = 1) => S(...line(t), pose)
  const speed = (t) => at(t).distanceTo(at(Math.min(t1, t + E))) / Math.max(1e-6, Math.min(t1, t + E) - t)
  const heightAt = (t) => {
    if (!next) return THREE.MathUtils.clamp(hScale(t), minH, maxH)
    const P = at(t)
    const T = at(Math.min(t1, t + E)).sub(at(Math.max(t0, t - E))).normalize()
    const d = S(...next(t), 1).sub(P)
    d.addScaledVector(T, -d.dot(T))
    return THREE.MathUtils.clamp(d.length() * fill * hScale(t), minH, maxH)
  }

  let t = t0 + rnd() * 0.03 * (t1 - t0)
  let guard = 0
  while (t < t1 && guard++ < 600) {
    const sp = speed(t)
    if (!isFinite(sp) || sp < 1e-5) break
    let h = heightAt(t) * (0.92 + rnd() * 0.16)
    if (h < minH * 0.85) {
      t += (minH * 1.8) / sp
      continue
    }
    const remainLen = (t1 - t) * sp
    let ph = picker.next(Math.min(maxAspectCap, remainLen / h))
    if (!ph && forceFit && picker.sortedAsc[0]) {
      ph = picker.sortedAsc[0]
      h = Math.min(h, Math.max(minH * 0.55, remainLen / Math.max(0.25, ph.aspect)))
    }
    if (!ph) break
    const len = ph.aspect * h
    let dt = len / sp
    const midSp = speed(Math.min(t1, t + dt * 0.5))
    if (isFinite(midSp) && midSp > 1e-5) dt = len / midSp
    if (t + dt > t1 + 1e-4) {
      if (forceFit && guard === 1) {
        dt = Math.max(1e-4, t1 - t)
      } else {
        break
      }
    }
    pushWord(ctx, { S, line, ta: t, tb: t + dt, h, ph, decorate })
    t += dt + (gap * h) / Math.max(sp, midSp || sp)
  }
}

export function pushWord(ctx, { S, line, ta, tb, h, ph, decorate }) {
  const tc = (ta + tb) * 0.5
  const [ac, bc] = line(tc)

  // Ensure reading tangent has non-negative screen-x component (at most 90 deg rotation, never upside-down)
  const PaCheck = S(...line(ta), 1)
  const PbCheck = S(...line(tb), 1)
  const flipDir = PbCheck.x < PaCheck.x - 1e-5
  const tStart = flipDir ? tb : ta
  const tEnd = flipDir ? ta : tb

  const poses = [0, 1].map((pose) => {
    const Pa = S(...line(tStart), pose)
    const Pb = S(...line(tEnd), pose)
    const P = S(ac, bc, pose)
    const Su = S(ac + E, bc, pose).sub(S(ac - E, bc, pose)).multiplyScalar(1 / (2 * E))
    const Sv = S(ac, bc + E, pose).sub(S(ac, bc - E, pose)).multiplyScalar(1 / (2 * E))
    const T = Pb.clone().sub(Pa)
    const len = T.length()
    if (!isFinite(len) || len < 1e-6) T.set(1, 0, 0)
    else T.multiplyScalar(1 / len)

    const N = Su.clone().cross(Sv)
    if (N.lengthSq() < 1e-14) N.set(0, 0, 1)
    N.normalize()
    // Keep front-facing normal toward +z on flat/front photo surfaces so text stays readable
    if (N.z < 0 && Math.abs(N.z) > 0.2) N.negate()
    N.addScaledVector(T, -N.dot(T))
    if (N.lengthSq() < 1e-10) N.set(0, 0, 1)
    else N.normalize()

    // Bend along reading direction (cx) and across glyph height (cy)
    const cx = N.dot(Pa.clone().add(Pb).multiplyScalar(0.5).sub(P))
    const qa = Sv.dot(T)
    const qb = -Su.dot(T)
    const Wq = Su.clone().multiplyScalar(qa).addScaledVector(Sv, qb)
    let cy = 0
    if (Wq.length() > 1e-9) {
      const s = (h * 0.5) / Wq.length()
      const Pl = S(ac + qa * s, bc + qb * s, pose)
      const Pr = S(ac - qa * s, bc - qb * s, pose)
      cy = N.dot(Pl.add(Pr).multiplyScalar(0.5).sub(P))
    }
    return { P, Pa, Pb, T, N, cx, cy, len: Math.max(len, ph.aspect * h * 0.5) }
  })

  const w = { pose: poses, h, ph, tc, ab: [ac, bc], flipped: flipDir }
  decorate(w)
  ctx.out.push(w)
}

/**
 * Flatten word records into GPU InstancedBufferGeometry attribute TypedArrays.
 * iFrom stores screen-edge & corner spawn coordinates: (ndcX, ndcY, depthScale, delay)
 * with >= 30% clustered at the 4 corners and the rest spread along all 4 viewport edges.
 */
export function pack(words, rnd) {
  const n = words.length
  const A = (k) => new Float32Array(n * k)
  const at = {
    iPos0: A(3),
    iPos1: A(3),
    iTan0: A(3),
    iTan1: A(3),
    iNrm0: A(3),
    iNrm1: A(3),
    iHinge: A(3),
    iUV: A(4),
    iShape: A(4),
    iFrom: A(4),
    iColor: A(4),
    iColorB: A(4),
    iMeta: A(4),
  }

  for (let i = 0; i < n; i++) {
    const w = words[i]
    const [p0, p1] = w.pose
    p0.P.toArray(at.iPos0, i * 3)
    p1.P.toArray(at.iPos1, i * 3)
    p0.T.toArray(at.iTan0, i * 3)
    p1.T.toArray(at.iTan1, i * 3)
    p0.N.toArray(at.iNrm0, i * 3)
    p1.N.toArray(at.iNrm1, i * 3)
    w.hinge.toArray(at.iHinge, i * 3)

    at.iUV.set(w.ph.uv, i * 4)
    at.iShape.set([p1.len, w.h, p1.cx, p1.cy], i * 4)

    // Screen-edge and corner spawn: 36% clustered at the 4 corners, 64% across all 4 edges
    let ndcX, ndcY
    const rSpawn = rnd()
    if (rSpawn < 0.36) {
      // 4 corners
      const corner = Math.floor(rnd() * 4)
      const sx = corner & 1 ? 1 : -1
      const sy = corner & 2 ? 1 : -1
      ndcX = sx * (0.94 + rnd() * 0.24)
      ndcY = sy * (0.94 + rnd() * 0.24)
    } else {
      // 4 edges (top, bottom, left, right)
      const edge = Math.floor(rnd() * 4)
      const along = (rnd() * 2 - 1) * 1.06
      const border = 1.02 + rnd() * 0.16
      if (edge === 0) { ndcX = along; ndcY = border }        // top
      else if (edge === 1) { ndcX = along; ndcY = -border }  // bottom
      else if (edge === 2) { ndcX = -border; ndcY = along }  // left
      else { ndcX = border; ndcY = along }                   // right
    }
    const depthScale = 0.7 + rnd() * 0.6 // camera distance * (0.7 .. 1.3)
    at.iFrom.set([ndcX, ndcY, depthScale, w.delay], i * 4)

    const cA = w.color
    const cB = w.colorB || w.color
    at.iColor.set([cA.r, cA.g, cA.b, rnd()], i * 4)
    at.iColorB.set([cB.r, cB.g, cB.b, w.sheet ? 1 : 0], i * 4)
    at.iMeta.set([w.comp, w.open ?? 0, w.sway ?? 0, w.aux ?? 0], i * 4)
  }

  return at
}
