import * as THREE from 'three';
import {
  BONE_TREE, BI, Part, wb, torsoWeights, bodySpec, profile,
  addTorso, addLeg, addArm, addHand, addNeck, addFoot, addHead, buildSkeleton, createFaceTexture, HEAD
} from './proceduralHuman.js';

const { clamp, lerp } = THREE.MathUtils;
const sstep = (x, a, b) => THREE.MathUtils.smoothstep(x, a, b);
const TAU = Math.PI * 2;
const X = [1, 0, 0], Z = [0, 0, 1];

// ---------------------------------------------------------------------------
// Textures shared by all characters
// ---------------------------------------------------------------------------
let sharedTextures = null;
function getSharedTextures() {
  if (sharedTextures) return sharedTextures;
  const mk = (w, h, draw, repeat = [1, 1], srgb = false) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); t.anisotropy = 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hairBump = mk(128, 256, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 520; i++) { const x = rnd() * w; g.strokeStyle = `rgba(${rnd() > .5 ? 255 : 20},${rnd() > .5 ? 255 : 20},${rnd() > .5 ? 255 : 20},.22)`; g.lineWidth = .5 + rnd() * 1.6; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + (rnd() - .5) * 14, h * .33, x + (rnd() - .5) * 14, h * .66, x + (rnd() - .5) * 8, h); g.stroke(); }
  }, [2, 1]);
  const sequin = mk(128, 128, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) { const v = 90 + rnd() * 165; g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.arc(x + (y % 8 ? 2 : 0), y, 1.7, 0, TAU); g.fill(); }
  }, [5, 5]);
  const weave = mk(64, 64, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 2) { g.fillStyle = i % 4 ? '#9a9a9a' : '#6a6a6a'; g.fillRect(i, 0, 1, h); }
  }, [14, 14]);
  sharedTextures = { hairBump, sequin, weave };
  return sharedTextures;
}

// ---------------------------------------------------------------------------
// Hair
// ---------------------------------------------------------------------------
function hairUV(S) { return (x, y, z) => [Math.atan2(x, z) / TAU + 0.5, (y - S.headY) * 4]; }

