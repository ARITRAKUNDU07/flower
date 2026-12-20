import { useCallback, useEffect, useRef, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { CONFIG, FLOWER_LIST, FLOWER_BY_ID } from './config'
import { loadFontsForText } from './utils/fonts'
import { buildAtlas, sanitizePhrase } from './utils/textAtlas'
import { buildWordBloomFlower, loadManifest } from './utils/flowerBuilder'
import { ambientAudio } from './utils/ambientAudio'
import Experience from './components/Experience'

export default function App() {
  const params = new URLSearchParams(window.location.search)
  const debugMode = params.has('debug')
  const urlFlower = params.get('flower')
  const urlText = params.get('text')

  const [screen, setScreen] = useState(urlFlower && urlText ? 'canvas' : 'input')
  const [inputText, setInputText] = useState(urlText || '')
  const [selectedId, setSelectedId] = useState(urlFlower && FLOWER_BY_ID[urlFlower] ? urlFlower : null)
  const [manifest, setManifest] = useState({})
  const [error, setError] = useState('')
  const [shaking, setShaking] = useState(false)
  const [building, setBuilding] = useState(false)

  const [sceneData, setSceneData] = useState(null)
  const [playId, setPlayId] = useState(0)
  const [swayOn, setSwayOn] = useState(true)
  const [reflectionOn, setReflectionOn] = useState(false)
  const [audioOn, setAudioOn] = useState(false)
  const [zoomVal, setZoomVal] = useState(1)
  const [debugStats, setDebugStats] = useState(null)
  const densityRef = useRef(1.0)
  const noAdapt = params.has('noadapt')

  const sceneApiRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    loadManifest().then((m) => setManifest(m || {}))
  }, [])

  const triggerError = (msg) => {
    setError(msg)
    setShaking(false)
    requestAnimationFrame(() => setShaking(true))
  }

  const createBloom = useCallback(async (flowerId, rawText, overrideDensity = null) => {
    const clean = sanitizePhrase(rawText)
    if (!clean) {
      triggerError('Type a name or sentence first.')
      inputRef.current?.focus()
      return
    }
    if (!flowerId) {
      triggerError('Choose a flower below.')
      return
    }

    setError('')
    setBuilding(true)
    window.wordbloomReady = false

    try {
      const fontStack = await loadFontsForText(clean)
      const atlas = buildAtlas(clean, fontStack)
      const small = Math.min(window.innerWidth, window.innerHeight) < 700
      const density = overrideDensity ?? (small ? CONFIG.mobileDensity : 1.0)
      densityRef.current = density
      const flower = await buildWordBloomFlower(flowerId, atlas.entries, { density, seed: 11 })

      setSceneData((prev) => {
        prev?.atlas?.texture?.dispose?.()
        return { atlas, flower, flowerId, phrase: clean }
      })
      setPlayId((n) => n + 1)
      setZoomVal(1)
      setScreen('canvas')
    } finally {
      setBuilding(false)
    }
  }, [])

  const handleAdaptiveDrop = useCallback(() => {
    if (!sceneData || densityRef.current <= 0.45) return
    const nextDensity = Math.max(0.45, densityRef.current * CONFIG.adaptiveDropFactor)
    createBloom(sceneData.flowerId, sceneData.phrase, nextDensity)
  }, [sceneData, createBloom])

  // Auto-launch when dev URL params (?flower=sunflower&text=...) are supplied
  useEffect(() => {
    if (urlFlower && urlText) {
      createBloom(urlFlower, urlText)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleBack = useCallback(() => {
    if (screen !== 'canvas') return
    if (sceneApiRef.current?.reverse) {
      sceneApiRef.current.reverse(() => {
        setScreen('input')
        setTimeout(() => inputRef.current?.focus(), 60)
      })
    } else {
      setScreen('input')
    }
  }, [screen])

  const handleReplay = useCallback(() => {
    if (screen !== 'canvas') return
    setPlayId((n) => n + 1)
    setZoomVal(1)
  }, [screen])

  // Keyboard shortcuts: Enter = create, Esc = back, R = replay
  useEffect(() => {
    const onKey = (e) => {
      if (screen === 'input' && e.key === 'Enter') {
        e.preventDefault()
        createBloom(selectedId, inputText)
      } else if (screen === 'canvas' && e.key === 'Escape') {
        e.preventDefault()
        handleBack()
      } else if (screen === 'canvas' && (e.key === 'r' || e.key === 'R')) {
        handleReplay()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [screen, selectedId, inputText, createBloom, handleBack, handleReplay])

  const selectedSpec = selectedId ? FLOWER_BY_ID[selectedId] : null
  const activeAccent =
    (selectedId && manifest[selectedId]?.dominantColor) || selectedSpec?.dominantColor || '#ff9ebb'
  const canCreate = sanitizePhrase(inputText).length > 0 && !!selectedId && !building

  return (
    <div className="wb-root" style={{ '--accent': activeAccent }}>
      {/* SCREEN 1: Input & Real Photo Flower Cards */}
      <main className={`wb-input-screen ${screen === 'canvas' ? 'is-hidden' : ''}`} aria-hidden={screen === 'canvas'}>
        <div className="wb-shell">
          <header className="wb-header">
            <h1 className="wb-title">
              WordBloom <span className="wb-glyph">✿</span>
            </h1>
            <p className="wb-sub">
              Type a name or sentence, pick a flower, and watch thousands of your words assemble into a living bloom.
            </p>
          </header>

          <section className={`wb-prompt ${shaking ? 'is-shaking' : ''}`} onAnimationEnd={() => setShaking(false)}>
            <div className="wb-input-box">
              <input
                ref={inputRef}
                type="text"
                maxLength={CONFIG.maxInputLength}
                value={inputText}
                onChange={(e) => {
                  setInputText(e.target.value)
                  if (error) setError('')
                }}
                placeholder="Type a name or a sentence…"
                aria-label="Type a name or a sentence"
                autoComplete="off"
                spellCheck={false}
              />
              <span className={`wb-counter ${inputText.length >= 52 ? 'is-near' : ''}`}>
                {inputText.length} / {CONFIG.maxInputLength}
              </span>
            </div>
            <p className="wb-error" role="alert">
              {error}
            </p>
          </section>

          <section className="wb-grid-wrap" aria-label="Choose a flower">
            <div className="wb-grid" role="radiogroup" aria-label="Flower varieties">
              {FLOWER_LIST.map((f) => {
                const dom = manifest[f.id]?.dominantColor || f.dominantColor
                const isSel = selectedId === f.id
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="radio"
                    aria-checked={isSel}
                    className={`wb-card ${isSel ? 'is-selected' : ''}`}
                    style={{ '--card-color': dom }}
                    onClick={() => {
                      setSelectedId(f.id)
                      if (error) setError('')
                    }}
                  >
                    <div className="wb-card-photo-wrap">
                      <img
                        src={`/flowers/${f.id}.webp`}
                        alt={f.name}
                        className="wb-card-photo"
                        loading="eager"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none'
                          e.currentTarget.parentElement.classList.add('is-fallback')
                        }}
                      />
                      <span className="wb-card-fallback-glyph" aria-hidden="true">
                        ✿
                      </span>
                    </div>
                    <span className="wb-card-name">{f.name}</span>
                    <span className="wb-card-tag">{f.tagline}</span>
                  </button>
                )
              })}
            </div>
          </section>

          <div className="wb-cta-wrap">
            <button
              type="button"
              className="wb-cta"
              disabled={!canCreate}
              onClick={() => createBloom(selectedId, inputText)}
            >
              {building ? 'Weaving Words…' : 'Create Flower ✿'}
            </button>
          </div>
        </div>
      </main>

      {/* SCREEN 2: Photorealistic R3F WebGL Canvas */}
      <div className={`wb-canvas-wrap ${screen === 'canvas' ? 'is-active' : ''}`}>
        {sceneData && (
          <Canvas
            dpr={[1, 2]}
            gl={{ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false }}
            camera={{ fov: CONFIG.fov, near: CONFIG.near, far: CONFIG.far, position: [0, 2, 7] }}
          >
            <Experience
              key={`${sceneData.flowerId}-${playId}`}
              atlas={sceneData.atlas}
              flower={sceneData.flower}
              flowerId={sceneData.flowerId}
              playId={playId}
              swayEnabled={swayOn}
              reflectionEnabled={reflectionOn}
              onZoomReadout={setZoomVal}
              onDebugStats={debugMode ? setDebugStats : null}
              onAdaptiveDrop={noAdapt ? null : handleAdaptiveDrop}
              sceneApiRef={sceneApiRef}
            />
          </Canvas>
        )}
      </div>

      {/* Floating HUD (sibling above WebGL canvas so controls never clip) */}
      {screen === 'canvas' && sceneData && (
          <div className="wb-hud">
            <div className="wb-hud-top">
              <div className="wb-hud-group">
                <button type="button" className="wb-btn" onClick={handleBack} title="Reverse & return (Esc)">
                  ← Create Another
                </button>
                <button type="button" className="wb-btn" onClick={handleReplay} title="Replay animation (R)">
                  ↻ Replay
                </button>
                <span className="wb-pill">{sceneData.flower.count.toLocaleString()} words</span>
              </div>

              <div className="wb-hud-group">
                <button
                  type="button"
                  className={`wb-btn ${swayOn ? 'is-on' : ''}`}
                  aria-pressed={swayOn}
                  onClick={() => setSwayOn((v) => !v)}
                >
                  ∿ Slow Sway
                </button>
                <button
                  type="button"
                  className={`wb-btn ${reflectionOn ? 'is-on' : ''}`}
                  aria-pressed={reflectionOn}
                  onClick={() => setReflectionOn((v) => !v)}
                >
                  ◇ Reflection
                </button>
                <button
                  type="button"
                  className={`wb-btn ${audioOn ? 'is-on' : ''}`}
                  aria-pressed={audioOn}
                  onClick={() => setAudioOn(ambientAudio.toggle())}
                >
                  {audioOn ? '♪ Sound: On' : '♪ Sound: Off'}
                </button>
                <button
                  type="button"
                  className="wb-btn wb-btn-primary"
                  onClick={() => sceneApiRef.current?.exportPNG?.()}
                >
                  ↓ Download PNG
                </button>
              </div>
            </div>

            <div className="wb-hud-bottom">
              <div className="wb-hint">
                Drag 360° to orbit · Scroll / pinch to zoom · Click to ripple · Double-click 6× center · Esc back
              </div>
              <div className="wb-zoom-bar">
                <button type="button" className="wb-zbtn" onClick={() => sceneApiRef.current?.zoomOut?.()} aria-label="Zoom out">
                  −
                </button>
                <span className="wb-zreadout">{zoomVal.toFixed(1)}×</span>
                <button type="button" className="wb-zbtn" onClick={() => sceneApiRef.current?.zoomIn?.()} aria-label="Zoom in">
                  +
                </button>
                <button type="button" className="wb-zbtn wb-zreset" onClick={() => sceneApiRef.current?.resetZoom?.()}>
                  Reset
                </button>
              </div>
            </div>

            {debugMode && debugStats && (
              <div className="wb-debug">
                <span>instances: {debugStats.count.toLocaleString()}</span>
                <span>frame: {debugStats.ms} ms ({debugStats.fps} fps)</span>
              </div>
            )}
          </div>
        )}
    </div>
  )
}
