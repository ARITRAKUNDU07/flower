// Web Worker dispatcher: routes Rose, Sunflower, and Lily to their hand-tuned modules.
import { buildRose } from './flowers/rose'
import { buildSunflower } from './flowers/sunflower'
import { buildLily } from './flowers/lily'

const BUILDERS = {
  rose: buildRose,
  sunflower: buildSunflower,
  lily: buildLily,
}

self.onmessage = (e) => {
  const { id, rgba, width, height, entries, spec, density, seed } = e.data
  const t0 = performance.now()
  const fn = BUILDERS[spec.id] || buildRose
  const result = fn(rgba, width, height, spec, entries, density, seed)
  const transfers = Object.values(result.attributes).map((arr) => arr.buffer)
  self.postMessage({ id, result, elapsedMs: Math.round(performance.now() - t0) }, transfers)
}
