// What every place is made with: a height map, rocks, brush strokes, shrubs, grass and water.
// The places themselves are described in places.js. Building is written as generators, so the next
// place can be prepared a few milliseconds at a time while the current one is being played.
import * as THREE from 'three';
import { V, rng, clamp, lerp, smooth, fbm2, noise3, hex, mixc, pick, jitter } from './util.js';
import * as S from './shaders.js';

// ---------------------------------------------------------------- running water
// path and width run downstream. falls: { at: [x, z], w: run, drop }. s is the distance along the water.
export function makeStream({ path, width, y0, falls, foam, profile, depth, ns = 260 }) {
  const curve = new THREE.CatmullRomCurve3(path.map(p => V(p[0], 0, p[1])), false, 'centripetal'), q = [];
  const at = u => { const x = clamp(u) * (width.length - 1), i = Math.min(width.length - 2, Math.floor(x)); return lerp(width[i], width[i + 1], smooth(0, 1, x - i)); };
  let len = 0, last = null;
  for (let i = 0; i <= ns; i++) { const u = i / ns, p = curve.getPoint(u), t = curve.getTangent(u); if (last) len += p.distanceTo(last); last = p; q.push({ x: p.x, z: p.z, tx: t.x, tz: t.z, u, s: len, w: at(u), out: 0 }); }
  const near = (x, z) => { let b = null, bd = 1e9; for (const p of q) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = p; } } return { q: b, d: Math.sqrt(bd) }; };
  if (profile) for (const p of q) { p.y = profile(p.u); p.foam = foam(p.u); }
  else {
    const f = falls.map(k => ({ ...k, s: near(...k.at).q.s }));
    for (const p of q) {
      p.y = y0; p.foam = 0;
      for (const k of f) { const a = (p.s - k.s) / k.w, big = Math.min(1, k.drop / .5); p.y -= k.drop * smooth(-.5, .5, a); p.foam = Math.max(p.foam, big * Math.exp(-((a / .62) ** 2)), .85 * big * smooth(.35, .55, a) * Math.exp(-Math.max(0, p.s - k.s - k.w * .5) / (.35 + .32 * k.drop))); p.out = Math.max(p.out, .10 * k.drop * Math.sin(Math.PI * clamp(a + .5)) + .055 * k.drop * smooth(-.5, .5, a) * smooth(2.2, .5, a)); }
    }
    let run = 0; for (let i = 0; i < q.length; i++) { if (i) run += Math.hypot(q[i].x - q[i - 1].x, q[i].y - q[i - 1].y, q[i].z - q[i - 1].z); q[i].l = run; } // the strokes on a fall follow the drop
  }
  return { q, near, depth };
}

// ---------------------------------------------------------------- brush strokes
export class Strokes {
  constructor() { this.d = []; }
  add(p, n, t, w, h, col, o = {}) {
    this.d.push([p.x, p.y, p.z, n.x, n.y, n.z, t.x, t.y, t.z, col[0], col[1], col[2], w, h, o.brush || 0, o.seed ?? Math.random(), o.group || 0, o.bill ? 1 : 0, o.sway || 0, o.stray || 0, o.at ? o.at[0] : p.x, o.at ? o.at[1] : p.z]);
  }
  mesh(groups) {
    const g = new THREE.InstancedBufferGeometry(), n = this.d.length;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    [['iP', 0, 3], ['iN', 3, 3], ['iT', 6, 3], ['iC', 9, 3], ['iS', 12, 4], ['iM', 16, 4], ['iR', 20, 2]].forEach(([k, o, c]) => {
      const a = new Float32Array(n * c);
      for (let i = 0; i < n; i++) for (let j = 0; j < c; j++) a[i * c + j] = this.d[i][o + j];
      g.setAttribute(k, new THREE.InstancedBufferAttribute(a, c));
    });
    g.instanceCount = n;
    const m = new THREE.Mesh(g, S.strokeMat(groups)); m.frustumCulled = false; return m;
  }
}

