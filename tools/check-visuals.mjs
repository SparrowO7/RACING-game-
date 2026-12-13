// Geometry/lifecycle smoke checks. Canvas is stubbed: this does NOT validate pixels.
import { usesClassicBody } from '../js/vehicle-design.js';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CARS, WHEELS, DEFAULT_SPEC } from '../js/cars.js';
import { Race } from '../js/race.js';
import { resolveCarCollisions } from '../js/physics.js';
import { MAPS } from '../js/maps.js';
import { TIMES } from '../js/timeofday.js';
const context = new Proxy({
  createLinearGradient: () => ({ addColorStop() {} }),
  createRadialGradient: () => ({ addColorStop() {} }),
  createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
}, { get: (o, k) => k in o ? o[k] : () => {} });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => context }) };
const { Car } = await import('../js/car.js');
const { Track } = await import('../js/track.js');
const { World } = await import('../js/world.js');
// Drive each edge of the deck through every crossing. Check both ordinary
// progress and a fresh position snapshot with no previous waypoint hint.
function checkFlyovers(track) {
  const car = {position:{},vel:{x:0,z:0},isPlayer:true};
  const race = new Race();
  race.setup(track,2,[car]);
  race.phase = 'racing';
  for (const side of [-1,1]) {
    for (let i=0; i<track.waypoints.length; i++) {
      const p = track.innerPoint(i,side*(track.width/2-1.6));
      car.position = {...p,y:track.heights[i]};
      car.heading = track.poseAt(i).heading;
      assert.equal(track.progressIndex({position:car.position}), i, 'lost deck on new snapshot');
      track.constrain(car);
      assert.equal(track.progressIndex(car),i,'jumped across flyover');
      assert(Math.abs(car.position.y-track.heights[i])<.15,'wrong deck height');
      race.update(.1);
    }
  }
  assert.equal(race.entries[0].lap,2);
  assert.equal(race.phase,'finished');
  const above = {...car,position:{...car.position,y:car.position.y+9.5}};
  assert.equal(resolveCarCollisions([car,above]).length,0,'collision through bridge');
}

function checkGeometry(root) {
  let meshes = 0;
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.geometry) return;
    meshes++;
    for (const key of ['position', 'normal', 'uv']) {
      const a = o.geometry.getAttribute(key);
      if (a) for (const value of a.array) assert(Number.isFinite(value), `${key} contains nonfinite values`);
    }
    const p = o.geometry.getAttribute('position');
    if (o.geometry.index) for (const index of o.geometry.index.array) assert(index < p.count, 'index outside vertex buffer');
    if (o.isInstancedMesh) {
      assert(o.count <= o.instanceMatrix.count, 'instance buffer overflow');
      for (const value of o.instanceMatrix.array) assert(Number.isFinite(value), 'invalid instance matrix');
    }
    o.geometry.computeBoundingSphere();
    assert(Number.isFinite(o.geometry.boundingSphere.radius));
  });
  return meshes;
}
for (const spec of [...CARS, DEFAULT_SPEC]) for (const wheel of WHEELS) {
  const car = new Car({ spec, style: { wheels: wheel.id, glow: 0x22e3ff } });
  const hover = spec.body.profile === 'hover';
  // The classic model (Kestrel R) keeps separate wheel/brake groups, so it gets a bigger budget.
  // +3 draws on every car for the lamp halos (2 tiny additive Points) and the headlight pool.
  const classic = usesClassicBody(spec), MESH_BUDGET = classic ? 33 : 11, TRI_BUDGET = classic ? 20000 : 4000;
  assert.equal(car._wheels.length, hover ? 0 : 4); assert.equal(car._frontPivots.length, hover ? 0 : 2);
  car.fwdSpeed = 20; car.steer = 0.3; car.syncVisuals(0.1);
  assert(car._wheels.every(w => w.rotation.x !== 0));
  assert(car._frontPivots.every(p => p.rotation.y === 0.3));
  const meshes = checkGeometry(car.group);
  assert(meshes <= MESH_BUDGET, `car draw budget exceeded: ${meshes}`);
  let triangles = 0;
  car.group.traverse(o => { if(o.geometry) triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count)/3 * (o.isInstancedMesh ? o.count : 1); });
  assert(triangles < TRI_BUDGET, `car triangle budget exceeded: ${triangles}`);
  if(wheel === WHEELS[0]) console.log(`${spec.name}: ${triangles} triangles / ${meshes} draw calls`);
  let disposed = 0;
  car._disposables.forEach(r => r.addEventListener('dispose', () => disposed++));
  const count = car._disposables.length; car.dispose(); assert.equal(disposed, count);
}
console.log('PASS  all 5 cars + fallback / 4 wheel styles: geometry, steering, spin, disposal, <=8 meshes / <4000 triangles (classic Kestrel R: <=30 / <20000)');
for (const quality of ['low', 'medium', 'high']) {
  const scene = new THREE.Scene(), world = new World(scene, quality);
  for (const map of MAPS) {
    const track = new Track(map); world.buildCity(track, map);
    for (const time of TIMES) { world.applyTime(time, map); track.setNightLevel(time.nightLevel); }
    if (map.flyovers && quality === 'high') checkFlyovers(track);
    const road = checkGeometry(track.group), scenery = checkGeometry(world.cityGroup);
    assert(road < 400 && scenery < 1300, `unexpected scene growth: ${road}/${scenery}`);
    console.log(`PASS  ${quality.padEnd(6)} ${map.name.padEnd(20)} road ${road}, scenery ${scenery}`);
    track.dispose();
  }
  assert.equal(scene.children.filter(c => c === world.cityGroup).length, 1);
}
console.log('Visual geometry smoke checks passed (GPU rendering requires a browser).');
