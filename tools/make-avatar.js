/* Procedural female character -> assets/avatar/girl.glb
   Run:  node tools/make-avatar.js
   A full human skeleton (spine, neck, head, eyes, clavicles, arms, hands with 30 finger joints, legs, toes, hair chains),
   smooth skin weights, a painted face texture, alpha-tested hair, an outfit, and idle / walk / run animations (IK-based gait). */
'use strict';
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const OUT = process.argv[2] || path.join(__dirname, '..', 'assets', 'avatar', 'girl.glb');
const TAU = Math.PI * 2, PI = Math.PI;

/* ---------------- math ---------------- */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
const sst = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const qAxis = (ax, ang) => { const s = Math.sin(ang / 2), n = norm(ax); return [n[0] * s, n[1] * s, n[2] * s, Math.cos(ang / 2)]; };
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const eul = (x, y, z) => qMul(qMul(qAxis([0, 1, 0], y || 0), qAxis([1, 0, 0], x || 0)), qAxis([0, 0, 1], z || 0));
const QI = [0, 0, 0, 1];

/* ---------------- PNG encoder ---------------- */
const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function pngChunk(type, data) { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); }
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ih), pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
}

/* ---------------- skeleton (bind pose = relaxed A-pose, all rotations identity) ---------------- */
const J = [], JI = {};
function addJ(name, parent, pos) { JI[name] = J.length; J.push({ name, parent: parent ? JI[parent] : -1, pos }); }
const HEAD_C = [0, 1.575, 0.003], HR = { x: 0.074, y: 0.108, z: 0.096 };
addJ('Hips', null, [0, 0.95, 0]); addJ('Spine', 'Hips', [0, 1.04, 0]); addJ('Spine1', 'Spine', [0, 1.17, 0.005]); addJ('Spine2', 'Spine1', [0, 1.30, 0.01]);
addJ('Neck', 'Spine2', [0, 1.42, 0.005]); addJ('Head', 'Neck', [0, 1.505, 0.005]);
addJ('LeftEye', 'Head', [0.0315, 1.597, 0.072]); addJ('RightEye', 'Head', [-0.0315, 1.597, 0.072]);
const SIDES = [['Left', 1], ['Right', -1]];
const HAND = {};      // per side: wrist, d, n, zl
const FINGERS = [['Index', 0.026, 0.092, [0.040, 0.024, 0.019], 0.0092], ['Middle', 0.009, 0.094, [0.044, 0.027, 0.020], 0.0095], ['Ring', -0.008, 0.092, [0.040, 0.025, 0.019], 0.0090], ['Pinky', -0.024, 0.086, [0.032, 0.019, 0.016], 0.0078]];
const FPOS = {};      // finger joint positions per side/finger: [j1,j2,j3,tip], dirs
SIDES.forEach(([nm, s]) => {
  addJ(nm + 'Shoulder', 'Spine2', [0.04 * s, 1.395, 0.0]);
  const sh = [0.165 * s, 1.38, -0.005]; addJ(nm + 'Arm', nm + 'Shoulder', sh);
  const el = [sh[0] + 0.28 * Math.sin(0.436) * s, sh[1] - 0.28 * Math.cos(0.436), sh[2] + 0.006]; addJ(nm + 'ForeArm', nm + 'Arm', el);
  const wr = [el[0] + 0.25 * Math.sin(0.52) * s, el[1] - 0.25 * Math.cos(0.52), el[2] + 0.02]; addJ(nm + 'Hand', nm + 'ForeArm', wr);
  const d = norm([0.5 * s, -0.866, 0.03]), n = norm([-0.866 * s, -0.5, 0]), zl = [0, 0, 1];
  HAND[nm] = { wrist: wr, d, n, zl, s };
  FINGERS.forEach(([fn, zo, base, lens, rad]) => {
    let p = add(add(wr, mul(d, base)), mul(zl, zo)), dir = d; const pts = [p], dirs = [];
    [0.15, 0.30, 0.34].forEach((cur, i) => { dir = norm(add(mul(dir, Math.cos(cur)), mul(n, Math.sin(cur)))); dirs.push(dir); p = add(p, mul(dir, lens[i])); pts.push(p); });
    FPOS[nm + fn] = { pts, dirs, rad };
    for (let i = 0; i < 3; i++) addJ(nm + 'Hand' + fn + (i + 1), i ? nm + 'Hand' + fn + i : nm + 'Hand', pts[i]);
  });
  { // thumb
    let dir = norm(add(add(mul(d, 0.55), mul(zl, 0.75)), mul(n, 0.12))), p = add(add(add(wr, mul(d, 0.022)), mul(zl, 0.030)), mul(n, 0.006)); const pts = [p], dirs = [], lens = [0.036, 0.030, 0.026];
    [0.1, 0.2, 0.2].forEach((cur, i) => { dir = norm(add(mul(dir, Math.cos(cur)), mul(n, Math.sin(cur)))); dirs.push(dir); p = add(p, mul(dir, lens[i])); pts.push(p); });
    FPOS[nm + 'Thumb'] = { pts, dirs, rad: 0.0105 };
    for (let i = 0; i < 3; i++) addJ(nm + 'HandThumb' + (i + 1), i ? nm + 'HandThumb' + i : nm + 'Hand', pts[i]);
  }
  const hp = [0.095 * s, 0.90, 0.0]; addJ(nm + 'UpLeg', 'Hips', hp);
  const kn = [0.098 * s, 0.50, 0.012]; addJ(nm + 'Leg', nm + 'UpLeg', kn);
  const an = [0.100 * s, 0.085, -0.004]; addJ(nm + 'Foot', nm + 'Leg', an);
  addJ(nm + 'ToeBase', nm + 'Foot', [0.100 * s, 0.040, 0.125]);
});
// hair chains: parented to the head, simulated at runtime
const HAIR_CHAINS = [];   // {name, pts[4]}
const SBONES = [0.40, 0.56, 0.72, 0.88];

/* ---------------- torso profile (also used to place hair) ---------------- */
const TORSO = [[0.80, 0.150, 0.098, 0], [0.86, 0.168, 0.108, 0], [0.93, 0.178, 0.112, -0.002], [1.00, 0.162, 0.102, 0], [1.07, 0.138, 0.093, 0], [1.15, 0.140, 0.097, 0.002], [1.23, 0.150, 0.108, 0.006], [1.30, 0.153, 0.098, 0.004], [1.36, 0.150, 0.090, 0.002], [1.40, 0.118, 0.075, 0.004], [1.43, 0.072, 0.062, 0.005], [1.47, 0.064, 0.058, 0.006]];
function torsoAt(y) {
  if (y <= TORSO[0][0]) return TORSO[0].slice(1);
  for (let i = 0; i < TORSO.length - 1; i++) { const a = TORSO[i], b = TORSO[i + 1]; if (y <= b[0]) { const t = (y - a[0]) / (b[0] - a[0]); return [mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3], b[3], t)]; } }
  return TORSO[TORSO.length - 1].slice(1);
}
const bustBump = (x, y) => 0.022 * Math.exp(-Math.pow((Math.abs(x) - 0.068) / 0.04, 2)) * Math.exp(-Math.pow((y - 1.235) / 0.04, 2));

