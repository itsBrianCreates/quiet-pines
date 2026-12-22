// Grows a bonsai from one of the plans in trees.js: trunk, roots, dead wood, pads of needles, and the
// wild shoots that a grower would take off. It is a generator, so a tree can grow a piece at a time while another picture moves.
import * as THREE from 'three';
import { V, rng, clamp, lerp, smooth, noise2, noise3, hex, mixc, pick, jitter } from './util.js';
import { Strokes } from './world.js';
import * as S from './shaders.js';

const cat = pts => new THREE.CatmullRomCurve3(pts, false, 'centripetal');

export function* growTree(plan, land) {
  const solidY = (x, z) => land.solidY(x, z);
  const TRUNK = plan.trunk, base0 = TRUNK[0], r = rng(plan.seed), wood = { p: [], n: [], s: [], g: [], i: [] }, tufts = [], dabs = new Strokes();

  const tube = (pts, radii, o = {}) => {
    const c = pts.getPoint ? pts : cat(pts), rings = o.rings || 16, seg = o.seg || 8, L = c.getLength(), base = wood.p.length / 3;
    const P = [], frames = []; let nrm = null, prev = null;
    for (let i = 0; i <= rings; i++) {
      const u = i / rings, p = c.getPoint(u), t = c.getTangent(u).normalize();
      if (!nrm) { nrm = Math.abs(t.y) < .9 ? V(0, 1, 0) : V(1, 0, 0); nrm.addScaledVector(t, -nrm.dot(t)).normalize(); }
      else { const q = new THREE.Quaternion().setFromUnitVectors(prev, t); nrm.applyQuaternion(q); nrm.addScaledVector(t, -nrm.dot(t)).normalize(); }
      prev = t; const b = V().crossVectors(t, nrm), x = u * (radii.length - 1), k = Math.min(radii.length - 2, Math.floor(x)), rad = lerp(radii[k], radii[k + 1], x - k);
      frames.push({ p, n: nrm.clone(), b, rad, u });
      for (let j = 0; j <= seg; j++) {
        const a = j / seg * 6.28318, w = (o.twist || 0) * u * L, lb = o.lobes || 0, sd = o.seed || 0;
        let m = 1 + lb * (0.55 * Math.sin(3 * a + w * 3 + sd) + 0.32 * Math.sin(5 * a - w * 4 + sd * 2) + 0.20 * Math.sin(9 * a + w * 7));
        m += (o.knob ?? 0.12) * (noise2(Math.cos(a) * 1.2 + 9 + sd, u * L * 4 + Math.sin(a) * 1.2, 0, 0, 3) - .5) * 2;
        P.push(p.clone().addScaledVector(nrm, Math.cos(a) * rad * m).addScaledVector(b, Math.sin(a) * rad * m));
      }
    }
    const W = seg + 1;
    for (let i = 0; i <= rings; i++) for (let j = 0; j <= seg; j++) {
      const at = (ii, jj) => P[clamp(ii, 0, rings) * W + ((jj % seg) + seg) % seg], p = P[i * W + j];
      const n = V().crossVectors(V().subVectors(at(i, j + 1), at(i, j - 1)), V().subVectors(at(i + 1, j), at(i - 1, j))).normalize();
      if (n.dot(V().subVectors(p, frames[i].p)) < 0) n.negate();
      const u = i / rings, a = j / seg * 6.28318; let d = o.dead || 0;
      if (typeof d === 'function') d = d(u, a);
      wood.p.push(p.x, p.y, p.z); wood.n.push(n.x, n.y, n.z); wood.s.push(u * L + (o.seed || 0) * .37, j / seg, frames[i].rad, d); wood.g.push(o.group || 0, o.wild || 0);
      if (i < rings && j < seg) { const k = base + i * W + j; wood.i.push(k, k + W, k + 1, k + 1, k + W, k + W + 1); }
    }
    return c;
  };

  // ---- trunk, with a ribbon of deadwood winding up it
  const trunkPts = TRUNK.map(p => V(p[0], p[1], p[2]));
  const trunk = tube(trunkPts, TRUNK.map(p => p[3]), {
    rings: 120, seg: 40, lobes: .17, twist: 1.0, seed: 1, knob: .10,
    dead: (u, a) => { const c = 2.4 + u * 5.2, d = Math.abs(((a - c) % 6.283 + 9.425) % 6.283 - 3.1416); return smooth(.95 - .5 * u, .30 - .2 * u, d) * smooth(.80, .55, u) * smooth(-.02, .06, u); },
  });
  yield;
  // ---- roots gripping the stone
  [[.25, 1.05, .125], [1.05, .72, .10], [1.75, 1.0, .12], [2.55, .85, .11], [3.35, .95, .12], [4.15, .62, .09], [4.9, .8, .10], [5.6, .9, .11], [.7, .5, .07], [2.15, .55, .07], [3.0, .5, .07]].forEach(([a, len, rad], i) => {
    const o = V(base0[0] + .03, 0, base0[2] + .01), pts = [V(o.x + Math.cos(a) * .06, 1.08, o.z + Math.sin(a) * .06)], w = (r() - .5) * 1.0;
    for (let k = 1; k <= 5; k++) { const d = .17 + len * k / 5, an = a + w * (k / 5) + (r() - .5) * .22, x = o.x + Math.cos(an) * d, z = o.z + Math.sin(an) * d; pts.push(V(x, solidY(x, z) + rad * (k === 1 ? 1.0 : .42 - .10 * k), z)); }
    tube(pts, [rad * 1.25, rad * 1.1, rad * .85, rad * .6, rad * .38, .012], { rings: 26, seg: 10, lobes: .12, twist: 2, seed: i + 3, knob: .22, dead: i === 3 || i === 8 ? .75 : 0 });
  });
  yield;
  // ---- jin: old dead wood kept on purpose
  const dead = (pts, rad, s) => tube(pts.map(p => V(...p)), rad, { rings: 26, seg: 10, lobes: .14, twist: 3, seed: s, knob: .16, dead: 1 });
  plan.jin.forEach(([pts, rad], i) => dead(pts, rad, 20 + i));

  // ---- foliage
  const up = V(0, 1, 0);
  const GREEN = [hex(0x26442c), hex(0x1f3a2c), hex(0x2f5230), hex(0x33502a)], WGREEN = [hex(0x4b7030), hex(0x3f6430)];
  const lobe = (c, rad, n, group, padN, wild, stray = 0, along = null) => {
    for (let i = 0; i < n; i++) {
      const d = V(r() * 2 - 1, r() * 1.35 - .35, r() * 2 - 1).normalize(), k = Math.pow(r(), .35);
      const p = c.clone().add(V(d.x * rad * k, d.y * rad * .72 * k, d.z * rad * k));
      const dir = d.clone().multiplyScalar(.75).addScaledVector(up, wild ? .45 : .75).add(V(r() - .5, r() - .5, r() - .5).multiplyScalar(.35)).normalize();
      if (along) dir.multiplyScalar(.8).addScaledVector(along, .75).normalize();
      const n2 = d.clone().multiplyScalar(.95).addScaledVector(padN || up, .38).normalize();
      tufts.push([p.x, p.y, p.z, dir.x, dir.y, dir.z, n2.x, n2.y, n2.z, (wild ? 1.12 : 1.06) * (.72 + .56 * r()), r(), group, stray]);
    }
    if (!stray) for (let i = 0; i < (wild ? 1 : 6); i++) {
      const d = V(r() - .5, r() * .7 - .55, r() - .5).multiplyScalar(rad * 1.3), p = c.clone().add(d), s = rad * (.75 + .5 * r());
      dabs.add(p, V(d.x, d.y * .5 + rad * .25, d.z).normalize(), V(1, 0, 0), s * 1.3, s * .8, jitter(r, pick(r, wild ? WGREEN : GREEN), .15, .03), { brush: 2, bill: 1, seed: r(), group });
    }
  };

  const groups = [{ name: 'trunk', idx: 0 }], paths = { trunk };
  const ellipsoids = [];
  let gi = 1;
  for (const b of plan.branches) {
    const g = gi++, s = trunk.getPoint(b.start), pts = [s, ...b.pts.map(p => V(...p))];
    const path = tube(pts, pts.map((_, i) => b.r * lerp(1.15, .34, i / (pts.length - 1))), { rings: 34, seg: 14, lobes: .10, twist: 3, seed: g + 30, group: g, knob: .18 });
    paths[b.name] = path;
    b.pads.forEach((pd) => {
      const [x, y, z, rx, ry, rz] = pd, c = V(x, y, z); ellipsoids.push({ c, r: V(rx * 1.05, ry * 1.25, rz * 1.05), group: g });
      // the nearest point on the branch feeds this pad
      let best = 0, bd = 9; for (let i = 0; i <= 30; i++) { const d = path.getPoint(i / 30).distanceTo(V(x, y - ry, z)); if (d < bd) { bd = d; best = i / 30; } }
      const feed = path.getPoint(clamp(best - .10)), nl = Math.round(6 + rx * rz * 36);
      for (let i = 0; i < nl; i++) {
        const a = i * 2.39996 + r(), k = Math.sqrt((i + .35) / nl), dx = Math.cos(a) * k, dz = Math.sin(a) * k, dome = Math.sqrt(Math.max(0, 1 - k * k * .92));
        const q = V(x + dx * rx, y + ry * (dome * 1.35 - .60) + (r() - .5) * .12, z + dz * rz), pn = V(dx * .8, .35 + dome * .7, dz * .8).normalize(), rad = .085 + .055 * r();
        lobe(q, rad, 8 + Math.floor(r() * 4), g, pn, 0);
        if (i % 2 === 0 || k > .7) { const mid = feed.clone().lerp(q, .5).add(V((r() - .5) * .08, -.06 - .05 * r(), (r() - .5) * .08)); tube([feed.clone(), mid, q.clone().add(V(0, -.03, 0))], [b.r * .30 + .006, .013, .004], { rings: 7, seg: 5, group: g, seed: r() * 50, knob: .1 }); }
        // untidy tufts around the rim, tidied away as you prune
        if (k > .72 && r() < .55) lobe(q.clone().add(V(dx * .13, .07 + .10 * r(), dz * .13)), .05, 4, g, pn, 0, .10 + .85 * r());
      }
    });
    groups.push({ name: b.name, idx: g, pivot: s.clone(), axis: V().crossVectors(up, path.getPoint(1).clone().sub(s).setY(0).normalize()).normalize(), mass: b.name === 'crown' ? .3 : 1 }); yield;
  }

  // ---- wild shoots
  const wilds = [];
  for (const [wi, w] of plan.wild.entries()) {
    const g = gi++, parent = w.on === 'trunk' ? 0 : groups.find(x => x.name === w.on).idx, s = paths[w.on].getPoint(w.u), pts = [s, ...w.off.map(o => s.clone().add(V(...o)))];
    const path = tube(pts, pts.map((_, i) => w.r * lerp(1.1, .22, i / (pts.length - 1))), { rings: 30, seg: 9, seed: g + 60, group: g, wild: 1, knob: .10 });
    const samples = [], com = V(); let cn = 0;
    for (let i = 1; i <= 12; i++) { const p = path.getPoint(i / 12); samples.push(p); com.add(p); cn++; }
    const nodes = Array.from({ length: 12 }, (_, i) => i > 9 ? .955 + .045 * (i - 10) : lerp(w.tie + .10, .93, (i + (r() - .5) * .7 * (i ? 1 : 0)) / 9.4));
    nodes.forEach((u, i) => {
      const p = path.getPoint(u), t = path.getTangent(u), a = i * 2.4 + wi, side = V(Math.cos(a), .35, Math.sin(a)); side.addScaledVector(t, -side.dot(t) * .6).normalize();
      const last = u >= .96, q = last ? p.clone() : p.clone().addScaledVector(side, lerp(.27, .07, u) * (.45 + .85 * r())).addScaledVector(t, .06 + .10 * r()).add(V(0, .03, 0));
      if (!last) tube([path.getPoint(u - .04), p.clone().lerp(q, .5).add(V(0, .02, 0)), q], [.013, .009, .004], { rings: 6, seg: 5, group: g, wild: 1, seed: r() * 40 });
      if (!last && r() < .8) lobe(p.clone().lerp(q, .45).add(V(0, .02, 0)), .035, 3, g, side, 1, 0, t);
      lobe(q, last ? .07 : .045 + .03 * r(), last ? 7 : 4 + Math.floor(r() * 4), g, side.clone().add(up).normalize(), 1, 0, t); samples.push(q); com.add(q); cn++;
    });
    com.multiplyScalar(1 / cn);
    const dir = path.getTangent(w.tie).normalize(), cut = path.getPoint(w.tie);
    const perch = path.getPoint(1).clone().add(V(0, .13, 0));
    const grp = { name: w.name, idx: g, parent, pivot: s.clone(), wild: true, axis: V().crossVectors(dir, Math.abs(dir.y) < .8 ? up : V(1, 0, 0)).normalize(), axis2: null, phase: wi * 1.7 };
    grp.axis2 = V().crossVectors(dir, grp.axis).normalize();
    groups.push(grp); wilds.push({ ...w, idx: g, parent, samples, com, cut, dir, dir0: path.getTangent(.03).normalize(), stub: w.stub || .06, perch, radius: w.r * 1.06, group: grp, cutDone: false });
    yield;
  }

  yield;
  // ---- geometry out
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(wood.p, 3)); wg.setAttribute('normal', new THREE.Float32BufferAttribute(wood.n, 3));
  wg.setAttribute('aS', new THREE.Float32BufferAttribute(wood.s, 4)); wg.setAttribute('aG', new THREE.Float32BufferAttribute(wood.g, 2)); wg.setIndex(wood.i);

  const ng = new THREE.InstancedBufferGeometry();
  {
    const v = [], d = [], l = [], ix = [], N = 24;
    for (let i = 0; i < N; i++) {
      const a = i * 2.39996, k = Math.pow((i + .5) / N, .62), th = k * 1.45, dir = [Math.sin(th) * Math.cos(a), Math.cos(th), Math.sin(th) * Math.sin(a)], L = (1.04 - .30 * k) * (.80 + .4 * r()), q = r(), b = i * 5;
      [[-1, 0], [1, 0], [-1, .5], [1, .5], [0, 1]].forEach(p => { v.push(p[0], p[1], 0); d.push(...dir); l.push(L, q); });
      ix.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4);
    }
    ng.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); ng.setAttribute('aDir', new THREE.Float32BufferAttribute(d, 3)); ng.setAttribute('aL', new THREE.Float32BufferAttribute(l, 2)); ng.setIndex(ix);
    const n = tufts.length, take = (o, c) => { const a = new Float32Array(n * c); tufts.forEach((t, i) => { for (let j = 0; j < c; j++) a[i * c + j] = t[o + j]; }); return new THREE.InstancedBufferAttribute(a, c); };
    ng.setAttribute('iP', take(0, 3)); ng.setAttribute('iD', take(3, 3)); ng.setAttribute('iN', take(6, 3)); ng.setAttribute('iA', take(9, 4)); ng.instanceCount = n;
  }
  const scene = new THREE.Group(), shadow = new THREE.Group();
  scene.add(new THREE.Mesh(wg, S.woodMat()), dabs.mesh(true), new THREE.Mesh(ng, S.needleMat()));
  shadow.add(new THREE.Mesh(wg, S.woodShadowMat()), new THREE.Mesh(ng, S.needleShadowMat()));
  for (const m of [...scene.children, ...shadow.children]) m.frustumCulled = false;
  return { plan, scene, shadow, groups, wilds, trunk, ellipsoids, dispose: () => { for (const m of [...scene.children, ...shadow.children]) { m.geometry.dispose(); m.material.dispose(); } }, stats: { tufts: tufts.length, wood: wood.i.length / 3 } };
}
