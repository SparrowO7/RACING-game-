// Racing AI.
//
// Each track gets a racing line built once (K1999-style curvature smoothing inside the
// track width) and a speed profile along it (grip-limited corner speed, back-propagated
// braking). Each driver follows that line with Stanley steering, plans pedals from
// the profile, and layers racecraft on top: dodging/overtaking slower cars, side-by-side
// spacing, rubber-banding towards the player, nitrous on straights and per-driver
// personality. Stays drop-in compatible with `new AIController(car, waypoints)`.
import { clamp } from './utils.js';
import { CAR } from './physics.js';
import { rearGripFactor } from './cars.js';
import { loopNormals } from './trackgeom.js';

export const AI_DIFFICULTY = {
  //            corner grip  top speed  brake decel   rubber band   shift delay
  easy:   { grip: 0.80, top: 0.90, brake: 0.62, catchUp: 0.05, slowDown: 0.10, shift: 0.45, nos: false },
  normal: { grip: 0.86, top: 0.94, brake: 0.68, catchUp: 0.03, slowDown: 0.08, shift: 0.25, nos: true },
  hard:   { grip: 0.92, top: 0.97, brake: 0.75, catchUp: 0.03, slowDown: 0.05, shift: 0.12, nos: true },
};

// Human-like mistakes by running order among the AI field (only when `peers` is given).
// One table per difficulty; row = tier (0 = leading the AI field, 2 = last).
//   budget   no new slip once this driver's race total reaches it
//   first    seconds before the first slip
//   every    seconds between later slips ([0, 0] = never again)
//   reckless longer slips plus a constant weave at the wheel
// NORMAL is the original tuning: the leader slips once, the middle runner every so often,
// the back of the grid drives recklessly, so a clean player beats them all. EASY slips
// more and sooner; HARD races nearly clean (its leader still slips once, late).
export const AI_MISTAKES = {
  easy: [
    { budget: 3,        first: [18, 35], every: [22, 34] },                 // leader: a few
    { budget: Infinity, first: [9, 16],  every: [12, 20] },                 // middle: often
    { budget: Infinity, first: [4, 8],   every: [6, 10], reckless: true },  // last: a mess
  ],
  normal: [
    { budget: 1,        first: [28, 55], every: [0, 0] },                   // leader: one mistake
    { budget: Infinity, first: [14, 24], every: [20, 32] },                 // middle: a few
    { budget: Infinity, first: [6, 12],  every: [9, 15], reckless: true },  // last: sloppy
  ],
  hard: [
    { budget: 1,        first: [45, 80], every: [0, 0] },                   // leader: one, late
    { budget: 3,        first: [22, 36], every: [32, 50] },                 // middle: rarely
    { budget: Infinity, first: [12, 20], every: [18, 28] },                 // last: tidy, not reckless
  ],
};
const rand = (a, b) => a + Math.random() * (b - a);

const TAU = Math.PI * 2;
const wrapAngle = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };

// Signed curvature (1/m) of the circle through three points; positive turns left (+heading).
function curv3(ax, az, bx, bz, cx, cz) {
  const abx = bx - ax, abz = bz - az, bcx = cx - bx, bcz = cz - bz, acx = cx - ax, acz = cz - az;
  const den = Math.hypot(abx, abz) * Math.hypot(bcx, bcz) * Math.hypot(acx, acz);
  if (den < 1e-9) return 0;
  // heading = atan2(x, z): a turn to +heading is a clockwise turn in the x/z plane
  return 2 * (abz * bcx - abx * bcz) / den;
}

// ---------------------------------------------------------------------------------------
// Racing line: one per (waypoints, width), shared by every AI on that track.
const lineCache = new WeakMap();