/* ---------------- mesh container ---------------- */
class Mesh {
  constructor(name, mat) { this.name = name; this.mat = mat; this.pos = []; this.uv = []; this.col = []; this.jw = []; this.anc = []; this.idx = []; }
  get n() { return this.pos.length / 3; }
  v(p, uv, col, jw, anc) { this.pos.push(p[0], p[1], p[2]); this.uv.push(uv ? uv[0] : 0, uv ? uv[1] : 0); this.col.push(...(col || [255, 255, 255, 255])); this.jw.push(jw && jw.length ? jw : [[0, 1]]); this.anc.push(anc || null); return this.n - 1; }
  tri(a, b, c) { this.idx.push(a, b, c); }
  finalize() {
    const n = this.n, nrm = new Float32Array(n * 3);
    for (let t = 0; t < this.idx.length; t += 3) {
      let [a, b, c] = [this.idx[t], this.idx[t + 1], this.idx[t + 2]];
      const pa = this.pos.slice(a * 3, a * 3 + 3), pb = this.pos.slice(b * 3, b * 3 + 3), pc = this.pos.slice(c * 3, c * 3 + 3);
      let nn = cross(sub(pb, pa), sub(pc, pa));
      const an = [this.anc[a], this.anc[b], this.anc[c]];
      if (an[0] && an[1] && an[2]) {
        const ctr = mul(add(add(pa, pb), pc), 1 / 3), ac = mul(add(add(an[0], an[1]), an[2]), 1 / 3);
        if (dot(nn, sub(ctr, ac)) < 0) { const tmp = b; b = c; c = tmp; this.idx[t + 1] = b; this.idx[t + 2] = c; nn = mul(nn, -1); }
      }
      for (const k of [a, b, c]) { nrm[k * 3] += nn[0]; nrm[k * 3 + 1] += nn[1]; nrm[k * 3 + 2] += nn[2]; }
    }
    if (this.seamPairs) this.seamPairs.forEach(([p, q]) => { for (let k = 0; k < 3; k++) { const s = nrm[p * 3 + k] + nrm[q * 3 + k]; nrm[p * 3 + k] = s; nrm[q * 3 + k] = s; } });
    for (let i = 0; i < n; i++) { const l = Math.hypot(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]) || 1; nrm[i * 3] /= l; nrm[i * 3 + 1] /= l; nrm[i * 3 + 2] /= l; }
    this.nrm = nrm;
    this.J = new Uint8Array(n * 4); this.W = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const m = {}; this.jw[i].forEach(([j, w]) => { m[j] = (m[j] || 0) + w; });
      let arr = Object.entries(m).map(([j, w]) => [+j, w]).filter(x => x[1] > 1e-6).sort((x, y) => y[1] - x[1]).slice(0, 4); if (!arr.length) arr = [[0, 1]]; const sum = arr.reduce((s, x) => s + x[1], 0) || 1;
      arr.forEach(([j, w], k) => { this.J[i * 4 + k] = j; this.W[i * 4 + k] = w / sum; });
    }
  }
}

/* rings -> closed surface */
function loft(mesh, rings, sides, o) {
  o = o || {}; const base = mesh.n;
  rings.forEach((r, ri) => {
    for (let k = 0; k < sides; k++) {
      const ph = k / sides * TAU; let p = add(add(r.c, mul(r.e1, r.a * Math.sin(ph))), mul(r.e2, r.b * Math.cos(ph)));
      if (o.disp) p = o.disp(p, ph, ri, r);
      const w = typeof r.w === 'function' ? r.w(p) : r.w;
      mesh.v(p, o.uv ? o.uv(ph, ri, rings.length) : null, typeof r.col === 'function' ? r.col(p, ph) : r.col, w, r.c);
    }
  });
  for (let ri = 0; ri < rings.length - 1; ri++) for (let k = 0; k < sides; k++) {
    const k2 = (k + 1) % sides, a0 = base + ri * sides + k, a1 = base + ri * sides + k2, b0 = base + (ri + 1) * sides + k, b1 = base + (ri + 1) * sides + k2;
    mesh.tri(a0, b0, a1); mesh.tri(a1, b0, b1);
  }
  const cap = (ri, rev) => { const r = rings[ri], c = mesh.v(r.c, null, typeof r.col === 'function' ? r.col(r.c, 0) : r.col, typeof r.w === 'function' ? r.w(r.c) : r.w, r.c); for (let k = 0; k < sides; k++) { const a = base + ri * sides + k, b = base + ri * sides + (k + 1) % sides; rev ? mesh.tri(c, b, a) : mesh.tri(c, a, b); } };
  if (o.capStart) cap(0, false); if (o.capEnd) cap(rings.length - 1, true);
}
/* frames along a polyline */
function framesAlong(pts) {
  return pts.map((p, i) => {
    const dir = norm(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]));
    const e1 = norm(cross([0, 0, 1], dir)), e2 = cross(dir, e1); return { dir, e1, e2 };
  });
}

/* ---------------- colours ---------------- */
const WHITE = [255, 255, 255, 255];
const SKIN = [0.94, 0.76, 0.64];

/* ---------------- materials ---------------- */
const MATS = [];
const mat = (name, o) => { MATS.push(Object.assign({ name }, o)); return MATS.length - 1; };
const M_FACE = mat('skin_face', { tex: 'face', factor: [1, 1, 1, 1] });
const M_SKIN = mat('skin_body', { factor: [SKIN[0], SKIN[1], SKIN[2], 1] });
const M_EYE = mat('eye', { tex: 'eye', factor: [1, 1, 1, 1] });
const M_HAIR = mat('hair', { tex: 'hair', factor: [0.36, 0.21, 0.12, 1], mask: true });
const M_SCALP = mat('hair_scalp', { tex: 'scalp', factor: [0.36, 0.21, 0.12, 1], mask: true });
const M_TOP = mat('top', { factor: [0.93, 0.87, 0.78, 1] });
const M_PANTS = mat('pants', { factor: [0.20, 0.25, 0.36, 1] });
const M_SHOES = mat('shoes', { factor: [0.95, 0.94, 0.92, 1] });
const M_SCARF = mat('scarf', { factor: [0.90, 0.28, 0.46, 1] });

const meshes = [];

/* ---------------- sweater (torso + sleeves) ---------------- */
function torsoWeights(p) {
  const y = p[1], x = p[0], nodes = [['Hips', 0.90], ['Spine', 1.04], ['Spine1', 1.17], ['Spine2', 1.30], ['Neck', 1.42]]; let w = [];
  if (y <= nodes[0][1]) w = [[JI.Hips, 1]]; else if (y >= nodes[4][1]) w = [[JI.Neck, 1]];
  else for (let i = 0; i < 4; i++) if (y <= nodes[i + 1][1]) { const t = (y - nodes[i][1]) / (nodes[i + 1][1] - nodes[i][1]); w = [[JI[nodes[i][0]], 1 - t], [JI[nodes[i + 1][0]], t]]; break; }
  const t = sst(0.10, 0.165, Math.abs(x)) * sst(1.26, 1.34, y), side = x >= 0 ? 'Left' : 'Right';
  if (t > 0.001) w = w.map(([j, k]) => [j, k * (1 - 0.85 * t)]).concat([[JI[side + 'Arm'], 0.55 * t], [JI[side + 'Shoulder'], 0.30 * t]]);
  // legs pull a little at the hips
  const lt = sst(0.93, 0.80, y) * sst(0.02, 0.10, Math.abs(x)); if (lt > 0.001) { const sd = x >= 0 ? 'Left' : 'Right'; w = w.map(([j, k]) => [j, k * (1 - 0.7 * lt)]).concat([[JI[sd + 'UpLeg'], 0.7 * lt]]); }
  return w;
}
{
  const m = new Mesh('sweater', M_TOP), rings = [], ys = [0.875, 0.90, 0.94, 0.99, 1.04, 1.10, 1.17, 1.23, 1.29, 1.34, 1.38, 1.41, 1.43, 1.455, 1.47];
  ys.forEach(y => {
    const [a, b, zc] = torsoAt(y), hem = y < 0.92 ? 0.84 : 1;
    rings.push({ c: [0, y, zc], e1: [1, 0, 0], e2: [0, 0, 1], a: a + (y > 1.41 ? 0.012 : 0.004), b: b + (y > 1.41 ? 0.012 : 0.004), w: p => torsoWeights(p), col: () => [Math.round(255 * hem), Math.round(255 * hem), Math.round(255 * hem), 255] });
  });
  loft(m, rings, 44, { capStart: true, capEnd: true, disp: p => { if (p[2] > 0.02) p[2] += bustBump(p[0], p[1]); return p; } });
  meshes.push(m);
  SIDES.forEach(([nm, s]) => {
    const S = J[JI[nm + 'Arm']].pos, E = J[JI[nm + 'ForeArm']].pos, W = J[JI[nm + 'Hand']].pos;
    const pts = [add(S, [-0.012 * s, 0.025, 0]), S, mix3(S, E, 0.5), E, mix3(E, W, 0.5), add(W, mul(norm(sub(W, E)), -0.012)), add(W, mul(norm(sub(W, E)), 0.012))];
    const us = [0, 0.1, 0.55, 1, 1.5, 1.92, 2.0], rad = [0.040, 0.056, 0.050, 0.043, 0.040, 0.034, 0.032];
    const fr = framesAlong(pts), sm = new Mesh('sleeve' + nm, M_TOP), rg = pts.map((p, i) => {
      const u = us[i], wArm = sst(0, 0.3, u) * (1 - sst(0.8, 1.2, u)), wFore = sst(0.8, 1.2, u), sh = 1 - sst(0, 0.3, u);
      return { c: p, e1: fr[i].e1, e2: fr[i].e2, a: rad[i], b: rad[i] * 0.94, w: [[JI[nm + 'Arm'], wArm], [JI[nm + 'ForeArm'], wFore], [JI[nm + 'Shoulder'], sh * 0.6], [JI.Spine2, sh * 0.4]], col: u > 1.9 ? [190, 190, 190, 255] : WHITE };
    });
    loft(sm, rg, 22, { capStart: true, capEnd: true }); meshes.push(sm);
  });
}
function mix3(a, b, t) { return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)]; }

