// Main-thread coordinator for 1280px photo loading and Web Worker dispatch (Rose, Sunflower, Lily).
import * as THREE from 'three'
import { CONFIG, FLOWER_BY_ID } from '../config'

let _worker = null
let _jobId = 0
let _manifestPromise = null
const _photoCache = new Map()

function getWorker() {
  if (!_worker) {
    _worker = new Worker(new URL('./photoLayoutWorker.js', import.meta.url), { type: 'module' })
  }
  return _worker
}

export async function loadManifest() {
  if (!_manifestPromise) {
    _manifestPromise = fetch('/flowers/manifest.json')
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
  }
  return _manifestPromise
}

function loadImageRGBA(url, maxDim = CONFIG.analysisSize) {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight))
      const width = Math.max(32, Math.round(img.naturalWidth * scale))
      const height = Math.max(32, Math.round(img.naturalHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, width, height)
      const data = ctx.getImageData(0, 0, width, height).data
      resolve({ rgba: new Uint8ClampedArray(data), width, height })
    }
    img.onerror = () => resolve(null)
    img.src = url
  })
}

async function getPhotoData(flowerId) {
  if (_photoCache.has(flowerId)) return _photoCache.get(flowerId)
  const res = await loadImageRGBA(`/flowers/${flowerId}.webp`, CONFIG.analysisSize)
  _photoCache.set(flowerId, res)
  return res
}

export async function buildWordBloomFlower(flowerId, entries, { density = 1, seed = 11 } = {}) {
  const baseSpec = FLOWER_BY_ID[flowerId] || FLOWER_BY_ID.rose
  const manifest = await loadManifest()
  const spec = { ...baseSpec, ...(manifest?.[flowerId] || {}) }

  const photo = await getPhotoData(flowerId)
  if (!photo) {
    console.warn(`[WordBloom] Photo missing at /flowers/${flowerId}.webp — using hand-tuned botanical palette.`)
  }

  const worker = getWorker()
  const id = ++_jobId

  return new Promise((resolve, reject) => {
    const onMsg = (e) => {
      if (e.data.id !== id) return
      worker.removeEventListener('message', onMsg)
      worker.removeEventListener('error', onErr)
      const { result, elapsedMs } = e.data
      console.info(`[WordBloom] ${flowerId}: ${result.count} words (density ${density.toFixed(2)}) · ${elapsedMs} ms`)
      resolve({
        ...result,
        headBase: new THREE.Vector3(...result.headBase),
        centerWorld: new THREE.Vector3(...result.centerWorld),
        stem: result.stem ? result.stem.map((a) => new THREE.Vector3(...a)) : null,
      })
    }
    const onErr = (err) => {
      worker.removeEventListener('message', onMsg)
      worker.removeEventListener('error', onErr)
      reject(err)
    }
    worker.addEventListener('message', onMsg)
    worker.addEventListener('error', onErr)

    const rgbaCopy = photo ? new Uint8ClampedArray(photo.rgba) : null
    const transfers = rgbaCopy ? [rgbaCopy.buffer] : []
    worker.postMessage(
      { id, rgba: rgbaCopy, width: photo?.width || 0, height: photo?.height || 0, entries, spec, density, seed },
      transfers
    )
  })
}