function addHair(part, S, style, { thick = 1 } = {}) {
  const hy = S.headY, uv = hairUV(S);
  const headW = () => [wb('Head')];
  const cap = (rx, ry, rz, t0, t1, p0, p1, offs = [0, 0, 0]) => {
    const g = new THREE.SphereGeometry(1, 36, 22, p0, p1, t0, t1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * rx, p.getY(i) * ry, p.getZ(i) * rz);
    part.addGeometry(g, headW, (x, y, z) => [Math.atan2(x, z) / TAU + 0.5, y * 5 + 0.5], [offs[0], hy + offs[1], offs[2]]);
  };
  // One-piece scalp cap whose lower edge is high at the forehead and drops low at temples, ears and nape.
  const scalp = (rx, ry, rz, front, back, offs = [0, 0, 0], sideDrop = 0) => {
    const N = 44, M = 16, pos = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const phi = (i / N) * TAU, fr = Math.pow(Math.max(0, Math.sin(phi)), 1.3);
      const side = Math.pow(Math.abs(Math.cos(phi)), 2) * sideDrop;
      const tMax = lerp(back, front, fr) + side;
      for (let j = 0; j <= M; j++) {
        const th = (j / M) * tMax;
        pos.push(-Math.cos(phi) * Math.sin(th) * rx, Math.cos(th) * ry, Math.sin(phi) * Math.sin(th) * rz);
      }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const a = i * (M + 1) + j, b = a + 1, c = (i + 1) * (M + 1) + j, d = c + 1; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    part.addGeometry(g, headW, (x, y, z) => [Math.atan2(x, z) / TAU + 0.5, y * 5 + 0.5], [offs[0], hy + offs[1], offs[2]]);
  };
  const strand = (pts, r0, r1, wFn, seg = 10) => {
    const rings = pts.map((p, i) => {
      const t = i / (pts.length - 1), r = lerp(r0, r1, t);
      return { c: p, a: X, b: Z, ra: r, rb: r * 0.8, w: () => wFn(t, p), uv: (a, pt) => [a / TAU, pt[1] * 5] };
    });
    part.loft(rings, seg, { capEnd: true, flip: true });
  };
  const fall = (t, p) => { const k = sstep(t, 0.35, 1) * 0.65; return [wb('Head', 1 - k), wb('Chest', k)]; };
  const tHead = Math.PI;
  const rx = HEAD.rx + 0.009 * thick, ry = HEAD.ry + 0.008 * thick, rz = HEAD.rz + 0.010 * thick;
  switch (style) {
    case 'long': case 'wavy': case 'curly': {
      scalp(rx, ry, rz, tHead * 0.29, tHead * 0.60, [0, 0.008, -0.004], tHead * 0.08);
      const long = style !== 'curly' ? 0.52 : 0.38;
      const rings = [];
      const n = 14;
      for (let i = 0; i <= n; i++) {
        const t = i / n, y = lerp(hy + 0.035, hy - long, t);
        const wave = style === 'wavy' ? Math.sin(t * 9) * 0.008 : 0;
        const spread = style === 'curly' ? 0.05 : 0.016;
        rings.push({ c: [wave, y, -0.052 - Math.sin(t * Math.PI * 0.6) * 0.014], a: X, b: Z, ra: 0.112 + t * spread + Math.sin(t * Math.PI) * 0.02, rb: 0.062 + t * 0.012, w: (a, p) => fall(t, p), uv: (a, pt) => [a / TAU, pt[1] * 5] });
      }
      part.loft(rings, 24, { capEnd: true, flip: true });
      // thick locks that sweep behind the ears and drape over the shoulders
      for (const side of [-1, 1]) strand([[side * 0.074, hy + 0.045, 0.012], [side * 0.09, hy - 0.03, 0.01], [side * 0.104, hy - 0.11, 0.03], [side * 0.128, hy - 0.185, 0.07], [side * 0.142, hy - 0.275, 0.108], [side * 0.136, hy - 0.365, 0.13], [side * 0.12, hy - 0.45, 0.14]], 0.036, 0.008, (t) => { const k = sstep(t, 0.2, 0.65) * 0.9; return [wb('Head', 1 - k), wb('Chest', k)]; }, 10);
      break;
    }
    case 'bob': {
      scalp(rx, ry, rz, tHead * 0.29, tHead * 0.62, [0, 0.008, -0.004], tHead * 0.1);
      const rings = [];
      for (let i = 0; i <= 8; i++) {
        const t = i / 8, y = lerp(hy + 0.03, hy - 0.115, t);
        rings.push({ c: [0, y, -0.015 - t * 0.012], a: X, b: Z, ra: 0.104 + Math.sin(t * Math.PI * 0.8) * 0.018, rb: 0.098 + t * 0.012, w: headW, uv: (a, pt) => [a / TAU, pt[1] * 5] });
      }
      part.loft(rings, 24, { capEnd: true, flip: true, arc: () => [Math.PI * 1.0, Math.PI * 2.0] });
      break;
    }
    case 'ponytail': {
      scalp(rx, ry, rz, tHead * 0.29, tHead * 0.55, [0, 0.006, -0.006], tHead * 0.05);
      strand([[0, hy + 0.055, -0.082], [0, hy + 0.045, -0.13], [0, hy - 0.03, -0.158], [0, hy - 0.15, -0.15], [0, hy - 0.27, -0.125], [0, hy - 0.34, -0.11]], 0.034, 0.012, (t) => { const k = sstep(t, 0.5, 1) * 0.55; return [wb('Head', 1 - k), wb('Chest', k)]; }, 10);
      break;
    }
    case 'fade': case 'buzz': {
      scalp(rx - 0.004, ry - 0.003, rz - 0.003, tHead * 0.27, tHead * 0.46, [0, 0.004, -0.004], 0);
      break;
    }
    case 'curlyShort': case 'afro': {
      scalp(rx + 0.018, ry + 0.02, rz + 0.02, tHead * 0.25, tHead * 0.55, [0, 0.012, -0.006], tHead * 0.05);
      break;
    }
    default: { // 'short', 'sidepart', 'slick'
      scalp(rx, ry, rz, tHead * 0.28, tHead * 0.52, [0, 0.008, -0.004], tHead * 0.04);
      cap(rx * 0.95, ry * 0.5, rz * 0.7, 0, tHead * 0.5, 0.15, Math.PI * 0.7, [0.012, 0.062, 0.03]);
    }
  }
}