/* ---------------- jeans ---------------- */
SIDES.forEach(([nm, s]) => {
  const H = J[JI[nm + 'UpLeg']].pos, K = J[JI[nm + 'Leg']].pos, A = J[JI[nm + 'Foot']].pos;
  const table = [[0.93, 0.100, 0.104], [0.84, 0.093, 0.098], [0.72, 0.078, 0.082], [0.60, 0.063, 0.068], [0.50, 0.057, 0.062], [0.40, 0.058, 0.066], [0.30, 0.054, 0.058], [0.20, 0.051, 0.054], [0.11, 0.050, 0.052]];
  const m = new Mesh('jeans' + nm, M_PANTS), rg = table.map(([y, a, b]) => {
    const u = y > 0.5 ? (0.93 - y) / 0.43 : 1 + (0.5 - y) / 0.415, t = clamp((0.90 - y) / 0.40, 0, 1.4), xc = mix(H[0], K[0], clamp(t, 0, 1)) , zc = y > 0.5 ? mix(H[2], K[2], clamp(t, 0, 1)) : mix(K[2], A[2], clamp((0.5 - y) / 0.415, 0, 1)) - (y < 0.45 ? 0.004 : 0);
    const xx = y > 0.5 ? xc : mix(K[0], A[0], clamp((0.5 - y) / 0.415, 0, 1));
    const wUp = (1 - sst(0.8, 1.2, u)), wLeg = sst(0.8, 1.2, u) * (1 - sst(1.8, 2.05, u)), wFoot = sst(1.8, 2.05, u), wHip = 0.7 * (1 - sst(0, 0.3, u));
    return { c: [xx, y, zc], e1: [1, 0, 0], e2: [0, 0, 1], a, b, w: [[JI[nm + 'UpLeg'], wUp * (1 - wHip)], [JI.Hips, wHip], [JI[nm + 'Leg'], wLeg], [JI[nm + 'Foot'], wFoot]], col: y < 0.13 ? [215, 215, 215, 255] : WHITE };
  });
  loft(m, rg, 26, { capStart: true, capEnd: true }); meshes.push(m);
});

/* ---------------- sneakers ---------------- */
SIDES.forEach(([nm, s]) => {
  const A = J[JI[nm + 'Foot']].pos, m = new Mesh('shoe' + nm, M_SHOES), zs = [-0.060, -0.045, -0.02, 0.02, 0.06, 0.10, 0.14, 0.175, 0.205, 0.218];
  const prof = z => { // [halfWidth, height, yOffset]
    if (z < 0.02) return [0.034 + 0.003 * sst(-0.06, 0.02, z), 0.075 - 0.01 * sst(-0.06, 0.02, z), 0];
    if (z < 0.12) return [mix(0.037, 0.046, sst(0.02, 0.12, z)), mix(0.065, 0.040, sst(0.02, 0.12, z)), 0];
    return [mix(0.046, 0.022, sst(0.12, 0.218, z)), mix(0.040, 0.020, sst(0.12, 0.218, z)), 0];
  };
  const rg = zs.map(z => {
    const [a, h] = prof(z), wToe = sst(0.07, 0.13, z);
    return { c: [A[0], h / 2 + 0.002, z], e1: [1, 0, 0], e2: [0, 1, 0], a: Math.max(a, 0.01), b: h / 2, w: [[JI[nm + 'Foot'], 1 - wToe], [JI[nm + 'ToeBase'], wToe]], col: p => (p[1] < 0.016 ? [235, 235, 235, 255] : WHITE) };
  });
  loft(m, rg, 20, { capStart: true, capEnd: true, disp: p => { p[1] = Math.max(p[1], 0.0); return p; } }); meshes.push(m);
});

/* ---------------- scarf ---------------- */
{
  const m = new Mesh('scarf', M_SCARF), rings = [], N = 36, C = [0, 1.425, 0.004], R = 0.082;
  for (let i = 0; i <= N; i++) {
    const t = i / N * TAU, c = [C[0] + Math.sin(t) * R, C[1] + 0.010 * Math.sin(t * 2) , C[2] + Math.cos(t) * R * 0.92], tan = [Math.cos(t), 0, -Math.sin(t) * 0.92], e1 = [0, 1, 0], e2 = norm(cross(tan, e1));
    rings.push({ c, e1, e2: [-e2[0], -e2[1], -e2[2]], a: 0.024, b: 0.026, w: [[JI.Neck, 0.6], [JI.Spine2, 0.4]], col: [255, 255, 255, 255] });
  }
  loft(m, rings.slice(0, N), 14, {});
  // close the ring: join last to first
  const base = 0; for (let k = 0; k < 14; k++) { const k2 = (k + 1) % 14, a0 = base + (N - 1) * 14 + k, a1 = base + (N - 1) * 14 + k2, b0 = base + k, b1 = base + k2; m.tri(a0, b0, a1); m.tri(a1, b0, b1); }
  // two hanging tails
  [[0.035, 0.0], [0.065, 0.0]].forEach(([xo], ti) => {
    const pts = [], rg = [];
    for (let i = 0; i <= 7; i++) { const y = 1.405 - i * 0.045, [a, b, zc] = torsoAt(y), zf = b * Math.sqrt(Math.max(0.05, 1 - Math.pow(xo / a, 2))) + zc + (y > 1.2 && y < 1.3 ? bustBump(xo, y) : 0) + 0.020; pts.push([xo * (ti ? 1.2 : 1), y, zf + ti * 0.012]); }
    const fr = framesAlong(pts); pts.forEach((p, i) => { const k = i / 7, wA = 1 - k; rg.push({ c: p, e1: [1, 0, 0], e2: [0, 0, 1], a: 0.030 - 0.004 * k, b: 0.007, w: [[JI.Spine2, 0.6 * wA + 0.3], [JI.Spine1, 0.4 * k + 0.1]], col: i > 5 ? [235, 235, 235, 255] : WHITE }); });
    loft(m, rg, 8, { capEnd: true, capStart: true });
  });
  meshes.push(m);
}

/* ---------------- neck ---------------- */
{
  const m = new Mesh('neck', M_SKIN), ys = [1.395, 1.42, 1.45, 1.48, 1.505, 1.53], rg = ys.map((y, i) => ({ c: [0, y, 0.004 + 0.010 * sst(1.42, 1.53, y)], e1: [1, 0, 0], e2: [0, 0, 1], a: [0.053, 0.050, 0.047, 0.046, 0.046, 0.046][i], b: [0.050, 0.048, 0.047, 0.047, 0.048, 0.049][i], w: [[JI.Neck, 1 - sst(1.46, 1.52, y)], [JI.Head, sst(1.46, 1.52, y)]], col: WHITE }));
  loft(m, rg, 24, { capStart: true, capEnd: true }); meshes.push(m);
}

