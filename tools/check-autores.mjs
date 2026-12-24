// Run with node tools/check-autores.mjs
import assert from 'node:assert/strict';
import { AutoResolution } from '../js/autores.js';
import { RESOLUTION_STEPS } from '../js/quality.js';

const make = () => new AutoResolution(RESOLUTION_STEPS);
// machine(percent) is the FPS a pretend computer reaches at that resolution.
const run = (auto, machine, seconds) => {
  let changes = 0;
  for (let i = 0; i < seconds; i++) if (auto.sample(machine(auto.percent))) changes++;
  return changes;
};
const pass = text => console.log('PASS', text);

let a = make();
assert.equal(run(a, () => 60, 600), 0);
assert.equal(a.percent, 100);
pass('60 FPS never changes the resolution');

a = make();
assert.equal(run(a, () => 50, 600), 0);
pass('a 50 Hz display is left alone');

a = make();
for (let i = 0; i < 50; i++) { a.sample(20); a.sample(25); a.sample(60); }
assert.equal(a.percent, 100);
pass('short hitches are ignored');

a = make();
run(a, p => p > 70 ? 40 : 53, 600);
assert.equal(a.percent, 70);
pass('a weak GPU steps down until it is smooth, then holds');

a = make();
run(a, () => 30, 600);
assert.equal(a.percent, 100);
assert.equal(a.stopped, true);
pass('a CPU limit or 30 FPS cap gets the sharp picture back');

a = make();
run(a, p => 24 * 100 / p, 600);
assert.equal(a.percent, 60);
assert.equal(a.stopped, false);
pass('the lowest step stays when it helps');

a = make();
run(a, () => 40, 3);
assert.equal(a.percent, 85);
run(a, () => 60, 14);
assert.equal(a.percent, 85);
run(a, () => 60, 1);
assert.equal(a.percent, 100);
pass('climbs back after 15 good seconds');

a = make();
const changes = run(a, p => p > 85 ? 40 : 60, 3600);
assert.equal(a.percent, 85);
assert.equal(changes, 3);
pass('a climb that failed is not repeated for an hour of driving');

a.reset();
assert.equal(a.percent, 100);
assert.equal(run(a, () => 60, 100), 0);
pass('reset measures again from full resolution');
