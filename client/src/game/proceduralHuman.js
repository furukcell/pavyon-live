import * as THREE from 'three';

// Fully code-generated, skinned human characters (no external models or images).
// Rest pose: facing +z, arms hanging, every bone has identity rotation so animation clips are just joint angles.
// Left side of the character is +x. Units are metres at the "base" height (~1.71 m); callers rescale.

const TAU = Math.PI * 2;
const { clamp, lerp } = THREE.MathUtils;
const sstep = (x, a, b) => THREE.MathUtils.smoothstep(x, a, b);

export const BONE_TREE = [
  ['Hips', null], ['Spine', 'Hips'], ['Chest', 'Spine'], ['Neck', 'Chest'], ['Head', 'Neck'],
  ['ShoulderL', 'Chest'], ['UpperArmL', 'ShoulderL'], ['ForeArmL', 'UpperArmL'], ['HandL', 'ForeArmL'],
  ['ShoulderR', 'Chest'], ['UpperArmR', 'ShoulderR'], ['ForeArmR', 'UpperArmR'], ['HandR', 'ForeArmR'],
  ['ThighL', 'Hips'], ['ShinL', 'ThighL'], ['FootL', 'ShinL'],
  ['ThighR', 'Hips'], ['ShinR', 'ThighR'], ['FootR', 'ShinR']
];
const BI = Object.fromEntries(BONE_TREE.map(([name], index) => [name, index]));

// ---------------------------------------------------------------------------
// Body proportions
// ---------------------------------------------------------------------------
export function bodySpec({ gender = 'female', build = 1, heels = false } = {}) {
  const female = gender === 'female';
  const hipY = 0.89, ankleY = heels ? 0.105 : 0.08;
  const S = {
    female, build, heels, hipY, ankleY,
    kneeY: ankleY + (hipY - ankleY) * 0.5,
    hipX: female ? 0.09 : 0.088,
    shoulderX: female ? 0.168 : 0.198,
    shoulderY: female ? 1.385 : 1.41,
    neckY: female ? 1.462 : 1.485,
    headY: female ? 1.598 : 1.625,
    elbowLen: 0.285, wristLen: 0.255
  };
  S.elbowY = S.shoulderY - S.elbowLen;
  S.wristY = S.elbowY - S.wristLen;
  // Torso silhouette: [y, half-width, half-depth, forward offset]
  S.torso = female ? [
    [0.84, 0.150, 0.104, 0], [0.90, 0.172, 0.112, -0.004], [0.99, 0.178, 0.114, -0.006], [1.06, 0.150, 0.098, 0],
    [1.12, 0.130, 0.088, 0], [1.19, 0.138, 0.096, 0.004], [1.255, 0.150, 0.116, 0.014], [1.31, 0.152, 0.112, 0.012],
    [1.355, 0.164, 0.094, 0], [1.395, 0.158, 0.080, -0.004], [1.435, 0.108, 0.066, -0.006], [1.475, 0.050, 0.050, 0]
  ] : [
    [0.84, 0.150, 0.102, 0], [0.92, 0.168, 0.108, 0], [1.02, 0.166, 0.108, 0], [1.10, 0.158, 0.100, 0],
    [1.20, 0.178, 0.112, 0.004], [1.30, 0.202, 0.122, 0.006], [1.37, 0.222, 0.108, 0], [1.42, 0.168, 0.085, -0.006],
    [1.46, 0.092, 0.066, -0.004], [1.50, 0.056, 0.054, 0]
  ];
  return S;
}

function profile(stations) {
  return y => {
    const first = stations[0], last = stations[stations.length - 1];
    if (y <= first[0]) return { rx: first[1], rz: first[2], zo: first[3] };
    if (y >= last[0]) return { rx: last[1], rz: last[2], zo: last[3] };
    let i = 0;
    while (y > stations[i + 1][0]) i++;
    const a = stations[i], b = stations[i + 1], t0 = (y - a[0]) / (b[0] - a[0]);
    // Smoothed interpolation (cosine) keeps the silhouette curvy instead of faceted.
    const t = 0.5 - Math.cos(t0 * Math.PI) * 0.5;
    return { rx: lerp(a[1], b[1], t), rz: lerp(a[2], b[2], t), zo: lerp(a[3], b[3], t) };
  };
}

