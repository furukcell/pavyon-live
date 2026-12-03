import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SKIN_TONES } from './characterCatalog.js';

// ---------------------------------------------------------------------------
// Renderer look
// ---------------------------------------------------------------------------
const TONE_MAPPING = {
  neutral: THREE.NeutralToneMapping, // keeps the crimson/gold palette's hue and saturation
  aces: THREE.ACESFilmicToneMapping, // more "filmic", shifts saturated reds
  agx: THREE.AgXToneMapping,
  none: THREE.NoToneMapping
};

export function applyRendererLook(renderer, tone = 'neutral') {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = TONE_MAPPING[tone] ?? THREE.NeutralToneMapping;
  renderer.toneMappingExposure = tone === 'aces' ? 1.15 : 1.05;
}

// ---------------------------------------------------------------------------
// Procedural image-based lighting: a tiny "room" of warm strips and rose panels.
// Gives metals, lacquer, satin and skin something real to reflect.
// ---------------------------------------------------------------------------
export function createEnvironment(renderer, scene, intensity = 0.5) {
  const envScene = new THREE.Scene();
  const hdr = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace), side: THREE.DoubleSide });
  envScene.add(new THREE.Mesh(new THREE.BoxGeometry(40, 16, 40), new THREE.MeshBasicMaterial({ color: '#1b0f1d', side: THREE.BackSide })));
  const panels = [
    // [w, h, d, x, y, z, material]
    [14, 0.4, 1.2, 0, 7.6, -4, hdr(7, 4.6, 2.4)],   // warm overhead strips
    [14, 0.4, 1.2, 0, 7.6, 6, hdr(6, 4, 2.2)],
    [1, 6, 10, -19.5, 4.5, 0, hdr(5.5, 1.1, 2.4)],  // rose wall wash (left)
    [1, 5, 8, 19.5, 4, -2, hdr(6, 3.8, 1.5)],        // gold wall wash (right)
    [10, 5, 0.5, 0, 5, -19.5, hdr(2.2, 1.7, 2.6)],  // soft back panel for rim reflections
    [8, 0.3, 8, 0, -7.7, 0, hdr(0.9, 0.35, 0.6)]     // plum floor bounce
  ];
  for (const [w, h, d, x, y, z, mat] of panels) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    envScene.add(mesh);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(envScene, 0.035);
  scene.environment = target.texture;
  scene.environmentIntensity = intensity;
  envScene.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
  pmrem.dispose();
  return target;
}

// ---------------------------------------------------------------------------
// Procedural textures (canvas). Grayscale patterns modulate a material's own colour,
// so the existing palette is preserved while surfaces get real micro-detail.
// ---------------------------------------------------------------------------
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function finish(canvas, { repeat, srgb = true, wrap = true, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (wrap) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; }
  if (repeat) tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = anisotropy;
  return tex;
}
function grain(ctx, w, h, amount, seed, streak = 0) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data, r = rng(seed);
  for (let y = 0; y < h; y++) {
    const rowBias = streak ? (r() - 0.5) * streak : 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, n = (r() - 0.5) * amount + rowBias;
      d[i] = Math.max(0, Math.min(255, d[i] + n)); d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n)); d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    }
  }
  ctx.putImageData(img, 0, 0);
}

