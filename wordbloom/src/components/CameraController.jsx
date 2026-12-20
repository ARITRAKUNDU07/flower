import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import { CONFIG } from '../config'

const DEG = Math.PI / 180

/**
 * Aspect-aware framing camera during the 9s growth timeline (<= 5% dolly),
 * then hands over to OrbitControls with damping, screen-space pan, zoomToCursor,
 * double-click 6x zoom / reset, and programmatic HUD zoom controls.
 */
export default function CameraController({ cam, flower, free, onZoomReadout, controlsApiRef }) {
  const { camera, size, gl } = useThree()
  const controls = useRef()
  const raycaster = useMemo(() => new THREE.Raycaster(), [])
  const ndc = useMemo(() => new THREE.Vector2(), [])
  const hitPlane = useMemo(() => new THREE.Plane(), [])
  const hitPt = useMemo(() => new THREE.Vector3(), [])
  const camDir = useMemo(() => new THREE.Vector3(), [])
  const lastReportedZoom = useRef(1)

  // Compute aspect-aware framing center and distance from the plant's world bounding box
  const framing = useMemo(() => {
    const bMin = new THREE.Vector3(...flower.bounds.min)
    const bMax = new THREE.Vector3(...flower.bounds.max)
    const center = bMin.clone().add(bMax).multiplyScalar(0.5)
    const span = bMax.clone().sub(bMin)
    const aspect = Math.max(0.4, size.width / Math.max(1, size.height))
    const vFov = (CONFIG.fov * DEG) / 2
    const tanV = Math.tan(vFov)
    const tanH = tanV * aspect
    const isPortrait = aspect < 0.85
    const distY = (span.y * (isPortrait ? 0.68 : 0.56)) / tanV
    const distX = (span.x * (isPortrait ? 0.68 : 0.58)) / tanH
    const frameDist = Math.max(distY, distX, 2.6) + span.z * 0.45
    return { center, frameDist }
  }, [flower, size.width, size.height])

  const applyScriptedPose = useCallback(() => {
    const dist = framing.frameDist * (cam.dolly ?? 1.0)
    const az = (cam.az ?? 0) * DEG
    const el = (cam.el ?? 0) * DEG
    const c = framing.center
    camera.position.set(
      c.x + dist * Math.cos(el) * Math.sin(az),
      Math.max(0.15, c.y + dist * Math.sin(el)),
      c.z + dist * Math.cos(el) * Math.cos(az)
    )
    camera.lookAt(c)
  }, [camera, cam, framing])

  // Smoothly keep the flower centered as the user scrolls/pinches in
  useFrame(() => {
    if (!free) {
      applyScriptedPose()
    } else if (controls.current) {
      const d = camera.position.distanceTo(controls.current.target)
      const z = framing.frameDist / Math.max(0.05, d)
      // Gently blend orbit target from full-plant midpoint (1x) to bloom center (zoomed in)
      const centerT = THREE.MathUtils.clamp((z - 1.0) / 2.5, 0, 1)
      const desiredTarget = hitPt.copy(framing.center).lerp(flower.centerWorld, centerT)
      if (controls.current.target.distanceToSquared(desiredTarget) > 1e-6) {
        controls.current.target.lerp(desiredTarget, 0.14)
      }
      if (Math.abs(z - lastReportedZoom.current) > 0.04) {
        lastReportedZoom.current = z
        onZoomReadout?.(z)
      }
    }
  })

  // Sync OrbitControls target when transitioning to free mode
  useEffect(() => {
    if (free && controls.current) {
      controls.current.target.copy(framing.center)
      controls.current.update()
      lastReportedZoom.current = 1
      onZoomReadout?.(1)
    }
  }, [free, framing, onZoomReadout])

  // Programmatic zoom helpers: always keep the flower centered when zooming in/out
  const zoomToFactor = useCallback(
    (factor, targetWorld = null) => {
      const ctrl = controls.current
      const zClamped = Math.max(0.4, factor)
      // At 1x frame the full plant; as we zoom in, keep the target centered on the bloom itself
      const centerT = THREE.MathUtils.clamp((zClamped - 1.0) / 2.5, 0, 1)
      const autoCenter = framing.center.clone().lerp(flower.centerWorld, centerT)
      const tgt = targetWorld || autoCenter
      const desiredDist = THREE.MathUtils.clamp(
        framing.frameDist / zClamped,
        CONFIG.minDistance,
        framing.frameDist * CONFIG.maxDistanceFactor
      )
      const dir = camera.position.clone().sub(tgt)
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1)
      dir.normalize()
      camera.position.copy(tgt).addScaledVector(dir, desiredDist)
      if (ctrl) {
        ctrl.target.copy(tgt)
        ctrl.update()
      } else {
        camera.lookAt(tgt)
      }
      const z = framing.frameDist / desiredDist
      lastReportedZoom.current = z
      onZoomReadout?.(z)
    },
    [camera, framing, flower, onZoomReadout]
  )

  const zoomBy = useCallback(
    (mult) => {
      const ctrl = controls.current
      if (!ctrl) return
      const curDist = camera.position.distanceTo(ctrl.target)
      const curFactor = framing.frameDist / Math.max(0.05, curDist)
      zoomToFactor(curFactor * mult)
    },
    [camera, framing, zoomToFactor]
  )

  const resetView = useCallback(() => {
    zoomToFactor(1, framing.center.clone())
  }, [framing, zoomToFactor])

  useEffect(() => {
    const api = {
      zoomIn: () => zoomBy(1.5),
      zoomOut: () => zoomBy(1 / 1.5),
      reset: resetView,
      zoomTo: zoomToFactor,
      applyScriptedPose,
      framing,
    }
    if (controlsApiRef) controlsApiRef.current = api
    window.__wordbloomCam = api
    return () => {
      if (window.__wordbloomCam === api) delete window.__wordbloomCam
    }
  }, [controlsApiRef, zoomBy, resetView, zoomToFactor, applyScriptedPose, framing])

  // Double-click: zoom 6x straight into the flower center; double-click again resets to 1x
  useEffect(() => {
    const dom = gl.domElement
    const onDblClick = () => {
      if (!free || !controls.current) return
      const curDist = camera.position.distanceTo(controls.current.target)
      const curZoom = framing.frameDist / Math.max(0.05, curDist)
      if (curZoom > 2.4) {
        resetView()
        return
      }
      zoomToFactor(curZoom * CONFIG.doubleClickZoom, flower.centerWorld.clone())
    }
    dom.addEventListener('dblclick', onDblClick)
    return () => dom.removeEventListener('dblclick', onDblClick)
  }, [gl, free, camera, framing, flower, resetView, zoomToFactor])

  return (
    <OrbitControls
      ref={controls}
      enabled={free}
      enableDamping
      dampingFactor={0.09}
      zoomSpeed={0.9}
      enablePan={false}
      zoomToCursor={false}
      autoRotate={false}
      touches={{ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE }}
      minDistance={CONFIG.minDistance}
      maxDistance={framing.frameDist * CONFIG.maxDistanceFactor}
      minAzimuthAngle={-Infinity}
      maxAzimuthAngle={Infinity}
      minPolarAngle={18 * DEG}
      maxPolarAngle={162 * DEG}
    />
  )
}
