// The game: choose a place, spin the painting, take off the wild shoots, watch the tree find its shape.
import * as THREE from 'three';
import { V, clamp, lerp, smooth, hex, jitter, makeNoiseTexture, makeBrushTexture } from './util.js';
import { U, NG } from './shaders.js';
import { PLACES } from './places.js';
import { growTree } from './tree.js';
import { TREES } from './trees.js';
import { Painter } from './post.js';
import { makeDragonfly, makeThread, makeShears, makeCutFace, Bits } from './props.js';
import { Sound } from './audio.js';

THREE.ColorManagement.enabled = false;
const $ = id => document.getElementById(id), canvas = $('painting'), next = $('next'), mute = $('mute'), back = $('back'), other = $('other'), home = $('home'), title = $('title');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.info.autoReset = false;

U.uNoise.value = makeNoiseTexture(); U.uBrush.value = makeBrushTexture(); U.uWind.value = calm ? .3 : 1;
const painter = new Painter(renderer), sound = new Sound();
const tools = new THREE.Scene(), fly = makeDragonfly(), shears = makeShears(), bits = new Bits(); tools.add(fly, shears);

// ---------------------------------------------------------------- the three places
// Each keeps its own land, tree, light and camera, so that all three can stand on the page at once.
const target = n => { const t = new THREE.WebGLRenderTarget(n, n, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); t.depthTexture = new THREE.DepthTexture(n, n, THREE.UnsignedIntType); return t; };
const shadowRT = target(2048);
const stages = TREES.map((plan, n) => {
  const place = PLACES[plan.place], sun = V(...place.sun).normalize(), sunCam = new THREE.OrthographicCamera(-6.6, 6.6, 6.6, -6.6, 1, 30); sunCam.position.copy(sun).multiplyScalar(15).add(V(.4, 1, 0)); sunCam.lookAt(.4, 1, 0); sunCam.updateMatrixWorld();
  return {
    n, plan, place, name: plan.place, sun, sunCam, shadowMat: new THREE.Matrix4().multiplyMatrices(sunCam.projectionMatrix, sunCam.matrixWorldInverse), small: null, stale: true, // small: its shadows while it stands on the first page
    scene: new THREE.Scene(), shadows: new THREE.Scene(), cam: new THREE.PerspectiveCamera(25, 1, 2, 40), M: Array.from({ length: NG }, () => new THREE.Matrix4()), F: Array.from({ length: NG }, () => new THREE.Vector4()), world: null, tree: null,
    reveal: 0, ragged: 1, leaves: 0, wash: 0, progress: 0, glow: 0, glowY: -1, cuts: [], wind: (calm ? .3 : 1) * (place.wind || 1), // how much of it is painted, and how far along its tree is
    born: -1, az: .12, vAz: 0, el: .3, big: 0, beat: n * 1.9, home: 1, mini: true, seat: null, held: null, view: { far: place.far },
  };
});
let stage = stages[0], place = stage.place, world = null, tree = null, level = 0, M = stage.M, F = stage.F;
// put on a place's light, water, wind, and the pose of its branches
function wear(s) {
  const p = s.place; U.uSun.value.copy(s.sun); U.uShadowMat.value.copy(s.shadowMat); U.uShadow.value = (s.mini && s.small || shadowRT).depthTexture; U.uG.value = s.M; U.uGf.value = s.F; U.uLeaf.value.set(...s.plan.leaf); U.uMid.value.set(...(p.mid || [0, 0])); U.uWind.value = s.wind;
  U.uLitM.value.set(...p.light); U.uLitA.value.set(...p.glow); U.uDkA.value.set(...p.shade[0]); U.uDkB.value.set(...p.shade[1]); U.uWatA.value.set(...p.water[0]); U.uWatB.value.set(...p.water[1]); U.uWatL.value.set(...p.water[2]);
  U.uReveal.value = s.reveal; U.uRagged.value = s.ragged; U.uTreeReveal.value = s.leaves; U.uProgress.value = s.progress; U.uGlow.value = s.glow; U.uGlowY.value = s.glowY; if (s.world.skirt) s.world.skirt.visible = !s.mini; // (its hidden slope would cover the scene below)
}
for (const s of stages) s.view.wear = () => wear(s);
// A place takes a second or two to lay out, so it is made a sliver at a time while something else is on the page.
function* raise(s) {
  const w = yield* s.place.build(), t = yield* growTree(s.plan, w); s.scene.add(w.scene, t.scene); s.shadows.add(w.shadow, t.shadow);
  for (const x of t.wilds) { x.face = makeCutFace(); x.thread = makeThread(); s.scene.add(x.face, x.thread); }
  s.world = w; s.tree = t; replant(s); return s;
}
let making = null;
function lay(s, until) {
  if (s.tree) return s; if (making?.s !== s) making = { s, gen: raise(s) }; // (only one is ever half made)
  do if (making.gen.next().done) { making = null; return s; } while (!until || performance.now() < until); return null;
}
const unmade = () => making?.s || [1, 2, 0].map(i => stages[(level + i) % 3]).find(s => !s.tree);
// all its wild shoots back again
function replant(s, sprouting = false) {
  s.cuts = []; if (!sprouting) s.progress = 0; s.glow = 0; s.glowY = -1; s.done = false; s.M.forEach(m => m.identity()); s.F.forEach(f => f.set(0, 0, 0, 0)); for (const g of s.tree.groups) Object.assign(g, { ang: 0, vel: 0, hi: 0, hiT: 0, body: null });
  for (const w of s.tree.wilds) { Object.assign(w, { cutDone: false, tiedAt: null }); w.face.visible = w.thread.visible = false; s.F[w.idx].set(sprouting ? 1 : 0, 0, 1, 0); }
}