export function buildRacingLine(waypoints, normals, width = 24, margin = 4.2) {
  let perWidth = lineCache.get(waypoints);
  if (!perWidth) { perWidth = new Map(); lineCache.set(waypoints, perWidth); }
  const key = `${width}|${margin}`;
  if (perWidth.has(key)) return perWidth.get(key);

  const n = waypoints.length;
  const nrm = normals || loopNormals(waypoints);
  const lim = Math.max(0, width / 2 - margin);
  const off = new Float64Array(n);
  const px = new Float64Array(n), pz = new Float64Array(n);
  const place = (i) => {
    px[i] = waypoints[i].x + nrm[i].nx * off[i];
    pz[i] = waypoints[i].z + nrm[i].nz * off[i];
  };
  for (let i = 0; i < n; i++) place(i);
  const at = (i) => ((i % n) + n) % n;

  // K1999: move each point so its curvature equals the length-weighted mean of its
  // neighbours' curvature. Coarse strides first straighten the big picture, fine strides
  // then smooth it. A uniform circle is a fixed point (all curvatures equal), so ovals
  // keep a sensible line and a perfect circle stays on the centreline.
  const strides = [];
  for (let s = Math.min(32, Math.floor(n / 8)); s >= 1; s = Math.floor(s / 2)) strides.push(s);
  const eps = 0.05;
  for (const s of strides) {
    const iters = s > 1 ? 40 : 120;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < n; i++) {
        const p = at(i - s), pp = at(i - 2 * s), q = at(i + s), qq = at(i + 2 * s);
        const kPrev = curv3(px[pp], pz[pp], px[p], pz[p], px[i], pz[i]);
        const kNext = curv3(px[i], pz[i], px[q], pz[q], px[qq], pz[qq]);
        const lp = Math.hypot(px[i] - px[p], pz[i] - pz[p]);
        const ln = Math.hypot(px[q] - px[i], pz[q] - pz[i]);
        const target = (kPrev * ln + kNext * lp) / Math.max(lp + ln, 1e-6);
        const k0 = curv3(px[p], pz[p], px[i], pz[i], px[q], pz[q]);
        // probe the curvature's sensitivity to a sideways nudge, then solve linearly
        const ox = px[i], oz = pz[i];
        px[i] = ox + nrm[i].nx * eps; pz[i] = oz + nrm[i].nz * eps;
        const k1 = curv3(px[p], pz[p], px[i], pz[i], px[q], pz[q]);
        px[i] = ox; pz[i] = oz;
        const dk = (k1 - k0) / eps;
        if (Math.abs(dk) < 1e-7) continue;
        const step = clamp((target - k0) / dk, -1.5, 1.5) * 0.7;
        off[i] = clamp(off[i] + step, -lim, lim);
        place(i);
      }
    }
  }
  // a light smoothing pass removes residual zig-zag from the clamp
  for (let pass = 0; pass < 3; pass++) {
    const copy = Float64Array.from(off);
    for (let i = 0; i < n; i++) off[i] = clamp((copy[at(i - 1)] + 2 * copy[i] + copy[at(i + 1)]) / 4, -lim, lim);
  }
  for (let i = 0; i < n; i++) place(i);

  // arc length, curvature (stride 2 to tame sampling noise) along the final line
  const seg = new Float64Array(n), k = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const j = at(i + 1);
    seg[i] = Math.hypot(px[j] - px[i], pz[j] - pz[i]);
    total += seg[i];
  }
  for (let i = 0; i < n; i++) {
    const a = at(i - 2), b = at(i + 2);
    k[i] = curv3(px[a], pz[a], px[i], pz[i], px[b], pz[b]);
  }
  // spread each corner's peak a little so the planner brakes for the whole apex region
  const ks = Float64Array.from(k, (v, i) => Math.max(Math.abs(v), Math.abs(k[at(i - 1)]) * 0.9, Math.abs(k[at(i + 1)]) * 0.9));

  const line = { n, off, px, pz, seg, k, absK: ks, length: total, normals: nrm, limit: lim, width };
  perWidth.set(key, line);
  return line;
}

// Grip-limited speed profile along a line for one car/skill: corner speed from lateral
// acceleration, then a circular backward pass so every corner is braked for in time.
export function speedProfile(line, latAcc, vTop, decel) {
  const { n, absK, seg } = line;
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.min(vTop, Math.sqrt(latAcc / Math.max(absK[i], 1e-4)));
  for (let pass = 0; pass < 2; pass++) {
    for (let j = n - 1; j >= 0; j--) {
      const i = j, nx = (j + 1) % n;
      const cap = Math.sqrt(v[nx] * v[nx] + 2 * decel * seg[i]);
      if (cap < v[i]) v[i] = cap;
    }
  }
  return v;
}

// Lateral acceleration (m/s^2) a planner may count on at gripScale 1 before skill scaling;
// the tyre model peaks near 17, so this leaves a margin for load transfer and slides.
const BASE_LAT = 13.5;
const _profileCache = new WeakMap();