// ---------------------------------------------------------------------------
// Geometry accumulation (one Part per material, all skinned)
// ---------------------------------------------------------------------------
class Part {
  constructor({ uv = false } = {}) { this.pos = []; this.idx = []; this.si = []; this.sw = []; this.uv = uv ? [] : null; }
  get count() { return this.pos.length / 3; }
  push(x, y, z, weights, u = 0, v = 0) {
    this.pos.push(x, y, z);
    const w = weights.filter(e => e[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = w.reduce((s, e) => s + e[1], 0) || 1;
    for (let i = 0; i < 4; i++) { this.si.push(w[i] ? w[i][0] : 0); this.sw.push(w[i] ? w[i][1] / sum : 0); }
    if (this.uv) this.uv.push(u, v);
  }
  // rings: [{ c:[x,y,z], a:[x,y,z], b:[x,y,z], ra, rb, w:(angle,point)=>weights|weights, uv?:(angle)=>[u,v] }]
  loft(rings, seg, { arc = null, capStart = false, capEnd = false, flip = false, exp = 2 } = {}) {
    const start = this.count, open = Boolean(arc);
    const per = open ? seg + 1 : seg;
    rings.forEach(r => {
      for (let j = 0; j < per; j++) {
        const t = open ? lerp(arc(r)[0], arc(r)[1], j / seg) : (j / seg) * TAU;
        const cs = Math.cos(t), sn = Math.sin(t);
        const sx = exp === 2 ? cs : Math.sign(cs) * Math.pow(Math.abs(cs), 2 / exp);
        const sy = exp === 2 ? sn : Math.sign(sn) * Math.pow(Math.abs(sn), 2 / exp);
        const x = r.c[0] + r.a[0] * r.ra * sx + r.b[0] * r.rb * sy;
        const y = r.c[1] + r.a[1] * r.ra * sx + r.b[1] * r.rb * sy;
        const z = r.c[2] + r.a[2] * r.ra * sx + r.b[2] * r.rb * sy;
        const w = typeof r.w === 'function' ? r.w(t, [x, y, z]) : r.w;
        const uv = r.uv ? r.uv(t, [x, y, z]) : [0, 0];
        this.push(x, y, z, w, uv[0], uv[1]);
      }
    });
    const n = rings.length;
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < (open ? seg : per); j++) {
        const j1 = open ? j + 1 : (j + 1) % per;
        const a = start + i * per + j, b = start + i * per + j1, c = start + (i + 1) * per + j, d = start + (i + 1) * per + j1;
        if (flip) this.idx.push(a, b, c, b, d, c); else this.idx.push(a, c, b, b, c, d);
      }
    }
    const cap = (ringIndex, up) => {
      const r = rings[ringIndex], base = start + ringIndex * per;
      const w = typeof r.w === 'function' ? r.w(0, r.c) : r.w;
      const center = this.count; this.push(r.c[0], r.c[1], r.c[2], w);
      for (let j = 0; j < (open ? seg : per); j++) {
        const j1 = open ? j + 1 : (j + 1) % per;
        if (up !== flip) this.idx.push(center, base + j, base + j1); else this.idx.push(center, base + j1, base + j);
      }
    };
    if (capStart) cap(0, false);
    if (capEnd) cap(n - 1, true);
  }
  addGeometry(geo, weightsFn, uvFn = null, offset = [0, 0, 0]) {
    const start = this.count, p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const uv = uvFn ? uvFn(x, y, z, i) : [0, 0];
      this.push(x + offset[0], y + offset[1], z + offset[2], weightsFn(x, y, z, i), uv[0], uv[1]);
    }
    const index = geo.index;
    for (let i = 0; i < index.count; i++) this.idx.push(start + index.getX(i));
  }
  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    if (this.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}

// ---------------------------------------------------------------------------
// Skin weights
// ---------------------------------------------------------------------------
const wb = (name, w = 1) => [BI[name], w];
function torsoWeights(S, y) {
  const h = S.hipY, s = h + 0.14, c = h + 0.31;
  if (y <= h + 0.02) return [wb('Hips')];
  if (y < s) { const t = sstep(y, h + 0.02, s); return [wb('Hips', 1 - t), wb('Spine', t)]; }
  if (y < c) { const t = sstep(y, s, c); return [wb('Spine', 1 - t), wb('Chest', t)]; }
  return [wb('Chest')];
}
function legWeights(S, side, y) {
  const L = side > 0 ? 'L' : 'R';
  const thigh = sstep(y, S.kneeY - 0.06, S.kneeY + 0.06);
  const foot = 1 - sstep(y, S.ankleY - 0.03, S.ankleY + 0.05);
  const shin = Math.max(0, 1 - thigh - foot);
  // Hip crease: the top of the thigh follows the pelvis.
  const hips = sstep(y, S.hipY - 0.03, S.hipY + 0.05) * 0.85;
  return [wb(`Thigh${L}`, thigh * (1 - hips)), wb(`Shin${L}`, shin), wb(`Foot${L}`, foot), wb('Hips', thigh * hips)];
}
function armWeights(S, side, y) {
  const L = side > 0 ? 'L' : 'R';
  const upper = sstep(y, S.elbowY - 0.05, S.elbowY + 0.05);
  const hand = 1 - sstep(y, S.wristY - 0.035, S.wristY + 0.025);
  const fore = Math.max(0, 1 - upper - hand);
  const chest = sstep(y, S.shoulderY - 0.02, S.shoulderY + 0.06) * 0.7;
  return [wb(`UpperArm${L}`, upper * (1 - chest)), wb(`ForeArm${L}`, fore), wb(`Hand${L}`, hand), wb('Chest', upper * chest)];
}
function neckWeights(S, y) {
  const t = sstep(y, S.neckY - 0.01, S.neckY + 0.07);
  if (y < S.neckY - 0.05) return [wb('Chest')];
  return [wb('Neck', 1 - t), wb('Head', t)];
}

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];