// ---------------------------------------------------------------- camera
const cam = new THREE.PerspectiveCamera(25, 1, 2, 40);
const orbit = { az: .12, el: .25, vAz: 0, vEl: 0, zoom: 1, zoomT: 1, idle: 0, base: 15, target: V(.15, 2.02, 0) };
const viewOf = s => { const aspect = Math.max(1, innerWidth) / Math.max(1, innerHeight), t = Math.tan(cam.fov * Math.PI / 360), tall = aspect < .8, { look } = s.place; return { aspect, t, base: Math.max(18.0 * look.zoom, (look.wide || 6.0) / (2 * t * aspect)), x: s.plan.x, y: (tall ? 1.65 : 1.74) + look.y * (tall ? .6 : 1) }; };
// Point a camera at a place. k, cx and cy shrink the finished picture and set it down elsewhere on the sheet, which leaves its perspective alone.
function aim(c, s, az, el, zoom = 1, k = 1, cx = 0, cy = 0) {
  const v = viewOf(s), d = v.base * zoom, q = Math.cos(el); c.aspect = v.aspect; c.near = Math.max(1, v.base * .5 - 7.5); c.far = v.base * 1.6 + 14; c.updateProjectionMatrix();
  if (k !== 1 || cx || cy) { const e = c.projectionMatrix.elements; for (let i = 0; i < 16; i += 4) { e[i] = k * e[i] + cx * e[i + 3]; e[i + 1] = k * e[i + 1] + cy * e[i + 3]; } c.projectionMatrixInverse.copy(c.projectionMatrix).invert(); }
  c.position.set(v.x + Math.sin(az) * q * d, v.y + Math.sin(el) * d, Math.cos(az) * q * d); c.lookAt(v.x, v.y, 0); c.updateMatrixWorld(); return v;
}
function placeCamera(k, cx, cy) { const v = aim(cam, stage, orbit.az, orbit.el, orbit.zoom, k, cx, cy); orbit.base = v.base; orbit.target.set(v.x, v.y, 0); }
// How finely to paint. A change of resolution nudges every brush stroke, so it is settled while the picture is
// painting in, and only touched mid-game if the machine is really struggling. The first page has its own: small pictures
// show every softness, and they sway slowly, so there a slow machine first draws half as often, and only then less finely.
const touch = matchMedia('(pointer: coarse)').matches, TOP = touch ? { page: 2.0e6, scene: 1.3e6 } : { page: 4.2e6, scene: 2.3e6 }, most = { ...TOP };
const tune = {
  on: 'page', sum: 0, n: 0, bad: 0, good: 0, half: false,
  tick(s) {
    const slow = game.phase === 'play' || game.phase === 'done', page = game.phase === 'home'; if (game.phase === 'open' || game.phase === 'close') return; // on its way from one to the other
    this.sum += s; if (++this.n < (slow ? 60 : 24)) return; const avg = this.sum / this.n; this.sum = this.n = 0;
    if (U.uTime.value < 1.4) return; const limit = slow ? .030 : page && this.half ? .040 : .0205; this.bad = avg > limit ? this.bad + 1 : 0; this.good = avg < limit * .87 ? this.good + 1 : 0;
    if (this.bad < (slow ? 3 : 2)) return; this.bad = 0;
    if (page && !this.half) { this.half = true; return; }
    const least = !page ? 4e5 : avg > .065 ? 6e5 : clamp(innerWidth * innerHeight, 1.3e6, TOP.scene); if (most[this.on] > least) { most[this.on] = Math.max(least, most[this.on] * .76); resize(); }
  },
  fresh(on = this.on) { // new paper: try for more detail
    const now = most[this.on]; this.sum = this.n = this.bad = 0; if (this.good > 12 && now < TOP[this.on]) most[this.on] = Math.min(TOP[this.on], now / .76); this.good = 0; this.on = on; if (most[on] !== now) resize();
  },
};
function resize() { painter.resize(Math.max(1, innerWidth), Math.max(1, innerHeight), Math.min(devicePixelRatio || 1, 2), most[tune.on]); placeCamera(); setOut(); }
addEventListener('resize', resize);

// ---------------------------------------------------------------- branches as springs
const tmp = { a: new THREE.Matrix4(), b: new THREE.Matrix4(), q: new THREE.Quaternion(), q2: new THREE.Quaternion() };
const groundY = (x, z) => world.groundY(x, z), wetAt = (x, z) => world.wetAt(x, z), solidY = (x, z, b) => world.solidY(x, z, b), nearStream = (x, z) => world.near(x, z);
const paper = { from: [V(), V()], to: [V(), V()], page: PLACES.creek.paper }; // page: the sheet that the first page is painted on
const turnPaper = p => { paper.from[0].copy(U.uPapA.value); paper.from[1].copy(U.uPapB.value); paper.to[0].set(...p[0]); paper.to[1].set(...p[1]); const top = `rgb(${p[1].map((v, i) => Math.round(v * 255 - 4 - i * 2))})`; document.documentElement.style.setProperty('--top', top); document.querySelector('meta[name=theme-color]').content = top; }; // (the edges are painted a little darker)
const blendPaper = k => { U.uPapA.value.lerpVectors(paper.from[0], paper.to[0], k); U.uPapB.value.lerpVectors(paper.from[1], paper.to[1], k); };
// go to a place to work on its tree
function enter(s) {
  lay(s); stage = s; ({ place, world, tree, M, F, n: level } = s); game.cuts = s.cuts; game.snip = game.hover = game.target = null; later.length = 0; s.scene.add(bits.mesh); bits.clear(); painter.wu.uRip.value.forEach(r => r.set(0, 0, -99, 0));
  rest.perch.set(...s.plan.rest); sound.setPlace(s.name); sound.setProgress(s.cuts.length / tree.wilds.length); turnPaper(place.paper);
}
const about = (out, pivot, q) => { out.makeRotationFromQuaternion(q); const p = V().copy(pivot).applyQuaternion(q); out.setPosition(pivot.x - p.x, pivot.y - p.y, pivot.z - p.z); return out; };
function poseGroups(t, dt, { tree, M, F, wind } = stage) {
  for (const g of tree.groups) {
    if (!g.idx) continue; const f = F[g.idx];
    g.hi += (g.hiT - g.hi) * Math.min(1, dt * 6); f.y = g.hi;
    if (g.body) { bodyStep(g, t, dt); continue; }
    g.vel += (-g.ang * 62 - g.vel * 4.6) * dt; g.ang += g.vel * dt;
    if (g.wild) {
      const s = (.022 + .030 * g.hi) * wind; tmp.q.setFromAxisAngle(g.axis, Math.sin(t * 1.15 + g.phase) * s + g.ang); tmp.q2.setFromAxisAngle(g.axis2, Math.sin(t * .83 + g.phase * 2) * s); tmp.q.multiply(tmp.q2);
      about(tmp.a, g.pivot, tmp.q); M[g.idx].multiplyMatrices(M[g.parent], tmp.a);
    } else about(M[g.idx], g.pivot, tmp.q.setFromAxisAngle(g.axis, g.ang + Math.sin(t * .8 + g.idx) * .004 * wind));
  }
}

// ---------------------------------------------------------------- ripples
let ripN = 0;
const ripple = (x, z, a = 1) => { painter.wu.uRip.value[ripN++ % 16].set(x, z, U.uTime.value, a); };
const later = []; const after = (s, f) => later.push({ t: U.uTime.value + s, f });

// ---------------------------------------------------------------- what happens to a cut shoot
const FRESH = [hex(0x9bb23c), hex(0xc8c24e), hex(0x6f9234)], OLD = [hex(0x4f7431), hex(0x9aa63f), hex(0x35552d)];
function release(w, t) {
  const g = w.group, M0 = M[g.idx].clone(), from = w.com.clone().applyMatrix4(M0), wet = wetAt(w.land[0], w.land[1]) > .1;
  const ly = wet ? nearStream(...w.land).q.y : solidY(...w.land) + .12, dy = Math.max(.5, from.y - ly), G = 4.6, T = Math.sqrt(2 * dy / G) * 1.06;
  const long = w.samples[11].clone().sub(w.samples[0]).applyMatrix3(new THREE.Matrix3().setFromMatrix4(M0)).normalize();
  const s = nearStream(...w.land).q, lie = V(s.tx, wet ? .02 : .12, s.tz).normalize(); if (lie.dot(long) < 0) lie.negate();
  g.body = { M0, from, pos: from.clone(), v: V((w.land[0] - from.x) / T, (ly - from.y) / T + .5 * G * T, (w.land[1] - from.z) / T), G, T, t0: t, q1: new THREE.Quaternion().setFromUnitVectors(long, lie), wet, ly, landed: 0, com: w.com.clone().applyMatrix4(M0) };
}
function bodyStep(g, t, dt) {
  const b = g.body, a = t - b.t0; if (b.done) return;
  if (!b.landed) {
    b.v.y -= b.G * dt; b.pos.addScaledVector(b.v, dt); b.k = smooth(.0, 1, clamp(a / b.T) ** 1.3);
    if (Math.random() < dt * 22) bits.emit(b.pos.clone().add(V((Math.random() - .5) * .6, Math.random() * .4, (Math.random() - .5) * .6)), b.v.clone().multiplyScalar(.3), jitter(Math.random, FRESH[Math.random() * 3 | 0], .1, .02), 4, .9);
    if (b.pos.y <= b.ly || a > b.T * 1.3) {
      b.landed = t; b.pos.y = b.ly; b.dip = 1;
      if (b.wet) { sound.plop(); for (let i = 0; i < 4; i++) after(i * .16, () => ripple(b.pos.x + (Math.random() - .5) * .35, b.pos.z + (Math.random() - .5) * .35, 1.1 - i * .15)); for (let i = 0; i < 26; i++) { const an = Math.random() * 6.283; bits.emit(b.pos.clone().add(V(0, .06, 0)), V(Math.cos(an) * (.4 + Math.random()), 1.1 + Math.random() * 1.5, Math.sin(an) * (.4 + Math.random())), hex(0xe9f4ec), 1.2, .55, 1); } } else sound.thud();
    }
  } else {
    const s = t - b.landed;
    if (b.wet) {
      const n = nearStream(b.pos.x, b.pos.z), sp = .42 * smooth(0, 1.2, s); b.pos.x += n.q.tx * sp * dt; b.pos.z += n.q.tz * sp * dt; if (n.d > n.q.w * .5) { b.pos.x += (n.q.x - b.pos.x) * dt * .25; b.pos.z += (n.q.z - b.pos.z) * dt * .25; }
      b.pos.y = n.q.y - .16 * Math.exp(-s * 2.2) * Math.cos(s * 6) + .012 * Math.sin(t * 2.1);
      if (!b.wake || t > b.wake) { b.wake = t + .8; if (s > .8 && s < 4) ripple(b.pos.x, b.pos.z, .35); }
    } else b.pos.y = b.ly + .10 * Math.abs(Math.sin(s * 9)) * Math.exp(-s * 6);
    F[g.idx].x = Math.max(game.phase === 'close' ? F[g.idx].x : 0, smooth(b.wet ? 1.8 : .9, b.wet ? 5.6 : 3.4, s)); if (F[g.idx].x >= 1) { b.done = true; M[g.idx].makeTranslation(0, -60, 0); return; }
  }
  tmp.q.identity().slerp(b.q1, b.k ?? 0); tmp.a.makeRotationFromQuaternion(tmp.q); const p = b.com.clone().applyQuaternion(tmp.q); tmp.a.setPosition(b.pos.x - p.x, b.pos.y - p.y, b.pos.z - p.z); M[g.idx].multiplyMatrices(tmp.a, b.M0);
}

