// KNOCKOUT rules: one car out per lap, last car left wins.
import { Race } from '../js/race.js';
let bad = 0;
const ok = (name, pass) => { console.log((pass ? 'PASS ' : 'FAIL ') + name); if (!pass) bad++; };
const J = JSON.stringify, N = 100;
const track = { waypoints: Array.from({ length: N }, (_, i) => ({ x: i, z: 0 })), progressIndex: (car) => Math.floor(car.wp) % N };
function run(speeds, opts, laps = 3) {
  const cars = speeds.map((v, i) => ({ isPlayer: i === 0, v, wp: 0, get position() { return { x: Math.floor(this.wp) % 100, z: 0 }; } }));
  const race = new Race(), out = [];
  race.onKnockout = (e, left) => out.push([cars.indexOf(e.car), left]);
  race.setup(track, laps, cars, opts);
  for (let i = 0; i < 40000 && race.phase !== 'finished'; i++) {
    if (race.phase === 'racing') for (const c of cars) c.wp += c.v;
    race.update(1 / 60);
  }
  return { race, cars, out: J(out) };
}
let r = run([1, .9, .8, .7], { knockout: true });
ok('one car out every lap', r.out === J([[3, 3], [2, 2], [1, 1]]));
ok('last car left wins', r.race.phase === 'finished' && r.race.winner?.car === r.cars[0] && r.race.positionOf(r.cars[0]) === 1);
ok('three laps for four cars', r.race.totalLaps === 3);
r = run([.7, .9, .8, 1], { knockout: true });
ok('slowest player is out on lap 1', r.out === J([[0, 3]]) && r.race.phase === 'finished' && r.race.positionOf(r.cars[0]) === 4);
r = run([.85, 1, .9, .7], { knockout: true });
ok('player out on lap 2 is 3rd', r.out === J([[3, 3], [0, 2]]) && r.race.positionOf(r.cars[0]) === 3);
r = run([1, .9, .8, .7], undefined, 2);
ok('normal race has no knockouts', r.out === '[]' && r.race.phase === 'finished' && r.race.entryOf(r.cars[0]).finishOrder === 1);
process.exit(bad ? 1 : 0);
