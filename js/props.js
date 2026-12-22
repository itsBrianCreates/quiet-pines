// The things that guide you: the dragonfly, the red thread wound round the stem it marks, and the shears.
// The dragonfly and shears go under the same brush as the landscape, only a finer one (see post.js).
import * as THREE from 'three';
import { V, hex, lerp, smooth, clamp, mixc } from './util.js';
import { propMat, bitMat, fineMat } from './shaders.js';

const KIND = { shell: 0, wing: 1, steel: 2, iron: 3, eye: 5 };
const T = (x, y, z, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), V(sx, sy, sz));

// Joins parts into one mesh. col may be a function of position.
function merge(parts) {
  const p = [], n = [], c = [], w = [], k = [], u = [];
  for (const { g, col, m, wing = 0, kind = 0 } of parts) {
    const q = g.index ? g.toNonIndexed() : g; if (m) q.applyMatrix4(m); if (!q.attributes.normal) q.computeVertexNormals(); const P = q.attributes.position, N = q.attributes.normal, W = q.attributes.uv;
    for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); p.push(x, y, z); n.push(N.getX(i), N.getY(i), N.getZ(i)); c.push(...(typeof col === 'function' ? col(x, y, z) : col)); w.push(wing); k.push(kind); u.push(W ? W.getX(i) : 0, W ? W.getY(i) : 0); }
  }
  const o = new THREE.BufferGeometry(); [['position', p, 3], ['normal', n, 3], ['aCol', c, 3], ['aWing', w, 1], ['aK', k, 1], ['aUv', u, 2]].forEach(([name, a, z]) => o.setAttribute(name, new THREE.Float32BufferAttribute(a, z))); return o;
}

// turns a closed, unindexed shape right side out
function outward(g) {
  const p = g.attributes.position, u = g.attributes.uv; let v = 0; const a = V(), b = V(), c = V(); for (let i = 0; i < p.count; i += 3) v += a.fromBufferAttribute(p, i).dot(b.fromBufferAttribute(p, i + 1).cross(c.fromBufferAttribute(p, i + 2)));
  if (v < 0) for (const q of [p, u]) for (let i = 0; i < q.count; i += 3) for (let k = 0; k < q.itemSize; k++) { const x = q.array[(i + 1) * q.itemSize + k]; q.array[(i + 1) * q.itemSize + k] = q.array[(i + 2) * q.itemSize + k]; q.array[(i + 2) * q.itemSize + k] = x; }
  return g;
}

// A tube whose thickness can change along the way, and which can be flattened into a ribbon.
function taper(pts, rad, { rings = 40, seg = 12, flat = 1, up = V(0, 0, 1) } = {}) {
  const c = new THREE.CatmullRomCurve3(pts.map(a => V(...a)), false, 'centripetal'), P = [], N = [], U = [], I = [], R = typeof rad === 'function' ? rad : () => rad;
  for (let i = 0; i <= rings + 2; i++) { // the first and last rings close the ends
    const t = clamp((i - 1) / rings), o = c.getPoint(t), d = c.getTangent(t).normalize(), a = V().crossVectors(up, d).normalize(), b = V().crossVectors(d, a), r = i === 0 || i === rings + 2 ? 1e-5 : R(t);
    for (let j = 0; j <= seg; j++) { const h = j / seg * 6.28318, x = Math.cos(h), y = Math.sin(h), q = o.clone().addScaledVector(a, x * r * flat).addScaledVector(b, y * r), m = a.clone().multiplyScalar(x / flat).addScaledVector(b, y).normalize(); P.push(q.x, q.y, q.z); N.push(m.x, m.y, m.z); U.push(t, j / seg); if (i < rings + 2 && j < seg) { const k = i * (seg + 1) + j; I.push(k, k + 1, k + seg + 1, k + 1, k + seg + 2, k + seg + 1); } }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); return g;
}

function fine(geo, { top = 0, order = 0, bias = .035 } = {}) {
  const m = new THREE.Mesh(geo, fineMat(top, bias)); m.frustumCulled = false; m.renderOrder = order;
  const g = new THREE.Group(); g.add(m); g.userData = { fade: m.material.uniforms.uFadeP, flap: m.material.uniforms.uFlap, bias: m.material.uniforms.uBiasC }; return g;
}