// ---------------------------------------------------------------- game state
const game = { phase: 'home', t0: 0, cuts: [], target: null, hover: null, snip: null };
const remaining = () => tree.wilds.filter(w => !w.cutDone);
function chooseTarget() {
  const n = remaining()[0] || null; tree.wilds.forEach(w => { w.group.hiT = 0; }); game.target = n;
  flight.from = fly.position.clone(); flight.t = 0; flight.to = n; flight.on = false;
  if (n?.high && orbit.zoomT > .94 && orbit.zoomT < 1.07) orbit.zoomT = 1.07; // room above the crown for the dragonfly
}
const worldOf = (w, p) => p.clone().applyMatrix4(M[w.idx]);

// ---- dragonfly
const flight = { from: V(5, 4.4, 3), t: 0, to: null, on: false, dur: 2.6 }; fly.position.copy(flight.from); fly.visible = false;
const quatLook = (f, u = V(0, 1, 0)) => { const z = f.clone().normalize(), x = V().crossVectors(u, z).normalize(), y = V().crossVectors(z, x); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
let lastFly = fly.position.clone();
const rest = { perch: V(), idx: 0, group: {} }; // at the end it settles on the old deadwood
const sign = { idx: 1, group: {}, near: .55, spot: () => { const b = next.getBoundingClientRect(); return [b.right - b.width * .07, b.top - 2]; } }; // and then on the way to the next tree, which lives on the page, so it is held at a fixed depth
function perchOf(to) {
  if (!to.near) return worldOf(to, to.perch).add(eye.position.clone().sub(orbit.target).normalize().multiplyScalar(.20)).add(V(0, .10, 0));
  const [x, y] = to.spot(), p = V(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2, .5).unproject(eye).sub(eye.position).normalize();
  return p.multiplyScalar((eye === page ? viewOf(stages[0]).base : orbit.base * orbit.zoom) * to.near).add(eye.position);
}
function flyStep(t, dt) {
  const fl = fly.userData.flap; if (!fly.visible) return;
  const goal = flight.to ? perchOf(flight.to) : V(Math.sin(t * .35) * 2.6, 3.4 + Math.sin(t * .8) * .4, Math.cos(t * .35) * 2.6);
  if (!flight.on) {
    flight.t += dt / flight.dur; const k = smooth(0, 1, clamp(flight.t));
    if (flight.to) { // go round the tree, not through it
      const a0 = Math.atan2(flight.from.x, flight.from.z), a1 = Math.atan2(goal.x, goal.z), da = ((a1 - a0 + 9.4248) % 6.2832) - 3.1416, r0 = Math.hypot(flight.from.x, flight.from.z), r1 = Math.hypot(goal.x, goal.z), bow = Math.sin(k * Math.PI);
      const a = a0 + da * k, r = lerp(r0, r1, k) + bow * 1.3; fly.position.set(Math.sin(a) * r, lerp(flight.from.y, goal.y, k) + bow * .55 + Math.sin(t * 5) * .05 * bow, Math.cos(a) * r);
      if (flight.t >= 1) { flight.on = true; flight.at = t; flight.to.group.vel += .35; flight.to.group.hiT = .5; }
    } else fly.position.lerp(goal, Math.min(1, dt * 1.2));
    const d = fly.position.clone().sub(lastFly); d.y *= .4; if (d.lengthSq() > 1e-6) fly.quaternion.slerp(quatLook(d, eye.position.clone().normalize().multiplyScalar(.8).add(V(0, .7, 0))), Math.min(1, dt * 7)); fl.value = Math.sin(t * 70) * .75;
  } else {
    fly.position.copy(goal); // it turns to keep an eye on you, wings open
    const toYou = eye.position.clone().sub(goal).normalize(), side = V(1, 0, 0).applyQuaternion(eye.quaternion).multiplyScalar(flight.to.idx % 2 ? .62 : -.62); fly.quaternion.slerp(quatLook(side.add(V(0, .62, 0)), toYou.add(V(0, .35, 0))), Math.min(1, dt * 1.8));
    const s = (t * .37 + flight.to.idx) % 1; fl.value = lerp(fl.value, s < .10 ? Math.sin(t * 60) * .5 : -.18 + .06 * Math.sin(t * 1.7), .4);
  }
  const atSign = eye === page ? 1 : flight.to === sign ? (flight.on ? 1 : smooth(.2, 1, flight.t)) : 0; fly.scale.setScalar((eye === page ? 2.3 : 3) * lerp(1, sign.near * 1.15, atSign)); fly.userData.bias.value = lerp(.6, 9, atSign);
  lastFly.copy(fly.position);
}
// ---- the cue: when the dragonfly settles, red runs from it down the branch to the thread.
// If the branch is out of sight, it waits until you have spun round to it.
const blush = { w: null, t0: -1, n: 0, s: 0 };
const bearing = w => { const c = worldOf(w, w.com), r = Math.hypot(c.x - .1, c.z), d = ((Math.atan2(c.x - .1, c.z) - orbit.az) % 6.2832 + 9.4248) % 6.2832 - 3.1416; return { d, seen: r < .5 || Math.abs(d) < 1.85, central: r < .5 }; };
function blushStep(t, dt) {
  const w = game.target, first = game.cuts.length === 0; let s = 0;
  if (blush.w !== w) { blush.w = w; blush.t0 = -1; blush.n = 0; }
  if (w && flight.on && game.phase === 'play') {
    if (blush.t0 < 0 && bearing(w).seen) { blush.t0 = t + .12; sound.settle(); }
    const a = t - blush.t0, hold = first ? 2.7 : 1.7, fade = 1.6;
    if (blush.t0 > 0 && a > 0) {
      U.uBlushR.value = .55 + 2.9 * smooth(0, first ? 1.5 : 1.0, a); s = smooth(0, .25, a) * (1 - smooth(hold, hold + fade, a)) * (blush.n ? .7 : 1);
      if (a > hold + fade + (first ? 3.5 : 8)) { blush.t0 = t; blush.n++; }
    }
    U.uBlushP.value.copy(w.samples[11]);
  }
  blush.s = s; for (const o of tree.wilds) F[o.idx].w = o === w ? s : F[o.idx].w * Math.exp(-dt * 3);
}
function threadStep(t) {
  for (const w of tree.wilds) {
    const m = w.thread; if (w === game.target && flight.on && w.tiedAt == null && blush.t0 > 0) w.tiedAt = blush.t0 + .75; // wound on as the red arrives
    const k = w.tiedAt == null ? 0 : smooth(0, .7, t - w.tiedAt), gone = smooth(.05, .6, F[w.idx].x); m.visible = k * (1 - gone) > .01 && !w.group.body?.done; if (!m.visible) continue;
    const gq = new THREE.Quaternion().setFromRotationMatrix(M[w.idx]);
    if (!w.threadQ) { const d = w.dir, x = V().crossVectors(Math.abs(d.y) < .85 ? V(0, 1, 0) : V(0, 0, 1), d).normalize(); w.threadQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, V().crossVectors(d, x), d)); }
    m.position.copy(worldOf(w, w.cut)).addScaledVector(w.dir.clone().applyQuaternion(gq), .05); m.quaternion.copy(gq).multiply(w.threadQ); m.scale.setScalar(Math.max(.032, w.radius * .98) * (1 + 1.6 * (1 - k))); m.material.uniforms.uFadeP.value = k * (1 - gone);
  }
}