/* ---------------- head ---------------- */
const NLON = 64, NLAT = 56;
const warpPhi = u => { const s = 2 * u - 1; return PI * (0.6 * s + 0.4 * s * s * s); };   // finer sampling at the face
const g2 = (x, y, cx, cy, sx, sy) => Math.exp(-Math.pow((x - cx) / sx, 2) - Math.pow((y - cy) / sy, 2));
function headPoint(th, ph) {
  let x = HR.x * Math.sin(th) * Math.sin(ph), y = HR.y * Math.cos(th), z = HR.z * Math.sin(th) * Math.cos(ph);
  const low = sst(0, -0.9, y / HR.y);
  x *= 1 - 0.20 * low; z *= 1 - 0.05 * low; if (y > 0.04) z *= 1 + 0.02 * sst(0.04, 0.1, y);      // jaw taper, slightly full forehead
  if (z > 0) {
    const f = sst(0.0, 0.035, z), ax = Math.abs(x); let d = 0;
    d += 0.011 * g2(x, y, 0, 0.012, 0.0055, 0.022) + 0.019 * g2(x, y, 0, -0.020, 0.0085, 0.0085) + 0.007 * g2(ax, y, 0.012, -0.018, 0.006, 0.007);
    d -= 0.0075 * g2(ax, y, 0.0315, 0.022, 0.0165, 0.011);
    d += 0.004 * g2(ax, y, 0.03, 0.043, 0.03, 0.007) + 0.006 * g2(ax, y, 0.040, -0.018, 0.022, 0.022);
    d += 0.007 * g2(x, y, 0, -0.046, 0.018, 0.0065) + 0.0075 * g2(x, y, 0, -0.062, 0.016, 0.007) + 0.006 * g2(x, y, 0, -0.088, 0.016, 0.014);
    z += d * f;
  }
  return [x, y, z];
}
const headWorld = p => [HEAD_C[0] + p[0], HEAD_C[1] + p[1], HEAD_C[2] + p[2]];
{
  const m = new Mesh('head', M_FACE); m.seamPairs = [];
  for (let j = 0; j <= NLAT; j++) {
    const th = j / NLAT * PI;
    for (let i = 0; i <= NLON; i++) { const u = i / NLON, ph = warpPhi(u); m.v(headWorld(headPoint(th, ph)), [u, j / NLAT], WHITE, [[JI.Head, 1]], HEAD_C); }
  }
  for (let j = 0; j < NLAT; j++) for (let i = 0; i < NLON; i++) { const a = j * (NLON + 1) + i, b = a + 1, c = a + NLON + 1, d = c + 1; m.tri(a, c, b); m.tri(b, c, d); }
  for (let j = 0; j <= NLAT; j++) m.seamPairs.push([j * (NLON + 1), j * (NLON + 1) + NLON]);
  meshes.push(m);
}
/* ears */
SIDES.forEach(([nm, s]) => {
  const m = new Mesh('ear' + nm, M_SKIN), c = [HEAD_C[0] + 0.0765 * s, HEAD_C[1] - 0.006, HEAD_C[2] - 0.008];
  for (let j = 0; j <= 10; j++) for (let i = 0; i < 12; i++) {
    const th = j / 10 * PI, ph = i / 12 * TAU, lx = 0.0042 * Math.sin(th) * Math.cos(ph), ly = 0.030 * Math.cos(th), lz = 0.018 * Math.sin(th) * Math.sin(ph);
    const rot = 0.25 * s, x = lx * Math.cos(rot) - lz * Math.sin(rot) * 0, z = lz, flare = 1 + 0.5 * Math.max(0, ly / 0.03) * 0;
    m.v([c[0] + x + 0.003 * s * (ly / 0.03) * (ly / 0.03) , c[1] + ly, c[2] + z * flare], null, WHITE, [[JI.Head, 1]], c);
  }
  for (let j = 0; j < 10; j++) for (let i = 0; i < 12; i++) { const a = j * 12 + i, b = j * 12 + (i + 1) % 12, c2 = (j + 1) * 12 + i, d = (j + 1) * 12 + (i + 1) % 12; m.tri(a, c2, b); m.tri(b, c2, d); }
  meshes.push(m);
});
/* eyes */
SIDES.forEach(([nm, s]) => {
  const m = new Mesh('eye' + nm, M_EYE), c = [HEAD_C[0] + 0.0315 * s, HEAD_C[1] + 0.022, HEAD_C[2] + 0.069], r = 0.0128, jn = JI[nm + 'Eye'];
  for (let j = 0; j <= 14; j++) for (let i = 0; i <= 16; i++) {
    const th = j / 14 * PI, ph = i / 16 * TAU, p = [r * Math.sin(th) * Math.sin(ph), r * Math.cos(th), r * Math.sin(th) * Math.cos(ph)];
    m.v([c[0] + p[0], c[1] + p[1], c[2] + p[2]], [0.5 + p[0] / (2 * r), 0.5 - p[1] / (2 * r)], WHITE, [[jn, 1]], c);
  }
  for (let j = 0; j < 14; j++) for (let i = 0; i < 16; i++) { const a = j * 17 + i, b = a + 1, c2 = a + 17, d = c2 + 1; m.tri(a, c2, b); m.tri(b, c2, d); }
  meshes.push(m);
});

/* ---------------- hands + fingers ---------------- */
SIDES.forEach(([nm, s]) => {
  const H = HAND[nm], m = new Mesh('hand' + nm, M_SKIN), wr = H.wrist, jH = JI[nm + 'Hand'];
  // palm
  const rg = [0, 0.3, 0.65, 1].map(t => { const c = add(wr, mul(H.d, 0.095 * t)); return { c: add(c, mul(H.zl, 0.003)), e1: H.zl, e2: H.n, a: mix(0.034, 0.040, t), b: mix(0.017, 0.013, t), w: [[jH, 1]], col: WHITE }; });
  loft(m, rg, 14, { capStart: true, capEnd: true });
  const fingerList = FINGERS.map(f => f[0]).concat(['Thumb']);
  fingerList.forEach(fn => {
    const F = FPOS[nm + fn], pts = F.pts, jn = [1, 2, 3].map(i => JI[nm + 'Hand' + fn + i]), poly = [], us = [];
    for (let seg = 0; seg < 3; seg++) for (const t of (seg === 2 ? [0, 0.5, 1] : [0, 0.5])) { poly.push(mix3(pts[seg], pts[seg + 1], t)); us.push(seg + t); }
    const rad = us.map(u => F.rad * (1 - 0.35 * (u / 3)) * (1 - 0.18 * Math.abs((u % 1) - 0.5) * 0) );
    const fr = poly.map((p, i) => { const dir = norm(sub(poly[Math.min(poly.length - 1, i + 1)], poly[Math.max(0, i - 1)])); const e1 = norm(cross(dir, H.n)), e2 = cross(e1, dir); return { e1, e2 }; });
    const rgf = poly.map((p, i) => {
      const u = us[i], w1 = (1 - sst(0.75, 1.25, u)), w2 = sst(0.75, 1.25, u) * (1 - sst(1.75, 2.25, u)), w3 = sst(1.75, 2.25, u), wh = 1 - sst(0, 0.35, u);
      return { c: p, e1: fr[i].e1, e2: fr[i].e2, a: rad[i], b: rad[i] * 0.9, w: [[jH, wh * 0.8], [jn[0], w1 * (1 - wh * 0.8)], [jn[1], w2], [jn[2], w3]], col: WHITE };
    });
    // rounded tip
    const last = poly[poly.length - 1], ld = norm(sub(poly[poly.length - 1], poly[poly.length - 2]));
    rgf.push({ c: add(last, mul(ld, rad[rad.length - 1] * 0.7)), e1: fr[fr.length - 1].e1, e2: fr[fr.length - 1].e2, a: rad[rad.length - 1] * 0.55, b: rad[rad.length - 1] * 0.5, w: [[jn[2], 1]], col: WHITE });
    loft(m, rgf, 8, { capStart: false, capEnd: true });
  });
  meshes.push(m);
});