function velvetTextures(kind) {
  const s = 256, c = makeCanvas(s, s), ctx = c.getContext('2d');
  ctx.fillStyle = '#e6e6e6'; ctx.fillRect(0, 0, s, s);
  if (kind === 'drape') {
    // Vertical folds: smooth light/dark bands like heavy stage curtain.
    for (let x = 0; x < s; x++) {
      const v = 0.78 + 0.22 * Math.sin((x / s) * Math.PI * 2 * 4) * Math.sin((x / s) * Math.PI * 2 * 1.3 + 1);
      const g = Math.round(255 * v); ctx.fillStyle = `rgb(${g},${g},${g})`; ctx.fillRect(x, 0, 1, s);
    }
  }
  if (kind === 'tufted') {
    // Chesterfield quilting: diamond seams with a dark button at each crossing.
    const step = s / 4;
    ctx.strokeStyle = 'rgba(40,40,40,0.55)'; ctx.lineWidth = 2.2;
    for (let i = -4; i <= 8; i++) {
      ctx.beginPath(); ctx.moveTo(i * step, 0); ctx.lineTo(i * step + s, s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(i * step, 0); ctx.lineTo(i * step - s, s); ctx.stroke();
    }
    for (let ix = 0; ix <= 4; ix++) for (let iy = 0; iy <= 4; iy++) {
      const x = ix * step + (iy % 2 ? step / 2 : 0), y = iy * step;
      const g = ctx.createRadialGradient(x, y, 0, x, y, 9); g.addColorStop(0, 'rgba(20,20,20,0.95)'); g.addColorStop(1, 'rgba(20,20,20,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
    }
  }
  grain(ctx, s, s, 34, kind === 'tufted' ? 11 : kind === 'drape' ? 12 : 13, 10);
  const bump = makeCanvas(s, s); const bctx = bump.getContext('2d'); bctx.drawImage(c, 0, 0);
  return { map: finish(c), bumpMap: finish(bump, { srgb: false }) };
}

function woodTexture(light = false) {
  const w = 512, h = 512, c = makeCanvas(w, h), ctx = c.getContext('2d'), r = rng(light ? 31 : 21);
  ctx.fillStyle = light ? '#d8d8d8' : '#c9c9c9'; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i++) {
    const y0 = r() * h, amp = 2 + r() * 6, freq = 0.004 + r() * 0.01, ph = r() * 6.28, g = Math.round(150 + r() * 90);
    ctx.strokeStyle = `rgba(${g},${g},${g},${0.2 + r() * 0.35})`; ctx.lineWidth = 0.6 + r() * 2.2;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 6) { const y = y0 + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 3.1 + ph) * amp * 0.25; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke();
  }
  grain(ctx, w, h, 16, 33, 14);
  return { map: finish(c) };
}

function marbleFloorTexture() {
  // 2x2 polished tiles (1 world unit each once repeated) with veining and thin grout lines.
  const s = 1024, c = makeCanvas(s, s), ctx = c.getContext('2d'), r = rng(77), half = s / 2;
  for (let ty = 0; ty < 2; ty++) for (let tx = 0; tx < 2; tx++) {
    const base = 150 + ((tx + ty) % 2) * 34 + r() * 14;
    ctx.fillStyle = `rgb(${base},${base},${base})`; ctx.fillRect(tx * half, ty * half, half, half);
    ctx.save(); ctx.beginPath(); ctx.rect(tx * half, ty * half, half, half); ctx.clip();
    for (let v = 0; v < 7; v++) {
      let x = tx * half + r() * half, y = ty * half + r() * half, a = r() * Math.PI * 2;
      ctx.strokeStyle = `rgba(${r() > 0.5 ? 235 : 70},${r() > 0.5 ? 225 : 60},${r() > 0.5 ? 230 : 70},${0.12 + r() * 0.22})`; ctx.lineWidth = 0.8 + r() * 2.4;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let k = 0; k < 28; k++) { a += (r() - 0.5) * 0.9; x += Math.cos(a) * 22; y += Math.sin(a) * 22; ctx.lineTo(x, y); }
      ctx.stroke();
    }
    ctx.restore();
  }
  grain(ctx, s, s, 14, 78);
  ctx.fillStyle = 'rgba(18,10,16,0.9)';
  ctx.fillRect(half - 2, 0, 4, s); ctx.fillRect(0, half - 2, s, 4); ctx.fillRect(0, 0, 3, s); ctx.fillRect(0, 0, s, 3);
  return { map: finish(c, { repeat: [13, 11] }) };
}