// Plan the corner around the axle that runs out of grip first. A loose
// rear can otherwise push the AI off line even at its target speed.
function cornerGrip(spec) {
  return (spec.gripScale ?? 1) * Math.min(1, rearGripFactor(spec));
}

function profileFor(line, car, skill) {
  let perLine = _profileCache.get(line);
  if (!perLine) { perLine = new Map(); _profileCache.set(line, perLine); }
  const spec = car.spec || {};
  const top = (spec.topSpeedKmh || 250) / 3.6;
  const grip = cornerGrip(spec);
  const key = `${grip}|${top}|${skill.grip}|${skill.top}|${skill.brake}`;
  if (!perLine.has(key)) {
    perLine.set(key, speedProfile(line, BASE_LAT * grip * skill.grip, top * skill.top, CAR.brakeForce * skill.brake));
  }
  return perLine.get(key);
}

let _aiSerial = 0;

export class AIController {
  constructor(car, waypoints, opts = {}) {
    this.car = car;
    this.waypoints = waypoints;
    this.difficulty = Object.hasOwn(AI_DIFFICULTY, opts.difficulty) ? opts.difficulty : 'normal';
    this.skill = AI_DIFFICULTY[this.difficulty];
    this._mistakeTable = AI_MISTAKES[this.difficulty];   // per-difficulty slip schedule
    this.maxThrottle = opts.maxThrottle ?? 1;
    this.shiftDelay = opts.shiftDelay ?? this.skill.shift;
    const p = opts.personality || {};
    this.aggression = clamp(p.aggression ?? 0.5, 0, 1);
    this.consistency = clamp(p.consistency ?? 0.9, 0, 1);
    this.peers = opts.peers || null;     // () => every AIController (for running order)
    this.others = opts.others || null;   // () => every car on track (self is skipped)
    this.rivals = opts.rivals || null;   // () => the cars to rubber-band against
    this.width = opts.width ?? 24;
    this.line = buildRacingLine(waypoints, opts.normals, this.width);
    this.profile = profileFor(this.line, car, this.skill);
    this._startIdx = opts.startIdx;
    this._phase = (++_aiSerial) * 2.399;
    this.stanley = { preview: 0.08, ke: 2.5, soft: 2, kd: 0.15, ...(opts.stanley || {}) };
    this.reset();
  }

  // Forget progress and racecraft state; call after the car is teleported to the grid.
  reset() {
    this.idx = this._startIdx ?? 0;
    this._located = false;
    this.progress = 0;           // unwrapped waypoint count travelled (laps * n + idx)
    this.dodge = 0; this._dodgeTarget = 0; this._dodgeHold = 0;
    this._stuck = 0; this._reverse = 0; this._lastH = undefined;
    this._atThreshold = 0;
    this._time = 0;
    this._nosOn = false;
    this._rivalState = new Map();
    this._throttle = 0; this._brake = 0; this._steer = 0;
    this.targetSpeed = 0; this.band = 1; this.rivalGap = -Infinity; this.rivalTopKmh = 0;
    this.mistakes = 0; this._mistake = null; this._mistakeTimer = null; this._tierSeen = undefined;
  }

  // 0 = leading the AI field, 2 = last (rank scaled onto three tiers).
  _tier() {
    const list = this.peers ? this.peers() : null;
    if (!list || list.length < 2) return 0;
    let ahead = 0;
    for (const p of list) if (p !== this && p.progress > this.progress) ahead++;
    return Math.round(ahead * 2 / (list.length - 1));
  }

