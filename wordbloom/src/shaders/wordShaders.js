// WordBloom GLSL Shaders (Performance-Tuned for Silky 60 FPS on Laptops & Phones):
// - Early-out for unborn words (raw <= 0.001) so zero rasterization is wasted before spawn.
// - Skips flying Bezier / swirl / spin trig math once a word has landed (local >= 0.999),
//   making zoom in/out and 360° orbit dramatically faster.
// - Preserves mip-thickened glyph alpha across 2..8 px and electric-charge arrival glow.

const vertex = /* glsl */ `
  attribute vec3 iPos0, iPos1, iTan0, iTan1, iNrm0, iNrm1, iHinge;
  attribute vec4 iUV, iShape, iFrom, iColor, iColorB, iMeta;

  uniform float uTime, uGrow, uAssemble, uBudScale, uBloom, uLeaf, uLeafOpen, uSway;
  uniform float uTanHalfFov, uAspect, uViewportH;
  uniform vec3 uB0, uB1, uB2, uB3, uHeadBase;
  uniform vec3 uPointer;
  uniform float uPointerAmt, uPointerRad;
  uniform vec4 uRipple;

  varying vec2 vUv;
  varying vec4 vRect;
  varying vec3 vColor;
  varying vec3 vNeon;
  varying float vVis, vFly, vElec, vProjPx;

  vec3 bez(float t) {
    float s = 1.0 - t;
    return s*s*s*uB0 + 3.0*s*s*t*uB1 + 3.0*s*t*t*uB2 + t*t*t*uB3;
  }

  mat3 rotZX(float az, float ax) {
    float cz = cos(az), sz = sin(az), cx = cos(ax), sx = sin(ax);
    return mat3(cz, sz, 0., -sz, cz, 0., 0., 0., 1.) * mat3(1., 0., 0., 0., cx, sx, 0., -sx, cx);
  }

  void main() {
    float comp = iMeta.x;
    float seed = iColor.w;

    // ---- lifecycle progress (unclamped raw for PDF electric-charge cooling)
    float raw, uo, elecRate;
    if (comp < 0.5) {                    // STEM
      raw = (uGrow * 1.18 - iFrom.w) / 0.18;
      uo = 1.0;
      elecRate = 1.5;
    } else if (comp < 1.5) {             // LEAF
      raw = (uLeaf - iFrom.w * 0.72) / 0.28;
      uo = smoothstep(0.0, 1.0, clamp((uLeafOpen - iMeta.y * 0.6) / 0.4, 0.0, 1.0));
      elecRate = 3.5;
    } else {                             // CENTRE, PETAL, SEPAL
      raw = (uAssemble - iFrom.w * 0.78) / 0.22;
      uo = comp < 2.5 ? 1.0 : smoothstep(0.0, 1.0, clamp((uBloom - iMeta.y * 0.72) / 0.28, 0.0, 1.0));
      elecRate = 1.8;
    }

    // Early clip unborn words so they cost zero fragment/overdraw work
    if (raw <= 0.002) {
      vVis = 0.0;
      vFly = 0.0;
      vElec = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vUv = uv;
    vRect = iUV;
    vec2 p = position.xy;
    float len = iShape.x, h = iShape.y;
    float local = min(raw, 1.0);
    vElec = raw < 1.0 ? 1.0 : exp(-(raw - 1.0) * elecRate);

    // ---- unfold about hinge preserving radial distance
    vec3 target, T, N;
    if (uo >= 0.999) {
      target = iPos1;
      T = iTan1;
      N = iNrm1;
    } else {
      vec3 d0 = iPos0 - iHinge, d1 = iPos1 - iHinge;
      target = iHinge + normalize(mix(d0, d1, uo) + 1e-6) * mix(length(d0), length(d1), uo);
      T = normalize(mix(iTan0, iTan1, uo));
      N = normalize(mix(iNrm0, iNrm1, uo));
      N = normalize(N - dot(N, T) * T);
    }

    // ---- head rides the growing procedural stem tip
    float scale = 1.0;
    if (comp > 1.5 && (uGrow < 0.999 || uBudScale < 0.999)) {
      target = bez(uGrow) + uBudScale * (target - uHeadBase);
      scale = uBudScale;
    }

    // ---- gentle breathing sway about stem base (skip trig when sway == 0)
    float sw = iMeta.z * uSway;
    if (sw > 0.001) {
      mat3 R = rotZX(sw * 0.024 * sin(uTime * 0.55), sw * 0.016 * sin(uTime * 0.41 + 1.3));
      target = R * target;
      T = R * T;
      N = R * N;
    }

    // ---- stateless interactive force-field
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 camFwd   = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);

    if (uPointerAmt > 0.01 && uPointerRad > 0.001) {
      vec3 diffP = target - uPointer;
      float distP = length(diffP);
      if (distP < uPointerRad) {
        float kP = (1.0 - distP / uPointerRad);
        kP = kP * kP * uPointerAmt;
        vec3 outDir = distP > 1e-4 ? diffP / distP : camUp;
        target += outDir * (kP * uPointerRad * 0.42) - camFwd * (kP * uPointerRad * 0.24);
        N = normalize(N + outDir * (kP * 0.55));
        T = normalize(T - dot(T, N) * N);
      }
    }

    // ---- stateless click/tap ripple wave along word normal
    if (uRipple.w >= 0.0) {
      float age = uTime - uRipple.w;
      if (age >= 0.0 && age < 2.2) {
        float distR = length(target - uRipple.xyz);
        float waveR = age * 2.8;
        float band = exp(-pow((distR - waveR) / 0.28, 2.0));
        float damp = exp(-age * 1.45);
        target += N * (sin((distR - waveR) * 14.0) * band * damp * 0.15);
      }
    }

    vec3 B = cross(N, T);
    len *= scale;
    h *= scale;
    vec3 surf = T * (p.x * len) + B * (p.y * h)
              + N * (iShape.z * scale * 4.0 * p.x * p.x + iShape.w * scale * 4.0 * p.y * p.y);

    // ---- skip flying Bezier / swirl / spin math completely once word has landed (huge zoom FPS boost!)
    vec3 wp;
    float flyScale = 1.0;
    if (local >= 0.999) {
      wp = target + surf;
      vVis = 1.0;
      vFly = 0.0;
    } else {
      float inv = 1.0 - local;
      float e = 1.0 - inv * inv * inv;
      float camDist = max(0.5, length(target - cameraPosition));
      float d = camDist * iFrom.z;
      vec3 O = cameraPosition
             + camFwd * d
             + camRight * (iFrom.x * d * uTanHalfFov * uAspect * 1.15)
             + camUp    * (iFrom.y * d * uTanHalfFov * 1.15);

      vec3 swirl = (camRight * sin(seed * 73.0) + camUp * cos(seed * 41.0)) * (camDist * 0.14);
      vec3 C = mix(O, target, 0.46) + swirl + cross(normalize(target - O + 1e-5), camUp) * (camDist * 0.12);
      float em = 1.0 - e;
      vec3 pos = em * em * O + 2.0 * em * e * C + e * e * target;

      float settle = smoothstep(0.52, 1.0, local);
      float spinAng = (seed * 2.0 - 1.0) * 6.28318 * (1.0 - settle);
      float cs = cos(spinAng), sn = sin(spinAng);
      vec2 pr = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
      flyScale = mix(0.6, 1.0, e);
      vec3 bill = (camRight * (pr.x * len) + camUp * (pr.y * h)) * flyScale;

      wp = pos + mix(bill, surf, settle);
      vVis = smoothstep(0.01, 0.35, local);
      vFly = 1.0 - settle;
    }

    // ---- dual-endpoint colour with <= 12% dynamic lighting
    vec3 base = mix(iColor.rgb, iColorB.rgb, uv.x);
    vec3 V = normalize(cameraPosition - wp);
    vec3 L = vec3(-0.362, 0.705, 0.588);
    float diff = abs(dot(N, L));
    float rim = 1.0 - abs(dot(N, V));
    rim = rim * rim * rim;

    vColor = base * (0.90 + 0.10 * diff) + base * rim * 0.04;
    if (comp > 2.5 && comp < 3.5) {
      float back = max(dot(-V, L), 0.0);
      vColor += base * (back * back * back) * 0.06;
    }

    vNeon = min(base * 2.2 + 0.15, vec3(1.0));

    vec4 mv = viewMatrix * vec4(wp, 1.0);
    vProjPx = (h * flyScale * uViewportH) / max(0.05, 2.0 * max(0.05, -mv.z) * uTanHalfFov);

    gl_Position = projectionMatrix * mv;
  }
`