function damaskTexture() {
  const s = 256, c = makeCanvas(s, s), ctx = c.getContext('2d');
  ctx.fillStyle = '#c8c8c8'; ctx.fillRect(0, 0, s, s);
  const motif = (cx, cy) => {
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath(); ctx.moveTo(cx, cy - 56); ctx.bezierCurveTo(cx + 34, cy - 26, cx + 34, cy + 26, cx, cy + 56); ctx.bezierCurveTo(cx - 34, cy + 26, cx - 34, cy - 26, cx, cy - 56); ctx.fill();
    ctx.fillStyle = 'rgba(70,70,70,0.45)'; ctx.beginPath(); ctx.ellipse(cx, cy, 9, 18, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx - 36, cy + 2, 18, -1.2, 1.2); ctx.stroke(); ctx.beginPath(); ctx.arc(cx + 36, cy + 2, 18, Math.PI - 1.2, Math.PI + 1.2); ctx.stroke();
  };
  motif(s / 2, s / 2); motif(0, 0); motif(s, 0); motif(0, s); motif(s, s);
  grain(ctx, s, s, 12, 91, 6);
  return { map: finish(c, { repeat: [10, 1.6] }) };
}

function carpetTexture() {
  // Colour is painted directly (crimson field, gold border, central medallion).
  const w = 1024, h = 716, c = makeCanvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = '#7a1f40'; ctx.fillRect(0, 0, w, h);
  // field lattice
  ctx.strokeStyle = 'rgba(196,154,93,0.20)'; ctx.lineWidth = 2;
  for (let i = -h; i < w + h; i += 64) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + h, h); ctx.stroke(); ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i - h, h); ctx.stroke(); }
  ctx.fillStyle = 'rgba(214,166,93,0.28)';
  for (let x = 32; x < w; x += 64) for (let y = 32; y < h; y += 64) { ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill(); }
  // central medallion
  const cx = w / 2, cy = h / 2;
  for (const [rx, ry, col, lw] of [[250, 170, '#5c1431', 0], [232, 154, '#d6a65d', 5], [210, 134, '#8a2447', 0], [190, 118, '#c49a5d', 3]]) {
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    if (lw) { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke(); } else { ctx.fillStyle = col; ctx.fill(); }
  }
  ctx.fillStyle = '#d6a65d';
  for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; ctx.beginPath(); ctx.ellipse(cx + Math.cos(a) * 92, cy + Math.sin(a) * 62, 26, 9, a, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#5c1431'; ctx.beginPath(); ctx.arc(cx, cy, 34, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e4bd78'; ctx.beginPath(); ctx.arc(cx, cy, 16, 0, Math.PI * 2); ctx.fill();
  // corner spandrels
  for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) { ctx.fillStyle = 'rgba(92,20,49,0.8)'; ctx.beginPath(); ctx.arc(x, y, 170, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = 'rgba(214,166,93,0.7)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x, y, 150, 0, Math.PI * 2); ctx.stroke(); }
  // borders
  ctx.strokeStyle = '#d6a65d'; ctx.lineWidth = 8; ctx.strokeRect(22, 22, w - 44, h - 44);
  ctx.strokeStyle = '#9b7049'; ctx.lineWidth = 3; ctx.strokeRect(40, 40, w - 80, h - 80);
  grain(ctx, w, h, 30, 55, 8);
  const bump = makeCanvas(w, h); bump.getContext('2d').drawImage(c, 0, 0);
  return { map: finish(c, { wrap: false }), bumpMap: finish(bump, { srgb: false, wrap: false }) };
}

export function createTextureSet() {
  return {
    velvet: velvetTextures('plain'),
    tufted: velvetTextures('tufted'),
    drape: velvetTextures('drape'),
    wood: woodTexture(false),
    stage: woodTexture(true),
    marble: marbleFloorTexture(),
    damask: damaskTexture(),
    carpet: carpetTexture()
  };
}

// ---------------------------------------------------------------------------
// Material upgrades
// ---------------------------------------------------------------------------
function toPhysical(old, extra = {}) {
  const m = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(m, old);
  m.defines = { STANDARD: '', PHYSICAL: '' }; // Standard.copy resets these; physical shading needs both
  Object.assign(m, extra);
  m.needsUpdate = true;
  return m;
}
function setMaterial(mesh, index, next) {
  if (Array.isArray(mesh.material)) { const old = mesh.material[index]; mesh.material[index] = next; old.dispose?.(); }
  else { const old = mesh.material; mesh.material = next; old.dispose?.(); }
}
function meshMaterials(mesh) { return Array.isArray(mesh.material) ? mesh.material : [mesh.material]; }

// Static room: swap flat colours for textured / physically based surfaces.
export function upgradeStaticScene(scene, textures) {
  const swaps = new Map(); // keep shared materials shared
  const upgrade = (old, mesh) => {
    if (swaps.has(old)) return swaps.get(old);
    let next = old;
    if (old.isMeshBasicMaterial) {
      // Lamps, bulbs and LEDs: push past 1.0 so bloom picks them up (only affects non-transparent emitters).
      if (!old.transparent) old.color.multiplyScalar(2.6);
    } else if (old.isMeshStandardMaterial) {
      const hex = old.color.getHexString();
      const geo = mesh.geometry?.parameters || {};
      const name = mesh.name || '';
      if (mesh.geometry?.type === 'PlaneGeometry' && hex === '301c2c') {
        next = toPhysical(old, { map: textures.marble.map, color: new THREE.Color('#5a3350'), roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.18, envMapIntensity: 1.1 });
      } else if (mesh.geometry?.type === 'PlaneGeometry' && hex === '751d3d' && geo.width === 9.95) {
        next = toPhysical(old, { map: textures.carpet.map, bumpMap: textures.carpet.bumpMap, bumpScale: 0.6, color: new THREE.Color('#ffffff'), roughness: 1, sheen: 0.5, sheenRoughness: 0.9, sheenColor: new THREE.Color('#d98aa6'), envMapIntensity: 0.4 });
      } else if (['8c2545', '6b2945', '63243f'].includes(hex)) {
        const tufted = hex === '63243f';
        const set = tufted ? textures.tufted : textures.velvet;
        next = toPhysical(old, { map: set.map, bumpMap: set.bumpMap, bumpScale: tufted ? 1.6 : 0.8, roughness: 0.82, sheen: 1, sheenRoughness: 0.45, sheenColor: new THREE.Color('#ff8fb0'), envMapIntensity: 0.7 });
      } else if (hex === '7b1e40') {
        next = toPhysical(old, { map: textures.drape.map, bumpMap: textures.drape.bumpMap, bumpScale: 1.2, roughness: 0.85, sheen: 1, sheenRoughness: 0.4, sheenColor: new THREE.Color('#ff7aa5'), envMapIntensity: 0.6 });
      } else if (name === 'stage') {
        next = toPhysical(old, { map: textures.stage.map, color: new THREE.Color('#8a3550'), roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.25, metalness: 0.05 });
      } else if (hex === '6e3d36' || hex === '5a2b3c') {
        next = toPhysical(old, { map: textures.wood.map, color: new THREE.Color(hex === '6e3d36' ? '#a1564b' : '#7e3d55'), roughness: 0.38, clearcoat: 0.55, clearcoatRoughness: 0.22, envMapIntensity: 1 });
      } else if (name === 'rear-wall') {
        next = toPhysical(old, { map: textures.damask.map, color: new THREE.Color('#3b2038'), roughness: 0.7, sheen: 0.3, sheenColor: new THREE.Color('#d6a65d') });
      } else if (hex === '3a2430' || hex === '3a2630') {
        next = toPhysical(old, { clearcoat: 0.9, clearcoatRoughness: 0.12, roughness: 0.25, envMapIntensity: 1.2 });
      } else if (old.metalness >= 0.55) {
        // Gold trim, brass, stems: let the environment do the work.
        old.envMapIntensity = 1.6; old.roughness = Math.max(0.16, old.roughness * 0.85);
      } else {
        old.envMapIntensity = 0.6;
      }
    }
    swaps.set(old, next);
    return next;
  };
  scene.traverse(obj => {
    if (!obj.isMesh || !obj.material) return;
    meshMaterials(obj).forEach((mat, i) => { const next = upgrade(mat, obj); if (next !== mat) setMaterial(obj, i, next); });
  });
}

// Characters ---------------------------------------------------------------
const SKIN_SET = new Set([...SKIN_TONES, '#d6ad8c', '#e8bd9b', '#d6a17e', '#b97855', '#f0c9a8', '#986447', '#c88d6d'].map(h => h.replace('#', '').toLowerCase()));

// Procedural fallback people: soft sheen on cloth, waxy skin with a warm "subsurface" lift, glossy hair.
export function enhanceCharacter(group, { lite = false } = {}) {
  group.traverse(obj => {
    if (!obj.isMesh || !obj.material) return;
    meshMaterials(obj).forEach((mat, i) => {
      if (!mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial || mat.userData.enhanced) return;
      if (lite) { mat.envMapIntensity = 0.5; mat.userData.enhanced = true; return; }
      const hex = mat.color.getHexString();
      let next = null;
      if (SKIN_SET.has(hex) && mat.roughness >= 0.7) {
        next = toPhysical(mat, {
          roughness: 0.55, sheen: 0.6, sheenRoughness: 0.4, sheenColor: new THREE.Color('#ffb9a3'),
          clearcoat: 0.08, clearcoatRoughness: 0.45,
          emissive: new THREE.Color(mat.color).multiplyScalar(0.18).lerp(new THREE.Color('#5a1608'), 0.5), emissiveIntensity: 0.45,
          envMapIntensity: 0.7
        });
      } else if (mat.roughness <= 0.4 && mat.metalness <= 0.1) {
        next = toPhysical(mat, { clearcoat: 0.5, clearcoatRoughness: 0.28, roughness: Math.max(0.3, mat.roughness), envMapIntensity: 0.9 });
      } else if (mat.metalness < 0.12 && mat.roughness >= 0.62) {
        next = toPhysical(mat, { sheen: 0.7, sheenRoughness: 0.55, sheenColor: new THREE.Color(mat.color).lerp(new THREE.Color('#ffffff'), 0.45), envMapIntensity: 0.6 });
      } else {
        mat.envMapIntensity = 0.9;
      }
      if (next) { next.userData.enhanced = true; setMaterial(obj, i, next); } else mat.userData.enhanced = true;
    });
  });
}

// External rigged GLB models: make sure PBR materials actually receive environment light and keep textures crisp.
export function enhanceGltfModel(model, maxAnisotropy = 8) {
  model.traverse(node => {
    if (!node.isMesh) return;
    meshMaterials(node).forEach(mat => {
      if (!mat) return;
      if (mat.isMeshStandardMaterial) {
        mat.envMapIntensity = 1;
        // A metalness of 1 with no metalness map renders near-black without reflections; keep it believable.
        if (mat.metalness > 0.9 && !mat.metalnessMap) mat.metalness = 0.15;
        if (!mat.metalnessMap && !mat.roughnessMap) mat.roughness = Math.min(1, Math.max(mat.roughness, 0.35));
      }
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
        if (mat[key]) mat[key].anisotropy = maxAnisotropy;
      }
      mat.needsUpdate = true;
    });
  });
}

