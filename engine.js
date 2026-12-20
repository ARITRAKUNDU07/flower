/**
 * WordBloom — High-Performance Canvas 2D Generative Engine
 *
 * Uses flat TypedArrays for all particle state, pooled ripple objects,
 * viewport culling, Level-of-Detail (LOD) rendering, offscreen static
 * caching when idle, cursor-centered 0.5x–40x zoom/pan with inertia,
 * Slow Sway wind physics, 4096px PNG export, and optional Web Audio ambience.
 */

import { CONFIG, clamp, lerp } from './config.js';

const MAX_RIPPLES = 12;

/* ------------------------------------------------------------------
   Optional Soft Generative Ambient Audio (Off by Default)
------------------------------------------------------------------ */

class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = false;
    this.oscs = [];
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this._start();
    else this._stop();
    return this.enabled;
  }

  _start() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.0001;
      this.master.connect(this.ctx.destination);

      // Soft warm pentatonic drone chord (C3, G3, D4, E4)
      const freqs = [130.81, 196.0, 293.66, 329.63];
      for (const f of freqs) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = f;
        gain.gain.value = 0.032;
        osc.connect(gain);
        gain.connect(this.master);
        osc.start();
        this.oscs.push(osc);
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(0.45, this.ctx.currentTime, 0.8);
  }

  _stop() {
    if (!this.ctx || !this.master) return;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.35);
  }

  playChime(pitchNorm = 0.5) {
    if (!this.enabled || !this.ctx || !this.master) return;
    const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    const freq = notes[Math.floor(clamp(pitchNorm, 0, 0.999) * notes.length)];
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.08, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.1);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 1.15);
  }
}

/* ------------------------------------------------------------------
   WordBloom Engine
------------------------------------------------------------------ */

export class WordBloomEngine {
  constructor(canvas, minimapCanvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.minimapCanvas = minimapCanvas;
    this.minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
    this.callbacks = callbacks;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;
    this.baseScale = 1;

    // Offscreen high-res static cache when idle
    this.cacheCanvas = document.createElement('canvas');
    this.cacheCtx = this.cacheCanvas.getContext('2d', { alpha: false });
    this.cacheValid = false;

    // Offscreen minimap base image
    this.miniBaseCanvas = document.createElement('canvas');
    this.miniBaseCanvas.width = 140;
    this.miniBaseCanvas.height = 140;
    this.miniBaseCtx = this.miniBaseCanvas.getContext('2d');

    // Camera state (world space)
    this.camX = 0;
    this.camY = 0;
    this.zoom = 1;
    this.targetZoom = 1;
    this.targetCamX = 0;
    this.targetCamY = 0;
    this.panVx = 0;
    this.panVy = 0;

    // Animation state
    this.mode = 'idle'; // 'idle' | 'intro' | 'active' | 'reverse'
    this.animStart = 0;
    this.bloomStart = 0;
    this.reverseCallback = null;
    this.swayEnabled = false;
    this.running = false;
    this.rafId = 0;
    this.lastTime = 0;

    // Particle TypedArrays (allocated when flower loads)
    this.count = 0;
    this.displayText = '';
    this.tx = new Float32Array(0);
    this.ty = new Float32Array(0);
    this.trot = new Float32Array(0);
    this.tsize = new Float32Array(0);
    this.sx = new Float32Array(0);
    this.sy = new Float32Array(0);
    this.srot = new Float32Array(0);
    this.sscale = new Float32Array(0);
    this.cx = new Float32Array(0);
    this.cy = new Float32Array(0);
    this.x = new Float32Array(0);
    this.y = new Float32Array(0);
    this.rot = new Float32Array(0);
    this.scale = new Float32Array(0);
    this.alpha = new Float32Array(0);
    this.ox = new Float32Array(0); // Interactive displacement offset X
    this.oy = new Float32Array(0); // Interactive displacement offset Y
    this.vx = new Float32Array(0); // Spring velocity X
    this.vy = new Float32Array(0); // Spring velocity Y
    this.delay = new Float32Array(0);
    this.dur = new Float32Array(0);
    this.phase = new Float32Array(0);
    this.swayAmp = new Float32Array(0);
    this.swayOff = new Float32Array(0);
    this.glow = new Uint8Array(0);
    this.r = new Uint8Array(0);
    this.g = new Uint8Array(0);
    this.b = new Uint8Array(0);
    this.colorStr = [];

    // Pooled click/tap ripples (zero per-frame allocations)
    this.ripples = Array.from({ length: MAX_RIPPLES }, () => ({
      active: false,
      wx: 0,
      wy: 0,
      start: 0,
      maxR: 520,
    }));

    // Pointer / Touch tracking
    this.pointerActive = false;
    this.pointerSX = -9999;
    this.pointerSY = -9999;
    this.isDragging = false;
    this.dragMoved = false;
    this.lastDragX = 0;
    this.lastDragY = 0;
    this.lastTapTime = 0;
    this.pinchDist = 0;

    this.audio = new AmbientAudio();

    this._resize();
    this.handleZoomPan();
    this._onResize = () => this._resize();
    window.addEventListener('resize', this._onResize);
  }

