/* Skinned character runtime (no libraries): loads a standard .glb (skeleton, skin weights, textures, animations),
   blends idle / walk / run by speed, simulates hair chains, and draws with a skin / hair / eye aware shader.
   Works with the generated girl (tools/make-avatar.js) and with typical Ready Player Me / Mixamo-style GLB avatars. */
(function () {
  'use strict';
  const { program } = window.GL3D;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
  const sst = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  /* ---------- shaders ---------- */
  const PREC = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';
  const VS = 'attribute vec3 a_pos; attribute vec3 a_nrm; attribute vec2 a_uv; attribute vec4 a_col; uniform mat4 u_vp; uniform mat4 u_model; varying vec3 v_n; varying vec3 v_w; varying vec2 v_uv; varying vec4 v_c;' +
    'void main(){ vec4 w=u_model*vec4(a_pos,1.0); v_w=w.xyz; v_n=(u_model*vec4(a_nrm,0.0)).xyz; v_uv=a_uv; v_c=a_col; gl_Position=u_vp*w; }';
  const FS = PREC + 'varying vec3 v_n; varying vec3 v_w; varying vec2 v_uv; varying vec4 v_c;' +
    'uniform vec3 u_sun,u_sunCol,u_sky,u_gnd,u_fogCol,u_cam; uniform vec2 u_fog; uniform vec4 u_base; uniform sampler2D u_tex; uniform float u_hasTex,u_useCol,u_mask,u_kind,u_dbl,u_blink; uniform vec3 u_skin;' +
    'void main(){' +
    ' vec3 N=normalize(v_n); if(u_dbl>0.5 && !gl_FrontFacing) N=-N;' +
    ' vec3 V=normalize(u_cam-v_w); vec3 L=normalize(u_sun);' +
    ' vec4 tc=(u_hasTex>0.5)?texture2D(u_tex,v_uv):vec4(1.0);' +
    ' float alpha=u_base.a*tc.a; if(u_mask>0.5 && alpha<0.5) discard;' +
    ' vec3 alb=u_base.rgb*tc.rgb*mix(vec3(1.0),v_c.rgb,u_useCol);' +
    ' float ndl=dot(N,L); float wrap=(u_kind>0.5&&u_kind<1.5)?0.38:((u_kind>1.5&&u_kind<2.5)?0.25:0.0);' +
    ' float d=clamp((ndl+wrap)/(1.0+wrap),0.0,1.0); vec3 amb=mix(u_gnd,u_sky,N.y*0.5+0.5);' +
    ' vec3 col=alb*(amb+u_sunCol*d);' +
    ' if(u_kind>0.5&&u_kind<1.5){ float sss=smoothstep(-0.3,0.2,ndl)*(1.0-smoothstep(0.2,0.65,ndl)); col+=alb*vec3(0.55,0.16,0.09)*sss*0.4*(u_sunCol.r+0.2); }' +
    ' vec3 H=normalize(L+V); float nh=max(dot(N,H),0.0); float sp=0.0;' +
    ' if(u_kind<0.5) sp=pow(nh,14.0)*0.04; else if(u_kind<1.5) sp=pow(nh,40.0)*0.09; else if(u_kind<2.5) sp=pow(nh,20.0)*0.22+pow(nh,100.0)*0.25; else if(u_kind<3.5) sp=pow(nh,200.0)*1.4; else sp=pow(nh,30.0)*0.14;' +
    ' col+=u_sunCol*sp*step(0.0,ndl);' +
    ' float rim=pow(1.0-max(dot(N,V),0.0),3.0); col+=u_sky*rim*(u_kind>0.5&&u_kind<1.5?0.16:0.08);' +
    ' if(u_kind>2.5&&u_kind<3.5){ float ln=smoothstep(0.05,0.0,abs(v_uv.y-0.5)); vec3 lid=u_skin*(amb+u_sunCol*d*0.8)*0.95; lid=mix(lid,vec3(0.12,0.07,0.06),ln*0.9); col=mix(col,lid,u_blink); }' +
    ' float f=smoothstep(u_fog.x,u_fog.y,distance(v_w,u_cam)); gl_FragColor=vec4(mix(col,u_fogCol,f),1.0); }';

  /* ---------- glb ---------- */
  function parseGLB(ab) {
    const dv = new DataView(ab); if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('not a glb');
    let off = 12, json = null, bin = null;
    while (off < ab.byteLength) {
      const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true), data = ab.slice(off + 8, off + 8 + len);
      if (type === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(data)); else if (type === 0x004E4942) bin = data;
      off += 8 + len;
    }
    return { json, bin };
  }
  const CT = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  function readAcc(g, i, asFloat) {
    const a = g.json.accessors[i], bv = g.json.bufferViews[a.bufferView], comps = NC[a.type], T = CT[a.componentType], bytes = T.BYTES_PER_ELEMENT;
    const off = (bv.byteOffset || 0) + (a.byteOffset || 0), stride = bv.byteStride || comps * bytes;
    let out;
    if (stride === comps * bytes && off % bytes === 0) out = new T(g.bin.slice(off, off + a.count * comps * bytes));
    else { out = new T(a.count * comps); const dv = new DataView(g.bin), get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType]; for (let n = 0; n < a.count; n++) for (let c = 0; c < comps; c++) out[n * comps + c] = dv[get](off + n * stride + c * bytes, true); }
    if (asFloat && a.componentType !== 5126) {
      const f = new Float32Array(out.length), div = a.normalized ? ({ 5121: 255, 5123: 65535, 5120: 127, 5122: 32767 })[a.componentType] : 1;
      for (let k = 0; k < out.length; k++) f[k] = out[k] / div; return f;
    }
    return out;
  }

  /* ---------- small matrix / quat helpers (column-major) ---------- */
  function compose(o, off, t, r, s) {
    const x = r[0], y = r[1], z = r[2], w = r[3], x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    o[off] = (1 - (yy + zz)) * s[0]; o[off + 1] = (xy + wz) * s[0]; o[off + 2] = (xz - wy) * s[0]; o[off + 3] = 0;
    o[off + 4] = (xy - wz) * s[1]; o[off + 5] = (1 - (xx + zz)) * s[1]; o[off + 6] = (yz + wx) * s[1]; o[off + 7] = 0;
    o[off + 8] = (xz + wy) * s[2]; o[off + 9] = (yz - wx) * s[2]; o[off + 10] = (1 - (xx + yy)) * s[2]; o[off + 11] = 0;
    o[off + 12] = t[0]; o[off + 13] = t[1]; o[off + 14] = t[2]; o[off + 15] = 1;
  }
  function mulInto(o, oo, a, ao, b, bo) {
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[oo + c * 4 + r] = a[ao + r] * b[bo + c * 4] + a[ao + 4 + r] * b[bo + c * 4 + 1] + a[ao + 8 + r] * b[bo + c * 4 + 2] + a[ao + 12 + r] * b[bo + c * 4 + 3];
  }
  function decompose(m) {
    const t = [m[12], m[13], m[14]], sx = Math.hypot(m[0], m[1], m[2]), sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10]);
    const r = [m[0] / sx, m[1] / sx, m[2] / sx, m[4] / sy, m[5] / sy, m[6] / sy, m[8] / sz, m[9] / sz, m[10] / sz], tr = r[0] + r[4] + r[8]; let q;
    if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(r[5] - r[7]) / s, (r[6] - r[2]) / s, (r[1] - r[3]) / s, s / 4]; } else if (r[0] > r[4] && r[0] > r[8]) { const s = Math.sqrt(1 + r[0] - r[4] - r[8]) * 2; q = [s / 4, (r[3] + r[1]) / s, (r[6] + r[2]) / s, (r[5] - r[7]) / s]; } else if (r[4] > r[8]) { const s = Math.sqrt(1 + r[4] - r[0] - r[8]) * 2; q = [(r[3] + r[1]) / s, s / 4, (r[7] + r[5]) / s, (r[6] - r[2]) / s]; } else { const s = Math.sqrt(1 + r[8] - r[0] - r[4]) * 2; q = [(r[6] + r[2]) / s, (r[7] + r[5]) / s, s / 4, (r[1] - r[3]) / s]; }
    return { t, r: q, s: [sx, sy, sz] };
  }
  const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qAxis = (ax, ay, az, a) => { const s = Math.sin(a / 2); return [ax * s, ay * s, az * s, Math.cos(a / 2)]; };

  /* ---------- textures ---------- */
  const isPOT = n => (n & (n - 1)) === 0;
  function makeTexture(gl, img, repeat) {
    let src = img;
    if (!isPOT(img.width) || !isPOT(img.height)) { const c = document.createElement('canvas'); const p2 = n => Math.min(2048, Math.pow(2, Math.round(Math.log2(n)))); c.width = p2(img.width); c.height = p2(img.height); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); src = c; }
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic'); if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return t;
  }
  const loadImg = blob => new Promise((res, rej) => { const u = URL.createObjectURL(blob), i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = rej; i.src = u; });

  /* ---------- load ---------- */
  async function load(url, gl, opts) {
    opts = opts || {};
    const resp = await fetch(url); if (!resp.ok) throw new Error('avatar ' + resp.status);
    const g = parseGLB(await resp.arrayBuffer()), J = g.json;
    const A = { gl, name: url };
    const N = J.nodes.length, nodeOf = {};
    A.N = N; A.names = J.nodes.map((n, i) => { nodeOf[n.name || ('n' + i)] = i; return n.name || ('n' + i); }); A.nodeOf = nodeOf;
    A.parent = new Int32Array(N).fill(-1); A.bindT = []; A.bindR = []; A.bindS = [];
    J.nodes.forEach((n, i) => {
      (n.children || []).forEach(c => { A.parent[c] = i; });
      let t = n.translation || [0, 0, 0], r = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
      if (n.matrix) { const d = decompose(n.matrix); t = d.t; r = d.r; s = d.s; }
      A.bindT.push(t.slice()); A.bindR.push(r.slice()); A.bindS.push(s.slice());
    });
    A.curT = A.bindT.map(a => a.slice()); A.curR = A.bindR.map(a => a.slice()); A.curS = A.bindS.map(a => a.slice());
    // topological order
    A.order = []; const seen = new Uint8Array(N); const visit = i => { if (seen[i]) return; if (A.parent[i] >= 0) visit(A.parent[i]); seen[i] = 1; A.order.push(i); }; for (let i = 0; i < N; i++) visit(i);
    A.world = new Float32Array(N * 16); A.local = new Float32Array(N * 16);
    // skin
    const sk = J.skins && J.skins[0]; if (!sk) throw new Error('avatar has no skin');
    A.joints = sk.joints; A.ibm = sk.inverseBindMatrices != null ? readAcc(g, sk.inverseBindMatrices, true) : null; A.JM = new Float32Array(A.joints.length * 16);
    // textures
    const tex = {};
    const getTex = async ti => { if (ti == null) return null; if (tex[ti]) return tex[ti]; const t = J.textures[ti], im = J.images[t.source], bv = J.bufferViews[im.bufferView]; const blob = new Blob([g.bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength)], { type: im.mimeType || 'image/png' }); const img = await loadImg(blob); const sm = t.sampler != null ? J.samplers[t.sampler] : null; tex[ti] = makeTexture(gl, img, sm && sm.wrapS === 10497); return tex[ti]; };
    // materials
    A.materials = [];
    const tints = opts.tints || {};
    for (let i = 0; i < (J.materials || []).length; i++) {
      const m = J.materials[i], pbr = m.pbrMetallicRoughness || {}, nm = (m.name || '').toLowerCase();
      let kind = 0; if (/hair|scalp/.test(nm) && !/band/.test(nm)) kind = 2; else if (/eye/.test(nm) && !/lash|brow|glass/.test(nm)) kind = 3; else if (/skin|body|head|face/.test(nm)) kind = 1; else if (/shoe|boot|sneaker|foot/.test(nm)) kind = 4;
      const base = (pbr.baseColorFactor || [1, 1, 1, 1]).slice(); for (const k in tints) if (nm.indexOf(k) >= 0 && tints[k]) { base[0] = tints[k][0]; base[1] = tints[k][1]; base[2] = tints[k][2]; }
      A.materials.push({ name: m.name, kind, base, tex: await getTex(pbr.baseColorTexture && pbr.baseColorTexture.index), mask: m.alphaMode === 'MASK' || m.alphaMode === 'BLEND', dbl: !!m.doubleSided || m.alphaMode === 'MASK' || m.alphaMode === 'BLEND' });
    }
    A.materials.push({ name: 'default', kind: 0, base: [0.8, 0.8, 0.8, 1], tex: null, mask: false, dbl: false });
    const defMat = A.materials.length - 1;
    // meshes
    A.prims = []; const uintExt = gl.getExtension('OES_element_index_uint');
    J.nodes.forEach((n, ni) => {
      if (n.mesh == null) return;
      J.meshes[n.mesh].primitives.forEach(p => {
        if (p.mode != null && p.mode !== 4) return;
        const at = p.attributes, pos = readAcc(g, at.POSITION, true), cnt = pos.length / 3;
        const nrm = at.NORMAL != null ? readAcc(g, at.NORMAL, true) : new Float32Array(cnt * 3).fill(0.577);
        const uv = at.TEXCOORD_0 != null ? readAcc(g, at.TEXCOORD_0, true) : new Float32Array(cnt * 2);
        let col = null; if (at.COLOR_0 != null) { const c = readAcc(g, at.COLOR_0, true), comps = c.length / cnt, u8 = new Uint8Array(cnt * 4); for (let i = 0; i < cnt; i++) { for (let k = 0; k < 3; k++) u8[i * 4 + k] = Math.round(clamp(c[i * comps + k], 0, 1) * 255); u8[i * 4 + 3] = 255; } col = u8; }
        const skinned = n.skin != null && at.JOINTS_0 != null, jt = skinned ? readAcc(g, at.JOINTS_0) : null, wt = skinned ? readAcc(g, at.WEIGHTS_0, true) : null;
        const idx = readAcc(g, p.indices); const use32 = idx.BYTES_PER_ELEMENT === 4 && uintExt, ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, use32 ? idx : new Uint16Array(idx), gl.STATIC_DRAW);
        const mk = (d, u) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, u); return b; };
        A.prims.push({ node: ni, count: cnt, nIdx: idx.length, idxType: use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, ib, pos, nrm, jt, wt, skinned, outP: new Float32Array(pos), outN: new Float32Array(nrm), bufP: mk(pos, gl.DYNAMIC_DRAW), bufN: mk(nrm, gl.DYNAMIC_DRAW), bufUV: mk(uv, gl.STATIC_DRAW), bufC: col ? mk(col, gl.STATIC_DRAW) : null, mat: p.material != null ? p.material : defMat });
      });
    });
    // animations
    A.clips = (J.animations || []).map(an => {
      const ch = an.channels.map(c => { const s = an.samplers[c.sampler]; return { node: c.target.node, path: c.target.path, t: readAcc(g, s.input, true), v: readAcc(g, s.output, true), step: s.interpolation === 'STEP' }; }).filter(c => c.path !== 'weights');
      return { name: an.name || 'clip', ch, dur: Math.max(...ch.map(c => c.t[c.t.length - 1])) };
    });
    A.clipBy = re => A.clips.find(c => re.test(c.name.toLowerCase()));
    A.cIdle = A.clipBy(/idle|stand|breath/), A.cWalk = A.clipBy(/walk/), A.cRun = A.clipBy(/run|jog|sprint/);
    A.proc = !A.cWalk;   // no walk clip in the file: fall back to a procedural gait
    // hair chains (bones named Hair_*)
    A.hair = []; A.names.forEach((nm, i) => { const m = /^Hair_(\w+?)_(\d)$/.exec(nm); if (m) A.hair.push({ node: i, k: +m[2], ax: 0, az: 0, vx: 0, vz: 0, ph: (i * 0.77) % 6.28 }); });
    A.phase = 0; A.idleT = 0; A.time = 0; A.blink = 0; A.nextBlink = 2 + Math.random() * 3; A.blinkT = -1; A.vel = [0, 0, 0]; A.acc = [0, 0, 0]; A.speed = 0;
    // programs
    A.prog = program(gl, VS, FS);
    // bounds in bind pose -> scale and ground
    updatePose(A, 0, 0, true); skinAll(A);
    let minY = 1e9, maxY = -1e9; A.prims.forEach(p => { if (/hair|scalp/i.test((A.materials[p.mat] || {}).name || '')) return; for (let i = 1; i < p.outP.length; i += 3) { minY = Math.min(minY, p.outP[i]); maxY = Math.max(maxY, p.outP[i]); } });
    const h = maxY - minY, want = opts.height || 1.68; A.scale = opts.scale || (h > 0.1 ? want / h : 1); A.groundY = -minY * A.scale;
    A.skinTone = (A.materials.find(m => m.kind === 1) || { base: [0.9, 0.72, 0.6] }).base.slice(0, 3);
    return A;
  }

  /* ---------- pose ---------- */
  function sample(c, t, out, comps) {
    const ts = c.t, n = ts.length; if (n === 1 || t <= ts[0]) { for (let k = 0; k < comps; k++) out[k] = c.v[k]; return; }
    if (t >= ts[n - 1]) { for (let k = 0; k < comps; k++) out[k] = c.v[(n - 1) * comps + k]; return; }
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) lo = mid; else hi = mid; }
    const f = c.step ? 0 : (t - ts[lo]) / (ts[hi] - ts[lo]);
    if (comps === 4) { let d = 0; for (let k = 0; k < 4; k++) d += c.v[lo * 4 + k] * c.v[hi * 4 + k]; const sg = d < 0 ? -1 : 1; let l = 0; for (let k = 0; k < 4; k++) { out[k] = mix(c.v[lo * 4 + k], c.v[hi * 4 + k] * sg, f); l += out[k] * out[k]; } l = 1 / Math.sqrt(l); for (let k = 0; k < 4; k++) out[k] *= l; }
    else for (let k = 0; k < comps; k++) out[k] = mix(c.v[lo * comps + k], c.v[hi * comps + k], f);
  }
  const tmp = [0, 0, 0, 1];
  function updatePose(A, dt, speed, bind) {
    const N = A.N;
    for (let i = 0; i < N; i++) { A.curT[i][0] = A.bindT[i][0]; A.curT[i][1] = A.bindT[i][1]; A.curT[i][2] = A.bindT[i][2]; for (let k = 0; k < 4; k++) A.curR[i][k] = A.bindR[i][k]; }
    if (!bind && !A.proc) {
      const wr = A.cRun ? sst(1.7, 2.5, speed) : 0, ww = A.cWalk ? sst(0.12, 0.7, speed) * (1 - wr) : 0, wi = Math.max(0, 1 - ww - wr);
      const stride = A.cWalk.dur * 1.2, strideR = A.cRun ? A.cRun.dur * 2.58 : stride, moving = ww + wr;
      A.idleT = (A.idleT + dt) % (A.cIdle ? A.cIdle.dur : 4);
      if (moving > 0.01) { const sl = mix(stride, strideR, wr / (ww + wr + 1e-6)); A.phase = (A.phase + dt * speed / sl) % 1; }
      const active = [[A.cIdle, wi, A.idleT], [A.cWalk, ww, A.phase * (A.cWalk ? A.cWalk.dur : 1)], [A.cRun, wr, A.phase * (A.cRun ? A.cRun.dur : 1)]].filter(a => a[0] && a[1] > 0.001);
      const tot = active.reduce((s, a) => s + a[1], 0) || 1;
      const nodes = new Set(); active.forEach(a => a[0].ch.forEach(c => nodes.add(c.node)));
      const accR = new Map(), accT = new Map();
      active.forEach(([clip, w, t]) => {
        const nw = w / tot;
        clip.ch.forEach(c => {
          if (c.path === 'rotation') { sample(c, t, tmp, 4); let a = accR.get(c.node); if (!a) { a = [0, 0, 0, 0, 0]; accR.set(c.node, a); const b = A.bindR[c.node]; a.ref = b; } let d = tmp[0] * a.ref[0] + tmp[1] * a.ref[1] + tmp[2] * a.ref[2] + tmp[3] * a.ref[3]; const sg = d < 0 ? -1 : 1; for (let k = 0; k < 4; k++) a[k] += tmp[k] * sg * nw; a[4] += nw; }
          else if (c.path === 'translation') { sample(c, t, tmp, 3); let a = accT.get(c.node); if (!a) { a = [0, 0, 0, 0]; accT.set(c.node, a); } for (let k = 0; k < 3; k++) a[k] += tmp[k] * nw; a[3] += nw; }
        });
      });
      accR.forEach((a, n) => { const rem = Math.max(0, 1 - a[4]); for (let k = 0; k < 4; k++) a[k] += A.bindR[n][k] * rem * 0; const l = Math.hypot(a[0], a[1], a[2], a[3]) || 1; for (let k = 0; k < 4; k++) A.curR[n][k] = a[k] / l; });
      accT.forEach((a, n) => { for (let k = 0; k < 3; k++) A.curT[n][k] = a[k]; });
    } else if (!bind && A.proc) procedural(A, dt, speed);
    // hair physics
    if (!bind && A.hair.length) hairStep(A, dt);
    // local + world
    for (let i = 0; i < N; i++) compose(A.local, i * 16, A.curT[i], A.curR[i], A.curS[i]);
    for (let q = 0; q < N; q++) { const i = A.order[q], p = A.parent[i]; if (p < 0) A.world.set(A.local.subarray(i * 16, i * 16 + 16), i * 16); else mulInto(A.world, i * 16, A.world, p * 16, A.local, i * 16); }
    for (let j = 0; j < A.joints.length; j++) { const n = A.joints[j]; if (A.ibm) mulInto(A.JM, j * 16, A.world, n * 16, A.ibm, j * 16); else A.JM.set(A.world.subarray(n * 16, n * 16 + 16), j * 16); }
  }
  /* external avatars without clips: swing the legs and arms of Mixamo/RPM-style bones */
  function procedural(A, dt, speed) {
    const by = nm => A.nodeOf[nm] != null ? A.nodeOf[nm] : (A.nodeOf['mixamorig:' + nm] != null ? A.nodeOf['mixamorig:' + nm] : A.nodeOf['mixamorig' + nm]);
    A.phase = (A.phase + dt * speed / 1.2) % 1; const w = sst(0.1, 0.6, speed), s = Math.sin(A.phase * Math.PI * 2) * w;
    const rot = (nm, ang, ax) => { const n = by(nm); if (n == null) return; A.curR[n] = qMul(qAxis(ax[0], ax[1], ax[2], ang), A.bindR[n]); };
    rot('LeftUpLeg', -0.55 * s, [1, 0, 0]); rot('RightUpLeg', 0.55 * s, [1, 0, 0]); rot('LeftLeg', 0.5 * Math.max(0, -s) * w + 0.05, [1, 0, 0]); rot('RightLeg', 0.5 * Math.max(0, s) * w + 0.05, [1, 0, 0]);
    rot('LeftArm', 0.45 * s, [1, 0, 0]); rot('RightArm', -0.45 * s, [1, 0, 0]);
  }
  function hairStep(A, dt) {
    const d = Math.min(dt, 0.033), t = A.time, f = [0.55, 0.8, 1.05, 1.35];
    for (const h of A.hair) {
      const g = f[h.k] || 1, tx = clamp(A.acc[2] * 0.05 * g, -0.5, 0.5) + 0.012 * Math.sin(t * 1.6 + h.ph) * g, tz = clamp(-A.acc[0] * 0.05 * g, -0.5, 0.5) + 0.010 * Math.sin(t * 1.3 + h.ph * 1.7) * g;
      const k = 70, c = 7.5;
      h.vx += (-k * (h.ax - tx) - c * h.vx) * d; h.ax += h.vx * d; h.vz += (-k * (h.az - tz) - c * h.vz) * d; h.az += h.vz * d;
      h.ax = clamp(h.ax, -0.9, 0.9); h.az = clamp(h.az, -0.9, 0.9);
      A.curR[h.node] = qMul(qMul(qAxis(1, 0, 0, h.ax), qAxis(0, 0, 1, h.az)), A.bindR[h.node]);
    }
  }
  function skinAll(A) {
    const JM = A.JM, W = A.world;
    A.prims.forEach(p => {
      const P = p.pos, Nn = p.nrm, oP = p.outP, oN = p.outN;
      if (p.skinned) {
        const J = p.jt, Wt = p.wt;
        for (let i = 0, n = p.count; i < n; i++) {
          const o = i * 4, px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2], qx = Nn[i * 3], qy = Nn[i * 3 + 1], qz = Nn[i * 3 + 2]; let x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0;
          for (let k = 0; k < 4; k++) { const w = Wt[o + k]; if (w === 0) continue; const m = J[o + k] * 16;
            x += w * (JM[m] * px + JM[m + 4] * py + JM[m + 8] * pz + JM[m + 12]); y += w * (JM[m + 1] * px + JM[m + 5] * py + JM[m + 9] * pz + JM[m + 13]); z += w * (JM[m + 2] * px + JM[m + 6] * py + JM[m + 10] * pz + JM[m + 14]);
            nx += w * (JM[m] * qx + JM[m + 4] * qy + JM[m + 8] * qz); ny += w * (JM[m + 1] * qx + JM[m + 5] * qy + JM[m + 9] * qz); nz += w * (JM[m + 2] * qx + JM[m + 6] * qy + JM[m + 10] * qz); }
          const l = 1 / (Math.hypot(nx, ny, nz) || 1); oP[i * 3] = x; oP[i * 3 + 1] = y; oP[i * 3 + 2] = z; oN[i * 3] = nx * l; oN[i * 3 + 1] = ny * l; oN[i * 3 + 2] = nz * l;
        }
      } else {
        const m = p.node * 16;
        for (let i = 0; i < p.count; i++) { const px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2]; oP[i * 3] = W[m] * px + W[m + 4] * py + W[m + 8] * pz + W[m + 12]; oP[i * 3 + 1] = W[m + 1] * px + W[m + 5] * py + W[m + 9] * pz + W[m + 13]; oP[i * 3 + 2] = W[m + 2] * px + W[m + 6] * py + W[m + 10] * pz + W[m + 14]; oN[i * 3] = Nn[i * 3]; oN[i * 3 + 1] = Nn[i * 3 + 1]; oN[i * 3 + 2] = Nn[i * 3 + 2]; }
      }
    });
  }

  /* ---------- public actor API ---------- */
  const proto = {
    /* world velocity (x,z) and speed in m/s; call every frame */
    update(dt, speed, vx, vz, yaw) {
      this.time += dt; this.speed = speed;
      // acceleration in the character's local frame (z = forward, x = left) for the hair
      const c = Math.cos(yaw), s = Math.sin(yaw), lvx = vx * c - vz * s * -1, lvz = vx * s * -1 + vz * c;
      const fx = Math.sin(yaw), fz = -Math.cos(yaw), fwd = vx * fx + vz * fz, side = vx * -fz + vz * fx;     // forward / left components of velocity
      const pf = this.vel[2], ps = this.vel[0]; this.vel = [side, 0, fwd];
      const af = dt > 0 ? (fwd - pf) / dt : 0, as = dt > 0 ? (side - ps) / dt : 0;
      this.acc[2] += (af - this.acc[2]) * Math.min(1, dt * 12); this.acc[0] += (as - this.acc[0]) * Math.min(1, dt * 12);
      // blinking
      this.nextBlink -= dt; if (this.nextBlink <= 0 && this.blinkT < 0) { this.blinkT = 0; this.nextBlink = 2.2 + Math.random() * 3.6; }
      if (this.blinkT >= 0) { this.blinkT += dt; const k = this.blinkT / 0.17; this.blink = k < 0.5 ? k * 2 : Math.max(0, 2 - k * 2); if (k >= 1) { this.blinkT = -1; this.blink = 0; } }
      updatePose(this, dt, speed, false); skinAll(this);
      const gl = this.gl; this.prims.forEach(p => { gl.bindBuffer(gl.ARRAY_BUFFER, p.bufP); gl.bufferSubData(gl.ARRAY_BUFFER, 0, p.outP); gl.bindBuffer(gl.ARRAY_BUFFER, p.bufN); gl.bufferSubData(gl.ARRAY_BUFFER, 0, p.outN); });
    },
    /* caller has already called gl.useProgram(this.prog) is NOT required: we do it here and set the shared uniforms */
    draw(gl, model, shared) {
      const p = this.prog; gl.useProgram(p);
      for (let i = 0; i < 8; i++) gl.disableVertexAttribArray(i);
      ['a_pos', 'a_nrm', 'a_uv'].forEach(n => gl.enableVertexAttribArray(p.a[n]));
      gl.uniformMatrix4fv(p.u.u_vp, false, shared.vp); gl.uniformMatrix4fv(p.u.u_model, false, model);
      gl.uniform3fv(p.u.u_sun, shared.sun); gl.uniform3fv(p.u.u_sunCol, shared.sunCol); gl.uniform3fv(p.u.u_sky, shared.sky); gl.uniform3fv(p.u.u_gnd, shared.gnd); gl.uniform3fv(p.u.u_fogCol, shared.fogCol); gl.uniform3fv(p.u.u_cam, shared.cam); gl.uniform2f(p.u.u_fog, shared.fog[0], shared.fog[1]);
      gl.uniform3fv(p.u.u_skin, this.skinTone); gl.uniform1i(p.u.u_tex, 0); gl.disable(gl.CULL_FACE);
      const order = [false, true];
      order.forEach(maskPass => this.prims.forEach(pr => {
        const m = this.materials[pr.mat]; if (m.mask !== maskPass) return;
        gl.uniform4fv(p.u.u_base, m.base); gl.uniform1f(p.u.u_mask, m.mask ? 1 : 0); gl.uniform1f(p.u.u_kind, m.kind); gl.uniform1f(p.u.u_dbl, m.dbl ? 1 : 0); gl.uniform1f(p.u.u_blink, m.kind === 3 ? this.blink : 0);
        gl.uniform1f(p.u.u_hasTex, m.tex ? 1 : 0); gl.uniform1f(p.u.u_useCol, pr.bufC ? 1 : 0);
        if (m.tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.tex); }
        gl.bindBuffer(gl.ARRAY_BUFFER, pr.bufP); gl.vertexAttribPointer(p.a.a_pos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, pr.bufN); gl.vertexAttribPointer(p.a.a_nrm, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, pr.bufUV); gl.vertexAttribPointer(p.a.a_uv, 2, gl.FLOAT, false, 0, 0);
        if (pr.bufC) { gl.enableVertexAttribArray(p.a.a_col); gl.bindBuffer(gl.ARRAY_BUFFER, pr.bufC); gl.vertexAttribPointer(p.a.a_col, 4, gl.UNSIGNED_BYTE, true, 0, 0); } else { gl.disableVertexAttribArray(p.a.a_col); gl.vertexAttrib4f(p.a.a_col, 1, 1, 1, 1); }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, pr.ib); gl.drawElements(gl.TRIANGLES, pr.nIdx, pr.idxType, 0);
      }));
      gl.disableVertexAttribArray(p.a.a_col);
    },
    drawShadow(gl, sp, model) {
      gl.uniformMatrix4fv(sp.u.u_model, false, model);
      this.prims.forEach(pr => { if (this.materials[pr.mat].mask && this.materials[pr.mat].kind === 2 && !/scalp/i.test(this.materials[pr.mat].name || '')) return; gl.bindBuffer(gl.ARRAY_BUFFER, pr.bufP); gl.vertexAttribPointer(sp.a.a_pos, 3, gl.FLOAT, false, 0, 0); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, pr.ib); gl.drawElements(gl.TRIANGLES, pr.nIdx, pr.idxType, 0); });
    },
    jointPos(name) { const n = this.nodeOf[name]; if (n == null) return null; const w = this.world; return [w[n * 16 + 12], w[n * 16 + 13], w[n * 16 + 14]]; },
    setBlink(v) { this.blink = v; }
  };
  window.Avatar = { load: async (u, gl, o) => { const A = await load(u, gl, o); Object.assign(A, proto); return A; } };
})();