  // Pick and run mistakes. Returns { speed, steer, throttleCap } modifiers for this frame.
  _mistakes(dt, v) {
    const none = { speed: 1, steer: 0, throttleCap: 1 };
    if (!this.peers || this.maxThrottle <= 0 || this._time < 4) return none;
    const tier = this._tier(), cfg = this._mistakeTable[tier];
    if (this._mistakeTimer === null) this._mistakeTimer = rand(...cfg.first);
    // dropped down the order: switch to the new tier's (sooner) schedule — this also
    // re-arms a leader that used its one slip and then fell back into the pack
    if (tier !== this._tierSeen) {
      if (this._tierSeen !== undefined && tier > this._tierSeen && !this._mistake && cfg.every[1])
        this._mistakeTimer = Math.min(this._mistakeTimer, rand(...cfg.every));
      this._tierSeen = tier;
    }
    const m = this._mistake;
    if (m) {
      m.t -= dt;
      if (m.t <= 0) {
        this._mistake = null;
        const c2 = this._mistakeTable[this._tier()];
        this._mistakeTimer = c2.every[1] ? rand(...c2.every) : Infinity;
      } else {
        const fade = Math.min(1, m.t / 0.4);
        if (m.kind === 'late') return { speed: 1 + 0.32 * fade, steer: 0, throttleCap: 1 };
        if (m.kind === 'lift') return { speed: 0.72, steer: 0, throttleCap: 0.15 };
        // wobble: sawing at the wheel, scrubbing speed
        return { speed: 0.9, steer: 0.35 * fade * Math.sin(this._time * 9 + this._phase), throttleCap: 0.7 };
      }
    } else {
      // never more than the tier allows; the leader's slot is used up after one slip
      if (this.mistakes >= cfg.budget) return none;
      this._mistakeTimer -= dt;
      if (this._mistakeTimer <= 0 && v > 14) {
        // carry too much speed into a corner when one is coming, otherwise fumble a straight
        const n = this.line.n;
        let cornerAhead = false;
        for (let g = 4; g < 22; g++) if (this.profile[(this.idx + g) % n] < v * 0.8) { cornerAhead = true; break; }
        const kind = cornerAhead ? 'late' : (Math.random() < 0.5 ? 'lift' : 'wobble');
        const dur = kind === 'late' ? rand(1.6, 2.4) : rand(1.0, 1.8) * (cfg.reckless ? 1.4 : 1);
        this._mistake = { kind, t: dur };
        this.mistakes++;
      }
    }
    return cfg.reckless ? { speed: 1, steer: 0.06 * Math.sin(this._time * 2.3 + this._phase), throttleCap: 1 } : none;
  }

  get laps() { return Math.floor(this.progress / this.line.n); }