/* ---------------- hair ---------------- */
const hairSkin = (s, chain) => {       // s: 0 scalp -> 1 tip
  if (!chain) return [[JI.Head, 1]];
  const w = [], head = 1 - sst(0.22, 0.42, s); w.push([JI.Head, head]);
  if (chain) { const names = chain.bones; for (let k = 0; k < 4; k++) { const c = SBONES[k], lo = k ? SBONES[k - 1] : 0.22, hi = k < 3 ? SBONES[k + 1] : 1.2; const wt = k === 0 ? sst(0.22, c, s) * (1 - sst(c, hi, s)) : sst(lo, c, s) * (1 - sst(c, hi, s)); w.push([JI[names[k]], wt + (k === 3 && s > SBONES[3] ? sst(SBONES[3], 1, s) * 0 : 0)]); } if (s > SBONES[3]) w.push([JI[names[3]], sst(SBONES[3], 1.0, s)]); }
  return w;
};
function headSurf(th, ph, k) { const p = headPoint(th, ph); return headWorld([p[0] * k, p[1] * k, p[2] * k]); }
function backProfile(y, layer) {
  const t = sst(1.38, 1.50, y), [aT, bT, zT] = torsoAt(Math.min(y, 1.40));
  const th = Math.acos(clamp((y - HEAD_C[1]) / HR.y, -0.95, 0.95)), hx = HR.x * Math.sin(th) * 1.075, hz = HR.z * Math.sin(th) * 1.07;
  const tx = aT * 1.05 + layer, tz = bT * 1.10 + 0.012 + layer;
  const useHead = sst(1.50, 1.56, y);
  return [mix(mix(tx, 0.07, 0.4 * 0), hx + layer, useHead * 1), mix(tz, hz + layer, useHead)];
}
const hairMesh = new Mesh('hair', M_HAIR), scalp = new Mesh('scalp', M_SCALP);
function ribbon(points, widths, ups, chain, jit) {
  const m = hairMesh, base = m.n, n = points.length;
  points.forEach((p, i) => {
    const t = i === 0 ? norm(sub(points[1], p)) : i === n - 1 ? norm(sub(p, points[n - 2])) : norm(sub(points[i + 1], points[i - 1]));
    const out = norm([p[0] * 1.0, (p[1] > 1.52 ? (p[1] - HEAD_C[1]) * 0.5 : 0), p[2] - (p[1] > 1.52 ? HEAD_C[2] : 0)]);
    let side = norm(cross(t, out)); const w = widths[i], s = i / (n - 1);
    for (let k = 0; k <= 3; k++) {
      const u = k / 3, off = (u - 0.5) * w, curve = 0.006 * (1 - Math.pow(2 * u - 1, 2));
      m.v(add(add(p, mul(side, off)), mul(out, curve)), [u, s], [255, 255, 255, 255], hairSkin(s, chain), null);
    }
  });
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < 3; k++) { const a = base + i * 4 + k, b = a + 1, c = a + 4, d = c + 1; m.tri(a, c, b); m.tri(b, c, d); }
}
// back locks (8 simulated chains, 3 layers)
const CH_BACK = [];
for (let c = 0; c < 8; c++) {
  const psi = (-0.62 + c * (1.24 / 7)) * PI * 0.55, pts = [], yEnd = 1.12 + rnd() * 0.06;
  for (let i = 0; i <= 12; i++) { const s = i / 12, y = mix(1.62, yEnd, s), [ax, bz] = backProfile(y, 0.0); pts.push([ax * Math.sin(psi), y, -bz * Math.cos(psi) + 0.0]); }
  const bones = []; SBONES.forEach((sb, k) => { const bi = Math.round(sb * 12), p = pts[bi]; const nm = 'Hair_B' + c + '_' + k; addJ(nm, k ? 'Hair_B' + c + '_' + (k - 1) : 'Head', p); bones.push(nm); });
  CH_BACK.push({ psi, bones });
}
const CH_SIDE = [];
[1, -1].forEach(sg => {
  const pts = []; for (let i = 0; i <= 12; i++) { const s = i / 12, y = mix(1.64, 1.20, s); let x, z; if (y > 1.52) { const q = headSurf(Math.acos(clamp((y - HEAD_C[1]) / HR.y, -0.95, 0.95)), sg * 1.05, 1.07); x = q[0]; z = q[2]; } else { const [a, b, zc] = torsoAt(Math.min(y, 1.40)); x = sg * 0.101; z = Math.max(0.03, b * Math.sqrt(Math.max(0.04, 1 - Math.pow(0.101 / a, 2))) + zc + (y < 1.3 && y > 1.18 ? bustBump(0.1, y) : 0) + 0.02); } pts.push([x, y, z]); }
  const bones = []; SBONES.forEach((sb, k) => { const nm = 'Hair_S' + (sg > 0 ? 'L' : 'R') + '_' + k; addJ(nm, k ? 'Hair_S' + (sg > 0 ? 'L' : 'R') + '_' + (k - 1) : 'Head', pts[Math.round(sb * 12)]); bones.push(nm); });
  CH_SIDE.push({ sg, pts, bones });
});
function buildHair() {
  // back layers
  [0, 0.011, 0.022].forEach((layer, li) => {
    const count = li === 1 ? 17 : 16;
    for (let n = 0; n < count; n++) {
      const f = (n + (li === 1 ? 0.5 : 0)) / (count - 1), psi = (-0.66 + f * 1.32) * PI * 0.55, ch = CH_BACK[clamp(Math.round(f * 7), 0, 7)];
      const yEnd = 1.08 + rnd() * 0.16 - li * 0.02, y0 = 1.60 + rnd() * 0.03, pts = [], wd = [];
      for (let i = 0; i <= 14; i++) { const s = i / 14, y = mix(y0, yEnd, s), [ax, bz] = backProfile(y, layer), wob = 0.006 * Math.sin(s * 9 + n * 1.7), pp = psi + wob * 3; pts.push([ax * Math.sin(pp), y, -bz * Math.cos(pp)]); wd.push(mix(0.085, 0.040, s * s)); }
      ribbon(pts, wd, null, ch);
    }
  });
  // face-framing locks
  CH_SIDE.forEach(ch => {
    [0, 0.010].forEach((layer, li) => {
      for (let n = 0; n < 3; n++) {
        const pts = [], wd = [];
        ch.pts.forEach((p, i) => { const s = i / 12; pts.push([p[0] + ch.sg * (layer + n * 0.004), p[1] - (n === 2 ? s * 0.06 : 0), p[2] + layer * 0.6 + n * 0.006 + 0.002 * Math.sin(s * 8 + n)]); wd.push(mix(0.060, 0.026, s * s)); });
        ribbon(pts, wd, null, ch);
      }
    });
  });
  // fringe / bangs: sweep across the forehead
  for (let n = 0; n < 9; n++) {
    const phi = (-0.62 + n * 0.155) * 1.0, pts = [], wd = [];
    for (let i = 0; i <= 10; i++) { const s = i / 10, th = mix(0.10 * PI, 0.30 * PI + 0.03 * n * 0, s), ph = phi + s * s * (0.55 + 0.1 * n / 9) * (phi > -0.2 ? 1 : 0.5), q = headSurf(th, ph, 1.085 + 0.012 * Math.sin(s * PI)); pts.push(q); wd.push(mix(0.040, 0.020, s)); }
    ribbon(pts, wd, null, null);
  }
  // scalp cap with painted hairline
  const NL = 40, NA = 48;
  for (let j = 0; j <= NL; j++) for (let i = 0; i <= NA; i++) {
    const th = j / NL * 0.93 * PI, ph = (i / NA - 0.5) * TAU, p = headPoint(th, ph), k = 1.055 + 0.025 * Math.exp(-Math.pow(th / 0.5, 2)) + 0.012 * Math.sin(ph * 2) * 0;
    scalp.v(headWorld([p[0] * k, p[1] * k, p[2] * k]), [i / NA, j / NL / 0.93], WHITE, [[JI.Head, 1]], HEAD_C);
  }
  for (let j = 0; j < NL; j++) for (let i = 0; i < NA; i++) { const a = j * (NA + 1) + i, b = a + 1, c = a + NA + 1, d = c + 1; scalp.tri(a, c, b); scalp.tri(b, c, d); }
  scalp.seamPairs = []; for (let j = 0; j <= NL; j++) scalp.seamPairs.push([j * (NA + 1), j * (NA + 1) + NA]);
}
buildHair();
meshes.push(scalp, hairMesh);

