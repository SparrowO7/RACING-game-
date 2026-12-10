// Headless checks for the AI difficulty selector: EASY/NORMAL/HARD skill tables, the per-difficulty
// mistake schedule (NORMAL must stay the original tuning), safe fallbacks, and menu/game wiring.
// Run: node tools/check-difficulty.mjs
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { AIController, AI_DIFFICULTY, AI_MISTAKES } from '../js/ai.js';
import { MAPS } from '../js/maps.js';
import { controlPoints, splineLoop, loopNormals } from '../js/trackgeom.js';
import { carById, gearsFor } from '../js/cars.js';

let failures = 0;
const check = (name, pass, detail = '') => {
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!pass) failures++;
};

// Seeded PRNG: ai.js calls Math.random at call time, so the slip schedule below is reproducible.
function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
Math.random = mulberry32(0xC0FFEE);

function makeCar(specId = 'vector') {
  const spec = carById(specId);
  return {
    spec, gears: gearsFor(spec.topSpeedKmh, spec.accelScale),
    position: { x: 0, y: 0, z: 0 }, vel: { x: 0, z: 0 },
    heading: 0, steer: 0, yawRate: 0, speed: 0, speedKmh: 0, fwdSpeed: 0, latSpeed: 0,
    slipAngle: 0, drifting: false, driftHard: false, gear: 0, nos: 100, nosActive: false, surfaceGrip: 1,
  };
}

const map = MAPS[0];
const points = splineLoop(controlPoints(map.shape, map.rx, map.rz), 6).points;
const normals = loopNormals(points);
const make = (difficulty) => new AIController(makeCar(), points, { normals, width: map.width, difficulty });
const IDS = ['easy', 'normal', 'hard'];
const DT = 1 / 60;
const NONE = { speed: 1, steer: 0, throttleCap: 1 };

// 1. Skill tables: menu order, and every knob moves the right way from EASY to HARD.
const E = AI_DIFFICULTY.easy, N = AI_DIFFICULTY.normal, H = AI_DIFFICULTY.hard;
check('skill: ids are easy/normal/hard in menu order', isDeepStrictEqual(Object.keys(AI_DIFFICULTY), IDS),
  Object.keys(AI_DIFFICULTY).join('/'));
for (const k of ['grip', 'top', 'brake']) {
  check(`skill: ${k} rises EASY < NORMAL < HARD`, E[k] < N[k] && N[k] < H[k], `${E[k]} / ${N[k]} / ${H[k]}`);
}
check('skill: shift delay falls EASY > NORMAL > HARD', E.shift > N.shift && N.shift > H.shift,
  `${E.shift} / ${N.shift} / ${H.shift}`);
check('skill: NOS off on EASY, on for NORMAL and HARD', E.nos === false && N.nos === true && H.nos === true);

// 2. Mistake tables: NORMAL is byte-for-byte the original tuning, the others are sane.
const ORIGINAL_NORMAL = [
  { budget: 1,        first: [28, 55], every: [0, 0] },
  { budget: Infinity, first: [14, 24], every: [20, 32] },
  { budget: Infinity, first: [6, 12],  every: [9, 15], reckless: true },
];
check('mistakes: one table per difficulty', isDeepStrictEqual(Object.keys(AI_MISTAKES), IDS),
  Object.keys(AI_MISTAKES).join('/'));
check('mistakes: NORMAL keeps the original schedule', isDeepStrictEqual(AI_MISTAKES.normal, ORIGINAL_NORMAL));
for (const id of IDS) {
  const rows = AI_MISTAKES[id];
  const sane = Array.isArray(rows) && rows.length === 3 && rows.every((r) =>
    r.budget >= 1 && r.first[0] > 0 && r.first[0] <= r.first[1] && r.every[0] >= 0 && r.every[0] <= r.every[1]);
  check(`mistakes: ${id.toUpperCase()} has 3 sane tiers`, sane);
}
check('mistakes: HARD has no reckless tier', AI_MISTAKES.hard.every((r) => !r.reckless));
check('mistakes: back of the grid is reckless on EASY and NORMAL',
  AI_MISTAKES.easy[2].reckless === true && AI_MISTAKES.normal[2].reckless === true);
