// Small helpers: seeded randomness, noise, colours, and the two hand-made textures
// (paper/pigment noise and brush stamps) that everything is painted with.
import * as THREE from 'three';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (x, y, z, s) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);

// tileable 2D value noise
export function noise2(x, y, px = 0, py = 0, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), u = fade(x - xi), v = fade(y - yi);
  const w = (n, p) => (p ? ((n % p) + p) % p : n);
  const a = hash(w(xi, px), w(yi, py), 0, s), b = hash(w(xi + 1, px), w(yi, py), 0, s);
  const c = hash(w(xi, px), w(yi + 1, py), 0, s), d = hash(w(xi + 1, px), w(yi + 1, py), 0, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm2(x, y, oct = 4, px = 0, py = 0, s = 0) {
  let a = 0.5, f = 0, n = 0;
  for (let i = 0; i < oct; i++) {
    f += a * noise2(x, y, px, py, s + i * 17); n += a;
    x *= 2; y *= 2; px *= 2; py *= 2; a *= 0.5;
  }
  return f / n;
}
export function noise3(x, y, z, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const h = (i, j, k) => hash(xi + i, yi + j, zi + k, s);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v),
    l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v), w);
}

// ---- colour, kept in display space because we mix like a painter, not a renderer
export const hex = h => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
export const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];
export function jitter(r, c, v = 0.08, h = 0.03) {
  const k = 1 + (r() - 0.5) * 2 * v;
  return [c[0] * k + (r() - 0.5) * h, c[1] * k + (r() - 0.5) * h * 0.7, c[2] * k + (r() - 0.5) * h];
}

function dataTex(data, w, h) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// R: slow pigment clouds, G: paper tooth, B: long streaks running along x, A: medium mottling
export function makeNoiseTexture(N = 512) {
  const ch = [0, 1, 2, 3].map(() => new Float32Array(N * N));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, i = y * N + x;
    ch[0][i] = fbm2(u * 6, v * 6, 5, 6, 6, 1);
    ch[1][i] = 0.55 * fbm2(u * 128, v * 128, 2, 128, 128, 5) + 0.25 * noise2(u * 24, v * 190, 24, 190, 9) + 0.25 * noise2(u * 190, v * 24, 190, 24, 13);
    ch[2][i] = fbm2(u * 4, v * 48, 3, 4, 48, 23);
    ch[3][i] = fbm2(u * 22, v * 22, 3, 22, 22, 31);
  }
  const out = new Uint8Array(N * N * 4);
  ch.forEach((c, k) => {
    let m = 0; for (const x of c) m += x; m /= c.length;
    let s = 0; for (const x of c) s += (x - m) ** 2; s = Math.sqrt(s / c.length);
    for (let i = 0; i < c.length; i++) out[i * 4 + k] = clamp(0.5 + (c[i] - m) / s * 0.2) * 255;
  });
  return dataTex(out, N, N);
}

// 2x2 atlas of brush stamps. R: coverage, G: bristle value.
// 0 loaded flat brush, 1 dry brush, 2 round dab, 3 leaf touch
export function makeBrushTexture(C = 256) {
  const N = C * 2, out = new Uint8Array(N * N * 4);
  for (let k = 0; k < 4; k++) {
    const ox = (k % 2) * C, oy = (k >> 1) * C;
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const u = x / C * 2 - 1, v = y / C * 2 - 1;
      let a = 0, g = 0.5;
      const br = fbm2(v * 13 + 40, k * 7.3, 2, 0, 0, 3 + k), br2 = noise2(v * 34 + 80, u * 1.2 + k * 3, 0, 0, 11);
      if (k < 2) {
        const w = 0.80 - 0.10 * noise2(u * 2 + 5, k * 9, 0, 0, 7) - 0.16 * u * u;
        const start = -0.90 + 0.22 * br, end = 0.88 - (k ? 0.75 : 0.42) * br2;
        a = smooth(w, w - 0.12, Math.abs(v)) * smooth(start, start + 0.07, u) * smooth(end, end - 0.10, u);
        if (k === 1) a *= smooth(0.30, 0.52, br2 * 0.65 + br * 0.5 + 0.22 * (0.4 - u) - 0.05);
        g = 0.5 + (br - 0.5) * 0.9 + (br2 - 0.5) * 0.55 - 0.08 * u;
      } else if (k === 2) {
        const an = Math.atan2(v, u), rr = Math.hypot(u, v);
        const R = 0.72 + 0.20 * (fbm2(Math.cos(an) * 1.6 + 9, Math.sin(an) * 1.6 + 9, 3, 0, 0, 21) - 0.5) * 2;
        a = smooth(R, R - 0.12, rr); g = 0.45 + (fbm2(u * 3 + 9, v * 3 + 9, 3, 0, 0, 5) - 0.5) + 0.12 * v;
      } else {
        const w = 0.62 * Math.pow(Math.max(0, 1 - u * u), 0.8) * (1 - 0.35 * u);
        a = smooth(w, w - 0.12, Math.abs(v + 0.08 * Math.sin(u * 2.5))) * smooth(0.96, 0.86, Math.abs(u));
        g = 0.5 + 0.25 * v + (br2 - 0.5) * 0.35 + 0.12 * u;
      }
      const i = ((oy + y) * N + ox + x) * 4;
      out[i] = clamp(a) * 255; out[i + 1] = clamp(g) * 255; out[i + 2] = 0; out[i + 3] = 255;
    }
  }
  const t = dataTex(out, N, N);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
