import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing'
import * as THREE from 'three'
import TypographyFlower from './TypographyFlower'
import ReflectiveFloor from './ReflectiveFloor'
import ParticleSystem from './ParticleSystem'
import CameraController from './CameraController'
import { createGrowthTimeline } from '../animations/growthTimeline'
import { STEM } from '../utils/flowers/common'
import { CONFIG } from '../config'
import { ambientAudio } from '../utils/ambientAudio'

function FloorLighting() {
  return (
    <>
      <ambientLight intensity={0.9} color="#ffffff" />
      <pointLight position={[3, 8, 5]} intensity={35} distance={30} color="#fff2e6" />
    </>
  )
}

export default function Experience({
  atlas,
  flower,
  flowerId,
  playId,
  swayEnabled,
  reflectionEnabled,
  onZoomReadout,
  onDebugStats,
  onAdaptiveDrop,
  sceneApiRef,
}) {
  const { gl, scene, camera, size } = useThree()
  const [free, setFree] = useState(false)
  const controlsApiRef = useRef(null)
  const tlRef = useRef(null)
  const pendingExportRef = useRef(false)
  const swayMultRef = useRef(swayEnabled ? 1 : 0)

  // Pointer & ripple state (stateless shader uniforms)
  const flowerGroupRef = useRef(null)
  const pointerWorldRef = useRef(new THREE.Vector3(0, 0, 0))
  const pointerTargetAmt = useRef(0)
  const isMobile = useMemo(
    () => typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 700,
    []
  )
  const lastVpRef = useRef({ w: 0, h: 0, fov: 0 })
  const raycaster = useMemo(() => new THREE.Raycaster(), [])
  const ndc = useMemo(() => new THREE.Vector2(), [])
  const plane = useMemo(() => new THREE.Plane(), [])
  const camDir = useMemo(() => new THREE.Vector3(), [])
  const tmpHit = useMemo(() => new THREE.Vector3(), [])

  // Debug & adaptive density frame-time monitor (> 20 ms for 2 s -> drop density 15%)
  const frameStats = useRef({ frames: 0, accMs: 0, lastReport: 0, slowSince: 0, dropped: false })

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uGrow: { value: 0 },
      uAssemble: { value: 0 },
      uBudScale: { value: 0.28 },
      uBloom: { value: 0 },
      uLeaf: { value: 0 },
      uLeafOpen: { value: 0 },
      uSway: { value: 0 },
      uDust: { value: 0 },
      uTanHalfFov: { value: Math.tan((CONFIG.fov * Math.PI) / 360) },
      uAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
      uViewportH: { value: window.innerHeight },
      uB0: { value: (flower.stem || [STEM.P0, STEM.P1, STEM.P2, STEM.P3])[0] },
      uB1: { value: (flower.stem || [STEM.P0, STEM.P1, STEM.P2, STEM.P3])[1] },
      uB2: { value: (flower.stem || [STEM.P0, STEM.P1, STEM.P2, STEM.P3])[2] },
      uB3: { value: (flower.stem || [STEM.P0, STEM.P1, STEM.P2, STEM.P3])[3] },
      uHeadBase: { value: flower.headBase },
      uPointer: { value: new THREE.Vector3(0, 0, 0) },
      uPointerAmt: { value: 0 },
      uPointerRad: { value: 0.6 },
      uRipple: { value: new THREE.Vector4(0, 0, 0, -10) },
    }),
    [flower]
  )

  const cam = useMemo(() => ({ dolly: 1.045, az: -3, el: 2 }), [])

  // Build master GSAP timeline
  useLayoutEffect(() => {
    setFree(false)
    const tl = createGrowthTimeline(uniforms, cam, {
      onComplete: () => setFree(true),
    })
    tlRef.current = tl

    // Dev helpers: ?seek=4.5&pause
    const q = new URLSearchParams(window.location.search)
    const seek = q.get('seek')
    if (seek !== null && playId === 0) {
      const t = Number(seek)
      if (!Number.isNaN(t)) {
        tl.seek(t)
        if (q.has('pause')) tl.pause()
        if (t >= tl.duration() - 0.01) setFree(true)
      }
    }

    // Deterministic frame stepping for Playwright / render scripts
    window.setTime = (t) => {
      const dur = tl.duration()
      tl.pause()
      tl.seek(THREE.MathUtils.clamp(t, 0, dur))
      uniforms.uTime.value = t
      if (t >= dur - 0.01) setFree(true)
      else {
        setFree(false)
        controlsApiRef.current?.applyScriptedPose?.()
      }
      gl.render(scene, camera)
    }
    window.reverseFlower = () => {
      setFree(false)
      tl.timeScale(2.4).reverse()
    }
    window.wordbloomReady = true

    return () => {
      tl.kill()
      tlRef.current = null
    }
  }, [uniforms, cam, playId, gl, scene, camera])

  // Expose scene controls (reverse, export 4096 PNG, zoom) to App HUD
  useEffect(() => {
    if (!sceneApiRef) return
    sceneApiRef.current = {
      reverse: (onDone) => {
        const tl = tlRef.current
        if (!tl) {
          onDone?.()
          return
        }
        setFree(false)
        tl.eventCallback('onReverseComplete', () => {
          onDone?.()
        })
        tl.timeScale(2.4).reverse()
      },
      exportPNG: () => {
        pendingExportRef.current = true
      },
      zoomIn: () => controlsApiRef.current?.zoomIn?.(),
      zoomOut: () => controlsApiRef.current?.zoomOut?.(),
      resetZoom: () => controlsApiRef.current?.reset?.(),
    }
  }, [sceneApiRef])

  // Pointer hover force-field & click/tap ripple
  useEffect(() => {
    const dom = gl.domElement
    let downX = 0
    let downY = 0

    const intersectHead = (clientX, clientY) => {
      const rect = dom.getBoundingClientRect()
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
      camera.getWorldDirection(camDir)
      plane.setFromNormalAndCoplanarPoint(camDir.clone().negate(), flower.centerWorld)
      raycaster.setFromCamera(ndc, camera)
      return raycaster.ray.intersectPlane(plane, tmpHit)
    }

    const onMove = (e) => {
      const hit = intersectHead(e.clientX, e.clientY)
      if (hit) {
        pointerWorldRef.current.copy(hit)
        pointerTargetAmt.current = 1
      }
    }
    const onLeave = () => {
      pointerTargetAmt.current = 0
    }
    const onDown = (e) => {
      downX = e.clientX
      downY = e.clientY
    }
    const onUp = (e) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) < 6) {
        const hit = intersectHead(e.clientX, e.clientY)
        if (hit) {
          uniforms.uRipple.value.set(hit.x, hit.y, hit.z, uniforms.uTime.value)
          ambientAudio.chime(e.clientX / Math.max(1, window.innerWidth))
        }
      }
    }

    dom.addEventListener('pointermove', onMove)
    dom.addEventListener('pointerleave', onLeave)
    dom.addEventListener('pointerdown', onDown)
    dom.addEventListener('pointerup', onUp)
    return () => {
      dom.removeEventListener('pointermove', onMove)
      dom.removeEventListener('pointerleave', onLeave)
      dom.removeEventListener('pointerdown', onDown)
      dom.removeEventListener('pointerup', onUp)
    }
  }, [gl, camera, flower, uniforms, ndc, camDir, plane, raycaster, tmpHit])

  // Same-frame offscreen PNG export (4096px desktop, 2048px mobile to avoid mobile GPU OOM)
  const runExportInFrame = () => {
    const isMobile = Math.min(window.innerWidth, window.innerHeight) < 700
    const expSize = isMobile ? 2048 : CONFIG.exportSize
    const rt = new THREE.WebGLRenderTarget(expSize, expSize, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      samples: 4,
    })

    const prevAspect = camera.aspect
    const prevTarget = gl.getRenderTarget()
    const prevVpH = uniforms.uViewportH.value
    const prevUAs = uniforms.uAspect.value

    camera.aspect = 1
    camera.updateProjectionMatrix()
    uniforms.uAspect.value = 1
    uniforms.uViewportH.value = expSize

    gl.setRenderTarget(rt)
    gl.setClearColor(0x000000, 1)
    gl.clear(true, true, true)
    gl.render(scene, camera)

    const pixels = new Uint8Array(expSize * expSize * 4)
    gl.readRenderTargetPixels(rt, 0, 0, expSize, expSize, pixels)

    gl.setRenderTarget(prevTarget)
    camera.aspect = prevAspect
    camera.updateProjectionMatrix()
    uniforms.uAspect.value = prevUAs
    uniforms.uViewportH.value = prevVpH
    rt.dispose()

    // Flip Y into an offscreen 2D canvas and trigger PNG download
    const canvas = document.createElement('canvas')
    canvas.width = expSize
    canvas.height = expSize
    const ctx = canvas.getContext('2d')
    const imgData = ctx.createImageData(expSize, expSize)
    const rowBytes = expSize * 4
    for (let y = 0; y < expSize; y++) {
      const srcOff = (expSize - 1 - y) * rowBytes
      const dstOff = y * rowBytes
      imgData.data.set(pixels.subarray(srcOff, srcOff + rowBytes), dstOff)
    }
    ctx.putImageData(imgData, 0, 0)
    canvas.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `wordbloom-${flowerId}-4096.png`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    }, 'image/png')
  }

  useFrame((_, dt) => {
    const clampedDt = Math.min(dt, 0.05)
    uniforms.uTime.value += clampedDt

    // Update viewport/FOV uniforms only when size or FOV actually changes
    const fov = camera.fov || CONFIG.fov
    const lv = lastVpRef.current
    if (lv.w !== size.width || lv.h !== size.height || lv.fov !== fov) {
      lv.w = size.width
      lv.h = size.height
      lv.fov = fov
      uniforms.uTanHalfFov.value = Math.tan((fov * Math.PI) / 360)
      uniforms.uAspect.value = size.width / Math.max(1, size.height)
      uniforms.uViewportH.value = size.height
    }

    // Smoothly lerp pointer force-field strength & scale radius with camera distance
    uniforms.uPointer.value.lerp(pointerWorldRef.current, 0.22)
    uniforms.uPointerAmt.value = THREE.MathUtils.lerp(uniforms.uPointerAmt.value, pointerTargetAmt.current, 0.14)
    const camDist = camera.position.distanceTo(flower.centerWorld)
    uniforms.uPointerRad.value = camDist * CONFIG.pointerRadiusFactor

    // Respect Slow Sway toggle once growth completes
    const targetSway = swayEnabled ? 1 : 0
    swayMultRef.current = THREE.MathUtils.lerp(swayMultRef.current, targetSway, 0.08)
    if (free) uniforms.uSway.value = swayMultRef.current

    // Same-frame 4096px export trigger
    if (pendingExportRef.current) {
      pendingExportRef.current = false
      runExportInFrame()
    }

    // Adaptive density monitor + ?debug stats sampler
    const st = frameStats.current
    st.frames++
    st.accMs += dt * 1000
    const now = performance.now()
    if (now - st.lastReport > 400) {
      const ms = st.accMs / Math.max(1, st.frames)
      if (onDebugStats) {
        onDebugStats({ count: flower.count, ms: ms.toFixed(1), fps: Math.round(1000 / Math.max(1, ms)) })
      }
      if (free && onAdaptiveDrop && !st.dropped) {
        if (ms > CONFIG.adaptiveFrameMsLimit) {
          if (!st.slowSince) st.slowSince = now
          else if (now - st.slowSince >= CONFIG.adaptiveWindowMs) {
            st.dropped = true
            onAdaptiveDrop()
          }
        } else {
          st.slowSince = 0
        }
      }
      st.frames = 0
      st.accMs = 0
      st.lastReport = now
    }
  })

  return (
    <>
      <color attach="background" args={['#000000']} />
      {reflectionEnabled && <FloorLighting />}
      <TypographyFlower ref={flowerGroupRef} atlas={atlas} flower={flower} uniforms={uniforms} showGlow={!free} />
      <ParticleSystem uniforms={uniforms} />
      {reflectionEnabled && <ReflectiveFloor />}
      <CameraController
        cam={cam}
        flower={flower}
        free={free}
        onZoomReadout={onZoomReadout}
        controlsApiRef={controlsApiRef}
      />
      <EffectComposer multisampling={0}>
        {!isMobile && (
          <Bloom
            mipmapBlur
            resolutionScale={0.5}
            luminanceThreshold={0.92}
            luminanceSmoothing={0.22}
            intensity={0.28}
            radius={0.5}
          />
        )}
        <Vignette eskil={false} offset={0.28} darkness={0.48} />
      </EffectComposer>
    </>
  )
}