/* ---------------- textures ---------------- */
function paintFace(W, H) {
  const buf = Buffer.alloc(W * H * 4);
  for (let j = 0; j < H; j++) {
    const th = (j + 0.5) / H * PI;
    for (let i = 0; i < W; i++) {
      const u = (i + 0.5) / W, ph = warpPhi(u), P = headPoint(th, ph), x = P[0], y = P[1], z = P[2], ax = Math.abs(x);
      let c = [0.94, 0.76, 0.64];
      const face = z > 0.0 ? 1 : 0, mixc = (col, a) => { c = [mix(c[0], col[0], a), mix(c[1], col[1], a), mix(c[2], col[2], a)]; };
      if (face) {
        mixc([0.97, 0.82, 0.70], 0.35 * sst(0.0, 0.07, y) * g2(x, y, 0, 0.06, 0.05, 0.05));                      // forehead light
        mixc([0.95, 0.52, 0.52], 0.30 * g2(ax, y, 0.040, -0.018, 0.022, 0.020));                                // blush
        mixc([0.93, 0.55, 0.52], 0.22 * g2(x, y, 0, -0.022, 0.009, 0.008));                                     // nose tip
        mixc([0.78, 0.55, 0.50], 0.20 * g2(ax, y, 0.0315, 0.006, 0.014, 0.007));                                // under-eye
        mixc([0.80, 0.56, 0.50], 0.18 * g2(ax, y, 0.030, 0.037, 0.018, 0.005));                                 // lid crease
        // eyeliner (upper lid) with a little wing
        const cx = 0.0315, dx = ax - cx, dy = y - 0.022, r = Math.hypot(dx, dy);
        if (dy > -0.003) mixc([0.13, 0.07, 0.06], 0.95 * sst(0.0013, 0.0004, Math.abs(r - 0.0112)) );
        if (dx > 0.007 && dx < 0.024) { const ly = 0.0225 + (dx - 0.007) * 0.45; mixc([0.13, 0.07, 0.06], 0.9 * sst(0.0013, 0.0003, Math.abs(y - ly)) * sst(0.026, 0.020, dx)); }
        if (dy < 0.0 && dy > -0.012) mixc([0.45, 0.30, 0.26], 0.35 * sst(0.0008, 0.0002, Math.abs(r - 0.0118)));
        // eyebrows
        const bx = ax - 0.014; if (bx > 0 && bx < 0.046) { const bt = bx / 0.046, by = 0.050 + 0.011 * Math.sin(bt * PI * 0.78) + 0.002 * bt, th2 = mix(0.0034, 0.0016, Math.pow(bt, 1.4)) * (0.8 + 0.4 * Math.sin(bt * PI)); const dd = Math.abs(y - by); const hair = 0.8 + 0.2 * Math.sin(i * 1.9 + j * 0.7); mixc([0.27, 0.16, 0.10], 0.88 * sst(th2, th2 * 0.35, dd) * hair); }
        // lips
        const lm = -0.0545, lx = x, lw = 0.0235;
        if (Math.abs(lx) < lw) { const t = Math.abs(lx) / lw, up = lm + 0.0072 * Math.pow(1 - t * t, 0.8) - 0.0014 * Math.exp(-Math.pow(lx / 0.004, 2)), lo = lm - 0.0098 * Math.pow(1 - t * t, 0.85); if (y < up + 0.0004 && y > lo - 0.0004) { const inside = Math.min(sst(up + 0.0004, up - 0.0003, y), sst(lo - 0.0004, lo + 0.0003, y)); const lc = y > lm ? [0.74, 0.28, 0.34] : [0.82, 0.36, 0.42]; mixc(lc, 0.95 * inside); if (y < lm) mixc([0.96, 0.62, 0.62], 0.35 * g2(x, y, 0, lm - 0.0055, 0.011, 0.0028)); mixc([0.45, 0.14, 0.18], 0.75 * sst(0.0006, 0.0001, Math.abs(y - lm)) * inside); } }
        // nostrils and philtrum shadow
        mixc([0.40, 0.20, 0.18], 0.85 * g2(ax, y, 0.0072, -0.0235, 0.0026, 0.0016));
        mixc([0.84, 0.60, 0.54], 0.12 * g2(x, y, 0, -0.039, 0.006, 0.006));
      }
      const o = (j * W + i) * 4; buf[o] = clamp(Math.round(c[0] * 255), 0, 255); buf[o + 1] = clamp(Math.round(c[1] * 255), 0, 255); buf[o + 2] = clamp(Math.round(c[2] * 255), 0, 255); buf[o + 3] = 255;
    }
  }
  return png(W, H, buf);
}
function paintEye(S) {
  const buf = Buffer.alloc(S * S * 4);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const x = (i + 0.5) / S - 0.5, y = (j + 0.5) / S - 0.5, r = Math.hypot(x, y), a = Math.atan2(y, x);
    let c = [0.96, 0.95, 0.94]; c = [c[0] - 0.12 * sst(0.3, 0.5, r), c[1] - 0.16 * sst(0.3, 0.5, r), c[2] - 0.15 * sst(0.3, 0.5, r)];
    if (r < 0.245) {
      const streak = 0.5 + 0.5 * Math.sin(a * 38 + Math.sin(a * 7) * 2), k = sst(0.245, 0.10, r);
      const ir = [mix(0.30, 0.58, streak * k), mix(0.17, 0.36, streak * k), mix(0.08, 0.17, streak * k)];
      const limb = sst(0.19, 0.245, r); let ic = [mix(ir[0], 0.10, limb), mix(ir[1], 0.06, limb), mix(ir[2], 0.04, limb)];
      if (r < 0.095) ic = [0.03, 0.02, 0.02];
      const edge = sst(0.245, 0.235, r); c = [mix(c[0], ic[0], edge), mix(c[1], ic[1], edge), mix(c[2], ic[2], edge)];
    }
    const o = (j * S + i) * 4; buf[o] = Math.round(c[0] * 255); buf[o + 1] = Math.round(c[1] * 255); buf[o + 2] = Math.round(c[2] * 255); buf[o + 3] = 255;
  }
  return png(S, S, buf);
}
function paintHairCards(W, H) {
  const buf = Buffer.alloc(W * H * 4), strand = []; for (let i = 0; i < W; i++) strand.push(0.62 + 0.38 * rnd());
  const gap = []; for (let i = 0; i < W; i++) gap.push(rnd());
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = (i + 0.5) / W, v = (j + 0.5) / H, edge = sst(0.0, 0.16, u) * sst(1.0, 0.84, u), tip = sst(1.0, 0.72, v);
    const nz = 0.5 + 0.5 * Math.sin(v * (8 + gap[i] * 10) + gap[i] * 40), cut = gap[i] > 0.78 - 0.3 * edge * 0 ? 0.0 : 1.0;
    const alpha = (edge * (0.55 + 0.45 * tip) > 0.35 + 0.35 * (1 - tip) * gap[(i + 3) % W]) && (gap[i] < 0.88 - 0.25 * (1 - tip)) ? 255 : 0;
    const lum = (strand[i] * (0.8 + 0.2 * nz)) * (0.7 + 0.3 * sst(0, 0.35, v)) + 0.12 * sst(0.55, 0.9, v) * strand[(i + 7) % W];
    const o = (j * W + i) * 4, g = clamp(Math.round(lum * 255), 0, 255); buf[o] = g; buf[o + 1] = g; buf[o + 2] = g; buf[o + 3] = alpha;
  }
  return png(W, H, buf);
}
function hairlineTheta(ph) {
  const a = Math.abs(((ph + PI) % TAU + TAU) % TAU - PI), tab = [[0, 0.215], [0.7, 0.27], [1.3, 0.45], [1.75, 0.62], [2.6, 0.80], [PI, 0.87]];
  for (let i = 0; i < tab.length - 1; i++) if (a <= tab[i + 1][0]) { const t = (a - tab[i][0]) / (tab[i + 1][0] - tab[i][0]); return mix(tab[i][1], tab[i + 1][1], t * t * (3 - 2 * t)) * PI; }
  return 0.87 * PI;
}
function paintScalp(W, H) {
  const buf = Buffer.alloc(W * H * 4), nzs = []; for (let i = 0; i < 4096; i++) nzs.push(rnd());
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = (i + 0.5) / W, v = (j + 0.5) / H * 0.93, ph = (u - 0.5) * TAU, th = v * PI, hl = hairlineTheta(ph);
    const part = 0.10, inHair = th < hl, partLine = Math.abs(ph - part) < 0.012 && th < hl * 0.92;
    const stripe = nzs[Math.floor((ph + 4) * 150 + Math.sin(th * 5) * 8) & 4095], lum = (0.70 + 0.30 * stripe) * (0.78 + 0.22 * sst(0.1, 0.9, th / Math.max(hl, 0.1)));
    const o = (j * W + i) * 4, g = clamp(Math.round((partLine ? 0.3 : lum) * 255), 0, 255), alpha = inHair && (th < hl - 0.012 || stripe > 0.5) ? 255 : 0;
    buf[o] = g; buf[o + 1] = g; buf[o + 2] = g; buf[o + 3] = alpha;
  }
  return png(W, H, buf);
}

