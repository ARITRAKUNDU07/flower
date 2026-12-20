/**
 * WordBloom — Main UI Controller & Screen Transitions
 */

import { CONFIG, FLOWERS } from './config.js';
import { generateFlowerPoints, sanitizeText } from './flowers.js';
import { WordBloomEngine } from './engine.js';

// DOM References
const bgCanvas = document.getElementById('bg-particles');
const bloomCanvas = document.getElementById('bloom-canvas');
const minimapCanvas = document.getElementById('minimap');
const screenInput = document.getElementById('screen-input');
const hud = document.getElementById('hud');

const wordInput = document.getElementById('word-input');
const charCounter = document.getElementById('char-counter');
const errorMsg = document.getElementById('error-msg');
const promptWrap = document.getElementById('prompt-wrap');
const flowerGrid = document.getElementById('flower-grid');
const selectedFlowerLabel = document.getElementById('selected-flower-label');
const btnCreate = document.getElementById('btn-create');

const btnAnother = document.getElementById('btn-another');
const btnReplay = document.getElementById('btn-replay');
const btnSway = document.getElementById('btn-sway');
const btnAudio = document.getElementById('btn-audio');
const btnExport = document.getElementById('btn-export');
const wordBadge = document.getElementById('word-badge');

const btnZoomIn = document.getElementById('btn-zoom-in');
const btnZoomOut = document.getElementById('btn-zoom-out');
const btnZoomReset = document.getElementById('btn-zoom-reset');
const zoomIndicator = document.getElementById('zoom-indicator');

// App State
let selectedFlower = null;
let currentScreen = 'input'; // 'input' | 'canvas'

// Initialize Generative Canvas Engine
const engine = new WordBloomEngine(bloomCanvas, minimapCanvas, {
  onZoomChange(z) {
    zoomIndicator.textContent = `${z.toFixed(1)}×`;
  },
  onIntroComplete() {
    // Ready for full interaction
  },
});

/* ------------------------------------------------------------------
   Screen 1 Subtle Floating Ambient Particles
------------------------------------------------------------------ */