  // nearest waypoint to (x, z) in a window [from - back, from + ahead]
  _nearest(x, z, from, back, ahead) {
    const wp = this.waypoints, n = wp.length;
    let best = from, bestD = Infinity;
    for (let k = -back; k <= ahead; k++) {
      const i = ((from + k) % n + n) % n;
      const d = (wp[i].x - x) ** 2 + (wp[i].z - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return { i: best, d2: bestD };
  }

  _nearestGlobal(x, z) {
    const n = this.waypoints.length;
    return this._nearest(x, z, 0, 0, n - 1);
  }

  _locate() {
    const c = this.car, n = this.line.n;
    const x = c.position.x, z = c.position.z;
    if (!this._located) {
      // start from the hint when it is plausible, otherwise search the whole loop
      let r = this._startIdx != null ? this._nearest(x, z, this._startIdx, 8, 8) : null;
      if (!r || r.d2 > (this.width * 1.5) ** 2) r = this._nearestGlobal(x, z);
      this.idx = r.i;
      this.progress = r.i > n / 2 ? r.i - n : r.i;
      this._located = true;
      return;
    }
    let r = this._nearest(x, z, this.idx, 5, 30);
    if (r.d2 > (this.width * 1.5) ** 2) r = this._nearestGlobal(x, z);   // teleported
    let delta = r.i - this.idx;
    if (delta > n / 2) delta -= n; else if (delta < -n / 2) delta += n;
    this.progress += delta;
    this.idx = r.i;
  }

  // Lateral offset of a world point from the centreline at waypoint i (+ along the normal).
  _latAt(i, x, z) {
    const w = this.waypoints[i], N = this.line.normals;
    return (x - w.x) * N[i].nx + (z - w.z) * N[i].nz;
  }

  // Signed forward distance of a world point along my heading.
  _fwdOf(x, z) {
    const c = this.car, h = c.heading;
    return (x - c.position.x) * Math.sin(h) + (z - c.position.z) * Math.cos(h);
  }

  // Rubber band: >1 when chasing, <1 when leading the rivals (players).
  // The speed profile this AI would run in the best player car, when its own car is
  // quicker (higher top speed or more grip); null when the AI's car is no better.
  _parityProfile() {
    const spec = this.car.spec || {};
    const top = Math.min(spec.topSpeedKmh || 250, this.rivalTopKmh || Infinity);
    const grip = Math.min(cornerGrip(spec), this.rivalGrip || Infinity);
    if (top >= (spec.topSpeedKmh || 250) && grip >= cornerGrip(spec)) return null;
    const key = top + '|' + grip;
    if (this._parKey !== key) {
      this._parKey = key;
      this._par = profileFor(this.line, { spec: { topSpeedKmh: top, gripScale: grip } }, this.skill);
    }
    return this._par;
  }

  _rubberBand() {
    const list = this.rivals ? this.rivals() : null;
    if (!list || !list.length) return 1;
    const n = this.line.n, mPerIdx = this.line.length / n;
    let best = -Infinity;   // gap (m) to the leading rival; >0 means the rival is ahead
    let rivalTop = 0, rivalGrip = 0;
    for (const r of list) {
      if (!r || r === this.car) continue;
      rivalTop = Math.max(rivalTop, r.spec?.topSpeedKmh || 0);
      rivalGrip = Math.max(rivalGrip, cornerGrip(r.spec ?? {}));
      let st = this._rivalState.get(r);
      const rx = r.position.x, rz = r.position.z;
      if (!st) {
        const g = this._nearestGlobal(rx, rz);
        let d = g.i - this.idx;
        if (d > n / 2) d -= n; else if (d < -n / 2) d += n;
        st = { idx: g.i, progress: this.progress + d };
        this._rivalState.set(r, st);
      } else {
        let g = this._nearest(rx, rz, st.idx, 5, 30);
        if (g.d2 > (this.width * 1.5) ** 2) g = this._nearestGlobal(rx, rz);
        let d = g.i - st.idx;
        if (d > n / 2) d -= n; else if (d < -n / 2) d += n;
        st.progress += d; st.idx = g.i;
      }
      best = Math.max(best, (st.progress - this.progress) * mPerIdx);
    }
    this.rivalGap = best; this.rivalTopKmh = rivalTop; this.rivalGrip = rivalGrip;
    if (!isFinite(best)) return 1;
    const s = this.skill;
    // ahead of the player: ease off at once (a clean player can always get past), more
    // the bigger the lead
    return best > 0 ? 1 + s.catchUp * clamp(best / 150, 0, 1) : 1 - s.slowDown * clamp(0.6 - best / 120, 0, 1);
  }

  // Look at nearby cars: pick a dodge offset to pass, or a speed cap to follow.
  _racecraft(dt, v) {
    const list = this.others ? this.others() : null;
    const L = this.line, n = L.n, lim = this.width / 2 - 2.5;
    let speedCap = Infinity, wantDodge = null, push = 0;
    if (list && list.length) {
      const c = this.car, h = c.heading;
      const reach = 25 + this.aggression * 20 + v * 0.8;
      for (const o of list) {
        if (!o || o === c || Math.abs(o.position.y - c.position.y) > 5) continue;
        const f = this._fwdOf(o.position.x, o.position.z);
        if (f < -6 || f > reach) continue;
        const sideX = (o.position.x - c.position.x) * Math.cos(h) - (o.position.z - c.position.z) * Math.sin(h);
        if (Math.abs(sideX) > this.width) continue;
        const j = this._nearest(o.position.x, o.position.z, this.idx, 3, Math.ceil(reach / 5) + 4).i;
        const oLat = this._latAt(j, o.position.x, o.position.z);
        const myLat = L.off[j] + this.dodge;
        const oSpeed = o.fwdSpeed ?? o.speed ?? 0;
        if (Math.abs(f) < 5) {
          // alongside: keep a car's width of air between us
          const gap = this._latAt(this.idx, c.position.x, c.position.z) - this._latAt(this.idx, o.position.x, o.position.z);
          if (Math.abs(gap) < 3.2) push += Math.sign(gap || 1) * (3.2 - Math.abs(gap));
          continue;
        }
        if (f < 5) continue;
        const closing = v - oSpeed;
        if (Math.abs(oLat - myLat) > 3.4 || closing < -1) continue;
        // two ways round; prefer the one nearer to where I already am
        const opts = [oLat + 4.4 - L.off[j], oLat - 4.4 - L.off[j]]
          .filter((d) => Math.abs(L.off[j] + d) <= lim);
        if (opts.length) {
          opts.sort((a, b) => Math.abs(a - this.dodge) - Math.abs(b - this.dodge));
          if (wantDodge === null || f < wantDodge.f) wantDodge = { d: opts[0], f };
        } else {
          speedCap = Math.min(speedCap, oSpeed + Math.max(0, f - 8) * 0.3);
        }
      }
    }
    if (wantDodge) { this._dodgeTarget = wantDodge.d; this._dodgeHold = 1; }
    else if ((this._dodgeHold -= dt) <= 0) this._dodgeTarget = 0;
    const target = clamp(this._dodgeTarget + push, -lim * 2, lim * 2);
    this.dodge += (target - this.dodge) * Math.min(1, dt * 1.5);
    return { speedCap, dodging: Math.abs(this.dodge) > 1.5 };
  }

  update(dt) {
    const c = this.car, L = this.line, n = L.n, wp = this.waypoints, N = L.normals;
    this._time += dt;
    this._locate();
    const v = c.fwdSpeed ?? c.speed ?? 0;
    const spec = c.spec || {};
    const topSpeed = (spec.topSpeedKmh || 250) / 3.6;

    // --- recovery: stuck against something -> back out ---
    if (this._reverse > 0) {
      this._reverse -= dt;
      this._throttle = 0; this._brake = 1; this._steer = this._revSteer;
      this._nosOn = false;
      if (c.gear !== 0) c.gear = 0;
      return;
    }
    if (this._time > 2 && Math.abs(v) < 2 && this.maxThrottle > 0) {
      this._stuck += dt;
      if (this._stuck > 1.5) {
        this._stuck = 0; this._reverse = 1.2;
        // steer away from the side the line is on
        // reverse steering is real-car style (input flips nose yaw), so the
        // nose swings toward the track direction as before
        const ia = this.idx, ib = (this.idx + 2) % n;
        const pathH = Math.atan2(L.px[ib] - L.px[ia], L.pz[ib] - L.pz[ia]);
        this._revSteer = Math.sign(wrapAngle(pathH - c.heading) || 1);
        return;
      }
    } else this._stuck = 0;

    const craft = this._racecraft(dt, v);
    const lim = this.width / 2 - 2.5;

    // --- Stanley steering along the (dodge-shifted) racing line ---
    // feedforward from the line's curvature + heading error + a speed-scaled cross-track
    // term. Unlike pure pursuit this is well damped on wide offset swings.
    let k = this.idx;
    for (let g = 0; g < 4; g++) {
      const nk = (k + 1) % n;
      if (this._fwdOf(L.px[nk], L.pz[nk]) < 0 || this._fwdOf(L.px[k], L.pz[k]) < 0) k = nk; else break;
    }
    const h = c.heading;
    // preview a short distance so steering leads the car's own response lag
    const prevDist = 1.5 + Math.max(v, 0) * this.stanley.preview;
    let kp = k, walked = 0;
    while (walked < prevDist) { walked += L.seg[kp]; kp = (kp + 1) % n; }
    const kq = (kp + 1) % n;
    const offP = clamp(L.off[kp] + this.dodge, -lim, lim);
    const offQ = clamp(L.off[kq] + this.dodge, -lim, lim);
    const ax = wp[kp].x + N[kp].nx * offP, az = wp[kp].z + N[kp].nz * offP;
    const bx = wp[kq].x + N[kq].nx * offQ, bz = wp[kq].z + N[kq].nz * offQ;
    const pathH = Math.atan2(bx - ax, bz - az);
    // cross-track error measured at the car, toward the side +steer turns to
    const offC = clamp(L.off[k] + this.dodge, -lim, lim);
    const cx = wp[k].x + N[k].nx * offC - c.position.x, cz = wp[k].z + N[k].nz * offC - c.position.z;
    const sErr = cx * Math.cos(h) - cz * Math.sin(h);
    const ff = Math.atan(CAR.wheelBase * L.k[kp]);
    const hTerm = wrapAngle(pathH - h);
    const xTerm = Math.atan(this.stanley.ke * sErr / (Math.max(v, 0) + this.stanley.soft));
    // yaw damping: oppose the part of the yaw rate the path does not ask for
    const yawRate = this._lastH === undefined ? 0 : wrapAngle(h - this._lastH) / Math.max(dt, 1e-3);
    this._lastH = h;
    const yawWant = Math.max(v, 0) * L.k[k];
    const angle = ff + hTerm + xTerm - this.stanley.kd * (yawRate - yawWant);
    const speedNorm = clamp(Math.abs(v) / topSpeed, 0, 1);
    let steerCap = CAR.maxSteer * (spec.steerScale ?? 1) * (1 - CAR.steerFalloff * speedNorm);
    // mirror physics' lift-off turn-in so the command maps to the same wheel angle
    steerCap *= 1 + (CAR.liftSteerBonus ?? 0) * clamp(1 - this._throttle, 0, 1) * clamp(speedNorm * 2.2, 0, 1);
    const slip = this._mistakes(dt, v);
    this._steer = clamp(angle / Math.max(steerCap, 0.05) + slip.steer, -1, 1);

    // --- target speed from the profile, a little ahead of the car ---
    const ahead = 2 + Math.ceil(Math.max(v, 0) * 0.25 / 6);
    let target = Infinity;
    for (let g = 0; g <= ahead; g++) target = Math.min(target, this.profile[(this.idx + g) % n]);
    target *= Math.sqrt(c.surfaceGrip ?? 1);
    this.band = this._rubberBand();
    target *= this.band;
    // car parity: once level with or ahead of the player, never out-run their car on the
    // straights; a faster AI car only uses its extra pace to chase back up to the player
    if (this.rivalTopKmh > 0 && this.rivalGap < 25) {
      const par = this._parityProfile();
      if (par) {
        let pt = Infinity;
        for (let g = 0; g <= ahead; g++) pt = Math.min(pt, par[(this.idx + g) % n]);
        target = Math.min(target, pt * Math.sqrt(c.surfaceGrip ?? 1) * this.band);
      }
    }
    target *= 1 - (1 - this.consistency) * 0.06 * (0.5 + 0.5 * Math.sin(this._time * 0.37 + this._phase));
    if (craft.dodging) target *= 0.95;
    target *= slip.speed;
    target = Math.min(target, craft.speedCap);
    // off the line or pointing the wrong way: slow down until it is back
    const lineLat = this._latAt(this.idx, c.position.x, c.position.z) - (L.off[this.idx] + this.dodge);
    if (Math.abs(lineLat) > 3) target *= clamp(1 - (Math.abs(lineLat) - 3) * 0.04, 0.6, 1);
    const hErr = Math.abs(hTerm);
    if (hErr > 0.35) target *= clamp(1 - (hErr - 0.35) * 0.6, 0.35, 1);
    target = Math.max(target, 6);
    this.targetSpeed = target;

    // --- pedals ---
    const err = target - v;
    let throttle = 0, brake = 0;
    if (err > 0) throttle = clamp(0.4 + err / 3, 0, 1);
    else if (err > -1.5) throttle = clamp(0.35 + err * 0.2, 0, 1);
    else brake = clamp((-err - 1.5) / 4 + 0.2, 0, 1);
    // sliding: ease off until the tyres bite again
    const lat = Math.abs(c.latSpeed ?? 0);
    if (lat > 3.5) throttle *= clamp(1 - (lat - 3.5) * 0.15, 0.3, 1);
    // braking at walking pace would engage reverse; just coast instead
    if (v < 1) brake = 0;
    this._throttle = Math.min(throttle, slip.throttleCap) * this.maxThrottle;
    this._brake = brake;

    // --- nitrous: only on a long straight with plenty of speed headroom ---
    if (this.skill.nos && this.maxThrottle > 0) {
      const nosLeft = c.nos ?? 0;
      if (this._nosOn) {
        if (nosLeft < 5 || Math.abs(this._steer) > 0.35 || brake > 0 || throttle < 0.9) this._nosOn = false;
      } else if (nosLeft > 30 && v > 15 && Math.abs(this._steer) < 0.25 && throttle >= 1) {
        let clear = true, dist2 = 0;
        for (let g = 0; g < n && dist2 < 80; g++) {
          const i = (this.idx + g) % n;
          if (this.profile[i] * this.band < v + 8) { clear = false; break; }
          dist2 += L.seg[i];
        }
        this._nosOn = clear;
      }
    } else this._nosOn = false;

    this._gearLogic(dt);
  }

  _gearLogic(dt) {
    const c = this.car, gears = c.gears;
    if (!gears) return;
    if (c.gear > 0 && c.speedKmh < gears[c.gear - 1].up * 0.72) {
      c.gear--; this._atThreshold = 0; return;
    }
    if (c.gear < gears.length - 1 && c.speedKmh >= gears[c.gear].up) {
      this._atThreshold += dt;
      if (this._atThreshold >= this.shiftDelay) { c.gear++; this._atThreshold = 0; }
    } else {
      this._atThreshold = 0;
    }
  }

  get throttle() { return this._throttle; }
  get brake() { return this._brake; }
  get steer() { return this._steer; }
  get handbrake() { return false; }
  get nos() { return this._nosOn; }
  get slowmo() { return false; }
  get resetPressed() { return false; }
}