// ---------------------------------------------------------------------------
// Clothing
// ---------------------------------------------------------------------------
function skirtRings(S, yTop, yHem, { flare = 0.3, grow = 0.007, power = 1 }) {
  const prof = profile(S.torso), rings = [], n = Math.max(4, Math.round((yTop - yHem) / 0.04));
  for (let i = 0; i <= n; i++) {
    const t = i / n, y = lerp(yTop, yHem, t), p = prof(Math.max(0.9, Math.min(y, 1.06)));
    const sp = Math.pow(t, power);
    const w = (a, pt) => {
      const k = sstep(sp, 0, 1) * 0.7, side = pt[0] >= 0 ? 'L' : 'R';
      return torsoWeights(S, y).map(e => [e[0], e[1] * (1 - k)]).concat([wb(`Thigh${side}`, k * 0.9), wb('Hips', k * 0.1)]);
    };
    rings.push({ c: [0, y, p.zo], a: X, b: Z, ra: (p.rx + grow) * S.build + sp * flare, rb: p.rz + grow + sp * flare * 0.92, w });
  }
  return rings;
}

function bowTie(part, S, color) {
  const g = new THREE.BoxGeometry(0.03, 0.026, 0.012);
  for (const side of [-1, 1]) {
    const gg = g.clone(); const p = gg.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setXYZ(i, x * (1 + 0.4 * Math.sign(x * side) * 0) + side * 0.018, p.getY(i) * (1 + Math.abs(p.getX(i)) * 14), p.getZ(i)); }
    part.addGeometry(gg, () => [wb('Chest')], null, [0, S.neckY - 0.045, 0.062]);
  }
  part.addGeometry(new THREE.BoxGeometry(0.014, 0.016, 0.014), () => [wb('Chest')], null, [0, S.neckY - 0.045, 0.066]);
}

// ---------------------------------------------------------------------------
// Public builder
// ---------------------------------------------------------------------------
const HAIR_STYLE_FOR = { long: 'long', wavy: 'wavy', curly: 'curly', ponytail: 'ponytail', bob: 'bob', short: 'short', fade: 'fade', buzz: 'buzz', afro: 'afro', curlyShort: 'curlyShort', sidepart: 'short', slick: 'short' };