function initAmbientParticles() {
  const ctx = bgCanvas.getContext('2d');
  let w = window.innerWidth;
  let h = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const particles = Array.from({ length: 56 }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 0.7 + Math.random() * 1.9,
    vx: (Math.random() - 0.5) * 0.24,
    vy: -0.12 - Math.random() * 0.28,
    alpha: 0.14 + Math.random() * 0.34,
    phase: Math.random() * Math.PI * 2,
  }));

  function resize() {
    w = window.innerWidth;
    h = window.innerHeight;
    bgCanvas.width = Math.round(w * dpr);
    bgCanvas.height = Math.round(h * dpr);
  }
  resize();
  window.addEventListener('resize', resize);

  function loop(now) {
    if (currentScreen === 'input') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const t = now * 0.001;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.y < -10) { p.y = h + 10; p.x = Math.random() * w; }
        if (p.x < -10) p.x = w + 10;
        if (p.x > w + 10) p.x = -10;
        const pulse = p.alpha * (0.65 + 0.35 * Math.sin(t * 1.4 + p.phase));
        ctx.fillStyle = `rgba(255, 255, 255, ${pulse.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

/* ------------------------------------------------------------------
   Render Live-Drawn Flower Option Cards
------------------------------------------------------------------ */

function drawMiniPreview(canvas, flowerId) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const size = 76;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);

  const data = generateFlowerPoints(flowerId, '✿', { preview: true });
  const scale = size / (CONFIG.worldSize * 0.96);
  const half = size * 0.5;

  for (let i = 0; i < data.points.length; i++) {
    const p = data.points[i];
    const x = half + p.x * scale;
    const y = half + p.y * scale;
    ctx.fillStyle = `rgb(${p.r},${p.g},${p.b})`;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(p.rot);
    const len = Math.max(1.8, p.size * scale * 2.1);
    const ht = Math.max(1.1, p.size * scale * 0.85);
    ctx.fillRect(-len * 0.5, -ht * 0.5, len, ht);
    ctx.restore();
  }
}

function buildFlowerCards() {
  const frag = document.createDocumentFragment();
  for (const flower of FLOWERS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'flower-card';
    btn.role = 'radio';
    btn.setAttribute('aria-checked', 'false');
    btn.dataset.id = flower.id;
    btn.style.setProperty('--card-accent', flower.accent);
    btn.style.setProperty('--card-glow', flower.glow);

    const preview = document.createElement('canvas');
    preview.className = 'flower-preview';
    preview.setAttribute('aria-hidden', 'true');
    drawMiniPreview(preview, flower.id);

    const name = document.createElement('span');
    name.className = 'flower-name';
    name.textContent = flower.name;

    const tag = document.createElement('span');
    tag.className = 'flower-tag';
    tag.textContent = flower.tagline;

    btn.append(preview, name, tag);
    btn.addEventListener('click', () => selectFlower(flower, btn));
    frag.appendChild(btn);
  }
  flowerGrid.appendChild(frag);
}

function selectFlower(flower, cardEl) {
  selectedFlower = flower;
  for (const el of flowerGrid.children) {
    const isMatch = el === cardEl;
    el.classList.toggle('selected', isMatch);
    el.setAttribute('aria-checked', String(isMatch));
  }
  selectedFlowerLabel.textContent = flower.name;
  document.documentElement.style.setProperty('--accent', flower.accent);
  document.documentElement.style.setProperty('--accent-glow', flower.glow);
  clearError();
  updateCreateButton();
}

/* ------------------------------------------------------------------
   Validation & Button State
------------------------------------------------------------------ */

function updateCreateButton() {
  const hasText = sanitizeText(wordInput.value).length > 0;
  const ready = hasText && !!selectedFlower;
  btnCreate.disabled = !ready;
  btnCreate.setAttribute('aria-disabled', String(!ready));
}

function showError(msg) {
  errorMsg.textContent = msg;
  promptWrap.classList.remove('shake');
  void promptWrap.offsetWidth; // restart animation
  promptWrap.classList.add('shake');
}

function clearError() {
  errorMsg.textContent = '';
}

wordInput.addEventListener('input', () => {
  const len = wordInput.value.length;
  charCounter.textContent = `${len} / ${CONFIG.maxInputLength}`;
  charCounter.classList.toggle('near-limit', len >= CONFIG.maxInputLength - 8);
  clearError();
  updateCreateButton();
});

/* ------------------------------------------------------------------
   Create Flower / Replay / Reverse Back to Input
------------------------------------------------------------------ */

function launchFlower() {
  const text = sanitizeText(wordInput.value);
  if (!text) {
    showError('Please type a name or sentence first.');
    wordInput.focus();
    return;
  }
  if (!selectedFlower) {
    showError('Please select a flower below.');
    return;
  }

  clearError();
  currentScreen = 'canvas';

  // Generate parametric word flower
  const flowerData = generateFlowerPoints(selectedFlower.id, text);
  wordBadge.textContent = `${flowerData.count.toLocaleString()} words`;

  // Transition UI out, bring canvas forward
  screenInput.classList.add('fade-out');
  bgCanvas.style.opacity = '0';
  bloomCanvas.classList.add('active');
  hud.classList.remove('hidden');

  // Load and fly words in from all four edges and corners
  engine.loadFlower(flowerData);
  engine.animateWordsIn();
}

function returnToInput() {
  if (currentScreen !== 'canvas') return;
  hud.classList.add('hidden');
  engine.animateWordsOut(() => {
    currentScreen = 'input';
    bloomCanvas.classList.remove('active');
    bgCanvas.style.opacity = '1';
    screenInput.classList.remove('fade-out');
    wordInput.focus();
  });
}

btnCreate.addEventListener('click', launchFlower);
btnAnother.addEventListener('click', returnToInput);
btnReplay.addEventListener('click', () => engine.animateWordsIn());

btnSway.addEventListener('click', () => {
  const next = btnSway.getAttribute('aria-pressed') !== 'true';
  btnSway.setAttribute('aria-pressed', String(next));
  engine.setSway(next);
});

btnAudio.addEventListener('click', () => {
  const on = engine.toggleAudio();
  btnAudio.setAttribute('aria-pressed', String(on));
  btnAudio.textContent = on ? '♪ Sound: On' : '♪ Sound: Off';
});

btnExport.addEventListener('click', () => {
  if (!selectedFlower) return;
  btnExport.textContent = 'Exporting 4K…';
  requestAnimationFrame(() => {
    engine.exportImage(selectedFlower.name);
    setTimeout(() => {
      btnExport.textContent = '↓ Download PNG';
    }, 900);
  });
});

btnZoomIn.addEventListener('click', () => engine.zoomBy(1.45));
btnZoomOut.addEventListener('click', () => engine.zoomBy(1 / 1.45));
btnZoomReset.addEventListener('click', () => engine.resetView(false));

// Keyboard accessibility: Enter to create, Esc to go back
window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && currentScreen === 'input') {
    e.preventDefault();
    launchFlower();
  } else if (e.key === 'Escape' && currentScreen === 'canvas') {
    e.preventDefault();
    returnToInput();
  }
});

// Boot
initAmbientParticles();
buildFlowerCards();
wordInput.focus();
