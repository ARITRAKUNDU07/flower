import gsap from 'gsap'
import { CONFIG } from '../config'

/**
 * One GSAP master timeline (9 s default, 3 s if prefers-reduced-motion) drives all
 * flower uniforms AND the subtle framing camera (<= 5% dolly so screen-edge spawn stays coherent).
 * Because every visual property is a pure function of uniforms, timeline.reverse() cleanly
 * flies every word back out to the viewport edges and corners.
 */
export function getTimelineDuration() {
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  return reduced ? CONFIG.reducedDuration : CONFIG.duration
}

export function createGrowthTimeline(u, cam, { onComplete, onReverseComplete, duration } = {}) {
  const D = duration ?? getTimelineDuration()
  const s = D / 9.0 // scale factor relative to the canonical 9s choreography

  const init = {
    uGrow: 0.04,
    uAssemble: 0.0,
    uBudScale: 0.28,
    uBloom: 0,
    uLeaf: 0,
    uLeafOpen: 0,
    uSway: 0,
    uDust: 0,
  }
  for (const [k, v] of Object.entries(init)) u[k].value = v

  // Gentle <= 5% dolly-in while staying centered on the plant bounding box
  cam.dolly = 1.045
  cam.az = -3
  cam.el = 2

  const tl = gsap.timeline({
    defaults: { lazy: false },
    onComplete,
    onReverseComplete,
  })

  // Canonical 9s schedule (scaled by s):
  // Words begin entering from all 4 edges & corners immediately so t=0.5s is vividly active
  tl.to(u.uDust, { value: 1, duration: 0.6 * s, ease: 'sine.out' }, 0)
    .to(u.uAssemble, { value: 1, duration: 8.2 * s, ease: 'power1.out' }, 0)
    .to(u.uBudScale, { value: 1, duration: 4.8 * s, ease: 'power1.inOut' }, 0.1 * s)
    .to(u.uGrow, { value: 1, duration: 5.5 * s, ease: 'power1.out' }, 0.05 * s)
    .to(u.uLeaf, { value: 1, duration: 3.8 * s, ease: 'sine.inOut' }, 1.8 * s)
    .to(u.uLeafOpen, { value: 1, duration: 3.0 * s, ease: 'sine.inOut' }, 3.4 * s)
    .to(u.uBloom, { value: 1, duration: 5.0 * s, ease: 'sine.inOut' }, 3.5 * s)
    .to(u.uSway, { value: 1, duration: 1.4 * s, ease: 'sine.inOut' }, 7.6 * s)
    // Subtle <= 5% dolly so the screen-edge spawn stays coherent
    .to(cam, { dolly: 1.0, az: 0, el: 0, duration: D, ease: 'sine.inOut' }, 0)

  return tl
}
