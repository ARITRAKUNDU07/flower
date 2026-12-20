# WordBloom (Revision 2)

Photorealistic living flowers (**Rose**, **Sunflower**, and **Lily**) woven entirely from thousands of copies of your own text, built with React Three Fiber, Three.js `InstancedBufferGeometry`, GLSL shaders, GSAP, and hand-tuned photo-guided + procedural botanical modules.

## Run & Build

```bash
npm run dev          # Start Vite dev server (http://localhost:5173)
npm run build        # Production build -> wordbloom/dist/
npm run build:single # Single-file HTML build -> wordbloom/dist-single/
```

## Flower Modules
- `src/utils/flowers/rose.js` — Photo-guided Rose (CLAHE 8×8 clip 2.0 + S-curve + split-tone + 6 crimson tonal bands, dark petal-edge & fold contour chains, procedural stem with 7 thorns & 3 compound 5-leaflet leaves)
- `src/utils/flowers/sunflower.js` — Fibonacci 34/55 interlocking spiral centre disc (4 colour zones + shadow ring), 2-row golden ray petals with groove & veins, procedural hairy-streaked stem & 4 heart-shaped serrated leaves
- `src/utils/flowers/lily.js` — Magenta-rose Pink Lily (exact 340–346° petal ramp, dark midrib/veins, throat star, 6 filaments with burnt-orange anthers, green style & stigma, procedural slender stem & 7 alternate lanceolate leaves)

## Preparing Cut-Out Photos
Place high-resolution (≥ 2000 px) photos in `wordbloom/raw/{rose,sunflower,lily}.(jpg|png)` and run:
```bash
pip install "rembg[cpu,cli]" pillow numpy
python tools/prepare_photos.py
```