// ---------------------------------------------------------------------------
// Body parts
// ---------------------------------------------------------------------------
function torsoRings(S, y0, y1, grow = 0, step = 0.03, wFn = null, extra = null) {
  const prof = profile(S.torso), rings = [];
  const n = Math.max(2, Math.round((y1 - y0) / step));
  for (let i = 0; i <= n; i++) {
    const y = lerp(y0, y1, i / n), p = prof(y);
    const e = extra ? extra(y) : { gx: 0, gz: 0, zo: 0 };
    rings.push({ c: [0, y, p.zo + e.zo], a: X, b: Z, ra: (p.rx + grow + e.gx) * S.build, rb: p.rz + grow + e.gz, w: wFn ? (t, pt) => wFn(y, t, pt) : () => torsoWeights(S, y) });
  }
  return rings;
}

export function addTorso(part, S, y0, y1, opts = {}) {
  const rings = torsoRings(S, y0, y1, opts.grow || 0, opts.step || 0.03, opts.w, opts.extra);
  part.loft(rings, opts.seg || 28, { arc: opts.arc, capStart: opts.capStart, capEnd: opts.capEnd, flip: opts.flip });
}

export function legPath(S, side) {
  const x = side * S.hipX;
  // [y, radius, zOffset]
  const t = S.female ? [
    [S.hipY + 0.05, 0.092, 0], [S.hipY - 0.06, 0.088, 0.002], [0.72, 0.078, 0.004], [0.60, 0.066, 0.004],
    [S.kneeY + 0.02, 0.054, 0.004], [S.kneeY - 0.03, 0.053, 0.002], [S.kneeY - 0.10, 0.057, -0.008],
    [S.ankleY + 0.20, 0.052, -0.012], [S.ankleY + 0.10, 0.038, -0.006], [S.ankleY + 0.025, 0.031, 0]
  ] : [
    [S.hipY + 0.05, 0.098, 0], [S.hipY - 0.06, 0.094, 0.002], [0.72, 0.084, 0.004], [0.60, 0.07, 0.004],
    [S.kneeY + 0.02, 0.058, 0.004], [S.kneeY - 0.03, 0.057, 0.002], [S.kneeY - 0.10, 0.061, -0.008],
    [S.ankleY + 0.20, 0.054, -0.012], [S.ankleY + 0.10, 0.04, -0.006], [S.ankleY + 0.025, 0.034, 0]
  ];
  return { x, stations: t };
}

export function addLeg(part, S, side, { grow = 0, yTop = null, yBottom = null, step = 0.04, seg = 16, flare = null } = {}) {
  const { x, stations } = legPath(S, side);
  const dense = [];
  const ys = stations.map(s => s[0]);
  const top = yTop ?? ys[0], bottom = yBottom ?? ys[ys.length - 1];
  const prof = y => {
    let i = 0;
    while (i < stations.length - 2 && y < stations[i + 1][0]) i++;
    const a = stations[i], b = stations[i + 1], t0 = clamp((a[0] - y) / (a[0] - b[0]), 0, 1), t = 0.5 - Math.cos(t0 * Math.PI) * 0.5;
    return { r: lerp(a[1], b[1], t) * S.build, zo: lerp(a[2], b[2], t) };
  };
  const n = Math.max(2, Math.round((top - bottom) / step));
  for (let i = 0; i <= n; i++) {
    const y = lerp(top, bottom, i / n), p = prof(y);
    const f = flare ? flare(y) : 0;
    dense.push({ c: [x, y, p.zo], a: X, b: Z, ra: p.r + grow + f, rb: p.r * 0.97 + grow + f, w: () => legWeights(S, side, y) });
  }
  part.loft(dense, seg, { capEnd: true, flip: true });
}