check('mistakes: EASY leader may slip more than once', AI_MISTAKES.easy[0].budget > AI_MISTAKES.normal[0].budget,
  `${AI_MISTAKES.easy[0].budget} vs ${AI_MISTAKES.normal[0].budget}`);

// 3. Construction: each id picks its own tables; anything unknown falls back to NORMAL.
const ctl = {};
for (const id of IDS) {
  const c = (ctl[id] = make(id));
  check(`construct: ${id} uses its own tables`,
    c.difficulty === id && c.skill === AI_DIFFICULTY[id] && c._mistakeTable === AI_MISTAKES[id]);
}
for (const bad of ['toString', '__proto__', 'bogus', 'HARD', undefined, null]) {
  let c = null, err = '';
  try { c = make(bad); } catch (e) { err = e.message; }
  check(`construct: ${String(bad)} falls back to NORMAL`,
    !!c && c.difficulty === 'normal' && c.skill === AI_DIFFICULTY.normal && c._mistakeTable === AI_MISTAKES.normal,
    err || (c && c.difficulty));
}

// 4. Slip schedule over a 150 s race at a fixed place in the AI running order: leaders have a hard
//    budget, the back of the grid slips most, and at every place EASY > NORMAL > HARD.
const RACE = 150, TRIALS = 30, PLACE = ['leader', 'midfield', 'last'];
const tick = (c, sec, onFrame) => {
  for (let s = 0; s < Math.round(sec / DT); s++) {
    c._time += DT;               // _time only advances inside update(), so drive it by hand
    const r = c._mistakes(DT, 30);
    if (onFrame) onFrame(r);
  }
};
function slips(id, tier) {
  const c = ctl[id];
  c.reset();
  const a = { progress: tier >= 1 ? 1 : -1 }, b = { progress: tier >= 2 ? 1 : -1 };
  c.peers = () => [c, a, b];
  const tierOk = c._tier() === tier;
  tick(c, RACE);
  return { n: c.mistakes, tierOk };
}
const stats = {};
for (const id of IDS) {
  for (let tier = 0; tier < 3; tier++) {
    let min = Infinity, max = -Infinity, sum = 0, tierOk = true;
    for (let k = 0; k < TRIALS; k++) {
      const r = slips(id, tier);
      min = Math.min(min, r.n); max = Math.max(max, r.n); sum += r.n;
      if (!r.tierOk) tierOk = false;
    }
    stats[id + tier] = { min, max, mean: sum / TRIALS, tierOk };
  }
}
const fmt = (s) => `${s.min}-${s.max} slips, mean ${s.mean.toFixed(1)}`;
const means = (list) => list.map((s) => s.mean.toFixed(1)).join(' / ');
check('slips: running-order place is detected', Object.values(stats).every((s) => s.tierOk));
check('slips: NORMAL leader slips exactly once', stats.normal0.min === 1 && stats.normal0.max === 1, fmt(stats.normal0));
check('slips: HARD leader slips exactly once', stats.hard0.min === 1 && stats.hard0.max === 1, fmt(stats.hard0));
check('slips: EASY leader slips exactly 3 times', stats.easy0.min === 3 && stats.easy0.max === 3, fmt(stats.easy0));
check('slips: HARD midfield stops at its budget of 3', stats.hard1.min === 3 && stats.hard1.max === 3, fmt(stats.hard1));
for (const tier of [1, 2]) {
  const [e, n, h] = IDS.map((id) => stats[id + tier]);
  check(`slips: ${PLACE[tier]} EASY > NORMAL > HARD`, e.mean > n.mean && n.mean > h.mean, means([e, n, h]));
}
for (const id of IDS) {
  const [t0, t1, t2] = [0, 1, 2].map((t) => stats[id + t]);
  check(`slips: ${id.toUpperCase()} last > midfield > leader`, t2.mean > t1.mean && t1.mean > t0.mean, means([t0, t1, t2]));
}