// ---------------------------------------------------------------------------
// Post-processing: bloom for lamps/neon/specular highlights, vignette, warm grade and light film grain.
// ---------------------------------------------------------------------------
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, vignette: { value: 0.42 }, grain: { value: 0.018 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    varying vec2 vUv; uniform sampler2D tDiffuse; uniform float time; uniform float vignette; uniform float grain;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5;
      float v = smoothstep(0.9, 0.25, length(d * vec2(1.0, 1.1)));
      c.rgb *= mix(1.0 - vignette, 1.0, v);
      c.rgb *= vec3(1.035, 0.985, 0.95);                      // warm club tint
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.08);                      // slight saturation lift
      float n = fract(sin(dot(vUv * vec2(1731.0, 911.0) + time, vec2(12.9898, 78.233))) * 43758.5453);
      c.rgb += (n - 0.5) * grain;
      gl_FragColor = c;
    }`
};

export function createPostFX(renderer, scene, camera, { width, height, pixelRatio, bloomStrength = 0.5, samples = 4 }) {
  const target = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(width * pixelRatio)), Math.max(1, Math.floor(height * pixelRatio)), { type: THREE.HalfFloatType, samples });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), bloomStrength, 0.65, 0.92);
  composer.addPass(bloom);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  composer.addPass(new OutputPass());
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);
  return {
    composer, bloom, grade,
    setSize(w, h, pr) { composer.setPixelRatio(pr); composer.setSize(w, h); },
    setBloom(strength) { bloom.strength = strength; },
    render(dt, time) { grade.uniforms.time.value = time % 100; composer.render(dt); },
    dispose() { composer.dispose(); target.dispose(); }
  };
}