export function addArm(part, S, side, { grow = 0, yTop = null, yBottom = null, step = 0.018, seg = 16 } = {}) {
  const sx = S.shoulderX * side, tilt = 0.025 * side;
  const path = y => {
    // Straight limb, slight outward lean toward the wrist.
    const t = (S.shoulderY - y) / (S.shoulderY - S.wristY);
    return sx + tilt * 2 * t;
  };
  const st = S.female ? [
    [S.shoulderY + 0.022, 0.026], [S.shoulderY + 0.012, 0.040], [S.shoulderY - 0.012, 0.051], [S.shoulderY - 0.05, 0.050], [S.elbowY + 0.08, 0.040], [S.elbowY, 0.035], [S.elbowY - 0.07, 0.036],
    [S.wristY + 0.06, 0.030], [S.wristY, 0.024]
  ] : [
    [S.shoulderY + 0.026, 0.032], [S.shoulderY + 0.014, 0.048], [S.shoulderY - 0.012, 0.06], [S.shoulderY - 0.06, 0.058], [S.elbowY + 0.08, 0.048], [S.elbowY, 0.042], [S.elbowY - 0.07, 0.044],
    [S.wristY + 0.06, 0.036], [S.wristY, 0.029]
  ];
  const prof = y => {
    let i = 0;
    while (i < st.length - 2 && y < st[i + 1][0]) i++;
    const a = st[i], b = st[i + 1], t0 = clamp((a[0] - y) / (a[0] - b[0]), 0, 1), t = 0.5 - Math.cos(t0 * Math.PI) * 0.5;
    return lerp(a[1], b[1], t) * (0.5 + S.build * 0.5);
  };
  const top = yTop ?? st[0][0], bottom = yBottom ?? st[st.length - 1][0];
  const n = Math.max(2, Math.round((top - bottom) / step)), rings = [];
  for (let i = 0; i <= n; i++) {
    const y = lerp(top, bottom, i / n), r = prof(y);
    rings.push({ c: [path(y), y, 0], a: X, b: Z, ra: r + grow, rb: r * 0.92 + grow, w: () => armWeights(S, side, y) });
  }
  part.loft(rings, seg, { flip: true });
}

export function addHand(part, S, side, { grow = 0, seg = 12, fingers = true } = {}) {
  const L = side > 0 ? 'L' : 'R';
  const x0 = S.shoulderX * side + 0.025 * side * 2 * ((S.shoulderY - S.wristY) / (S.shoulderY - S.wristY));
  const w = [wb(`Hand${L}`)];
  const f = S.female ? 1 : 1.12;
  // [yOffset below wrist, halfWidth, halfThickness, forward offset]
  const st = [[0.012, 0.027, 0.016, 0], [-0.03, 0.036, 0.017, 0.002], [-0.075, 0.039, 0.016, 0.004], [-0.115, 0.036, 0.0145, 0.006], [-0.152, 0.026, 0.012, 0.01], [-0.176, 0.012, 0.007, 0.012]];
  const rings = st.map(([dy, rx, rz, zo]) => ({ c: [x0, S.wristY + dy, zo], a: X, b: Z, ra: rx * f + grow, rb: rz * f + grow, w }));
  part.loft(rings, seg, { capEnd: true, flip: true });
  if (fingers) {
    // Thumb
    const t = [[-0.03, 0.012], [-0.07, 0.0115], [-0.105, 0.009]];
    const rr = t.map(([dy, r], i) => ({ c: [x0 - side * (0.038 - i * 0.004) * f, S.wristY + dy, 0.012 + i * 0.008], a: X, b: Z, ra: r * f, rb: r * f, w }));
    part.loft(rr, 8, { capEnd: true, flip: true });
  }
}

export function addNeck(part, S, { grow = 0, seg = 16, top = null } = {}) {
  const y0 = S.neckY - 0.07, y1 = top ?? S.neckY + 0.07, rings = [];
  for (let i = 0; i <= 4; i++) {
    const y = lerp(y0, y1, i / 4), r = S.female ? 0.048 : 0.058;
    rings.push({ c: [0, y, -0.004], a: X, b: Z, ra: r + grow, rb: r * 0.95 + grow, w: () => neckWeights(S, y) });
  }
  part.loft(rings, seg, {});
}

// Shoes / feet: sculpted along +z, weighted to the foot bone.
export function addFoot(part, S, side, { grow = 0, heel = S.heels, seg = 14, stiletto = true } = {}) {
  const L = side > 0 ? 'L' : 'R', x = side * S.hipX, w = [wb(`Foot${L}`)];
  const ay = S.ankleY;
  const f = S.female ? 1 : 1.18;
  // [z, halfWidth, halfHeight, centreY]
  const st = heel
    ? [[-0.055, 0.030, 0.030, ay - 0.004], [-0.02, 0.034, 0.036, ay - 0.022], [0.05, 0.040, 0.032, 0.062], [0.11, 0.045, 0.022, 0.034], [0.165, 0.036, 0.014, 0.018], [0.195, 0.018, 0.008, 0.012]]
    : [[-0.06, 0.034, 0.040, ay], [-0.01, 0.040, 0.046, ay - 0.004], [0.06, 0.046, 0.034, 0.042], [0.13, 0.050, 0.026, 0.028], [0.20, 0.040, 0.017, 0.019], [0.235, 0.022, 0.010, 0.012]];
  const rings = st.map(([z, hw, hh, cy]) => ({ c: [x, cy, z], a: X, b: Y, ra: hw * f + grow, rb: hh + grow, w }));
  part.loft(rings, seg, { capStart: true, capEnd: true });
  if (heel && stiletto) {
    const rr = [[0.0, 0.0105], [0.045, 0.009], [0.082, 0.0075]].map(([dy, r]) => ({ c: [x, 0.085 - dy, -0.052], a: X, b: Z, ra: r + grow * 0.5, rb: r + grow * 0.5, w }));
    part.loft(rr, 8, { capEnd: true });
  }
}