// ---------------------------------------------------------------- a ball of small triangles, one corner at a time (three's IcosahedronGeometry, unrolled)
const PHI = (1 + Math.sqrt(5)) / 2, BALL = [[-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0], [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI], [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1]].map(p => V(...p));
const FACES = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
export function* ball(detail) {
  const n = detail + 1, f = v => { const d = v.clone().normalize(); return V(Math.fround(d.x), Math.fround(d.y), Math.fround(d.z)); };
  for (let k = 0; k < FACES.length; k += 3) {
    const a = BALL[FACES[k]], b = BALL[FACES[k + 1]], c = BALL[FACES[k + 2]];
    const row = i => { const p = a.clone().lerp(c, i / n), q = b.clone().lerp(c, i / n), m = n - i, o = []; for (let j = 0; j <= m; j++) o.push(f(j === 0 && i === n ? p : p.clone().lerp(q, j / m))); return o; };
    let lo = row(0);
    for (let i = 0; i < n; i++) { const hi = row(i + 1); for (let j = 0; j < 2 * (n - i) - 1; j++) { const h = j >> 1; if (j % 2 === 0) { yield lo[h + 1]; yield hi[h]; yield lo[h]; } else { yield lo[h + 1]; yield hi[h + 1]; yield hi[h]; } } lo = hi; }
  }
}

// ---------------------------------------------------------------- rocks: convex cuts, then weathering
function rockForm(r, n, flat) {
  const pl = [];
  for (let i = 0; i < n; i++) {
    const y = 1 - 2 * (i + 0.5) / n, a = i * 2.39996 + r() * 1.1, k = Math.sqrt(1 - y * y);
    const d = V(k * Math.cos(a), y + (r() - 0.5) * 0.5, k * Math.sin(a)).normalize();
    pl.push([d.x, d.y, d.z, 0.70 + r() * 0.26]);
  }
  if (flat) { const t = V(0.05, 1, 0.09).normalize(); pl.push([t.x, t.y, t.z, flat]); }
  const s = Math.floor(r() * 1000);
  return (x, y, z) => {
    let e = 0;
    for (const p of pl) { const k = x * p[0] + y * p[1] + z * p[2]; if (k > 0.08) e += Math.exp(-15 * p[3] / k); }
    const b = -Math.log(e) / 15;
    return b * (1 + 0.11 * (noise3(x * 2.2 + 9, y * 2.2 + 9, z * 2.2 + 9, s) - 0.5) + 0.045 * (noise3(x * 7 + 9, y * 7 + 9, z * 7 + 9, s) - 0.5));
  };
}