// ---- petals and needles that ride the stream, so the eye can follow the current
const currentAt = (x, z) => { if (wetAt(x, z) < .015) return null; const { q, d } = nearStream(x, z), v = .46 * (q.slow || 1) * (1 - .55 * clamp(d / q.w)) * (1 + 1.8 * q.foam); return { x: q.tx * v + (q.x - x) * .10, z: q.tz * v + (q.z - z) * .10, y: q.y }; };
let nextPetal = 0;
function drift(dt) {
  if (game.phase !== 'play' && game.phase !== 'done') return; nextPetal -= dt; if (nextPetal > 0) return; nextPetal = .9 + Math.random() * 1.3;
  const q = world.spring(); if (q) bits.emit(V(q.x, q.y + .014, q.z), V(), hex(place.petals[Math.random() * 4 | 0]), 8 + Math.random() * 4, 2.1, 2, .22);
}

// ---- shears
const sh = { w: null, a: 0, open: .3, pos: V() };
function shearsPose(w, lift) {
  const g = new THREE.Matrix3().setFromMatrix4(M[w.idx]), b = w.dir.clone().applyMatrix3(g).normalize(), c = worldOf(w, w.cut), v = cam.position.clone().sub(c).normalize(); if (b.dot(v) < 0) b.negate();
  const z = b.multiplyScalar(.55).addScaledVector(v, .85).normalize(); let y = V().crossVectors(z, V(1, 0, 0).applyQuaternion(cam.quaternion)); y.addScaledVector(V(-1, 0, 0).applyQuaternion(cam.quaternion), .75).normalize(); const x = V().crossVectors(y, z).normalize(); y.crossVectors(z, x);
  shears.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); shears.position.copy(c).addScaledVector(y, -.27 - lift).addScaledVector(v, 1.15); shears.scale.setScalar(1.75); // held in front of the foliage
}
function shearsStep(t, dt) {
  const s = game.snip;
  if (s) {
    const a = t - s.t0, lead = s.lead; shears.visible = true;
    if (!s.cut) shearsPose(s.w, .22 * (1 - smooth(0, lead, a)));
    sh.a = Math.min(1, sh.a + dt * 9); const close = smooth(lead, lead + .085, a), re = smooth(lead + .36, lead + .62, a); sh.open = lerp(lerp(.42, .015, close), .30, re);
    if (!s.cut && a >= lead + .07) { s.cut = true; doCut(s.w, t); }
    if (a > lead + .42) sh.a = Math.max(0, 1 - (a - lead - .42) / .32); if (a > lead + .8) { game.snip = null; sh.w = null; sh.a = 0; }
  } else {
    const h = game.hover; if (h) { sh.w = h; sh.a = Math.min(1, sh.a + dt * 6); sh.open += (.40 + .035 * Math.sin(t * 2.4) - sh.open) * Math.min(1, dt * 8); } else sh.a = Math.max(0, sh.a - dt * 6);
    if (sh.w && sh.a > 0 && !sh.w.cutDone) shearsPose(sh.w, .10);
  }
  shears.visible = sh.a > .01; shears.userData.set(sh.open); shears.userData.fade(sh.a);
}

function doCut(w, t) {
  w.cutDone = true; game.cuts.push(w.idx); const n = game.cuts.length, at = worldOf(w, w.cut); sound.snip(n - 1); if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(12);
  // a clean pale cut, left behind on the parent branch
  const pm = M[w.parent], pq = new THREE.Quaternion().setFromRotationMatrix(pm); w.face.visible = true; w.face.position.copy(w.group.pivot.clone().addScaledVector(w.dir0, w.on === 'trunk' ? w.stub : .05).applyMatrix4(pm)); w.face.quaternion.copy(pq).multiply(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), w.dir0)); w.face.scale.setScalar(Math.max(.030, w.radius * .95)); w.faceAt = t;
  release(w, t); w.group.hiT = 0;
  for (const g of tree.groups) if (g.idx && !g.body) g.vel += (g.idx === w.parent ? -1.0 : -.16) * (Math.random() * .4 + .8);
  for (let i = 0; i < 30; i++) { const p = worldOf(w, w.samples[Math.random() * w.samples.length | 0]); bits.emit(p.add(V((Math.random() - .5) * .25, (Math.random() - .5) * .2, (Math.random() - .5) * .25)), V((Math.random() - .5) * .8, Math.random() * .5, (Math.random() - .5) * .8), jitter(Math.random, (Math.random() < .7 ? FRESH : OLD)[Math.random() * 3 | 0], .12, .02), 5 + Math.random() * 2, .9); }
  for (let i = 0; i < 8; i++) bits.emit(at, V((Math.random() - .5) * 1.4, .4 + Math.random(), (Math.random() - .5) * 1.4), hex(0xefd6a4), 1.4, .35, 1);
  sound.setProgress(n / tree.wilds.length); flight.dur = 2.2; chooseTarget();
  if (!remaining().length) { flight.to = rest; flight.dur = 5; after(2.3, finish); }
}
function finish() {
  stage.done = true; game.phase = 'done'; game.doneAt = U.uTime.value; sound.finale(); orbit.idle = 99;
  after(4.2, () => { show(next, true); show(other, true); sound.stamp(); flight.from = fly.position.clone(); flight.to = sign; flight.t = 0; flight.on = false; flight.dur = 2.4; }); // the dragonfly points the way, as it has all along
}
const show = (el, on) => { el.classList.toggle('on', on); el.tabIndex = on ? 0 : -1; if (!on) el.blur(); };
const leave = () => { show(next, false); show(other, false); show(back, false); later.length = 0; game.snip = game.hover = game.target = null; flight.from = fly.position.clone(); flight.to = null; flight.on = false; };
function moveOn() { // straight to the next tree that still needs you, or round again
  if (game.phase !== 'done' || !next.classList.contains('on')) return; leave(); game.phase = 'outro'; game.t0 = U.uTime.value; sound.start(); sound.slide();
}
const nextStage = () => { const ring = [1, 2].map(i => stages[(level + i) % 3]); return ring.find(s => !s.done) || ring[0]; };
// paint a place in from bare paper, filling the sheet
function begin(s) {
  if (s.done) replant(s); for (const o of stages) o.mini = false; enter(s); s.reveal = s.leaves = s.wash = 0; s.ragged = 1; painter.fineness = 1; eye = cam;
  orbit.zoom = orbit.zoomT = 1; orbit.az = .12; orbit.el = place.look.el; orbit.vAz = orbit.vEl = 0; placeCamera(); game.phase = 'intro'; game.t0 = U.uTime.value; game.ready = false; fly.visible = false; describe(); tune.fresh('scene');
}
// the dragonfly comes in from the right
function arrive() { game.ready = true; fly.userData.fade.value = 1; fly.visible = true; flight.from.set(5, 4.4, 3); fly.position.copy(flight.from); lastFly.copy(flight.from); flight.dur = 3; chooseTarget(); }
const settled = () => { game.phase = 'play'; show(back, true); if (!remaining().length) finish(); };
next.addEventListener('click', moveOn);