// ---------------------------------------------------------------------------
// Head
// ---------------------------------------------------------------------------
const HEAD = { rx: 0.081, ry: 0.103, rz: 0.094, HX: 0.086, HY: 0.1082 };
const bump = (x, y, cx, cy, sx, sy) => Math.exp(-(((x - cx) ** 2) / (2 * sx * sx) + ((y - cy) ** 2) / (2 * sy * sy)));

export function headFeatures(female) {
  return {
    eyeX: 0.030, eyeY: 0.010, noseY: -0.024, mouthY: -0.060, chinY: -0.094, browY: 0.031,
    female
  };
}

export function addHead(part, S, { detail = 1 } = {}) {
  const F = headFeatures(S.female);
  const segW = detail >= 1 ? 44 : 16, segH = detail >= 1 ? 32 : 11;
  const g = new THREE.SphereGeometry(1, segW, segH);
  const p = g.attributes.position;
  const jaw = S.female ? 0.2 : 0.14;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ux = x, uy = y, uz = z;
    x *= HEAD.rx; y *= HEAD.ry; z *= HEAD.rz;
    const lower = clamp(-uy, 0, 1);
    x *= 1 - jaw * Math.pow(lower, 1.4);                     // taper toward the chin
    z *= 1 - 0.10 * lower;
    if (uy < -0.55) y -= 0.004 * (Math.abs(uy) - 0.55);      // slightly longer chin
    const fz = sstep(uz, 0.1, 0.75);                         // only the front of the head gets features
    z += fz * (
      0.023 * bump(x, y, 0, F.noseY, 0.0105, 0.020)         // nose
      + 0.007 * bump(x, y, 0, F.noseY + 0.04, 0.007, 0.022) // nose bridge
      + (S.female ? 0.0075 : 0.0065) * bump(x, y, 0, F.mouthY + 0.003, 0.021, 0.0085) // lips
      + 0.0045 * bump(x, y, 0, F.chinY, 0.014, 0.011)       // chin
      + (S.female ? 0.003 : 0.008) * bump(x, y, 0, F.browY + 0.004, 0.045, 0.008) // brow ridge
      + 0.003 * bump(Math.abs(x), y, 0.048, -0.022, 0.014, 0.016) // cheekbones
      - 0.0035 * bump(Math.abs(x), y, F.eyeX, F.eyeY, 0.014, 0.008) // eye sockets
    );
    p.setXYZ(i, x, y, z);
  }
  part.addGeometry(g, () => [wb('Head')], (x, y, z) => {
    const back = 1 - sstep(z, -0.012, 0.03);
    const u = lerp(x / (2 * HEAD.HX) + 0.5, 0.02, back), v = lerp(y / (2 * HEAD.HY) + 0.5, 0.05, back);
    return [u, v];
  }, [0, S.headY, 0]);
  // Ears
  for (const side of [-1, 1]) {
    const e = new THREE.SphereGeometry(1, 10, 8);
    const ep = e.attributes.position;
    for (let i = 0; i < ep.count; i++) ep.setXYZ(i, ep.getX(i) * 0.011 + side * (HEAD.rx - 0.002), ep.getY(i) * 0.029 - 0.006, ep.getZ(i) * 0.019 - 0.004);
    part.addGeometry(e, () => [wb('Head')], () => [0.02, 0.05], [0, S.headY, 0]);
  }
}

