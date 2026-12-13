// Headless AI tests: racing line, lap pace vs the old chaser, multi-car racing, difficulty order,
// rubber-banding. Run: node tools/check-ai.mjs   (add --diag for worst-error dumps)
import { stepVehicle, resolveCarCollisions } from '../js/physics.js';
import { AIController } from '../js/ai.js';
import { AIController as OldAI } from '../backup_task4/ai.js';
import { MAPS } from '../js/maps.js';
import { controlPoints, splineLoop, loopNormals } from '../js/trackgeom.js';
import { carById, gearsFor } from '../js/cars.js';

const DIAG = process.argv.includes('--diag');
const DT = 1 / 120;
let failures = 0;
const check = (name, pass, detail = '') => {
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!pass) failures++;
};
function makeCar(specId = 'vector') {
  const spec = carById(specId);
  return {
    spec, gears: gearsFor(spec.topSpeedKmh, spec.accelScale),
    position: { x: 0, y: 0, z: 0 }, vel: { x: 0, z: 0 },
    heading: 0, steer: 0, yawRate: 0, speed: 0, speedKmh: 0, fwdSpeed: 0, latSpeed: 0,
    slipAngle: 0, drifting: false, driftHard: false, gear: 0, nos: 100, nosActive: false, surfaceGrip: 1,
  };
}
export function setupMap(map) {
  const points = splineLoop(controlPoints(map.shape, map.rx, map.rz), 6).points;
  return { points, normals: loopNormals(points) };
}
function nearestDist(points, x, z) {
  let best = Infinity, bi = 0;
  for (let i = 0; i < points.length; i++) {
    const d = (points[i].x - x) ** 2 + (points[i].z - z) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  return { d: Math.sqrt(best), i: bi };
}
// Put a car on the grid: `idx` waypoints along, `lateral` metres to the side.
function place(car, points, normals, idx, lateral = 0) {
  const n = points.length, i = ((idx % n) + n) % n, j = (i + 1) % n;
  car.position.x = points[i].x + normals[i].nx * lateral;
  car.position.z = points[i].z + normals[i].nz * lateral;
  car.heading = Math.atan2(points[j].x - points[i].x, points[j].z - points[i].z);
  return i;
}
// Independent lap counter (works for any controller): unwrapped nearest-waypoint progress.
class Tracker {
  constructor(points, car) { this.p = points; this.car = car; this.i = nearestDist(points, car.position.x, car.position.z).i; this.prog = 0; this.laps = []; this.t = 0; }
  step(dt) {
    this.t += dt;
    const n = this.p.length, c = this.car.position;
    let best = Infinity, bi = this.i;
    for (let k = -4; k <= 12; k++) {
      const i = (this.i + k + n) % n, d = (this.p[i].x - c.x) ** 2 + (this.p[i].z - c.z) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    let d = bi - this.i; if (d > n / 2) d -= n; else if (d < -n / 2) d += n;
    const before = Math.floor(this.prog / n);
    this.prog += d; this.i = bi;
    if (Math.floor(this.prog / n) > before) this.laps.push(this.t);
  }
  // best single lap after the standing-start lap
  bestLap() {
    let b = Infinity;
    for (let k = 1; k < this.laps.length; k++) b = Math.min(b, this.laps[k] - this.laps[k - 1]);
    return b;
  }
}
function soloRun(map, points, normals, make, seconds) {
  const car = makeCar();
  place(car, points, normals, 0, 0);
  const ai = make(car);
  const tr = new Tracker(points, car);
  let worst = { d: 0 };
  for (let s = 0; s < seconds / DT; s++) {
    ai.update(DT); stepVehicle(car, ai, DT); tr.step(DT);
    if (s % 12 === 0) {
      const nn = nearestDist(points, car.position.x, car.position.z);
      if (nn.d > worst.d) worst = { d: nn.d, i: nn.i, t: s * DT, v: car.fwdSpeed, ts: ai.targetSpeed, off: ai.line?.off[nn.i], steer: ai.steer };
    }
  }
  return { worst, lap: tr.bestLap(), laps: tr.laps.length };
}
const f2 = (x) => isFinite(x) ? x.toFixed(2) : String(x);

// 1) every map: hard AI stays on track, beats the old chaser; difficulty ordering holds
for (const map of MAPS) {
  const { points, normals } = setupMap(map);
  const lim = map.width / 2 - 1;
  const mk = (diff) => (car) => new AIController(car, points, { normals, width: map.width, difficulty: diff, personality: { consistency: 1 } });
  // Allow two timed laps on longer street circuits, keeping all driving assertions intact.
  const seconds = Math.max(90, Math.ceil(points.length * 6 / 12));
  const hard = soloRun(map, points, normals, mk('hard'), seconds);
  check(`${map.name}: stays on track`, hard.worst.d < lim, `max ${f2(hard.worst.d)} m / ${lim}, laps ${hard.laps}`);
  if (DIAG) console.log('   ', JSON.stringify(hard.worst, (k, v) => typeof v === 'number' ? +v.toFixed(3) : v));
  const old = soloRun(map, points, normals, (car) => new OldAI(car, points), seconds);
  check(`${map.name}: faster than the old chaser`, hard.lap < old.lap, `${f2(hard.lap)} s vs ${f2(old.lap)} s`);
  const normal = soloRun(map, points, normals, mk('normal'), seconds);
  const easy = soloRun(map, points, normals, mk('easy'), seconds + 10);
  check(`${map.name}: easy > normal > hard lap time`, easy.lap > normal.lap && normal.lap > hard.lap,
    `${f2(easy.lap)} / ${f2(normal.lap)} / ${f2(hard.lap)} s`);
  check(`${map.name}: easy/normal stay on track`, Math.max(easy.worst.d, normal.worst.d) < lim,
    `max ${f2(Math.max(easy.worst.d, normal.worst.d))} m`);
}

// 2) a 4-car race with contact: everybody finishes laps, nobody grinds the wall, places change
const CARS4 = ['vector', 'kestrel', 'torrent', 'apex'];
for (const map of MAPS) {
  const { points, normals } = setupMap(map);
  const n = points.length;
  // slowest at the front so overtakes must happen
  const grid = [
    { idx: 0, lat: 4, diff: 'easy', aggr: 0.2 },
    { idx: -3, lat: -4, diff: 'normal', aggr: 0.5 },
    { idx: -6, lat: 4, diff: 'normal', aggr: 0.8 },
    { idx: -9, lat: -4, diff: 'hard', aggr: 0.9 },
  ];
  const cars = [], ais = [], trs = [];
  for (let g = 0; g < grid.length; g++) {
    const car = makeCar(CARS4[g]);
    const startIdx = place(car, points, normals, grid[g].idx, grid[g].lat);
    cars.push(car);
  }
  for (let g = 0; g < grid.length; g++) {
    const startIdx = ((grid[g].idx % n) + n) % n;
    ais.push(new AIController(cars[g], points, {
      normals, width: map.width, difficulty: grid[g].diff, startIdx,
      personality: { aggression: grid[g].aggr, consistency: 0.9 },
      others: () => cars,
    }));
    trs.push(new Tracker(points, cars[g]));
    trs[g].prog = grid[g].idx;   // grid slots behind the line start with negative progress
  }
  const wallLim = map.width / 2 - 0.5;
  let samples = 0, wall = 0, hardHits = 0, swaps = 0, worst = 0;
  let order = null;
  for (let s = 0; s < Math.max(120, n * 6 / 9) / DT; s++) {
    for (let g = 0; g < cars.length; g++) { ais[g].update(DT); stepVehicle(cars[g], ais[g], DT); }
    for (const hit of resolveCarCollisions(cars)) if (hit.impact > 8) hardHits++;
    for (const t of trs) t.step(DT);
    if (s % 12 === 0) {
      for (const c of cars) {
        const d = nearestDist(points, c.position.x, c.position.z).d;
        samples++; if (d > wallLim) wall++; worst = Math.max(worst, d);
      }
    }
    if (s % 120 === 0) {
      const o = trs.map((t, g) => [t.prog, g]).sort((a, b) => b[0] - a[0]).map((x) => x[1]).join('');
      if (order && o !== order) swaps++;
      order = o;
    }
  }
  const minLaps = Math.min(...trs.map((t) => t.laps.length));
  check(`${map.name} race: every car keeps lapping`, minLaps >= 3, `min laps ${minLaps}`);
  check(`${map.name} race: no wall grinding`, wall / samples < 0.01, `${(100 * wall / samples).toFixed(2)}% of samples past ${wallLim} m, worst ${f2(worst)} m`);
  check(`${map.name} race: positions change (overtakes)`, swaps >= 2, `${swaps} order changes, final ${order}`);
  check(`${map.name} race: few big crashes`, hardHits < 40, `${hardHits} contact frames > 8 m/s`);
}

// 3) rubber band: speeds up behind the rival, eases off ahead of it
{
  const map = MAPS[0];
  const { points, normals } = setupMap(map);
  const band = (rivalIdx, diff) => {
    const car = makeCar(), rival = makeCar();
    place(car, points, normals, 0, 0); place(rival, points, normals, rivalIdx, 0);
    const ai = new AIController(car, points, { normals, width: map.width, difficulty: diff, rivals: () => [rival] });
    for (let s = 0; s < 3; s++) ai.update(DT);
    return ai.band;
  };
  const ahead = band(30, 'normal'), behind = band(-30, 'normal'), close = band(1, 'normal');
  check('rubber band: catches up to a rival ahead', ahead > 1, `band ${f2(ahead)}`);
  check('rubber band: eases off when far ahead', behind < 1, `band ${f2(behind)}`);
  check('rubber band: neutral when side by side', Math.abs(close - 1) < 0.02, `band ${f2(close)}`);
  check('rubber band: easy waits longer than hard', band(-30, 'easy') < band(-30, 'hard'), `${f2(band(-30, 'easy'))} vs ${f2(band(-30, 'hard'))}`);
}

console.log(failures ? `\n${failures} failure(s)` : '\nall AI checks passed');
process.exit(failures ? 1 : 0);
