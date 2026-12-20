import { forwardRef, useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { solidVertex, solidFragment, glowVertex, glowFragment } from '../shaders/wordShaders'

/**
 * The entire flower — stem, leaves, petals, centre — is ONE InstancedBufferGeometry
 * of bent text quads (PlaneGeometry(1,1,8,1)) drawn in two passes: SOLID and GLOW.
 * No flower mesh exists. Wrapped in a ref'd group for smooth cursor-follow 3D tilt.
 */
const TypographyFlower = forwardRef(function TypographyFlower({ atlas, flower, uniforms }, ref) {
  const geometry = useMemo(() => {
    const base = new THREE.PlaneGeometry(1, 1, 8, 1)
    const g = new THREE.InstancedBufferGeometry()
    g.index = base.index
    g.setAttribute('position', base.getAttribute('position'))
    g.setAttribute('uv', base.getAttribute('uv'))
    const four = new Set(['iUV', 'iShape', 'iFrom', 'iColor', 'iColorB', 'iMeta'])
    for (const [k, arr] of Object.entries(flower.attributes)) {
      g.setAttribute(k, new THREE.InstancedBufferAttribute(arr, four.has(k) ? 4 : 3))
    }
    g.instanceCount = flower.count
    return g
  }, [flower])

  const [solid, glow] = useMemo(() => {
    const u = {
      ...uniforms,
      uMap: { value: atlas.texture },
      uAtlasSize: { value: new THREE.Vector2(atlas.canvas.width, atlas.canvas.height) },
    }
    return [
      new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: solidVertex,
        fragmentShader: solidFragment,
        side: THREE.DoubleSide,
        alphaToCoverage: true,
      }),
      new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: glowVertex,
        fragmentShader: glowFragment,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    ]
  }, [uniforms, atlas])

  useEffect(() => {
    return () => {
      geometry.dispose()
      solid.dispose()
      glow.dispose()
    }
  }, [geometry, solid, glow])

  return (
    <group ref={ref}>
      <mesh geometry={geometry} material={solid} frustumCulled={false} renderOrder={1} />
      <mesh geometry={geometry} material={glow} frustumCulled={false} renderOrder={2} />
    </group>
  )
})

export default TypographyFlower