/* ---------------- animations ---------------- */
const L1 = 0.40, L2 = 0.415, STAND_HIP = 0.90;
function legIK(tz, ty) {
  let d = Math.hypot(tz, ty); const md = (L1 + L2) * 0.9995; if (d > md) { const s = md / d; tz *= s; ty *= s; d = md; }
  const al = Math.atan2(tz, -ty), g = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1)), ka = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
  return { phiT: al + g, beta: PI - ka };
}
const minJerk = s => 10 * s ** 3 - 15 * s ** 4 + 6 * s ** 5;
function footTraj(q, P) {   // q in [0,1) per foot, returns {tz, ya, pitch}
  const ds = P.ds;
  if (q < ds) {
    const s = q / ds, tz = P.zf - (P.zf + P.zb) * s;
    const pitch = s < 0.25 ? mix(-0.20, 0, s / 0.25) : s < 0.6 ? 0 : mix(0, P.toe, ((s - 0.6) / 0.4) ** 1.5);
    const ya = 0.085 + (pitch > 0 ? 0.13 * Math.sin(pitch) : 0.055 * Math.sin(-pitch));
    return { tz, ya, pitch, stance: true };
  }
  const s = (q - ds) / (1 - ds), e = minJerk(s), tz = -P.zb + (P.zf + P.zb) * e;
  const yTo = 0.085 + 0.13 * Math.sin(P.toe), yHs = 0.085 + 0.055 * Math.sin(0.2);
  const ya = mix(yTo, yHs, s) + P.clear * Math.sin(PI * s) ** 1.2, pitch = P.toe * (1 - s) ** 2 + (-0.2) * (1 - (1 - s) ** 2) + P.swingPitch * Math.sin(PI * s);
  return { tz, ya, pitch, stance: false };
}
function gaitFrame(p, P) {
  const out = {}, hipY = P.H + P.bob * Math.cos(4 * PI * (p - P.bobPhase)) * (P.runBob ? -1 : 1);
  const R = {};
  [['Left', 0], ['Right', 0.5]].forEach(([nm, off]) => {
    const q = (p + off) % 1, f = footTraj(q, P), ik = legIK(f.tz, f.ya - hipY);
    const thT = -ik.phiT, thK = ik.beta, foot = f.pitch, thA = foot - (thT + thK);
    R[nm] = { up: eul(thT + (P.lean ? 0 : 0), 0, (nm === 'Left' ? 1 : -1) * 0.02), leg: eul(thK, 0, 0), foot: eul(thA, 0, 0), toe: eul(f.stance ? -Math.max(0, foot) * 0.9 : 0.1, 0, 0), phiT: ik.phiT };
  });
  const c = Math.cos(2 * PI * p), s2 = Math.sin(2 * PI * p);
  const rot = {};
  rot.Hips = eul(P.lean * 0.4 + 0.02 * Math.cos(4 * PI * p), -P.twist * c, P.roll * Math.sin(2 * PI * p));
  rot.Spine = eul(P.lean * 0.7, P.twist * 0.5 * c, -P.roll * 0.5 * Math.sin(2 * PI * p));
  rot.Spine1 = eul(P.lean * 0.5, P.twist * 0.8 * c, 0); rot.Spine2 = eul(P.lean * 0.3, P.twist * 0.9 * c, 0);
  rot.Neck = eul(-P.lean * 0.5, -P.twist * 0.5 * c, 0); rot.Head = eul(-P.lean * 0.4 + 0.012 * Math.sin(4 * PI * p), -P.twist * 0.4 * c, 0);
  ['Left', 'Right'].forEach(nm => {
    const sg = nm === 'Left' ? 1 : -1, ph = sg * P.armSwing * c, fw = -ph / P.armSwing;     // fw>0 arm forward
    rot[nm + 'Shoulder'] = eul(0, 0, 0); rot[nm + 'Arm'] = eul(ph, 0, 0);
    rot[nm + 'ForeArm'] = eul(-(P.elbow + P.elbowSwing * (fw * 0.5 + 0.5)), 0, 0); rot[nm + 'Hand'] = eul(0.05 * c * sg, 0, 0);
    rot[nm + 'UpLeg'] = R[nm].up; rot[nm + 'Leg'] = R[nm].leg; rot[nm + 'Foot'] = R[nm].foot; rot[nm + 'ToeBase'] = R[nm].toe;
  });
  return { rot, hips: [0, hipY + 0.05, 0] };
}
function fingerCurl(rot, amt, t) {
  SIDES.forEach(([nm]) => {
    const H = HAND[nm];
    ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb'].forEach((fn, fi) => {
      const F = FPOS[nm + fn];
      for (let i = 0; i < 3; i++) { const ax = norm(cross(F.dirs[i], H.n)); const a = amt * (fn === 'Thumb' ? 0.4 : 1) * (0.7 + 0.15 * i) + 0.04 * Math.sin(t + fi); rot[nm + 'Hand' + fn + (i + 1)] = qAxis(ax, a); }
    });
  });
}
function bakeClip(name, frames, T, fn, anim) {
  const times = [], data = {}; let hips = [];
  for (let f = 0; f <= frames; f++) {
    const p = f / frames, r = fn(p); times.push(p * T); hips.push(r.hips);
    for (const k in r.rot) (data[k] = data[k] || []).push(r.rot[k]);
  }
  anim.push({ name, times, rot: data, hips });
}
const clips = [];
{
  const walk = { H: 0.862, bob: 0.011, bobPhase: 0.31, ds: 0.62, zf: 0.265, zb: 0.42, toe: 0.60, clear: 0.075, swingPitch: 0.0, lean: 0.035, twist: 0.075, roll: 0.03, armSwing: 0.40, elbow: 0.30, elbowSwing: 0.20 };
  bakeClip('walk', 30, 0.92, p => { const g = gaitFrame(p, walk); fingerCurl(g.rot, 0.20, p * TAU); return g; }, clips);
  const run = { H: 0.795, bob: 0.032, bobPhase: 0.18, runBob: true, ds: 0.36, zf: 0.25, zb: 0.40, toe: 0.55, clear: 0.20, swingPitch: 0.10, lean: 0.17, twist: 0.12, roll: 0.04, armSwing: 0.75, elbow: 1.25, elbowSwing: 0.30 };
  bakeClip('run', 24, 0.70, p => { const g = gaitFrame(p, run); fingerCurl(g.rot, 0.55, p * TAU); return g; }, clips);
  bakeClip('idle', 60, 4.0, p => {
    const t = p * TAU, br = Math.sin(t), rot = {};
    rot.Hips = eul(0.006 * br, 0.02 * Math.sin(t * 0.5), 0.02 * Math.sin(t * 0.5)); rot.Spine = eul(0.012 * br, -0.01 * Math.sin(t * 0.5), -0.01 * Math.sin(t * 0.5)); rot.Spine1 = eul(0.014 * br, 0, 0); rot.Spine2 = eul(0.016 * br, 0, 0);
    rot.Neck = eul(-0.01 * br, 0.03 * Math.sin(t), 0); rot.Head = eul(0.01 * Math.sin(t * 2), 0.06 * Math.sin(t), 0.015 * Math.sin(t * 0.5));
    SIDES.forEach(([nm, s]) => {
      rot[nm + 'Shoulder'] = eul(0, 0, s * 0.012 * br); rot[nm + 'Arm'] = eul(0.04 * Math.sin(t + s), 0, s * 0.02); rot[nm + 'ForeArm'] = eul(-0.22 - 0.02 * br, 0, 0);
      rot[nm + 'UpLeg'] = eul(0, 0, 0); rot[nm + 'Leg'] = eul(0.0, 0, 0); rot[nm + 'Foot'] = eul(0, 0, 0);
    });
    fingerCurl(rot, 0.22, t); return { rot, hips: [0, 0.95 + 0.002 * br, 0] };
  }, clips);
}