// 5. A leader that used its one slip and then drops to last is re-armed on the faster schedule.
{
  const c = ctl.normal;
  c.reset();
  const a = { progress: -1 }, b = { progress: -1 };
  c.peers = () => [c, a, b];
  tick(c, 70);
  const leading = c.mistakes;
  a.progress = b.progress = 1;
  let t = 0;
  while (c.mistakes === leading && t < 20) { tick(c, DT); t += DT; }
  check('re-arm: NORMAL leader slips once, then again within 15 s of dropping to last',
    leading === 1 && c.mistakes === 2 && t <= 15 + 3 * DT, `${leading} slip while leading, next after ${t.toFixed(1)} s`);
}

// 6. Reckless back-markers weave a little between slips (EASY/NORMAL); HARD's is tidy.
for (const id of IDS) {
  const c = ctl[id];
  c.reset();
  const a = { progress: 1 }, b = { progress: 1 };
  c.peers = () => [c, a, b];
  let maxSteer = 0;
  tick(c, 5.5, (r) => { maxSteer = Math.max(maxSteer, Math.abs(r.steer)); });   // no slip can start this early
  const reckless = id !== 'hard';
  check(`weave: ${id.toUpperCase()} last place ${reckless ? 'weaves gently' : 'holds a clean line'}`,
    c.mistakes === 0 && (reckless ? maxSteer > 0.05 && maxSteer <= 0.06 + 1e-9 : maxSteer === 0),
    `max steer ${maxSteer.toFixed(3)}`);
}

// 7. Guards: no running order (peers null) or a parked car (maxThrottle 0) never slips or weaves.
{
  const c = ctl.easy;
  let clean = true;
  const allNone = (r) => { if (!isDeepStrictEqual(r, NONE)) clean = false; };
  c.reset(); c.peers = null;
  tick(c, 60, allNone);
  check('guard: no peers -> no mistakes', clean && c.mistakes === 0);
  clean = true;
  c.reset(); c.peers = () => [c, { progress: 1 }, { progress: 1 }]; c.maxThrottle = 0;
  tick(c, 60, allNone);
  c.maxThrottle = 1;
  check('guard: parked car (maxThrottle 0) -> no mistakes', clean && c.mistakes === 0);
}

// 8. Menu and game wiring (source level; check-mobile.mjs exercises setAIDifficulty itself).
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const html = src('../index.html'), ui = src('../js/ui.js'), game = src('../js/game.js'), css = src('../style.css');
const wiring = [
  ['index.html has the difficulty row', html, 'class="row difficulty"'],
  ['index.html has the difficulty tip', html, 'id="difficulty-tip"'],
  ['ui.js builds the buttons from AI_DIFFICULTY', ui, "import { AI_DIFFICULTY } from './ai.js'"],
  ['ui.js routes clicks to setAIDifficulty', ui, 'g.setAIDifficulty(d.difficulty)'],
  ['game.js restores the saved choice', game, "localStorage.getItem('nsr.difficulty')"],
  ['game.js validates the saved choice', game, 'Object.hasOwn(AI_DIFFICULTY, d)'],
  ['game.js saves the choice', game, "localStorage.setItem('nsr.difficulty', id)"],
  ['game.js hands the difficulty to AI rivals', game, "difficulty: this.aiDifficulty || 'normal'"],
  ['game.js gives AI rivals the running order', game, 'peers: () => this.ais.map((a) => a.control)'],
  ['style.css greys the buttons out outside SINGLE', css, '.panel .row.difficulty button:disabled'],
];
for (const [name, text, needle] of wiring) check(`wiring: ${name}`, text.includes(needle));

if (failures) { console.log(`\n${failures} difficulty check(s) FAILED`); process.exit(1); }
console.log('\nAll difficulty checks passed.');