// ---------------------------------------------------------------- the first page: three small scenes to choose from
const page = new THREE.PerspectiveCamera(25, 1, 2, 40), picks = [...home.querySelectorAll('button')], NEAT = .36; let eye = page, over = null; // page: the dragonfly is seen through it, and never turns
function setOut() { // side by side, or one above the other on a tall sheet, clear of a notch and of the bar along the bottom
  const edge = getComputedStyle(home), T = parseFloat(edge.paddingTop) || 0, B = parseFloat(edge.paddingBottom) || 0;
  const W = Math.max(1, innerWidth), H = Math.max(1, innerHeight), tall = W < H * .82, size = tall ? Math.max(30, Math.min(W * .092, 50)) : Math.max(28, Math.min(W * .04, H * .075, 60)), head = T + size * (tall ? 1.9 : 1.7); // the name of the game is written above them
  const room = tall ? (H - 48 - B * .6 - head) / 3 : H, u = tall ? Math.min(W / 9.4, (room - 26) / 7.5) : Math.min(W / 3 / 9.0, (H - head) / 9.4), mid = Math.max(H * .52, head + u * 4.6), gap = tall ? room : Math.min(W / 3, u * 11.5); // u: css pixels to a metre
  stages.forEach((s, i) => {
    const x = tall ? W / 2 : W / 2 + (i - 1) * gap, y = tall ? head + room * i + u * 3.8 : mid, v = viewOf(s), a = i ? x - gap / 2 : 0, b = i < 2 ? x + gap / 2 : W, w = Math.min(tall ? W : gap, u * 9.4), h = tall ? room : u * 8.6, top = tall ? head + room * i : y - u * 3.9;
    s.seat = { k: u * 2 * v.base * v.t / H, x: (x - u * .6 * (s.place.mid?.[0] || 0)) / W * 2 - 1, y: 1 - y / H * 2, wide: s.place.small[1] / (v.base * v.t), box: tall ? null : [Math.max(0, a - gap * .2) / W, 0, (b - a + gap * .4) / W, 1] };
    Object.assign(picks[i].style, { left: `${x - w / 2}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
  });
  Object.assign(title.style, { fontSize: `${size}px`, top: `${tall ? T + size * 1.064 : mid - u * 4.6 - size * .95}px` }); aim(page, stages[0], 0, .2);
}
const spots = picks.map((el, i) => ({ idx: i, group: {}, near: .55, spot: () => { const b = el.firstElementChild.getBoundingClientRect(); return [b.right + (stages[i].done ? 46 : 13), b.top + b.height * .40]; } })), away = { idx: 0, group: {}, near: .55, spot: () => [innerWidth * .62, -140] };
const land = (to, dur) => { flight.from = fly.position.clone(); flight.to = to; flight.t = 0; flight.on = false; flight.dur = dur; };
function smallStep(t, dt, fade = 1) { // each sways about its best side, and livelier under your hand; spin one and it finds its way back
  for (const s of stages) {
    if (!s.mini || !s.tree || s.born < 0) continue; const a = t - s.born, { seat } = s, e = Math.min(1, dt * 6); s.big += ((over === s ? 1 : 0) - s.big) * e; picks[s.n].classList.toggle('in', a > .5);
    if (!s.held) {
      if (!calm) s.beat += dt * (.20 + .75 * s.big); const goal = .10 + .50 * Math.sin(s.beat), d = ((goal - s.az) % 6.28318 + 9.42478) % 6.28318 - 3.14159; s.home = Math.min(1, s.home + dt * .22);
      s.az += s.vAz * dt + d * Math.min(1, dt * 2.6 * s.home * s.home); s.vAz *= Math.exp(-dt * 2.2); s.el += (.30 - s.el) * Math.min(1, dt * .8);
    } else s.home = 0;
    s.reveal = s.place.small[0] * smooth(.1, 3.2, a) * fade; s.leaves = 1.1 * smooth(.5, 3.0, a) * fade; s.wash = smooth(.8, 3.6, a) * fade; if (a < 3.8) s.stale = true;
    s.progress += (s.cuts.length / s.tree.wilds.length - s.progress) * Math.min(1, dt * .9); poseGroups(t, dt, s); const k = seat.k * (1 + .06 * s.big); aim(s.cam, s, s.az, s.el, 1, k, seat.x, seat.y); picture(s, s.cam, [seat.x, seat.y, k, seat.wide], seat.box, -1); s.ragged = NEAT;
  }
}
const picture = (s, c, spot, box, broad) => Object.assign(s.view, { broad, scene: s.scene, cam: c, water: s.world.water, sea: s.world.sea, wash: s.wash, spot, box });
function openPage() { // from nothing: the scenes paint themselves in as they are ready
  game.phase = 'home'; game.t0 = U.uTime.value; game.ready = false; for (const s of stages) { s.mini = true; s.born = -1; } eye = page; fly.visible = false; painter.fineness = .74; turnPaper(paper.page); blendPaper(1); sound.setPlace('home'); show(home, true); describe();
}
function homeStep(t, dt) {
  for (const s of stages) if (s.tree && s.born < 0 && !stages.some(o => o.born >= 0 && t - o.born < .7)) { s.born = t; s.stale = true; }
  smallStep(t, dt); const up = stages.filter(s => s.born >= 0 && t - s.born > 1.6);
  if (!game.ready && up.length) { game.ready = true; game.look = false; fly.position.copy(perchOf(away)); lastFly.copy(fly.position); fly.userData.fade.value = 1; fly.visible = true; land(spots[up[0].n], 2.6); game.stay = t + 9; }
  if (game.ready) { const to = over && over.born >= 0 ? over : t > game.stay ? up[(up.findIndex(s => spots[s.n] === flight.to) + 1) % up.length] : null; if (to) { if (spots[to.n] !== flight.to) land(spots[to.n], over ? 1.1 : 2.2); game.stay = t + 7; } } // it goes where you point; otherwise it visits each in turn
}
function choose(s, keyed) {
  if (game.phase !== 'home' || !s.tree || s.born < 0) return; sound.start(); if (s.done) replant(s, true); // a finished tree puts out new shoots
  const t = U.uTime.value; enter(s); s.mini = false; over = null; game.phase = 'open'; game.t0 = t; game.ready = false; game.from = { az: s.az, el: s.el, k: s.view.spot[2], reveal: s.reveal, leaves: s.leaves, wash: s.wash, goal: .12 + 6.28318 * Math.round((s.az - .12) / 6.28318) };
  if (fly.visible) land(away, 1.1); show(home, false); picks.forEach(p => p.blur()); describe(); if (keyed) canvas.focus({ preventScroll: true }); sound.open(); tune.fresh('scene');
}
function openStep(t, dt) { // the small scene grows until it fills the sheet
  const a = t - game.t0, f = game.from, s = stage, e = smooth(.2, 3.0, a), r = smooth(0, 3.2, a), k = Math.exp(Math.log(f.k) * (1 - e)), c = (1 - k) / (1 - f.k);
  if (a < .9) smallStep(t, dt, 1 - smooth(0, .85, a)); else for (const o of stages) o.mini = false;
  orbit.az = lerp(f.az, f.goal, r); orbit.el = lerp(f.el, place.look.el, r); orbit.zoom = orbit.zoomT = 1; orbit.vAz = orbit.vEl = orbit.idle = 0; placeCamera(k, s.seat.x * c, s.seat.y * c); painter.fineness = lerp(.74, 1, e);
  s.reveal = lerp(f.reveal, place.reach || REACH, smooth(.5, 3.6, a)); s.leaves = lerp(f.leaves, 1.1, smooth(0, 1.5, a)); s.wash = lerp(f.wash, 1, smooth(0, 1.5, a)); blendPaper(smooth(.2, 2.6, a));
  picture(s, cam, e < 1 ? [s.seat.x * c, s.seat.y * c, k, s.seat.wide * Math.exp(1.5 * e)] : null, null, e); s.ragged = lerp(NEAT, 1, smooth(.5, 3.6, a));
  tree.wilds.forEach((w, i) => { if (!w.cutDone) F[w.idx].x = Math.min(F[w.idx].x, 1 - smooth(.9 + i * .22, 2.3 + i * .22, a)); });
  if (a > 1.25 && eye === page) { fly.visible = false; eye = cam; } if (a > 2.7 && !game.ready) arrive(); if (a > 4.2) settled();
}
function goHome() { // and back: it shrinks to its seat, and the others paint themselves in beside it
  if (game.phase !== 'play' && game.phase !== 'done') return; const s = stage, t = U.uTime.value; s.done = !remaining().length; leave(); sound.start(); sound.slide(); sound.setPlace('home'); turnPaper(paper.page); if (s.wash < 1) s.wash = 1;
  game.phase = 'close'; game.t0 = t; game.from = { az: orbit.az, el: orbit.el, zoom: orbit.zoom, reveal: s.reveal, glow: s.glow }; let n = 0; for (const o of stages) { o.big = o.vAz = 0; if (o !== s) { o.mini = true; o.born = o.tree ? t + 1.5 + .4 * n++ : -1; o.reveal = 0; picks[o.n].classList.remove('in'); } } marks(); describe();
}
function closeStep(t, dt) {
  const a = t - game.t0, f = game.from, s = stage, e = smooth(0, 2.4, a), k = Math.exp(Math.log(s.seat.k) * e), c = (1 - k) / (1 - s.seat.k); orbit.az = f.az + (calm ? 0 : .10) * a; orbit.el = lerp(f.el, .30, e); orbit.zoom = orbit.zoomT = lerp(f.zoom, 1, e);
  placeCamera(k, s.seat.x * c, s.seat.y * c); painter.fineness = lerp(1, .74, e); s.reveal = lerp(f.reveal, place.small[0], smooth(0, 1.9, a)); s.glow = lerp(f.glow, s.done ? .5 : 0, e); blendPaper(smooth(0, 2, a));
  picture(s, cam, [s.seat.x * c, s.seat.y * c, k, s.seat.wide * Math.exp(1.5 * (1 - e))], null, 1 - e); s.ragged = lerp(1, NEAT, smooth(0, 1.9, a)); for (const w of tree.wilds) { if (w.group.body && !w.group.body.done) F[w.idx].x = Math.max(F[w.idx].x, smooth(.1, 1.3, a)); }
  fly.userData.fade.value = 1 - smooth(0, .7, a); if (a > .75 && eye === cam) { fly.visible = false; eye = page; } if (a > 1.2) show(home, true); if (a > 1.45) smallStep(t, dt);
  if (a >= 2.4) { for (const w of tree.wilds) if (w.group.body) { w.group.body = { done: true }; M[w.idx].makeTranslation(0, -60, 0); F[w.idx].x = 1; } Object.assign(s, { mini: true, born: t - 9, az: orbit.az, el: orbit.el, home: 0, stale: true }); picks[s.n].classList.add('in'); shears.visible = false; bits.clear(); game.phase = 'home'; game.ready = false; tune.fresh('page'); smallStep(t, 0); }
}
const NAMES = { creek: 'Creek', mountain: 'Mountain', shore: 'Seaside' }, WHERE = { creek: 'beside a stream', mountain: 'on a mountainside', shore: 'on the seashore' };
const marks = () => picks.forEach((p, i) => { p.classList.toggle('done', !!stages[i].done); p.setAttribute('aria-label', NAMES[stages[i].name] + (stages[i].done ? ', finished' : '')); }); // a finished tree gets its seal
function describe() {
  const small = game.phase === 'home' || game.phase === 'close'; canvas.tabIndex = small ? -1 : 0; canvas.setAttribute('aria-label', small ? 'Three small painted scenes, each with a pine to trim.' : `A painted pine ${WHERE[stage.name]}. Drag or use the arrow keys to spin it. Click a wild shoot, or press Enter, to snip it. When the tree is finished, press Enter for the next one. Press Escape to choose another scene, M to mute.`);
}
picks.forEach((el, i) => {
  const s = stages[i];
  el.addEventListener('pointerdown', e => { sound.start(); el.setPointerCapture(e.pointerId); s.spun = false; s.vAz = 0; s.held = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() }; });
  el.addEventListener('pointermove', e => {
    const h = s.held; if (!h) return; const dx = e.clientX - h.x, dy = e.clientY - h.y, now = performance.now(), dt = Math.max(8, now - h.t) / 1000; h.x = e.clientX; h.y = e.clientY; h.t = now;
    if (Math.hypot(h.x - h.x0, h.y - h.y0) > 7) s.spun = true; if (s.spun) { s.az -= dx * .012; s.el = clamp(s.el + dy * .005, .08, .62); s.vAz = lerp(s.vAz, clamp(-dx * .012 / dt, -5, 5), .4); el.style.cursor = 'grabbing'; }
  });
  const drop = () => { if (s.held && performance.now() - s.held.t > 70) s.vAz = 0; s.held = null; el.style.cursor = ''; };
  el.addEventListener('pointerup', drop); el.addEventListener('pointercancel', drop);
  const point = () => { if (over !== s && game.phase === 'home') { over = s; sound.setPlace('home', s.name); sound.point(i); } }, unpoint = () => { if (over === s) { over = null; if (game.phase === 'home') sound.setPlace('home'); } };
  el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') point(); }); el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') unpoint(); });
  el.addEventListener('focus', () => { if (el.matches(':focus-visible')) point(); }); el.addEventListener('blur', unpoint);
  el.addEventListener('click', e => { if (s.spun) { s.spun = false; return; } choose(s, e.detail === 0); });
});
back.addEventListener('click', goHome); other.addEventListener('click', goHome);
const working = () => game.phase !== 'home' && game.phase !== 'open' && game.phase !== 'close';

// ---------------------------------------------------------------- hands
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), ptr = new Map();
const hitsPad = (o, d, max) => { let best = null, bt = max; for (const e of tree.ellipsoids) { const p = o.clone().sub(e.c).divide(e.r), v = d.clone().divide(e.r), a = v.dot(v), b = p.dot(v), c = p.dot(p) - 1, q = b * b - a * c; if (q > 0) { const s = (-b - Math.sqrt(q)) / a; if (s > 0 && s < bt) { bt = s; best = e; } } } return best && { e: best, t: bt }; };
function findShoot(x, y, touch) {
  const W = innerWidth, H = innerHeight, p = V(); let best = null, bd = touch ? 46 : 30;
  for (const w of tree.wilds) {
    if (w.cutDone) continue;
    for (const s of [...w.samples, w.cut]) {
      p.copy(s).applyMatrix4(M[w.idx]); const dir = p.clone().sub(cam.position), L = dir.length(); dir.divideScalar(L); const q = p.clone().project(cam); let d = Math.hypot((q.x * .5 + .5) * W - x, (.5 - q.y * .5) * H - y);
      if (d < bd && hitsPad(cam.position, dir, L - .15)) d += touch ? 22 : 16; if (w === game.target) d -= 6; if (d < bd) { bd = d; best = w; }
    }
  }
  return best;
}
function snip(w, lead) { if (!w || game.snip || w.cutDone || game.phase !== 'play') return; game.snip = { w, t0: U.uTime.value, lead }; game.hover = null; sound.slide(); }
function touchWorld(x, y) {
  ndc.set(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2); ray.setFromCamera(ndc, cam); const o = ray.ray.origin, d = ray.ray.direction, pad = hitsPad(o, d, 99);
  if (pad) { const g = tree.groups[pad.e.group]; g.vel += .55; sound.rustle(.09); const p = o.clone().addScaledVector(d, pad.t); for (let i = 0; i < 7; i++) bits.emit(p.clone().add(V((Math.random() - .5) * .3, 0, (Math.random() - .5) * .3)), V(0, .1, 0), jitter(Math.random, OLD[Math.random() * 3 | 0], .1, .02), 5, .8); return; }
  for (let s = orbit.base * orbit.zoom - 8; s < orbit.base * orbit.zoom + 12; s += .06) { const p = o.clone().addScaledVector(d, s); if (p.y > 2.6 || Math.hypot(p.x, p.z) > 7.5) continue; const n = nearStream(p.x, p.z), wet = wetAt(p.x, p.z) > .02; if (p.y < solidY(p.x, p.z, true)) return; if (wet && p.y < n.q.y) { ripple(p.x, p.z, 1); after(.14, () => ripple(p.x, p.z, .6)); sound.drop(); return; } }
}
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId); sound.start(); ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now(), moved: ptr.size > 0 });
  if (ptr.size === 2) { const [a, b] = [...ptr.values()]; a.moved = b.moved = true; orbit.pinch = Math.hypot(a.x - b.x, a.y - b.y) / 1; orbit.pz = orbit.zoomT; } orbit.vAz = orbit.vEl = 0; orbit.idle = 0;
});
canvas.addEventListener('pointermove', e => {
  const p = ptr.get(e.pointerId);
  if (!p) { if (e.pointerType === 'mouse') { game.mx = e.clientX; game.my = e.clientY; game.look = true; } return; }
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; if (Math.hypot(p.x - p.x0, p.y - p.y0) > 7) p.moved = true;
  if (ptr.size === 2) { const [a, b] = [...ptr.values()]; orbit.zoomT = clamp(orbit.pz * orbit.pinch / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), .5, 1.25); return; }
  if (p.moved) { const k = 4.4 / Math.min(innerWidth, 1100); orbit.az -= dx * k; orbit.el = clamp(orbit.el + dy * k * .55, .03, .85); const now = performance.now(), dt = Math.max(8, now - (p.lt || now - 16)) / 1000; p.lt = now; orbit.vAz = lerp(orbit.vAz, -dx * k / dt, .4); orbit.vEl = lerp(orbit.vEl, dy * k * .55 / dt, .4); game.hover = null; canvas.style.cursor = 'grabbing'; }
  orbit.idle = 0;
});
const lift = e => {
  const p = ptr.get(e.pointerId); if (!p) return; ptr.delete(e.pointerId); canvas.style.cursor = ''; if (p.lt && performance.now() - p.lt > 70) orbit.vAz = orbit.vEl = 0;
  if (e.type === 'pointerup' && !p.moved && performance.now() - p.t < 600) { const touch = e.pointerType !== 'mouse', w = game.phase === 'play' && findShoot(e.clientX, e.clientY, touch); w ? snip(w, touch || sh.w !== w ? .26 : .12) : working() && touchWorld(e.clientX, e.clientY); }
};
canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift); canvas.addEventListener('pointerleave', () => { game.look = false; game.hover = null; });
canvas.addEventListener('wheel', e => { e.preventDefault(); if (!working()) return; orbit.zoomT = clamp(orbit.zoomT * Math.exp(e.deltaY * .0011), .5, 1.25); if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) orbit.vAz += e.deltaX * .004; orbit.idle = 0; }, { passive: false });
const setMute = (on, save = true) => { sound.hush(on); mute.setAttribute('aria-pressed', on); mute.title = on ? 'Sound on' : 'Mute'; if (save) { if (!on) sound.start(); try { localStorage.setItem('pine-muted', on ? '1' : ''); } catch { /* private window */ } } };
mute.addEventListener('click', () => setMute(!sound.muted)); try { if (localStorage.getItem('pine-muted')) setMute(true, false); } catch { /* fine */ }
const keys = new Set();
addEventListener('keydown', e => {
  if (e.key === 'm' || e.key === 'M') setMute(!sound.muted);
  if (e.key === 'Escape') goHome();
  if (/^Arrow/.test(e.key) && game.phase === 'home') { const n = picks.indexOf(document.activeElement), d = /Left|Up/.test(e.key) ? 2 : 1; picks[n < 0 ? 0 : (n + d) % 3].focus(); e.preventDefault(); return; }
  if (/^Arrow/.test(e.key)) { keys.add(e.key); e.preventDefault(); sound.start(); }
  if ((e.key === 'Enter' || e.key === ' ') && !(document.activeElement instanceof HTMLButtonElement)) { e.preventDefault(); sound.start(); if (game.phase === 'done') moveOn(); else if (game.target && flight.on) { const c = worldOf(game.target, game.target.com); orbit.seek = Math.atan2(c.x, c.z); snip(game.target, .5); } }
});
addEventListener('keyup', e => keys.delete(e.key)); addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => sound.hidden(document.hidden));

// ---------------------------------------------------------------- every frame
let prev = 0, slow = 0, frames = 0;
const floorAt = (x, z) => Math.max(groundY(x, z), wetAt(x, z) > 0 ? nearStream(x, z).q.y : -9, Math.hypot(x / world.stone[0], z / world.stone[1]) < 1 ? world.stone[2] : -9);
const REACH = 5.6;
// spinning, leaning and zooming
function turn(t, dt) {
  orbit.idle += dt; let spin = game.phase === 'done' ? .05 : (orbit.idle > 9 || game.phase === 'intro' ? .045 : 0);
  // left alone, the view leans toward the marked branch
  if (game.phase === 'play' && game.target && flight.on && !game.snip) { const b = bearing(game.target); if (!b.seen && orbit.idle > 2.5) spin = Math.sign(b.d) * .30; else if (!b.central && orbit.idle > 9) spin = .06 * clamp(b.d * 1.5, -1, 1); } orbit.drift = lerp(orbit.drift || 0, calm ? 0 : spin, Math.min(1, dt * .8));
  if (keys.size) { orbit.idle = 0; orbit.seek = null; const k = dt * 9; if (keys.has('ArrowLeft')) orbit.vAz -= k; if (keys.has('ArrowRight')) orbit.vAz += k; if (keys.has('ArrowUp')) orbit.vEl += k * .5; if (keys.has('ArrowDown')) orbit.vEl -= k * .5; }
  if (orbit.seek != null) { const d = ((orbit.seek - orbit.az) % 6.2832 + 9.4248) % 6.2832 - 3.1416; if (Math.abs(d) < .5 || ptr.size) orbit.seek = null; else orbit.az += d * Math.min(1, dt * 3.5); }
  if (!ptr.size) { orbit.az += (orbit.vAz + orbit.drift) * dt; orbit.el = clamp(orbit.el + orbit.vEl * dt, .03, .85); const f = Math.exp(-dt * 2.6); orbit.vAz = clamp(orbit.vAz * f, -3.2, 3.2); orbit.vEl *= Math.exp(-dt * 5); }
  if (game.phase === 'done' && orbit.idle > 90 && !calm) { const d = ((tree.plan.front - orbit.az) % 6.2832 + 9.4248) % 6.2832 - 3.1416; orbit.az += d * dt * .7 * smooth(8, 5, t - game.doneAt); } // turn its best side to you
  if (game.phase === 'done') { orbit.el += (.19 - orbit.el) * dt * .35; orbit.zoomT += (.87 - orbit.zoomT) * dt * .4; }
  orbit.zoom += (orbit.zoomT - orbit.zoom) * Math.min(1, dt * 7); placeCamera();
}
function step(dt) {
  const t = U.uTime.value += dt;
  for (let i = later.length - 1; i >= 0; i--) if (t >= later[i].t) later.splice(i, 1)[0].f();
  if (game.phase === 'home') { homeStep(t, dt); shears.visible = false; flyStep(t, dt); return; }
  // the picture paints itself in, outward from the tree; after that the landscape never changes
  const s = stage, full = place.reach || REACH;
  if (game.phase === 'intro') { const a = t - game.t0; s.reveal = full * smooth(.3, 4.6, a); s.wash = smooth(1.2, 5.4, a); s.leaves = smooth(.9, 4.4, a) * 1.1; blendPaper(smooth(0, 1.6, a)); if (a > 3.4 && !game.ready) arrive(); if (a > 5.4) settled(); }
  if (game.phase === 'outro') { const a = t - game.t0; s.wash = 1 - smooth(.2, 2.4, a); s.leaves = 1.1 * (1 - smooth(0, 1.9, a)); s.reveal = full * (1 - smooth(.5, 2.6, a)); for (const w of tree.wilds) w.face.scale.setScalar(Math.max(1e-4, w.radius * .95 * smooth(.45, 1, s.leaves))); if (a > 2.9) { for (const w of tree.wilds) w.face.scale.setScalar(Math.max(.030, w.radius * .95)); begin(nextStage()); } }
  s.progress += (s.cuts.length / tree.wilds.length - s.progress) * Math.min(1, dt * .9);
  if (game.phase === 'done') { const a = t - game.doneAt; s.glow = smooth(.2, 5, a); s.glowY = -1 + 7 * smooth(0, 4.2, a); }
  if (game.phase === 'open') openStep(t, dt); else if (game.phase === 'close') closeStep(t, dt);
  if (game.phase === 'home') return;

  if (working()) turn(t, dt);
  { const s = V(place.voice[0], 0, place.voice[1]), r = V(1, 0, 0).applyQuaternion(cam.quaternion); sound.at(clamp(s.dot(r) / 3.6, -.75, .75), s.dot(cam.position.clone().normalize()) > 0 ? 1 : .4); }

  poseGroups(t, dt);
  if (game.look && !ptr.size && game.phase === 'play' && !game.snip) { const w = findShoot(game.mx, game.my, false); if (w !== game.hover) { game.hover = w; if (w) w.group.vel += .22; } canvas.style.cursor = w ? 'none' : ''; }
  for (const w of tree.wilds) if (!w.cutDone && w !== game.target) w.group.hiT = game.hover === w ? .8 : 0; if (game.target && flight.on) game.target.group.hiT = game.hover === game.target ? 1 : .42 + .16 * Math.sin(t * 2.0);
  flyStep(t, dt); blushStep(t, dt); threadStep(t); shearsStep(t, dt); drift(dt); bits.step(dt, t, floorAt, currentAt);
}
let tick = 0; const views = [];
const cast = (s, t) => { wear(s); renderer.setRenderTarget(t); renderer.clear(true, true, true); renderer.render(s.shadows, s.sunCam); };
function draw() {
  renderer.info.reset(); views.length = 0; tick++; const busy = game.phase !== 'home';
  for (const s of stages) if (s.mini && s.tree && s.reveal > 0) { if (s.stale && (!s.small || (tick + s.n) % 3 === 0)) { cast(s, s.small ??= target(1024)); s.stale = false; } views.push(s.view); }
  if (busy) { if (tick & 1 || game.snip || game.phase !== 'play') cast(stage, shadowRT); if (working()) picture(stage, cam, null, null, 1); views.unshift(stage.view); } // shadows sway slowly enough to repaint every other frame
  painter.render(views, eye, tools, busy ? stage.glow * (game.phase === 'close' ? 1 - smooth(0, 2.4, U.uTime.value - game.t0) : 1) : 0);
}
function frame(now) {
  requestAnimationFrame(frame); const raw = (now - prev) / 1000, s = unmade(), skip = game.phase === 'home' && (s || tune.half) && raw < .029; // on the first page, every other frame may be left out
  if (!skip) { prev = now; if (!window.garden.paused) step(Math.min(.04, Math.max(.001, raw))); draw(); }
  const making = s && (game.phase === 'home' ? 9 : game.phase === 'play' && !game.snip && raw < .030 ? 1.2 : 0); if (making) lay(s, performance.now() + making);
  if (!skip && raw < .2 && !document.hidden && !(making > 2)) tune.tick(raw);
}
renderer.setClearColor(0x000000, 0);
window.garden = { cam, at: (w, p) => { const q = worldOf(w, p || w.cut).project(cam); return [(q.x * .5 + .5) * innerWidth, (.5 - q.y * .5) * innerHeight]; }, game, get tree() { return tree; }, get level() { return level; }, get stage() { return stage; }, get eye() { return eye; }, orbit, U, step, draw, snip, sound, get world() { return world; }, get place() { return place; }, stages, lay, begin, choose, goHome, painter, renderer, fly, shears, blush, flight, next, picks, tune };
const boot = saved => { // a page that is reloaded in the middle of a tree goes straight back to it
  resize(); const n = saved?.level != null && !saved.home ? saved.level % 3 : -1; lay(stages[Math.max(0, n)]);
  if (n >= 0) { const s = stages[n]; if (saved.cuts?.length < s.tree.wilds.length) for (const i of saved.cuts) { const w = s.tree.wilds.find(x => x.idx === i); if (w) { w.cutDone = true; s.cuts.push(i); s.F[i].x = 1; w.group.body = { done: true }; s.M[i].makeTranslation(0, -60, 0); } } begin(s); }
  else openPage();
  { const s = stages[Math.max(0, n)]; cast(s, shadowRT); const was = s.mini; s.mini = false; aim(cam, s, .12, .25); picture(s, cam, null, null, 1); painter.warm([s.view], cam, tools); s.mini = was; } draw(); document.getElementById('wait').classList.add('gone');
  requestAnimationFrame(n => { prev = n; requestAnimationFrame(frame); });
};
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ level, cuts: game.cuts, home: game.phase === 'home' || game.phase === 'close' })); hot?.ready ? hot.ready(boot) : boot(hot?.data);