/* ---------------- glTF writer ---------------- */
function writeGLB() {
  const chunks = [], views = [], accs = []; let blen = 0;
  const addView = (buf, target) => { const pad = (4 - blen % 4) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); blen += pad; } views.push({ buffer: 0, byteOffset: blen, byteLength: buf.length, ...(target ? { target } : {}) }); chunks.push(buf); blen += buf.length; return views.length - 1; };
  const addAcc = (typed, type, comp, target, extra) => { const bv = addView(Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength), target); const cnt = typed.length / ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 })[type]; accs.push({ bufferView: bv, componentType: comp, count: cnt, type, ...(extra || {}) }); return accs.length - 1; };
  const images = [], textures = [], samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }, { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 33071 }];
  const texIdx = {}; const addTex = (name, pngBuf, repeat) => { const bv = addView(pngBuf); images.push({ bufferView: bv, mimeType: 'image/png', name }); textures.push({ source: images.length - 1, sampler: repeat ? 1 : 0, name }); texIdx[name] = textures.length - 1; };
  addTex('face', paintFace(1024, 512)); addTex('eye', paintEye(128)); addTex('hair', paintHairCards(64, 256), true); addTex('scalp', paintScalp(512, 256));
  const materials = MATS.map(m => ({ name: m.name, pbrMetallicRoughness: { baseColorFactor: m.factor, metallicFactor: 0, roughnessFactor: 0.8, ...(m.tex ? { baseColorTexture: { index: texIdx[m.tex] } } : {}) }, ...(m.mask ? { alphaMode: 'MASK', alphaCutoff: 0.5, doubleSided: true } : {}) }));
  const meshesJ = [], nodes = J.map((j, i) => ({ name: j.name, translation: j.parent < 0 ? j.pos.slice() : sub(j.pos, J[j.parent].pos), ...(j.parent < 0 ? {} : {}) }));
  J.forEach((j, i) => { if (j.parent >= 0) { const p = nodes[j.parent]; (p.children = p.children || []).push(i); } });
  const sceneNodes = [0]; let tris = 0, verts = 0;
  const ibm = new Float32Array(J.length * 16); J.forEach((j, i) => { const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -j.pos[0], -j.pos[1], -j.pos[2], 1]; ibm.set(m, i * 16); });
  const ibmAcc = addAcc(ibm, 'MAT4', 5126);
  meshes.forEach(m => {
    m.finalize(); verts += m.n; tris += m.idx.length / 3;
    const pos = new Float32Array(m.pos), mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]); }
    const attrs = { POSITION: addAcc(pos, 'VEC3', 5126, 34962, { min: mn, max: mx }), NORMAL: addAcc(m.nrm, 'VEC3', 5126, 34962), TEXCOORD_0: addAcc(new Float32Array(m.uv), 'VEC2', 5126, 34962), COLOR_0: addAcc(new Uint8Array(m.col), 'VEC4', 5121, 34962, { normalized: true }), JOINTS_0: addAcc(m.J, 'VEC4', 5121, 34962), WEIGHTS_0: addAcc(m.W, 'VEC4', 5126, 34962) };
    const big = m.n > 65535, idx = big ? new Uint32Array(m.idx) : new Uint16Array(m.idx);
    meshesJ.push({ name: m.name, primitives: [{ attributes: attrs, indices: addAcc(idx, 'SCALAR', big ? 5125 : 5123, 34963), material: m.mat }] });
    nodes.push({ name: m.name, mesh: meshesJ.length - 1, skin: 0 }); sceneNodes.push(nodes.length - 1);
  });
  const animations = clips.map(c => {
    const samplersA = [], channels = [], tIn = addAcc(new Float32Array(c.times), 'SCALAR', 5126, null, { min: [c.times[0]], max: [c.times[c.times.length - 1]] });
    const add1 = (node, path, arr, comps) => { samplersA.push({ input: tIn, output: addAcc(new Float32Array(arr), comps === 3 ? 'VEC3' : 'VEC4', 5126), interpolation: 'LINEAR' }); channels.push({ sampler: samplersA.length - 1, target: { node, path } }); };
    for (const k in c.rot) { if (JI[k] == null) continue; add1(JI[k], 'rotation', c.rot[k].flat(), 4); }
    add1(JI.Hips, 'translation', c.hips.flat(), 3);
    return { name: c.name, samplers: samplersA, channels };
  });
  const json = { asset: { version: '2.0', generator: 'make-avatar.js' }, scene: 0, scenes: [{ nodes: sceneNodes }], nodes, meshes: meshesJ, skins: [{ joints: J.map((_, i) => i), inverseBindMatrices: ibmAcc, skeleton: 0 }], materials, textures, images, samplers, accessors: accs, bufferViews: views, buffers: [{ byteLength: blen }], animations };
  let js = Buffer.from(JSON.stringify(json)); const jp = (4 - js.length % 4) % 4; js = Buffer.concat([js, Buffer.alloc(jp, 0x20)]);
  const bin = Buffer.concat(chunks); const bp = (4 - bin.length % 4) % 4, binp = Buffer.concat([bin, Buffer.alloc(bp)]);
  json.buffers[0].byteLength = binp.length; js = Buffer.from(JSON.stringify(json)); const jp2 = (4 - js.length % 4) % 4; js = Buffer.concat([js, Buffer.alloc(jp2, 0x20)]);
  const hdr = Buffer.alloc(12); hdr.writeUInt32LE(0x46546C67, 0); hdr.writeUInt32LE(2, 4); hdr.writeUInt32LE(12 + 8 + js.length + 8 + binp.length, 8);
  const c1 = Buffer.alloc(8); c1.writeUInt32LE(js.length, 0); c1.writeUInt32LE(0x4E4F534A, 4); const c2 = Buffer.alloc(8); c2.writeUInt32LE(binp.length, 0); c2.writeUInt32LE(0x004E4942, 4);
  fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, Buffer.concat([hdr, c1, js, c2, binp]));
  console.log('wrote', OUT, '| joints:', J.length, '| meshes:', meshes.length, '| verts:', verts, '| tris:', tris, '| bytes:', fs.statSync(OUT).size);
}
writeGLB();