export function createHumanModel(spec = {}) {
  const {
    role = 'customer', gender = role === 'waiter' || role === 'musician' ? 'male' : 'female', variant = 0,
    skin = '#e8bd9b', hairColor = '#2a1b16', hairStyle = gender === 'female' ? 'long' : 'short', eyeColor = '#4a3220',
    outfitColor = '#7a1f40', accent = '#d6a65d', lips = '#b3243f', build = 1, detail = 1, outfit = null
  } = spec;
  const female = gender === 'female';
  const kons = role === 'kons';
  const heels = female && (kons || variant % 2 === 0);
  const S = bodySpec({ gender, build, heels });
  const { bones, rest } = buildSkeleton(S);
  const tex = getSharedTextures();

  const mat = {
    skin: new THREE.MeshPhysicalMaterial({ color: skin, roughness: 0.58, sheen: 0.5, sheenRoughness: 0.4, sheenColor: new THREE.Color('#ffb9a3'), clearcoat: 0.05, clearcoatRoughness: 0.5, emissive: new THREE.Color(skin).multiplyScalar(0.07), envMapIntensity: 0.6 }),
    face: new THREE.MeshPhysicalMaterial({ color: '#ffffff', map: createFaceTexture({ skin, female, eye: eyeColor, lips: kons ? lips : (female ? '#b85a63' : '#a8645f'), brow: new THREE.Color(hairColor).multiplyScalar(0.7).getStyle(), makeup: kons ? 1.4 : 0.7, seed: variant }), roughness: 0.55, sheen: 0.5, sheenRoughness: 0.4, sheenColor: new THREE.Color('#ffb9a3'), clearcoat: 0.05, emissive: new THREE.Color(skin).multiplyScalar(0.07), envMapIntensity: 0.6 }),
    hair: new THREE.MeshPhysicalMaterial({ color: hairColor, roughness: 0.42, bumpMap: tex.hairBump, bumpScale: 1.4, sheen: 0.5, sheenRoughness: 0.4, sheenColor: new THREE.Color(hairColor).lerp(new THREE.Color('#ffffff'), 0.15), clearcoat: 0.2, clearcoatRoughness: 0.35, envMapIntensity: 0.9, side: THREE.DoubleSide })
  };
  const parts = { skin: new Part(), face: new Part({ uv: true }), hair: new Part({ uv: true }) };
  const useMat = (key, create) => { if (!mat[key]) { mat[key] = create(); } if (!parts[key]) parts[key] = new Part(); return parts[key]; };

  // ---- body (skin) -------------------------------------------------------
  const skinP = parts.skin;
  addTorso(skinP, S, 0.84, 1.50, { seg: 28 });
  addNeck(skinP, S);
  for (const side of [-1, 1]) { addLeg(skinP, S, side); addArm(skinP, S, side); addHand(skinP, S, side); }
  addHead(parts.face, S, { detail });
  addHair(parts.hair, S, HAIR_STYLE_FOR[hairStyle] || 'short', { thick: female ? 1 : 1.05 });

  // ---- outfit ------------------------------------------------------------
  const cloth = (key, color, opts = {}) => useMat(key, () => new THREE.MeshPhysicalMaterial({ color, roughness: opts.roughness ?? 0.7, metalness: opts.metalness ?? 0, sheen: opts.sheen ?? 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.4), bumpMap: opts.bump || null, bumpScale: opts.bumpScale ?? 0.5, clearcoat: opts.clearcoat ?? 0, side: opts.double ? THREE.DoubleSide : THREE.FrontSide, envMapIntensity: opts.env ?? 0.6 }));
  const shoeMat = (color, glossy = true) => useMat('shoes', () => new THREE.MeshPhysicalMaterial({ color, roughness: glossy ? 0.28 : 0.6, clearcoat: glossy ? 0.7 : 0, clearcoatRoughness: 0.2, envMapIntensity: 1 }));
  const metal = () => useMat('metal', () => new THREE.MeshStandardMaterial({ color: accent, roughness: 0.22, metalness: 0.9, envMapIntensity: 1.6 }));

  const outfitKind = outfit || (kons ? 'cocktail' : role === 'waiter' ? 'waiter' : role === 'musician' ? 'tux' : female ? (variant % 3 === 0 ? 'blouse' : 'dress') : (variant % 3 === 0 ? 'jacket' : 'shirt'));
  const trousersColor = ['#1f2229', '#2a2630', '#303640', '#241f1f'][variant % 4];
  const legsCovered = (P, color, grow = 0.008, hemY = S.ankleY + 0.035) => { for (const side of [-1, 1]) addLeg(P, S, side, { grow, yBottom: hemY }); };
  const sleeves = (P, grow = 0.008, long = true) => { for (const side of [-1, 1]) addArm(P, S, side, { grow, yBottom: long ? S.wristY + 0.012 : S.elbowY + 0.09 }); };
  const vGap = (yLow, yHigh, gapLow, gapHigh) => r => { const t = clamp((r.c[1] - yLow) / (yHigh - yLow), 0, 1), gap = lerp(gapLow, gapHigh, t); return [Math.PI * 0.5 + gap, Math.PI * 2.5 - gap]; };

  if (outfitKind === 'cocktail' || outfitKind === 'dress') {
    const sat = outfitKind === 'cocktail';
    const dress = cloth('dress', outfitColor, { roughness: sat ? 0.3 : 0.62, sheen: sat ? 0.9 : 0.5, clearcoat: sat ? 0.35 : 0, bump: sat ? tex.sequin : tex.weave, bumpScale: sat ? 0.9 : 0.3, double: true, env: sat ? 1.1 : 0.6, metalness: sat ? 0.35 : 0 });
    const top = sat ? 1.335 : 1.405;
    addTorso(dress, S, 1.0, top, { grow: 0.007, seg: 30, step: 0.025 });
    const hem = sat ? 0.67 : 0.56;
    dress.loft(skirtRings(S, 1.02, hem, { flare: sat ? 0.04 : 0.2, power: 1.2 }), 30, { flip: true });
    if (sat) {
      for (const side of [-1, 1]) dress.loft([0, 1, 2, 3].map(i => ({ c: [side * lerp(0.075, 0.035, i / 3), lerp(1.34, 1.465, i / 3), lerp(0.07, 0.0, i / 3)], a: X, b: Z, ra: 0.0085, rb: 0.0085, w: () => [wb('Chest')] })), 8, {});
      // sequin/gold hem trim
      const m = metal(); m.loft(skirtRings(S, hem + 0.012, hem - 0.004, { flare: 0.04, power: 1.2, grow: 0.011 }).map(r => ({ ...r })), 30, { flip: true });
    } else {
      sleeves(dress, 0.007, false);
    }
  } else if (outfitKind === 'blouse') {
    const top = cloth('top', outfitColor, { roughness: 0.55, sheen: 0.7, bump: tex.weave, bumpScale: 0.2 });
    addTorso(top, S, 0.96, 1.40, { grow: 0.006, seg: 28 }); sleeves(top, 0.006, true);
    const pants = cloth('bottom', trousersColor, { roughness: 0.75, bump: tex.weave, bumpScale: 0.3 });
    addTorso(pants, S, 0.84, 1.0, { grow: 0.007, seg: 28 }); legsCovered(pants, trousersColor, 0.008);
  } else if (outfitKind === 'waiter') {
    const shirt = cloth('shirt', '#f2eee8', { roughness: 0.6, sheen: 0.5, bump: tex.weave, bumpScale: 0.15 });
    addTorso(shirt, S, 0.98, 1.44, { grow: 0.006, seg: 28 }); sleeves(shirt, 0.008, true);
    const dark = cloth('dark', '#16141a', { roughness: 0.5, sheen: 0.8, bump: tex.weave, bumpScale: 0.25 });
    addTorso(dark, S, 0.84, 1.03, { grow: 0.008, seg: 28 }); legsCovered(dark, '#16141a', 0.009);
    // waistcoat: open V at the front
    addTorso(dark, S, 1.02, 1.39, { grow: 0.013, seg: 28, arc: vGap(1.02, 1.39, 0.06, 0.42) });
    bowTie(dark, S);
    for (const side of [-1, 1]) addFoot(shoeMat('#0d0b0e'), S, side, { grow: 0.006 });
  } else if (outfitKind === 'tux') {
    const shirt = cloth('shirt', '#f2eee8', { roughness: 0.6, sheen: 0.5 });
    addTorso(shirt, S, 0.98, 1.44, { grow: 0.005, seg: 28 });
    const dark = cloth('dark', '#1d1722', { roughness: 0.42, sheen: 0.9, double: true });
    addTorso(dark, S, 0.84, 1.03, { grow: 0.009, seg: 28 }); legsCovered(dark, '#1d1722', 0.009); sleeves(dark, 0.012, true);
    addTorso(dark, S, 0.9, 1.42, { grow: 0.014, seg: 28, arc: vGap(0.9, 1.42, 0.05, 0.4) });
    bowTie(metal(), S);
    for (const side of [-1, 1]) addFoot(shoeMat('#0d0b0e'), S, side, { grow: 0.006 });
  } else { // 'shirt' | 'jacket' (male customers)
    const shirt = cloth('shirt', outfitColor, { roughness: 0.58, sheen: 0.6, bump: tex.weave, bumpScale: 0.2 });
    addTorso(shirt, S, 0.98, 1.43, { grow: 0.006, seg: 28 }); sleeves(shirt, 0.008, outfitKind === 'jacket' || variant % 2 === 0);
    const pants = cloth('bottom', trousersColor, { roughness: 0.75, bump: tex.weave, bumpScale: 0.3 });
    addTorso(pants, S, 0.84, 1.04, { grow: 0.008, seg: 28 }); legsCovered(pants, trousersColor, 0.009);
    if (outfitKind === 'jacket') {
      const jc = cloth('jacket', new THREE.Color(outfitColor).multiplyScalar(0.45).getStyle(), { roughness: 0.55, double: true, bump: tex.weave, bumpScale: 0.3 });
      addTorso(jc, S, 0.9, 1.42, { grow: 0.016, seg: 28, arc: vGap(0.9, 1.42, 0.05, 0.42) }); sleeves(jc, 0.014, true);
    }
    for (const side of [-1, 1]) addFoot(shoeMat(['#1b1416', '#33241f', '#20262d'][variant % 3]), S, side, { grow: 0.006 });
  }
  // Female feet are bare skin + heels for cocktail/dress; sleek shoes otherwise.
  if (female && (outfitKind === 'cocktail' || outfitKind === 'dress' || outfitKind === 'blouse')) {
    const sp = useMat('shoes', () => new THREE.MeshPhysicalMaterial({ color: kons ? accent : '#1a1416', roughness: 0.25, metalness: kons ? 0.5 : 0, clearcoat: 0.8, envMapIntensity: 1.3 }));
    for (const side of [-1, 1]) addFoot(sp, S, side, { grow: 0.004 });
  }
  if (kons) {
    // jewellery
    const m = metal();
    const chain = new THREE.TorusGeometry(0.056, 0.0035, 6, 28); chain.rotateX(Math.PI / 2);
    m.addGeometry(chain, () => [wb('Neck')], null, [0, S.neckY - 0.045, 0.004]);
    const pendant = new THREE.SphereGeometry(0.009, 8, 6);
    m.addGeometry(pendant, () => [wb('Chest')], null, [0, S.neckY - 0.085, 0.07]);
    for (const side of [-1, 1]) {
      const e = new THREE.SphereGeometry(0.0085, 8, 6);
      m.addGeometry(e, () => [wb('Head')], null, [side * (HEAD.rx + 0.001), S.headY - 0.035, 0.0]);
      const e2 = new THREE.SphereGeometry(0.006, 8, 6);
      m.addGeometry(e2, () => [wb('Head')], null, [side * (HEAD.rx + 0.001), S.headY - 0.058, 0.0]);
      const wrist = [0, 1].map(i => ({ c: [side * (S.shoulderX + 0.025), S.wristY + 0.012 - i * 0.012, 0], a: X, b: Z, ra: 0.03, rb: 0.027, w: () => [wb(`Hand${side > 0 ? 'L' : 'R'}`)] }));
      m.loft(wrist, 14, {});
    }
  }

  // ---- assemble skinned meshes -----------------------------------------------
  const root = new THREE.Group(); root.name = 'procedural-human';
  root.add(bones[0]);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const meshes = [];
  for (const [key, part] of Object.entries(parts)) {
    if (!part || part.count === 0) continue;
    const m = mat[key]; if (!m) continue;
    const mesh = new THREE.SkinnedMesh(part.toGeometry(), m);
    mesh.name = `human-${key}`; mesh.frustumCulled = false;
    root.add(mesh); mesh.bind(skeleton); meshes.push(mesh);
  }
  const clips = createClips(S, rest, { female, kons, role });
  const bounds = new THREE.Box3().setFromObject(root);
  return { root, skeleton, clips, meshes, height: bounds.max.y - bounds.min.y, spec: S };
}