// ---------------------------------------------------------------------------
// Face texture (painted)
// ---------------------------------------------------------------------------
const faceTextureCache = new Map();
export function createFaceTexture({ skin = '#e8bd9b', female = true, eye = '#4a3220', lips = '#b3243f', brow = '#2a1c18', makeup = 1, seed = 0 } = {}) {
  const key = [skin, female, eye, lips, brow, makeup].join('|');
  if (faceTextureCache.has(key)) return faceTextureCache.get(key);
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const X = x => (x / (2 * HEAD.HX) + 0.5) * S, Yp = y => (1 - (y / (2 * HEAD.HY) + 0.5)) * S, W = m => (m / (2 * HEAD.HX)) * S;
  const base = new THREE.Color(skin);
  const shade = (k, a = 1) => { const col = base.clone().multiplyScalar(k); return `rgba(${Math.round(col.r * 255)},${Math.round(col.g * 255)},${Math.round(col.b * 255)},${a})`; };
  const sRGB = col => `rgb(${Math.round(Math.pow(col.r, 1 / 2.2) * 255)},${Math.round(Math.pow(col.g, 1 / 2.2) * 255)},${Math.round(Math.pow(col.b, 1 / 2.2) * 255)})`;
  const skinCss = skin;
  const sk = (k, a = 1) => {
    const col = new THREE.Color(skin); const [r, gg, b] = [col.r, col.g, col.b].map(v => Math.pow(v, 1 / 2.2) * 255 * k);
    return `rgba(${Math.min(255, Math.round(r))},${Math.min(255, Math.round(gg))},${Math.min(255, Math.round(b))},${a})`;
  };
  void shade; void sRGB;
  g.fillStyle = skinCss; g.fillRect(0, 0, S, S);
  const F = headFeatures(female);
  const soft = (x, y, rx, ry, color) => {
    g.save(); g.translate(X(x), Yp(y)); g.scale(1, ry / rx);
    const r = W(rx), grad = g.createRadialGradient(0, 0, 0, 0, 0, r);
    grad.addColorStop(0, color); grad.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
    g.fillStyle = grad; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); g.restore();
  };
  // Gentle form shading: lighter centre, warmer cheeks, shadow under brow / sides of nose / under lip.
  soft(0, 0.0, 0.07, 0.095, sk(1.06, 0.45));
  soft(-0.0, -0.04, 0.06, 0.05, 'rgba(255,255,255,0.05)');
  for (const s of [-1, 1]) {
    soft(s * 0.048, -0.033, 0.026, 0.02, female ? 'rgba(214,100,110,0.30)' : 'rgba(190,100,95,0.14)');          // cheeks
    soft(s * 0.034, 0.012, 0.030, 0.015, sk(0.80, 0.30 + makeup * 0.12));                                         // eye socket
    soft(s * 0.015, -0.024, 0.008, 0.018, sk(0.66, 0.5));                                                         // nose side
    soft(s * 0.063, -0.01, 0.014, 0.05, sk(0.82, 0.32));                                                           // temple/jaw falloff
    soft(s * 0.034, -0.085, 0.02, 0.014, sk(0.84, 0.28));                                                          // jaw shadow
  }
  soft(0, -0.074, 0.024, 0.008, sk(0.78, 0.30));       // under-lip shadow
  soft(0, -0.024, 0.014, 0.007, sk(0.78, 0.22));       // under nose
  soft(0, 0.0, 0.007, 0.03, 'rgba(255,255,255,0.07)'); // nose bridge highlight

  // Eyes
  const eyeW = 0.0165, eyeH = female ? 0.0088 : 0.0078;
  for (const s of [-1, 1]) {
    const cx = s * F.eyeX, cy = F.eyeY;
    // almond shape
    const eyePath = () => {
      g.beginPath();
      g.moveTo(X(cx - s * eyeW * (s > 0 ? -1 : -1) * 0 + (-eyeW)), Yp(cy));
      g.moveTo(X(cx - eyeW), Yp(cy - 0.001));
      g.bezierCurveTo(X(cx - eyeW * 0.5), Yp(cy + eyeH * 1.5), X(cx + eyeW * 0.5), Yp(cy + eyeH * 1.5), X(cx + eyeW), Yp(cy));
      g.bezierCurveTo(X(cx + eyeW * 0.5), Yp(cy - eyeH * 1.05), X(cx - eyeW * 0.5), Yp(cy - eyeH * 1.05), X(cx - eyeW), Yp(cy - 0.001));
      g.closePath();
    };
    g.save(); eyePath(); g.clip();
    g.fillStyle = '#efe7e0'; g.fillRect(X(cx - eyeW), Yp(cy + eyeH * 2), W(eyeW * 2), W(eyeH * 4));
    // slight shading at the corners and under the lid
    const sh = g.createLinearGradient(0, Yp(cy + eyeH * 1.3), 0, Yp(cy - eyeH));
    sh.addColorStop(0, 'rgba(60,30,30,0.45)'); sh.addColorStop(0.35, 'rgba(60,30,30,0)'); sh.addColorStop(1, 'rgba(120,80,80,0.12)');
    g.fillStyle = sh; g.fillRect(X(cx - eyeW), Yp(cy + eyeH * 2), W(eyeW * 2), W(eyeH * 4));
    // iris (looking slightly toward the viewer's front)
    const ir = W(0.0082), ix = X(cx + s * 0.0006), iy = Yp(cy + 0.0004);
    const ig = g.createRadialGradient(ix, iy, ir * 0.15, ix, iy, ir);
    const ec = new THREE.Color(eye);
    const hex = col => `rgb(${Math.round(Math.pow(col.r, 1 / 2.2) * 255)},${Math.round(Math.pow(col.g, 1 / 2.2) * 255)},${Math.round(Math.pow(col.b, 1 / 2.2) * 255)})`;
    ig.addColorStop(0, hex(ec.clone().multiplyScalar(1.5))); ig.addColorStop(0.7, hex(ec)); ig.addColorStop(1, hex(ec.clone().multiplyScalar(0.35)));
    g.fillStyle = ig; g.beginPath(); g.arc(ix, iy, ir, 0, TAU); g.fill();
    g.fillStyle = '#0d0809'; g.beginPath(); g.arc(ix, iy, ir * 0.42, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.arc(ix - ir * 0.34, iy - ir * 0.36, ir * 0.22, 0, TAU); g.fill();
    g.restore();
    // upper lid line + lashes + liner
    g.strokeStyle = female ? 'rgba(18,10,12,0.95)' : 'rgba(40,25,22,0.8)'; g.lineCap = 'round';
    g.lineWidth = W(female ? 0.0042 : 0.0028);
    g.beginPath(); g.moveTo(X(cx - eyeW * 1.02), Yp(cy - 0.0008));
    g.bezierCurveTo(X(cx - eyeW * 0.5), Yp(cy + eyeH * 1.55), X(cx + eyeW * 0.5), Yp(cy + eyeH * 1.55), X(cx + eyeW * 1.02), Yp(cy - 0.0008)); g.stroke();
    if (female) {
      // winged liner + lashes
      g.lineWidth = W(0.003);
      g.beginPath(); g.moveTo(X(cx + s * eyeW * 1.0), Yp(cy)); g.lineTo(X(cx + s * eyeW * 1.5), Yp(cy + 0.0045)); g.stroke();
      for (let i = 0; i < 7; i++) {
        const t = 0.15 + i * 0.12, lx = cx + s * (lerp(-eyeW, eyeW, t) * 0 + lerp(-eyeW * 0.9, eyeW * 1.0, t) * s * -1 * -1);
        void lx;
        const px = lerp(cx - eyeW, cx + eyeW, t), py = cy + eyeH * 1.5 * (1 - Math.pow(2 * t - 1, 2)) * 0.98;
        g.lineWidth = W(0.0014);
        g.beginPath(); g.moveTo(X(px), Yp(py)); g.lineTo(X(px + (t - 0.5) * 0.004), Yp(py + 0.0042)); g.stroke();
      }
      // eyeshadow
      g.save(); eyePath(); g.restore();
      soft(cx, cy + 0.011, 0.024, 0.009, `rgba(150,80,95,${0.22 * makeup})`);
    }
    // lower lash line (soft)
    g.strokeStyle = 'rgba(60,35,32,0.35)'; g.lineWidth = W(0.0016);
    g.beginPath(); g.moveTo(X(cx - eyeW * 0.8), Yp(cy - eyeH * 0.5)); g.bezierCurveTo(X(cx - eyeW * 0.3), Yp(cy - eyeH * 1.08), X(cx + eyeW * 0.3), Yp(cy - eyeH * 1.08), X(cx + eyeW * 0.8), Yp(cy - eyeH * 0.5)); g.stroke();
    // eyelid crease
    g.strokeStyle = sk(0.62, 0.55); g.lineWidth = W(0.0018);
    g.beginPath(); g.moveTo(X(cx - eyeW * 0.9), Yp(cy + eyeH * 1.55)); g.bezierCurveTo(X(cx - eyeW * 0.4), Yp(cy + eyeH * 2.5), X(cx + eyeW * 0.4), Yp(cy + eyeH * 2.5), X(cx + eyeW * 0.95), Yp(cy + eyeH * 1.5)); g.stroke();
    // eyebrow
    const bx = (u) => s * u;
    const bc = brow;
    g.strokeStyle = bc; g.lineCap = 'round';
    const thick = female ? 0.0046 : 0.008;
    const hairy = (a, b2, c2, d, tw) => {
      for (let k = 0; k < 26; k++) {
        const t = k / 25, tt = 1 - t;
        const px = tt ** 3 * a[0] + 3 * tt * tt * t * b2[0] + 3 * tt * t * t * c2[0] + t ** 3 * d[0];
        const py = tt ** 3 * a[1] + 3 * tt * tt * t * b2[1] + 3 * tt * t * t * c2[1] + t ** 3 * d[1];
        const width = tw * (0.55 + 0.9 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.05)));
        g.globalAlpha = 0.5;
        g.lineWidth = W(width * 0.35);
        g.beginPath(); g.moveTo(X(px), Yp(py - width * 0.4)); g.lineTo(X(px + s * 0.0016), Yp(py + width * 0.4)); g.stroke();
      }
      g.globalAlpha = 1;
    };
    const by = F.browY + (female ? 0.004 : 0);
    hairy([bx(0.010), by - 0.002], [bx(0.022), by + 0.010], [bx(0.044), by + 0.011], [bx(0.062), by - 0.008], thick);
  }
  // Nose: nostrils + tip highlight
  g.fillStyle = sk(0.5, 0.55);
  for (const s of [-1, 1]) { g.beginPath(); g.ellipse(X(s * 0.0088), Yp(F.noseY - 0.0105), W(0.0028), W(0.0017), s * -0.3, 0, TAU); g.fill(); }
  soft(0, F.noseY - 0.004, 0.0065, 0.006, 'rgba(255,255,255,0.12)');

  // Lips
  const my = F.mouthY, mw = female ? 0.0235 : 0.0215;
  const lipUpper = () => {
    g.beginPath(); g.moveTo(X(-mw), Yp(my));
    g.bezierCurveTo(X(-mw * 0.55), Yp(my + 0.0075), X(-mw * 0.25), Yp(my + 0.0105), X(0), Yp(my + 0.0075));
    g.bezierCurveTo(X(mw * 0.25), Yp(my + 0.0105), X(mw * 0.55), Yp(my + 0.0075), X(mw), Yp(my));
    g.bezierCurveTo(X(mw * 0.5), Yp(my - 0.0008), X(mw * 0.2), Yp(my + 0.0006), X(0), Yp(my + 0.0004));
    g.bezierCurveTo(X(-mw * 0.2), Yp(my + 0.0006), X(-mw * 0.5), Yp(my - 0.0008), X(-mw), Yp(my)); g.closePath();
  };
  const lipLower = () => {
    g.beginPath(); g.moveTo(X(-mw), Yp(my));
    g.bezierCurveTo(X(-mw * 0.5), Yp(my - 0.0008), X(-mw * 0.2), Yp(my), X(0), Yp(my));
    g.bezierCurveTo(X(mw * 0.2), Yp(my), X(mw * 0.5), Yp(my - 0.0008), X(mw), Yp(my));
    g.bezierCurveTo(X(mw * 0.6), Yp(my - 0.0105), X(-mw * 0.6), Yp(my - 0.0105), X(-mw), Yp(my)); g.closePath();
  };
  const lc = new THREE.Color(lips);
  const lcss = (k, a = 1) => `rgba(${Math.round(Math.pow(lc.r, 1 / 2.2) * 255 * k)},${Math.round(Math.pow(lc.g, 1 / 2.2) * 255 * k)},${Math.round(Math.pow(lc.b, 1 / 2.2) * 255 * k)},${a})`;
  g.fillStyle = lcss(0.9); lipUpper(); g.fill();
  g.fillStyle = lcss(1.05); lipLower(); g.fill();
  if (female) {
    g.fillStyle = 'rgba(255,255,255,0.22)'; g.beginPath(); g.ellipse(X(0.002), Yp(my - 0.0055), W(0.0075), W(0.0017), 0, 0, TAU); g.fill();
  }
  g.strokeStyle = 'rgba(40,12,16,0.75)'; g.lineWidth = W(0.0014);
  g.beginPath(); g.moveTo(X(-mw * 1.02), Yp(my)); g.bezierCurveTo(X(-mw * 0.4), Yp(my - 0.0012), X(mw * 0.4), Yp(my - 0.0012), X(mw * 1.02), Yp(my)); g.stroke();

  // Fine skin noise so it never looks like flat plastic.
  const img = g.getImageData(0, 0, S, S), d = img.data;
  let a = (seed * 2654435761 + 1013904223) >>> 0;
  for (let i = 0; i < d.length; i += 4) {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    const n = ((a >>> 24) / 255 - 0.5) * 7;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  faceTextureCache.set(key, tex);
  return tex;
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------
export function buildSkeleton(S) {
  const J = {
    Hips: [0, S.hipY, 0], Spine: [0, S.hipY + 0.14, 0], Chest: [0, S.hipY + 0.31, 0], Neck: [0, S.neckY, 0], Head: [0, S.headY, 0]
  };
  for (const [side, L] of [[1, 'L'], [-1, 'R']]) {
    J[`Shoulder${L}`] = [side * 0.04, S.shoulderY + 0.02, 0];
    J[`UpperArm${L}`] = [side * S.shoulderX, S.shoulderY, 0];
    J[`ForeArm${L}`] = [side * (S.shoulderX + 0.0125), S.elbowY, 0];
    J[`Hand${L}`] = [side * (S.shoulderX + 0.025), S.wristY, 0];
    J[`Thigh${L}`] = [side * S.hipX, S.hipY, 0];
    J[`Shin${L}`] = [side * S.hipX, S.kneeY, 0];
    J[`Foot${L}`] = [side * S.hipX, S.ankleY, 0];
  }
  const bones = BONE_TREE.map(([name]) => { const b = new THREE.Bone(); b.name = name; return b; });
  const rest = {};
  BONE_TREE.forEach(([name, parent], i) => {
    const p = J[name], pp = parent ? J[parent] : [0, 0, 0];
    bones[i].position.set(p[0] - pp[0], p[1] - pp[1], p[2] - pp[2]);
    rest[name] = bones[i].position.clone();
    if (parent) bones[BI[parent]].add(bones[i]);
  });
  return { bones, rest, joints: J };
}

export { BI, Part, wb, torsoWeights, legWeights, armWeights, neckWeights, HEAD, profile };