export function makeDragonfly() {
  const red = hex(0xd4301a), deep = hex(0x7c1c14), warm = hex(0xe8663a), dark = hex(0x2c1512), gold = hex(0xd79a4a), sp = (a = 24, b = 18) => new THREE.SphereGeometry(1, a, b), parts = [];
  // thorax, with the dark side stripes darters carry
  parts.push({ g: sp(30, 22), m: T(0, .002, .014, .0215, .0225, .034, -.16), col: (x, y, z) => { const s = Math.abs(Math.sin((z * 1.2 + y * .9) * 120)); return y > .017 ? mixc(warm, gold, .35) : mixc(red, dark, smooth(.80, .97, s) * smooth(.004, .012, Math.abs(x)) * .45); } });
  // head and compound eyes
  parts.push({ g: sp(), m: T(0, .000, .058, .0135, .0130, .0105), col: mixc(deep, gold, .35) }, { g: sp(12, 8), m: T(0, -.003, .068, .0085, .0065, .0050), col: gold });
  for (const s of [-1, 1]) parts.push({ g: sp(26, 20), kind: KIND.eye, m: T(.0125 * s, .0055, .0585, .0128, .0135, .0125), col: hex(0x9c2417) });
  // abdomen: ten segments, pinched at each joint, dark marks along the flanks
  const AL = .205; parts.push({ g: taper([[0, .001, -.016], [0, .003, -.07], [0, .001, -.14], [0, -.005, -.016 - AL]], t => { const seg = t * 9.5, f = seg - Math.floor(seg); return (.0098 - .0034 * smooth(.0, .28, t) + .0020 * smooth(.45, .8, t) - .0040 * smooth(.86, 1, t)) * (1 - .15 * Math.exp(-((Math.min(f, 1 - f) / .09) ** 2))); }, { rings: 140, seg: 18, up: V(0, 1, 0) }),
    col: (x, y, z) => { const t = (-z - .016) / AL, seg = t * 9.5, f = seg - Math.floor(seg), j = smooth(.12, .02, Math.min(f, 1 - f)); return mixc(mixc(mixc(red, warm, smooth(-.001, .008, y) * .7), dark, j * .34), dark, smooth(.0038, .0060, Math.abs(x)) * smooth(.45, .75, f) * .7); } });
  for (const s of [-1, 1]) parts.push({ g: taper([[.002 * s, -.005, -.218], [.0035 * s, -.004, -.230]], .0012, { rings: 6, seg: 6, up: V(0, 1, 0) }), col: dark });
  // legs
  for (const s of [-1, 1]) for (const [z, f, l] of [[.036, .030, .034], [.022, .010, .042], [.008, -.022, .050]]) parts.push({ g: taper([[.010 * s, -.014, z], [.026 * s, -.024, z + f * .5], [.030 * s, -.024 - l * .55, z + f], [.027 * s, -.028 - l * .8, z + f * 1.35]], t => .0019 - .0012 * t, { rings: 18, seg: 6 }), col: dark });
  // wings: u runs root to tip, v from trailing (-1) to leading (+1) edge; the veins are drawn in the shader
  const wing = (s, z, L, w, sweep, hind) => {
    const P = [], U = [], I = [], A = 34, B = 10;
    for (let i = 0; i <= A; i++) for (let j = 0; j <= B; j++) {
      const u = i / A, v = j / B * 2 - 1, tip = u > .78 ? Math.sqrt(Math.max(0, 1 - ((u - .78) / .22) ** 2)) : 1, base = hind ? .34 + .66 * smooth(0, .20, u) : .20 + .80 * smooth(0, .52, u), h = w * base * tip * (hind ? 1.08 - .30 * u : 1), lead = w * (.42 + .10 * Math.sin(u * 3.1)) * (hind ? .9 : 1);
      const zz = lead * (.35 + .65 * tip) - h * (1 - v), y = .0016 * Math.sin(v * 9 + u * 4) * tip; P.push(s * (.006 + u * L), .0165 + y + .010 * u, z + zz + sweep * u * L); U.push(u, v); if (i < A && j < B) { const k = i * (B + 1) + j; I.push(k, k + 1, k + B + 1, k + 1, k + B + 2, k + B + 1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals(); return { g, col: hex(0xe9d2a6), wing: hind ? 2 : 1, kind: KIND.wing };
  };
  for (const s of [-1, 1]) parts.push(wing(s, .034, .178, .0205, .10, 0), wing(s, .008, .165, .0255, -.10, 1));
  const m = fine(merge(parts), { order: 10, bias: .60 }); m.scale.setScalar(3.0); return m;
}

// a few turns of red thread round the stem, with loose ends
let threadGeo;
export function makeThread() {
  if (!threadGeo) {
    const red = hex(0xc9331f), parts = [], P = pts => new THREE.CatmullRomCurve3(pts.map(p => V(...p)));
    for (let i = -1; i <= 1; i++) parts.push({ g: new THREE.TorusGeometry(1, .30, 9, 28), col: red, m: T(0, 0, i * .42) });
    parts.push({ g: new THREE.TubeGeometry(P([[1, 0, 0], [1.9, -.5, .3], [2.1, -2.0, .2], [2.6, -3.6, .5]]), 18, .17, 7), col: red }, { g: new THREE.TubeGeometry(P([[1, 0, 0], [1.6, .2, -.6], [1.7, -1.4, -.9], [1.3, -3.0, -1.1]]), 18, .17, 7), col: red });
    for (const s of [-1, 1]) parts.push({ g: new THREE.TorusGeometry(.75, .17, 7, 20), col: red, m: T(1.7, .5, -.5 * s, 1, .62, 1, 0, -.9 * s, .3) });
    threadGeo = merge(parts);
  }
  const m = new THREE.Mesh(threadGeo, propMat()); m.frustumCulled = false; m.visible = false; return m;
}

export function makeShears() {
  const iron = hex(0x3a3d47), steel = hex(0xaeb4bd);
  const half = s => {
    // a hollow-ground blade: thick spine, a ridge, then a fine cutting edge
    const P = [], U = [], I = [], A = 40, ring = 6;
    for (let i = 0; i <= A; i++) {
      const t = i / A, y = lerp(-.035, .325, t), spine = (.043 * Math.pow(clamp(1 - Math.max(0, (t - .10) / .90)), .72) + .0015) * smooth(-.10, .10, t), edge = -.0045 * (1 - t), rid = lerp(edge, spine, .42), th = lerp(.0105, .0022, t), z0 = s * .0075;
      [[spine, th * .70, 0], [rid, th, .45], [edge, .0008, 1], [edge, -.0008, 1], [rid, -th * .8, .45], [spine, -th * .70, 0]].forEach(([x, z, e]) => { P.push(x * s, y, z0 + z); U.push(t, e); });
      if (i < A) for (let j = 0; j < ring; j++) { const a = i * ring + j, b = i * ring + (j + 1) % ring; I.push(a, b, a + ring, b, b + ring, a + ring); }
    }
    { const e = P.length / 3; P.push(0, .331, s * .0075); U.push(1, .5); for (let j = 0; j < ring; j++) { const a = e - ring + j, b = e - ring + (j + 1) % ring; I.push(a, b, e); } } // the point
    let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); g = outward(g.toNonIndexed()); g.computeVertexNormals();
    const loop = taper([[.020, .028], [.018, -.03], [.034, -.088], [.095, -.128], [.158, -.205], [.166, -.300], [.120, -.378], [.055, -.388], [.018, -.322], [.014, -.215], [.020, -.120], [.030, -.092]].map(p => [p[0] * -s, p[1], s * .0075]), t => .0100 + .0052 * Math.exp(-(((t - .07) / .10) ** 2)) + .0030 * Math.exp(-(((t - .55) / .18) ** 2)) - .0035 * smooth(.88, 1, t), { rings: 130, seg: 16, flat: 1.28 });
    const parts = [{ g, col: steel, kind: KIND.steel }, { g: loop, col: iron, kind: KIND.iron }, { g: new THREE.SphereGeometry(1, 22, 14), col: iron, kind: KIND.iron, m: T(0, -.004, s * .0075, .026, .032, .0115) }];
    if (s > 0) parts.push({ g: new THREE.CylinderGeometry(.0135, .0150, .010, 26), col: hex(0xc79a56), kind: KIND.steel, m: T(0, 0, .0215, 1, 1, 1, Math.PI / 2) }, { g: new THREE.BoxGeometry(.020, .0028, .002), col: hex(0x4a3420), kind: KIND.iron, m: T(0, 0, .0268, 1, 1, 1, 0, 0, .6) });
    return fine(merge(parts), { top: 1, order: 20 });
  };
  const o = new THREE.Group(), a = half(1), b = half(-1); o.add(a, b); o.visible = false;
  o.userData = { set: g => { a.rotation.z = -g; b.rotation.z = g; }, fade: f => { a.userData.fade.value = b.userData.fade.value = f; } }; return o;
}

export function makeCutFace() {
  const g = merge([{ g: new THREE.CylinderGeometry(1, 1.03, .3, 18), col: hex(0xf3dcae) }, { g: new THREE.CylinderGeometry(.62, .62, .32, 16), col: hex(0xe8bd84) }, { g: new THREE.CylinderGeometry(.22, .22, .34, 12), col: hex(0xc98a52) }]);
  const m = new THREE.Mesh(g, propMat()); m.frustumCulled = false; m.visible = false; return m;
}

// Loose needles, chips, splashes and petals. What lands on water rides the current.
export class Bits {
  constructor(n = 280) {
    this.n = n; this.i = 0; this.a = Array.from({ length: n }, () => ({ life: 0 }));
    const g = this.g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3)); g.setIndex([0, 1, 2, 1, 3, 2]);
    this.P = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); this.D = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); this.C = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); this.K = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    g.setAttribute('iP', this.P); g.setAttribute('iD', this.D); g.setAttribute('iC', this.C); g.setAttribute('iK', this.K); g.instanceCount = n; this.mesh = new THREE.Mesh(g, bitMat()); this.mesh.frustumCulled = false;
  }
  // kind 0: flutters, 1: thrown droplets and chips, 2: already afloat
  emit(p, v, col, life = 4, size = 1, kind = 0, len = 1) { const b = this.a[this.i]; this.i = (this.i + 1) % this.n; Object.assign(b, { life, age: 0, p: p.clone(), v: v.clone(), d: V(Math.random() - .5, kind === 2 ? 0 : Math.random() - .5, Math.random() - .5).normalize(), w: V(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(5), col, size, kind, len, rest: kind === 2, afloat: kind === 2, ph: Math.random() * 6 }); }
  clear() { for (const b of this.a) b.life = 0; }
  step(dt, t, floor, current) {
    this.a.forEach((b, i) => {
      if (b.life > 0) {
        b.life -= dt; b.age += dt;
        if (!b.rest) {
          if (b.kind === 0) { b.v.y += (-0.85 - b.v.y) * dt * 1.6; b.v.x += (Math.sin(t * 1.3 + b.ph) * .28 - b.v.x) * dt * 1.4; b.v.z += (Math.cos(t * 1.1 + b.ph) * .28 - b.v.z) * dt * 1.4; } else b.v.y -= 5 * dt;
          b.p.addScaledVector(b.v, dt); b.d.applyAxisAngle(V().copy(b.w).normalize(), b.w.length() * dt);
          if (b.p.y < floor(b.p.x, b.p.z) + .01) { if (b.kind === 0) { b.rest = true; b.d.y *= .1; b.d.normalize(); b.afloat = !!current(b.p.x, b.p.z); b.life = b.afloat ? 5 + Math.random() * 3 : Math.min(b.life, 2); } else b.life = 0; }
        } else if (b.afloat) {
          const c = current(b.p.x, b.p.z); if (c) { b.p.x += c.x * dt; b.p.z += c.z * dt; b.p.y += (c.y + .014 - b.p.y) * Math.min(1, dt * 8); b.d.applyAxisAngle(V(0, 1, 0), dt * .5 * Math.sin(b.ph + t * .4)); } else b.life = Math.min(b.life, .8);
        }
        this.P.setXYZ(i, b.p.x, b.p.y, b.p.z); this.D.setXYZ(i, b.d.x * b.len, b.d.y * b.len, b.d.z * b.len); this.C.setXYZ(i, ...b.col); this.K.setX(i, b.size * Math.min(1, b.life * 1.2, b.kind === 2 ? b.age : 1));
      } else { b.rest = false; this.K.setX(i, 0); }
    });
    this.P.needsUpdate = this.D.needsUpdate = this.C.needsUpdate = this.K.needsUpdate = true;
  }
}