export class Land {
  // terrain(x, z) is the height of the ground, wet(x, z, y) the depth of water over it (negative on dry land)
  constructor({ seed, terrain, wet, near, tn = 210, ts = 8.4, tint = {} }) {
    Object.assign(this, { terrain, wetF: wet, near, tn, ts, tint: { cool: hex(0x6f7a92), pale: hex(0xd6cebf), under: hex(0x5d6a4c), stones: [hex(0xb3aca0), hex(0xa2a3a6), hex(0xbab09d), hex(0x979ba4), hex(0xa79f94)], a: hex(0xb07a45), b: hex(0x62749a), c: hex(0xe9e2d2), d: hex(0x8a8b52), ...tint } });
    this.r = rng(seed); this.st = new Strokes(); this.rocks = []; this.scene = new THREE.Group(); this.shadow = new THREE.Group();
    this.y = { p: [], n: [], c: [], a: [], m: [], i: [], sp: [], sm: [], si: [] }; this.g = { P: [], C: [], A: [] };
    this.grid = new Float32Array((tn + 1) ** 2); this.wet = new Float32Array((tn + 1) ** 2);
  }
  *bake() {
    const { tn, ts } = this;
    for (let j = 0; j <= tn; j++) { for (let i = 0; i <= tn; i++) { const x = (i / tn * 2 - 1) * ts, z = (j / tn * 2 - 1) * ts, k = j * (tn + 1) + i; this.grid[k] = this.terrain(x, z); this.wet[k] = this.wetF(x, z, this.grid[k]); } if (j % 3 === 0) yield; }
  }
  sample(g, x, z) {
    const { tn, ts } = this, a = clamp((x / ts + 1) / 2, 0, 0.9999) * tn, b = clamp((z / ts + 1) / 2, 0, 0.9999) * tn;
    const i = Math.floor(a), j = Math.floor(b), u = a - i, v = b - j, k = j * (tn + 1) + i;
    return lerp(lerp(g[k], g[k + 1], u), lerp(g[k + tn + 1], g[k + tn + 2], u), v);
  }
  groundY(x, z) { return this.sample(this.grid, x, z); }
  wetAt(x, z) { return this.sample(this.wet, x, z); }
  groundN(x, z) { return V(this.groundY(x - 0.05, z) - this.groundY(x + 0.05, z), 0.1, this.groundY(x, z - 0.05) - this.groundY(x, z + 0.05)).normalize(); }
  // height of whatever solid thing is at x,z
  solidY(x, z, onlyBig) {
    let y = this.groundY(x, z);
    for (const { o, form, cs, sn } of this.rocks) {
      if (onlyBig && o.s[0] < 0.4) continue;
      const dx = x - o.c[0], dz = z - o.c[2]; if (Math.hypot(dx, dz) > Math.max(o.s[0], o.s[2]) * 1.15) continue;
      const X = (dx * cs - dz * sn) / o.s[0], Z = (dx * sn + dz * cs) / o.s[2];
      let lo = 0, hi = 1.2; const f = Y => { const l = Math.hypot(X, Y, Z); return l < form(X / l, Y / l, Z / l); };
      if (!f(0.001)) continue;
      for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; f(m) ? lo = m : hi = m; }
      y = Math.max(y, o.c[1] + lo * o.s[1]);
    }
    return y;
  }

  ground(look) {
    const { tn, ts, grid } = this, g = new THREE.BufferGeometry(), p = [], n = [], idx = [];
    for (let j = 0; j <= tn; j++) for (let i = 0; i <= tn; i++) {
      const x = (i / tn * 2 - 1) * ts, z = (j / tn * 2 - 1) * ts; p.push(x, grid[j * (tn + 1) + i], z);
      const m = this.groundN(x, z); n.push(m.x, m.y, m.z);
      if (i < tn && j < tn) { const a = j * (tn + 1) + i, b = a + 1, c = a + tn + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('aWet', new THREE.BufferAttribute(this.wet, 1)); g.setIndex(idx);
    this.scene.add(new THREE.Mesh(g, S.groundMat(look)));
    if (look?.steep >= 1) { const k = new THREE.Mesh(g, S.skirtMat()); k.renderOrder = -1; this.scene.add(k); this.skirt = k; }
  }

  *rock(o) {
    const r = rng(o.seed), form = rockForm(r, o.planes || 13, o.flat), T = this.tint, Y = this.y, groundY = (x, z) => this.groundY(x, z);
    const cs = Math.cos(o.ry || 0), sn = Math.sin(o.ry || 0), [sx, sy, sz] = o.s, [cx, cy, cz] = o.c;
    const P = (d) => { const l = Math.hypot(d.x, d.y, d.z), x = d.x / l, y = d.y / l, z = d.z / l, k = form(x, y, z); const X = x * k * sx, Z = z * k * sz; return V(cx + X * cs + Z * sn, cy + y * k * sy, cz - X * sn + Z * cs); };
    const surf = d => {
      const t = Math.abs(d.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0), a = V().crossVectors(d, t).normalize(), b = V().crossVectors(d, a), e = 0.035;
      const p = P(d), n = V().crossVectors(P(d.clone().addScaledVector(a, e)).sub(p), P(d.clone().addScaledVector(b, e)).sub(p)).normalize();
      if (n.dot(V().subVectors(p, V(cx, cy, cz))) < 0) n.negate();
      return { p, n };
    };
    const base = o.col || pick(r, T.stones);
    const hue = p => { const k = noise3(p.x * 1.6 + 30, p.y * 2.4 + 30, p.z * 1.6 + 30, 4); return mixc(mixc(base, T.cool, smooth(0.46, 0.68, k) * 0.75), T.pale, smooth(0.45, 0.2, k) * 0.45); };
    const damp = (c, p) => { if (o.wet) c = mixc(c, T.under, 0.55); return this.stain ? this.stain(c, p, r) : c; };
    // corners are shared, and what lies buried is left out; shadows get a lighter copy of each stone
    const shell = function* (detail, corner, index) {
      const cache = new Map(), t = []; let i = -1;
      for (const d of ball(detail)) {
        i++; const key = `${d.x.toFixed(4)},${d.y.toFixed(4)},${d.z.toFixed(4)}`; let v = cache.get(key);
        if (!v) cache.set(key, v = corner(d)); t[i % 3] = v; if (i % 3 === 2 && Math.max(t[0].h, t[1].h, t[2].h) > -0.14) index.push(t[0].i, t[1].i, t[2].i);
        if (i % 300 === 299) yield;
      }
    };
    yield* shell(o.detail || 10, d => {
      const { p, n } = surf(d), h = p.y - groundY(p.x, p.z), i = Y.p.length / 3, c = damp(hue(p), p);
      Y.p.push(p.x, p.y, p.z); Y.n.push(n.x, n.y, n.z); Y.c.push(...c); Y.a.push(smooth(0.16, -0.03, h) * (o.wet ? 0.3 : 1), o.crack || 0, o.moss ?? 0.8); Y.m.push(cx, cz, h); return { i, h };
    }, Y.i);
    yield* shell(Math.max(2, Math.round((o.detail || 10) * .42)), d => { const p = P(d), h = p.y - groundY(p.x, p.z), i = Y.sp.length / 3; Y.sp.push(p.x, p.y, p.z); Y.sm.push(cx, cz, h); return { i, h }; }, Y.si);
    this.rocks.push({ o, form, cs, sn });
    // strokes follow the planes of the stone
    const area = (sx * sz + sx * sy + sy * sz) * 2.6, count = Math.floor(area * (o.dens || 60));
    for (let i = 0; i < count; i++) {
      const d = V(r() * 2 - 1, r() * 1.25 - 0.25, r() * 2 - 1).normalize(), { p, n } = surf(d);
      if (p.y < groundY(p.x, p.z) - 0.02) continue;
      let t = V().crossVectors(n, V(0, 1, 0)); if (t.lengthSq() < 0.02) t.set(1, 0, 0.3); t.normalize();
      if (r() < 0.35) t.cross(n).normalize();
      t.applyAxisAngle(n, (r() - 0.5) * 1.0);
      let c = hue(p); const q2 = r();
      if (o.accent && q2 < 0.05) c = mixc(c, T.a, 0.4); else if (o.accent && q2 < 0.27) c = mixc(c, T.b, 0.40);
      else if (q2 < 0.34) c = mixc(c, T.c, 0.28); else if (q2 < 0.36) c = mixc(c, T.d, 0.5);
      c = damp(c, p);
      const sc = (o.big || 1) * (0.13 + 0.20 * r()) * Math.min(1, 0.45 + 0.6 * Math.min(sx, sz));
      this.st.add(p, n, t, sc, sc * (0.28 + 0.22 * r()), jitter(r, c, 0.11, 0.035), { brush: r() < 0.62 ? 0 : 1, seed: r(), at: [cx, cz] });
      if (i % 60 === 59) yield;
    }
    yield;
  }
  finishRocks(look) {
    const Y = this.y, f = (a, k) => new THREE.Float32BufferAttribute(a, k), g = new THREE.BufferGeometry(), s = new THREE.BufferGeometry();
    g.setAttribute('position', f(Y.p, 3)); g.setAttribute('normal', f(Y.n, 3)); g.setAttribute('aCol', f(Y.c, 3)); g.setAttribute('aAux', f(Y.a, 3)); g.setAttribute('aCtr', f(Y.m, 3)); g.setIndex(Y.i);
    s.setAttribute('position', f(Y.sp, 3)); s.setAttribute('aCtr', f(Y.sm, 3)); s.setIndex(Y.si);
    this.scene.add(new THREE.Mesh(g, S.rockMat(look))); this.shadow.add(new THREE.Mesh(s, S.rockShadowMat()));
  }

  // leaf touches over a little dome
  shrub(x, z, s, h, cols, n, o = {}) {
    const { r, st } = this, y0 = this.solidY(x, z), dark = o.dark || hex(0x27401f);
    for (let i = 0; i < n; i++) {
      const d = V(r() * 2 - 1, r() * 1.05 - 0.05, r() * 2 - 1).normalize(), k = 0.72 + 0.34 * r(), lump = 0.8 + 0.5 * noise3(d.x * 2.4 + x + 9, d.y * 2.4 + 9, d.z * 2.4 + z + 9, 6);
      const p = V(x + d.x * s * k * lump, y0 + Math.max(0, d.y) * h * k * lump, z + d.z * s * k * lump);
      const nn = V(d.x * 0.7 + (r() - .5) * .7, d.y + 0.45, d.z * 0.7 + (r() - .5) * .7).normalize(), t = V(r() - .5, 0.55, r() - .5).cross(nn).normalize().applyAxisAngle(nn, r() * 6);
      const sz = (0.075 + 0.075 * r()) * (o.leaf || 1), c = mixc(pick(r, cols), dark, smooth(1.0, 0.72, k) * 0.75);
      st.add(p, nn, t, sz * 1.25, sz * 0.72, jitter(r, c, 0.16, 0.04), { brush: o.brush ?? 3, seed: r(), sway: 0.010, at: [x, z] });
    }
  }
  tuft(x, z, n, h, spread, pal, dry = hex(0xc3a95e), dryness = 0.12) {
    const { r } = this, { P, C, A } = this.g, base = pick(r, pal);
    for (let i = 0; i < n; i++) {
      const a = r() * 6.283, d = Math.sqrt(r()) * spread, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      P.push(px, this.solidY(px, pz, true) - 0.03, pz); const c = jitter(r, r() < dryness ? dry : base, 0.18, 0.05); C.push(...c);
      A.push(a + (r() - .5) * 1.2, h * (0.55 + 0.6 * r()), 0.25 + 0.75 * r(), r());
    }
  }
  flower(x, y, z, c, s = 1) { const { r, st } = this; for (let j = 0; j < 4; j++) st.add(V(x + (r() - .5) * .05, y, z + (r() - .5) * .05), V(r() - .5, 1.2, r() - .5).normalize(), V(r() - .5, 0, r() - .5).normalize(), 0.062 * s, 0.045 * s, jitter(r, c, 0.04, 0.02), { brush: 2, seed: r(), bill: 1, sway: 0.012 }); }
  finishStrokes() { this.scene.add(this.st.mesh(false)); this.st = null; }
  finishGrass() {
    const { P, C, A } = this.g, g = new THREE.InstancedBufferGeometry(), v = [], ix = [];
    for (let i = 0; i <= 5; i++) { v.push(-1, i / 5, 0, 1, i / 5, 0); if (i < 5) { const k = i * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix);
    [['iP', P, 3], ['iC', C, 3], ['iA', A, 4]].forEach(([k, a, n]) => g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(a), n)));
    g.instanceCount = P.length / 3; this.scene.add(new THREE.Mesh(g, S.grassMat())); this.g = null;
  }

  // a ribbon laid along the stream, so its brush lines follow the current
  ribbon(stream) {
    const g = new THREE.BufferGeometry(), p = [], w = [], t = [], ix = [], M = 26, N = stream.q.length - 1;
    stream.q.forEach((q, i) => {
      for (let j = 0; j <= M; j++) {
        const o = (j / M * 2 - 1) * q.w * 1.45, x = q.x - q.tz * o + q.tx * q.out, z = q.z + q.tx * o + q.tz * q.out;
        p.push(x, q.y - 0.02 * q.foam * (j % 2), z); w.push(q.l ?? q.s, o, q.foam); t.push(q.tx, q.tz);
        if (i < N && j < M) { const a = i * (M + 1) + j, b = a + 1, c = a + M + 1, d = c + 1; ix.push(a, b, c, b, d, c); }
      }
    });
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aW', new THREE.Float32BufferAttribute(w, 3)); g.setAttribute('aT', new THREE.Float32BufferAttribute(t, 2)); g.setIndex(ix); return g;
  }
  // open water. field(x, z) gives o (distance offshore), a (distance along the shore) and the way out to sea
  open(field, n = 150) {
    const g = new THREE.BufferGeometry(), p = [], w = [], t = [], ix = [], ok = [], ts = this.ts;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const x = (i / n * 2 - 1) * ts, z = (j / n * 2 - 1) * ts, f = field(x, z); p.push(x, 0, z); w.push(f.a, f.o, 0); t.push(f.tx, f.tz); ok.push(f.o > -1.1 && Math.hypot(x, z) < 9.4); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; if (ok[a] && ok[b] && ok[c] && ok[d]) ix.push(a, c, b, b, c, d); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aW', new THREE.Float32BufferAttribute(w, 3)); g.setAttribute('aT', new THREE.Float32BufferAttribute(t, 2)); g.setIndex(ix); return g;
  }
  done(extra) { for (const m of [...this.scene.children, ...this.shadow.children]) m.frustumCulled = false; this.y = null; return Object.assign(this, extra); }
}