  _resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;
    this.baseScale = Math.min(this.viewW, this.viewH) / CONFIG.worldSize;

    this.canvas.width = Math.round(this.viewW * this.dpr);
    this.canvas.height = Math.round(this.viewH * this.dpr);
    this.canvas.style.width = `${this.viewW}px`;
    this.canvas.style.height = `${this.viewH}px`;

    this.cacheCanvas.width = this.canvas.width;
    this.cacheCanvas.height = this.canvas.height;
    this.cacheValid = false;
  }

  /**
   * Load generated flower points into flat TypedArrays and precompute
   * offscreen edge/corner spawn positions and Bezier arcs.
   */
  loadFlower(flowerData) {
    const { points, displayText } = flowerData;
    const n = points.length;
    this.count = n;
    this.displayText = displayText;

    this.tx = new Float32Array(n);
    this.ty = new Float32Array(n);
    this.trot = new Float32Array(n);
    this.tsize = new Float32Array(n);
    this.sx = new Float32Array(n);
    this.sy = new Float32Array(n);
    this.srot = new Float32Array(n);
    this.sscale = new Float32Array(n);
    this.cx = new Float32Array(n);
    this.cy = new Float32Array(n);
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.rot = new Float32Array(n);
    this.scale = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.ox = new Float32Array(n);
    this.oy = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.delay = new Float32Array(n);
    this.dur = new Float32Array(n);
    this.phase = new Float32Array(n);
    this.swayAmp = new Float32Array(n);
    this.swayOff = new Float32Array(n);
    this.glow = new Uint8Array(n);
    this.r = new Uint8Array(n);
    this.g = new Uint8Array(n);
    this.b = new Uint8Array(n);
    this.colorStr = new Array(n);

    for (let i = 0; i < n; i++) {
      const p = points[i];
      this.tx[i] = p.x;
      this.ty[i] = p.y;
      this.trot[i] = p.rot;
      this.tsize[i] = p.size;
      this.phase[i] = p.phase;
      this.swayAmp[i] = p.swayAmp;
      this.swayOff[i] = (p.x * 0.008 + p.y * 0.005);
      this.glow[i] = p.glow;
      this.r[i] = p.r;
      this.g[i] = p.g;
      this.b[i] = p.b;
      this.colorStr[i] = `rgb(${p.r},${p.g},${p.b})`;
    }

    this._renderMiniBase();
    this.resetView(true);
    this.cacheValid = false;
  }

  /**
   * Compute spawn coordinates from ALL FOUR EDGES AND CORNERS of the screen,
   * curved Bezier control points, and staggered delays matching build order.
   */
  animateWordsIn() {
    const n = this.count;
    const halfW = (this.viewW * 0.5) / this.baseScale + 180;
    const halfH = (this.viewH * 0.5) / this.baseScale + 180;
    const totalMs = CONFIG.introDurationMs;
    const flightMs = totalMs * 0.34;
    const staggerSpan = totalMs - flightMs;

    for (let i = 0; i < n; i++) {
      // Distribute across 8 zones: 4 edges + 4 corners
      const zone = i % 8;
      let ex, ey;
      const randA = Math.random() * 2 - 1;
      const jitter = Math.random() * 140;

      if (zone === 0) { ex = randA * halfW; ey = -halfH - jitter; }            // Top edge
      else if (zone === 1) { ex = randA * halfW; ey = halfH + jitter; }        // Bottom edge
      else if (zone === 2) { ex = -halfW - jitter; ey = randA * halfH; }       // Left edge
      else if (zone === 3) { ex = halfW + jitter; ey = randA * halfH; }        // Right edge
      else if (zone === 4) { ex = -halfW - jitter; ey = -halfH - jitter; }     // Top-left corner
      else if (zone === 5) { ex = halfW + jitter; ey = -halfH - jitter; }      // Top-right corner
      else if (zone === 6) { ex = -halfW - jitter; ey = halfH + jitter; }      // Bottom-left corner
      else { ex = halfW + jitter; ey = halfH + jitter; }                       // Bottom-right corner

      this.sx[i] = ex;
      this.sy[i] = ey;
      this.srot[i] = (Math.random() - 0.5) * Math.PI * 5;
      this.sscale[i] = 0.45 + Math.random() * 1.75;

      // Sweeping perpendicular Bezier control point for graceful swirling arcs
      const mx = (ex + this.tx[i]) * 0.5;
      const my = (ey + this.ty[i]) * 0.5;
      const dx = this.tx[i] - ex;
      const dy = this.ty[i] - ey;
      const bend = (Math.random() - 0.5) * 0.65;
      this.cx[i] = mx - dy * bend;
      this.cy[i] = my + dx * bend;

      this.ox[i] = 0;
      this.oy[i] = 0;
      this.vx[i] = 0;
      this.vy[i] = 0;

      // Staggered by botanical build order (stem -> sepals -> petals -> center)
      this.delay[i] = this.phase[i] * staggerSpan + (Math.random() - 0.5) * 320;
      if (this.delay[i] < 0) this.delay[i] = 0;
      this.dur[i] = flightMs * (0.78 + Math.random() * 0.42);
    }

    this.resetView(true);
    this.mode = 'intro';
    this.animStart = performance.now();
    this.bloomStart = 0;
    this.cacheValid = false;
    this.start();
  }

  /**
   * Reverse animation ("Create Another"): words peel off from center outward
   * and fly back out to the edges before invoking onDone().
   */
  animateWordsOut(onDone) {
    this.mode = 'reverse';
    this.animStart = performance.now();
    this.reverseCallback = onDone;
    this.cacheValid = false;
    this.audio.playChime(0.2);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    const tick = (now) => {
      if (!this.running) return;
      this.renderFrame(now);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  setSway(enabled) {
    this.swayEnabled = enabled;
    this.cacheValid = false;
  }

  toggleAudio() {
    return this.audio.toggle();
  }

  /* ------------------------------------------------------------------
     Camera, Zoom & Pan Controls (0.5x – 40x)
  ------------------------------------------------------------------ */

  screenToWorldX(sx) {
    return (sx - this.viewW * 0.5) / (this.baseScale * this.zoom) + this.camX;
  }

  screenToWorldY(sy) {
    return (sy - this.viewH * 0.5) / (this.baseScale * this.zoom) + this.camY;
  }

  zoomAt(factor, sx, sy) {
    const prevTarget = this.targetZoom;
    const nextZoom = clamp(prevTarget * factor, CONFIG.minZoom, CONFIG.maxZoom);
    if (Math.abs(nextZoom - prevTarget) < 1e-4) return;

    // Keep world point under cursor fixed during zoom
    const wx = (sx - this.viewW * 0.5) / (this.baseScale * prevTarget) + this.targetCamX;
    const wy = (sy - this.viewH * 0.5) / (this.baseScale * prevTarget) + this.targetCamY;

    this.targetZoom = nextZoom;
    this.targetCamX = wx - (sx - this.viewW * 0.5) / (this.baseScale * nextZoom);
    this.targetCamY = wy - (sy - this.viewH * 0.5) / (this.baseScale * nextZoom);
    this.cacheValid = false;
  }

  zoomBy(factor) {
    this.zoomAt(factor, this.viewW * 0.5, this.viewH * 0.5);
  }

  resetView(instant = false) {
    this.targetZoom = 1;
    this.targetCamX = 0;
    this.targetCamY = 0;
    this.panVx = 0;
    this.panVy = 0;
    if (instant) {
      this.zoom = 1;
      this.camX = 0;
      this.camY = 0;
    }
    this.cacheValid = false;
    this._notifyZoom();
  }

  _notifyZoom() {
    if (this.callbacks.onZoomChange) {
      this.callbacks.onZoomChange(this.zoom);
    }
  }

  triggerRipple(sx, sy) {
    const wx = this.screenToWorldX(sx);
    const wy = this.screenToWorldY(sy);
    for (let i = 0; i < MAX_RIPPLES; i++) {
      if (!this.ripples[i].active) {
        this.ripples[i].active = true;
        this.ripples[i].wx = wx;
        this.ripples[i].wy = wy;
        this.ripples[i].start = performance.now();
        this.cacheValid = false;
        this.audio.playChime(clamp((sx / this.viewW), 0, 1));
        return;
      }
    }
  }

  handleZoomPan() {
    const el = this.canvas;

    // Wheel zoom centered on cursor
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * CONFIG.zoomWheelSensitivity);
      this.zoomAt(factor, e.clientX, e.clientY);
    }, { passive: false });

    // Mouse drag pan & hover force field
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.isDragging = true;
      this.dragMoved = false;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.panVx = 0;
      this.panVy = 0;
    });

    window.addEventListener('mousemove', (e) => {
      this.pointerActive = true;
      this.pointerSX = e.clientX;
      this.pointerSY = e.clientY;

      if (this.isDragging) {
        const dx = e.clientX - this.lastDragX;
        const dy = e.clientY - this.lastDragY;
        if (Math.abs(dx) + Math.abs(dy) > 2) this.dragMoved = true;
        const scale = this.baseScale * this.zoom;
        this.targetCamX -= dx / scale;
        this.targetCamY -= dy / scale;
        this.camX = this.targetCamX;
        this.camY = this.targetCamY;
        this.panVx = -dx / scale;
        this.panVy = -dy / scale;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
        this.cacheValid = false;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (this.isDragging && !this.dragMoved) {
        this.triggerRipple(e.clientX, e.clientY);
      }
      this.isDragging = false;
    });

    el.addEventListener('mouseleave', () => {
      this.pointerActive = false;
    });

    // Double-click to zoom in 3.5x or reset if already zoomed in
    el.addEventListener('dblclick', (e) => {
      if (this.targetZoom > 2.2) {
        this.resetView(false);
      } else {
        this.zoomAt(3.8, e.clientX, e.clientY);
      }
    });

    // Touch pan, pinch-to-zoom, tap ripple, double-tap zoom
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        const t = e.touches[0];
        this.isDragging = true;
        this.dragMoved = false;
        this.pointerActive = true;
        this.pointerSX = t.clientX;
        this.pointerSY = t.clientY;
        this.lastDragX = t.clientX;
        this.lastDragY = t.clientY;
        this.panVx = 0;
        this.panVy = 0;

        const now = performance.now();
        if (now - this.lastTapTime < 280) {
          if (this.targetZoom > 2.2) this.resetView(false);
          else this.zoomAt(3.5, t.clientX, t.clientY);
        }
        this.lastTapTime = now;
      } else if (e.touches.length === 2) {
        this.isDragging = false;
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        this.pinchDist = Math.hypot(dx, dy);
      }
    }, { passive: true });

    el.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (e.touches.length === 1 && this.isDragging) {
        const t = e.touches[0];
        this.pointerSX = t.clientX;
        this.pointerSY = t.clientY;
        const dx = t.clientX - this.lastDragX;
        const dy = t.clientY - this.lastDragY;
        if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;
        const scale = this.baseScale * this.zoom;
        this.targetCamX -= dx / scale;
        this.targetCamY -= dy / scale;
        this.camX = this.targetCamX;
        this.camY = this.targetCamY;
        this.panVx = -dx / scale;
        this.panVy = -dy / scale;
        this.lastDragX = t.clientX;
        this.lastDragY = t.clientY;
        this.cacheValid = false;
      } else if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        if (this.pinchDist > 0) {
          const factor = dist / this.pinchDist;
          const midX = (e.touches[0].clientX + e.touches[1].clientX) * 0.5;
          const midY = (e.touches[0].clientY + e.touches[1].clientY) * 0.5;
          this.zoomAt(factor, midX, midY);
        }
        this.pinchDist = dist;
      }
    }, { passive: false });

    el.addEventListener('touchend', (e) => {
      if (e.touches.length === 0) {
        if (this.isDragging && !this.dragMoved) {
          this.triggerRipple(this.pointerSX, this.pointerSY);
        }
        this.isDragging = false;
        this.pointerActive = false;
        this.pinchDist = 0;
      }
    });
  }

  /* ------------------------------------------------------------------
     Main Render Loop (60fps, Zero Per-Frame Allocations)
  ------------------------------------------------------------------ */

  renderFrame(now) {
    const dt = Math.min((now - this.lastTime) * 0.001, 0.05);
    this.lastTime = now;

    // 1. Update smooth zoom & pan inertia
    let cameraMoving = false;
    if (!this.isDragging) {
      if (Math.abs(this.panVx) > 0.01 || Math.abs(this.panVy) > 0.01) {
        this.targetCamX += this.panVx;
        this.targetCamY += this.panVy;
        this.panVx *= CONFIG.panInertia;
        this.panVy *= CONFIG.panInertia;
        cameraMoving = true;
      }
    }

    const dz = this.targetZoom - this.zoom;
    const dcx = this.targetCamX - this.camX;
    const dcy = this.targetCamY - this.camY;
    if (Math.abs(dz) > 0.0005 || Math.abs(dcx) > 0.02 || Math.abs(dcy) > 0.02) {
      this.zoom += dz * CONFIG.zoomEase;
      this.camX += dcx * CONFIG.zoomEase;
      this.camY += dcy * CONFIG.zoomEase;
      cameraMoving = true;
      this._notifyZoom();
    } else {
      this.zoom = this.targetZoom;
      this.camX = this.targetCamX;
      this.camY = this.targetCamY;
    }

    // Clamp camera bounds so flower doesn't get permanently lost
    const maxPan = 580;
    this.camX = clamp(this.camX, -maxPan, maxPan);
    this.camY = clamp(this.camY, -maxPan, maxPan);
    this.targetCamX = clamp(this.targetCamX, -maxPan, maxPan);
    this.targetCamY = clamp(this.targetCamY, -maxPan, maxPan);

    // 2. Check active ripples
    let hasActiveRipples = false;
    for (let r = 0; r < MAX_RIPPLES; r++) {
      const rp = this.ripples[r];
      if (!rp.active) continue;
      const rad = ((now - rp.start) * 0.001) * CONFIG.rippleSpeed;
      if (rad > rp.maxR) rp.active = false;
      else hasActiveRipples = true;
    }

    // 3. Update particle physics & animation state
    const needsPhysics = this._updateParticles(now, dt, hasActiveRipples);
    const bloomActive = this.bloomStart > 0 && (now - this.bloomStart) < CONFIG.bloomPulseMs;

    const isDynamic =
      this.mode !== 'active' ||
      cameraMoving ||
      needsPhysics ||
      hasActiveRipples ||
      bloomActive ||
      this.swayEnabled ||
      this.pointerActive;

    if (!isDynamic && this.cacheValid) {
      // Blit offscreen high-res cache at ~0ms cost when completely idle
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.drawImage(this.cacheCanvas, 0, 0);
      this._drawMinimap();
      return;
    }

    // 4. Draw live frame directly at native DPR (crisp text at any zoom up to 40x)
    const bloomT = bloomActive ? (now - this.bloomStart) / CONFIG.bloomPulseMs : 0;
    this._drawParticles(this.ctx, this.viewW, this.viewH, this.dpr, this.camX, this.camY, this.zoom, bloomT);

    // Populate static cache as soon as scene settles
    if (!isDynamic) {
      this.cacheCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.cacheCtx.drawImage(this.canvas, 0, 0);
      this.cacheValid = true;
    }

    this._drawMinimap();
  }

  _updateParticles(now, dt, hasActiveRipples) {
    const n = this.count;
    const elapsed = now - this.animStart;
    const mode = this.mode;
    const scale = this.baseScale * this.zoom;

    // World-space pointer coords for force-field repel
    const pwx = this.pointerActive ? this.screenToWorldX(this.pointerSX) : 1e9;
    const pwy = this.pointerActive ? this.screenToWorldY(this.pointerSY) : 1e9;
    const repelR = CONFIG.repelRadius / scale;
    const repelRSq = repelR * repelR;

    const swayTime = now * 0.0011;
    const doSway = this.swayEnabled && mode === 'active';

    let anyMotion = false;
    let allSettled = true;

    for (let i = 0; i < n; i++) {
      let bx, by, brot, bscale, balpha;

      if (mode === 'intro') {
        const tRaw = (elapsed - this.delay[i]) / this.dur[i];
        if (tRaw <= 0) {
          this.alpha[i] = 0;
          allSettled = false;
          continue;
        }
        if (tRaw >= 1) {
          bx = this.tx[i];
          by = this.ty[i];
          brot = this.trot[i];
          bscale = 1;
          balpha = 0.96;
        } else {
          allSettled = false;
          // Ease-out cubic with subtle organic settle
          const inv = 1 - tRaw;
          const ease = 1 - inv * inv * inv;
          const m = 1 - ease;
          // Quadratic Bezier: B(u) = (1-u)^2 S + 2(1-u)u C + u^2 T
          bx = m * m * this.sx[i] + 2 * m * ease * this.cx[i] + ease * ease * this.tx[i];
          by = m * m * this.sy[i] + 2 * m * ease * this.cy[i] + ease * ease * this.ty[i];
          brot = this.srot[i] + (this.trot[i] - this.srot[i]) * ease;
          bscale = this.sscale[i] + (1 - this.sscale[i]) * ease;
          balpha = clamp(tRaw * 2.6, 0, 0.96);
        }
      } else if (mode === 'reverse') {
        const revDelay = (1 - this.phase[i]) * CONFIG.reverseDurationMs * 0.45;
        const revDur = CONFIG.reverseDurationMs * 0.55;
        const tRaw = (elapsed - revDelay) / revDur;
        if (tRaw <= 0) {
          bx = this.tx[i];
          by = this.ty[i];
          brot = this.trot[i];
          bscale = 1;
          balpha = 0.96;
          allSettled = false;
        } else if (tRaw >= 1) {
          this.alpha[i] = 0;
          continue;
        } else {
          allSettled = false;
          const ease = tRaw * tRaw * tRaw; // Ease-in cubic out to edges
          const m = 1 - ease;
          bx = m * m * this.tx[i] + 2 * m * ease * this.cx[i] + ease * ease * this.sx[i];
          by = m * m * this.ty[i] + 2 * m * ease * this.cy[i] + ease * ease * this.sy[i];
          brot = this.trot[i] + (this.srot[i] - this.trot[i]) * ease;
          bscale = 1 + (this.sscale[i] - 1) * ease;
          balpha = clamp((1 - tRaw) * 1.4, 0, 0.96);
        }
      } else {
        bx = this.tx[i];
        by = this.ty[i];
        brot = this.trot[i];
        bscale = 1;
        balpha = 0.96;

        if (doSway) {
          const amp = this.swayAmp[i];
          const wave = Math.sin(swayTime + this.swayOff[i]) * 11 * amp + Math.sin(swayTime * 1.9 + this.swayOff[i] * 1.7) * 3.5 * amp;
          bx += wave;
          by += Math.abs(wave) * 0.14;
          brot += wave * 0.0022;
        }
      }

      // Interactive pointer force-field repel
      if (this.pointerActive && mode !== 'reverse') {
        const dx = (bx + this.ox[i]) - pwx;
        const dy = (by + this.oy[i]) - pwy;
        const dSq = dx * dx + dy * dy;
        if (dSq < repelRSq && dSq > 0.001) {
          const d = Math.sqrt(dSq);
          const f = (1 - d / repelR) * (CONFIG.repelStrength / scale);
          this.vx[i] += (dx / d) * f * 0.45;
          this.vy[i] += (dy / d) * f * 0.45;
        }
      }

      // Click / tap ripple wave impulse
      if (hasActiveRipples && mode !== 'reverse') {
        for (let r = 0; r < MAX_RIPPLES; r++) {
          const rp = this.ripples[r];
          if (!rp.active) continue;
          const waveR = ((now - rp.start) * 0.001) * CONFIG.rippleSpeed;
          const dx = bx - rp.wx;
          const dy = by - rp.wy;
          const dist = Math.hypot(dx, dy);
          const band = Math.abs(dist - waveR);
          if (band < CONFIG.rippleBandWidth && dist > 1) {
            const strength = (1 - band / CONFIG.rippleBandWidth) * (1 - waveR / rp.maxR) * CONFIG.rippleStrength * dt * 14;
            this.vx[i] += (dx / dist) * strength;
            this.vy[i] += (dy / dist) * strength;
          }
        }
      }

      // Spring return to target position
      if (Math.abs(this.ox[i]) > 0.02 || Math.abs(this.oy[i]) > 0.02 || Math.abs(this.vx[i]) > 0.02 || Math.abs(this.vy[i]) > 0.02) {
        this.vx[i] += -this.ox[i] * CONFIG.springStiffness;
        this.vy[i] += -this.oy[i] * CONFIG.springStiffness;
        this.vx[i] *= CONFIG.springDamping;
        this.vy[i] *= CONFIG.springDamping;
        this.ox[i] += this.vx[i];
        this.oy[i] += this.vy[i];
        anyMotion = true;
      } else {
        this.ox[i] = 0;
        this.oy[i] = 0;
        this.vx[i] = 0;
        this.vy[i] = 0;
      }

      this.x[i] = bx + this.ox[i];
      this.y[i] = by + this.oy[i];
      this.rot[i] = brot;
      this.scale[i] = bscale;
      this.alpha[i] = balpha;
    }

    if (mode === 'intro' && allSettled) {
      this.mode = 'active';
      this.bloomStart = now;
      this.audio.playChime(0.82);
      if (this.callbacks.onIntroComplete) this.callbacks.onIntroComplete();
    } else if (mode === 'reverse' && allSettled) {
      this.mode = 'idle';
      const cb = this.reverseCallback;
      this.reverseCallback = null;
      if (cb) cb();
    }

    return anyMotion;
  }

  _drawParticles(ctx, width, height, dpr, camX, camY, zoom, bloomT, forceFullText = false) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    const scale = (Math.min(width, height) / CONFIG.worldSize) * zoom;
    const halfW = width * 0.5;
    const halfH = height * 0.5;

    // Soft radial vignette glow behind flower
    const bloomBoost = bloomT > 0 ? Math.sin(bloomT * Math.PI) * 0.14 : 0;
    const grad = ctx.createRadialGradient(halfW, halfH, 10, halfW, halfH, Math.max(width, height) * 0.58);
    grad.addColorStop(0, `rgba(255, 255, 255, ${(0.035 + bloomBoost).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const n = this.count;
    const text = this.displayText;
    const fontFamily = CONFIG.fontFamily;
    const lodThresh = CONFIG.lodTextThresholdPx;
    const margin = 120;
    const pulseScale = bloomT > 0 ? 1 + Math.sin(bloomT * Math.PI) * 0.055 : 1;

    let lastFontBucket = -1;

    for (let i = 0; i < n; i++) {
      const a = this.alpha[i];
      if (a <= 0.01) continue;

      const sx = halfW + (this.x[i] - camX) * scale;
      const sy = halfH + (this.y[i] - camY) * scale;

      // Viewport culling
      if (sx < -margin || sx > width + margin || sy < -margin || sy > height + margin) continue;

      const effSize = this.tsize[i] * scale * this.scale[i] * pulseScale;

      ctx.globalAlpha = a;
      ctx.fillStyle = this.colorStr[i];

      if (!forceFullText && effSize < lodThresh) {
        // Fast LOD glyph-dash rendering when zoomed far out
        const len = Math.max(1.6, effSize * 2.2);
        const h = Math.max(1.0, effSize * 0.72);
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(this.rot[i]);
        ctx.fillRect(-len * 0.5, -h * 0.5, len, h);
        ctx.restore();
      } else {
        // Crisp vector text rendering at exact screen resolution (bucketed to 0.5px to minimize font switches)
        const bucket = Math.max(2, Math.round(effSize * 2) * 0.5);
        if (bucket !== lastFontBucket) {
          ctx.font = `600 ${bucket}px ${fontFamily}`;
          lastFontBucket = bucket;
        }

        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(this.rot[i]);

        // Subtle glow on brightest specular highlight words
        if (this.glow[i] && effSize >= 3.2) {
          ctx.shadowColor = this.colorStr[i];
          ctx.shadowBlur = Math.min(14, effSize * 0.85);
        }

        ctx.fillText(text, 0, 0);
        ctx.restore();
      }
    }

    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  /* ------------------------------------------------------------------
     Mini-Map Rendering
  ------------------------------------------------------------------ */

  _renderMiniBase() {
    const ctx = this.miniBaseCtx;
    const w = this.miniBaseCanvas.width;
    const h = this.miniBaseCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(10, 10, 14, 0.82)';
    ctx.fillRect(0, 0, w, h);

    const s = w / CONFIG.worldSize;
    const n = this.count;
    const step = Math.max(1, Math.floor(n / 1800));
    for (let i = 0; i < n; i += step) {
      ctx.fillStyle = this.colorStr[i];
      ctx.fillRect(w * 0.5 + this.tx[i] * s, h * 0.5 + this.ty[i] * s, 1.8, 1.8);
    }
  }

  _drawMinimap() {
    if (!this.minimapCtx || !this.minimapCanvas) return;
    const show = this.zoom > 1.08 && this.mode === 'active';
    this.minimapCanvas.style.opacity = show ? '1' : '0';
    if (!show) return;

    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.miniBaseCanvas, 0, 0, w, h);

    // Draw current viewport box in world coordinates
    const s = w / CONFIG.worldSize;
    const vw = (this.viewW / (this.baseScale * this.zoom)) * s;
    const vh = (this.viewH / (this.baseScale * this.zoom)) * s;
    const vx = w * 0.5 + this.camX * s - vw * 0.5;
    const vy = h * 0.5 + this.camY * s - vh * 0.5;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx, vy, vw, vh);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fillRect(vx, vy, vw, vh);
  }

  /* ------------------------------------------------------------------
     High-Resolution PNG Export (4096 × 4096px)
  ------------------------------------------------------------------ */

  exportImage(flowerName = 'wordbloom') {
    const size = CONFIG.exportSizePx;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d', { alpha: false });

    // Temporarily ensure all particles are at exact target state for crisp export
    const savedX = new Float32Array(this.x);
    const savedY = new Float32Array(this.y);
    const savedRot = new Float32Array(this.rot);
    const savedScale = new Float32Array(this.scale);
    const savedAlpha = new Float32Array(this.alpha);

    for (let i = 0; i < this.count; i++) {
      this.x[i] = this.tx[i];
      this.y[i] = this.ty[i];
      this.rot[i] = this.trot[i];
      this.scale[i] = 1;
      this.alpha[i] = 0.97;
    }

    this._drawParticles(octx, size, size, 1, 0, 0, 1, 0, true);

    // Subtle signature watermark in bottom-right corner
    octx.font = "500 34px 'Cormorant Garamond', Georgia, serif";
    octx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    octx.textAlign = 'right';
    octx.fillText('WordBloom ✿', size - 72, size - 64);

    // Restore live animated coordinates
    this.x.set(savedX);
    this.y.set(savedY);
    this.rot.set(savedRot);
    this.scale.set(savedScale);
    this.alpha.set(savedAlpha);

    off.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wordbloom-${flowerName.toLowerCase().replace(/\s+/g, '-')}-4k.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }, 'image/png');
  }

  destroy() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
  }
}