const fragHead = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uAtlasSize;
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec3 vColor;
  varying vec3 vNeon;
  varying float vVis, vFly, vElec, vProjPx;

  vec2 atlasUv() {
    float x = gl_FrontFacing ? vUv.x : 1.0 - vUv.x;
    return vec2(mix(vRect.x, vRect.z, x), mix(vRect.y, vRect.w, vUv.y));
  }
`

export const solidVertex = vertex
export const solidFragment = fragHead + /* glsl */ `
  void main() {
    if (vVis < 0.002) discard;
    vec2 uv = atlasUv();
    float a = texture2D(uMap, uv).a;

    // Fast mip-thickening across 2..8 px
    vec2 dx = dFdx(uv * uAtlasSize), dy = dFdy(uv * uAtlasSize);
    float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
    a *= 1.0 + lod * 0.34;

    float th = mix(1.0, 0.40, vVis);
    float cov = smoothstep(th - 0.14, th + 0.14, a) * smoothstep(0.6, 2.0, vProjPx);
    if (cov < 0.02) discard;

    vec3 col = vElec > 0.004 ? mix(vColor, vNeon * 1.45, vElec * 0.92) : vColor;
    gl_FragColor = vec4(col, cov);
  }
`

export const glowVertex = vertex
export const glowFragment = fragHead + /* glsl */ `
  void main() {
    float g = max(vFly * 0.35, vElec * 0.5);
    if (g < 0.015 || vVis < 0.015) discard;
    float halo = texture2D(uMap, atlasUv(), 2.5).a;
    gl_FragColor = vec4(mix(vColor, vNeon, vElec) * halo * g * vVis, 1.0);
  }
`