// ---------------------------------------------------------------------------
// Procedural animation clips
// ---------------------------------------------------------------------------
function createClips(S, rest, { female, kons, role }) {
  const fps = 24;
  const build = (name, duration, pose) => {
    const n = Math.round(duration * fps), times = [], rot = {}, pos = [];
    BONE_TREE.forEach(([b]) => { rot[b] = []; });
    const e = new THREE.Euler(), q = new THREE.Quaternion();
    for (let i = 0; i <= n; i++) {
      const ph = (i / n) * TAU, p = pose(ph, i / n);
      times.push(i / n * duration);
      BONE_TREE.forEach(([b]) => { const r = p.rot[b] || [0, 0, 0]; e.set(r[0], r[1], r[2], 'XYZ'); q.setFromEuler(e); rot[b].push(q.x, q.y, q.z, q.w); });
      const hp = p.hips || [0, 0, 0];
      pos.push(rest.Hips.x + hp[0], rest.Hips.y + hp[1], rest.Hips.z + hp[2]);
    }
    const tracks = BONE_TREE.map(([b]) => new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, times, rot[b]));
    tracks.push(new THREE.VectorKeyframeTrack('Hips.position', times, pos));
    return new THREE.AnimationClip(name, duration, tracks);
  };
  const sin = Math.sin, cos = Math.cos;
  const armsRest = (p, spread = 0.07, fore = -0.2) => {
    p.rot.UpperArmL = [0.05, 0, -spread]; p.rot.UpperArmR = [0.05, 0, spread];
    p.rot.ForeArmL = [fore, 0, 0]; p.rot.ForeArmR = [fore, 0, 0];
    p.rot.HandL = [0.05, 0, 0.05]; p.rot.HandR = [0.05, 0, -0.05];
  };

  const idle = build('Idle', 4, ph => {
    const p = { rot: {}, hips: [0, 0, 0] };
    const breath = sin(ph);
    armsRest(p, -0.02, female ? -0.28 : -0.2);
    p.rot.Chest = [0.015 * breath, 0.02 * sin(ph * 0.5), 0]; p.rot.Spine = [0.01 * breath, 0, 0.01 * sin(ph * 0.5)];
    p.rot.Head = [-0.01 * breath, 0.07 * sin(ph * 0.5 + 1), 0.015 * sin(ph * 0.5)];
    p.rot.Neck = [0.01, 0.03 * sin(ph * 0.5 + 1), 0];
    p.hips = [0.006 * sin(ph * 0.5), 0.003 * breath, 0];
    const shift = female ? 0.05 : 0.025;
    p.rot.Hips = [0, 0.02 * sin(ph * 0.5), shift * sin(ph * 0.5)];
    p.rot.ThighL = [-0.04, 0, -shift * 0.4 * sin(ph * 0.5)]; p.rot.ThighR = [0.0, 0, -shift * 0.4 * sin(ph * 0.5)];
    p.rot.ShinL = [0.05, 0, 0]; p.rot.ShinR = [0.12 + (female ? 0.04 : 0), 0, 0];
    if (female) { p.rot.FootL = [0.02, 0, 0]; p.rot.FootR = [-0.06, 0, 0]; }
    return p;
  });

  const walkClip = build('Walk', 1.0, ph => {
    const p = { rot: {}, hips: [0, 0, 0] };
    const swing = 0.46, a = sin(ph), b = sin(ph + Math.PI);
    p.rot.ThighL = [-swing * a, 0, 0]; p.rot.ThighR = [-swing * b, 0, 0];
    const kneeL = 0.15 + 0.7 * Math.max(0, sin(ph + Math.PI * 0.55)), kneeR = 0.15 + 0.7 * Math.max(0, sin(ph + Math.PI * 1.55));
    p.rot.ShinL = [kneeL, 0, 0]; p.rot.ShinR = [kneeR, 0, 0];
    p.rot.FootL = [-0.18 * Math.max(0, a) + 0.1 * Math.max(0, -a), 0, 0]; p.rot.FootR = [-0.18 * Math.max(0, b) + 0.1 * Math.max(0, -b), 0, 0];
    p.rot.UpperArmL = [0.34 * a, 0, 0.02]; p.rot.UpperArmR = [0.34 * b, 0, -0.02];
    p.rot.ForeArmL = [-0.25 - 0.2 * Math.max(0, -a), 0, 0]; p.rot.ForeArmR = [-0.25 - 0.2 * Math.max(0, -b), 0, 0];
    p.rot.Hips = [0.02, 0.12 * sin(ph), (female ? 0.07 : 0.04) * sin(ph)];
    p.rot.Spine = [0.02, -0.1 * sin(ph), -0.03 * sin(ph)];
    p.rot.Chest = [0.015, -0.08 * sin(ph), 0];
    p.rot.Head = [-0.02, 0.04 * sin(ph), 0];
    p.hips = [0.012 * sin(ph), -0.022 * Math.abs(cos(ph)) , 0];
    return p;
  });

  const dance = build('Dance', 2.0, ph => {
    const p = { rot: {}, hips: [0, 0, 0] };
    const s = sin(ph), c = cos(ph), s2 = sin(ph * 2), c2 = cos(ph * 2);
    const sway = female ? 0.2 : 0.1;
    p.hips = [0.045 * s, -0.025 - 0.02 * c2, 0];
    p.rot.Hips = [0, 0.22 * s, sway * s];
    p.rot.Spine = [0.03, -0.14 * s, -sway * 0.6 * s]; p.rot.Chest = [0.03 * c2, -0.12 * s, -sway * 0.4 * s];
    p.rot.Head = [0.03 * c2, 0.12 * s, 0.1 * c];
    p.rot.ThighL = [-0.16 - 0.12 * c2, 0, -0.05 + 0.04 * s]; p.rot.ThighR = [-0.1 + 0.12 * c2, 0, 0.05 + 0.04 * s];
    p.rot.ShinL = [0.28 + 0.16 * c2, 0, 0]; p.rot.ShinR = [0.28 - 0.16 * c2, 0, 0];
    p.rot.FootL = [-0.1, 0, 0]; p.rot.FootR = [-0.1, 0, 0];
    // arms: one hand high, the other flowing at hip height, alternating by phrase
    p.rot.UpperArmL = [-0.35 + 0.25 * s, 0, 0.95 + 0.3 * c];
    p.rot.ForeArmL = [-0.75 - 0.35 * s, 0, 0];
    p.rot.UpperArmR = [-0.15 - 0.2 * s, 0, -(0.4 + 0.2 * c)];
    p.rot.ForeArmR = [-0.7 + 0.3 * c, 0, 0];
    p.rot.HandL = [0, 0.3 * s, 0.25 * c]; p.rot.HandR = [0, -0.2 * s, -0.2 * c];
    return p;
  });

  const sit = build('Sit', 4, ph => {
    const p = { rot: {}, hips: [0, 0, 0] };
    const breath = sin(ph);
    const drop = S.hipY - 0.5;
    p.hips = [0, -drop, -0.03];
    p.rot.Hips = [0.0, 0, 0];
    p.rot.ThighL = [-1.5, 0, -0.08]; p.rot.ThighR = [-1.5, 0, 0.08];
    p.rot.ShinL = [1.5, 0, 0]; p.rot.ShinR = [1.5, 0, 0];
    p.rot.FootL = [-0.1, 0, 0]; p.rot.FootR = [-0.1, 0, 0];
    p.rot.Spine = [0.04 + 0.01 * breath, 0, 0]; p.rot.Chest = [0.02 + 0.015 * breath, 0.03 * sin(ph * 0.5), 0];
    p.rot.Head = [-0.05, 0.1 * sin(ph * 0.5 + 0.5), 0.02 * sin(ph * 0.5)];
    p.rot.UpperArmL = [-0.35, 0, -0.08]; p.rot.UpperArmR = [-0.35, 0, 0.08];
    p.rot.ForeArmL = [-0.95, 0, 0.1]; p.rot.ForeArmR = [-0.95, 0, -0.1];
    return p;
  });
  return [idle, walkClip, dance, sit];
}
