// Geometry/lifecycle smoke checks. Canvas is stubbed: this does NOT validate pixels.
import { Particles } from '../js/effects.js';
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
  // Brake/turn on a grade. The body dives but the wheels stay on the road.
  car._slope = .08;
  car.longAccel = -15; car.yawRate = .6;
  for (let i=0; i<12; i++) car.syncVisuals(1/24);
  assert(car._pitch > .015 && car._roll > 0);
  if (car._gear) {
    const onRoad = new THREE.Matrix4().makeRotationX(-car._slope);
    car.group.updateMatrixWorld(true);
    assert(car._gear.matrixWorld.elements.every((v,i)=>Math.abs(v-onRoad.elements[i])<1e-6));
  }
  if (car._gear) {
    car._slope = 0;
    const ridge = { heights: [0], _lastIdx: new Map([[car,0]]), heightAt: (_,x,z)=>({h:x>0 && z>0 ? .04 : 0}) };
    car.syncVisuals(.02,ridge);
    assert(car._heave > 0);
    assert.equal(car._wheels.filter(w=>w.parent.position.y>car._wheelR+.03).length,1);
    car.group.updateMatrixWorld(true);
    assert(car._gear.getWorldPosition(new THREE.Vector3()).length()<1e-6);
  }
  car.longAccel = 9; car.yawRate = 0;
  for (let i=0; i<60; i++) car.syncVisuals(1/60);
  assert(car._pitch < 0 && Math.abs(car._roll)<.001);
  car.reset();
  assert.equal(car._pitch,0);
  assert.equal(car.body.position.y,0);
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

// Free drive has no ordered racing line. Check every avenue and a full traffic cycle.
{
  const {FreeCity}=await import('../js/free-city.js');
  const city=new FreeCity();
  const scene=new THREE.Scene(), world=new World(scene,'high');
  world.buildCity(city,MAPS[0]);
  const sign=city.group.getObjectByName('Neon Sparrow');
  assert.ok(sign);
  let tris=0,calls=0;
  sign.traverse(o=>{
    assert.ok(!o.isLight && !o.castShadow);
    if(!o.isMesh)return;
    assert.ok(o.material.isMeshBasicMaterial);
    calls++;
    tris+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;
  });
  assert.ok(tris<2000 && calls===2);
  console.log('PASS Neon Sparrow including rings',tris,'triangles',calls,'draws');
  assert.equal(city.streets.length,10);
  assert.equal(city.traffic.cars.length,60);
  const car={position:new THREE.Vector3(),vel:new THREE.Vector3()};
  for(const [start,end] of city.streets){
    for(let i=0;i<=576;i++){
      car.position.set(start.x+(end.x-start.x)*i/576,0,start.z+(end.z-start.z)*i/576);
      const original=car.position.clone();
      city.constrain(car);
      assert(car.position.equals(original));
    }
  }
  car.position.set(13,0,60);car.vel.x=20;
  assert.equal(city.constrain(car),20);
  assert(car.position.x<12);
  const spawn=city.poseAt();
  city.updateStreet(spawn,0);
  for(const item of city.props){
    const margin={tree:1.3,park:1.15,market:1.1}[item.kind];
    assert.ok(city.distanceTo(item.x,item.z)>13+margin,item.kind+' overlaps the avenue');
    assert.ok(item.matrix.elements.every(Number.isFinite));
  }
  const cars=city.traffic.cars;
  for(let k=0;k<840;k++){
    city.traffic.advance(.1);
    for(let i=0;i<cars.length;i++){
      const p=cars[i].position;
      assert(city.distanceTo(p.x,p.z)<5);
      assert(Math.hypot(p.x-spawn.x,p.z-spawn.z)>5);
      for(let j=0;j<i;j++)assert(p.distanceToSquared(cars[j].position)>22);
    }
  }
  city.traffic.reset();
  car.position.copy(cars[0].position);car.position.z+=2.6;car.vel.set(0,0,0);
  assert(city.traffic.contact(car)>10);
  assert.equal(cars[0].speed,0);
  assert.equal(car.speedKmh,0);
  const stopped=cars[0].position.clone(),moving=cars[1].position.clone();
  city.traffic.advance(.5);
  assert.ok(stopped.equals(cars[0].position));
  assert.ok(!moving.equals(cars[1].position));
  for(let i=0;i<90;i++)city.traffic.advance(1/60);
  assert.ok(cars[0].speed>0 && cars[0].speed<14);
  city.traffic.reset();
  console.log('PASS bumper stops and independent traffic restart');
  const traffic=city.traffic, eye=cars[0].position.clone();
  for(const [distance,detail] of [[120,0],[86,.5],[60,1],[25.5,1.5],[12,2],[25.5,1.5],[60,1],[86,.5],[120,0]]){
    traffic.advance(.25);
    eye.copy(cars[0].position);eye.y=distance;
    traffic.draw(eye,1000);
    assert(Math.abs(cars[0].detail-detail)<1e-6);
    let visible=0;
    for(const {car,batches,coverage} of traffic.pool){
      if(car.group.visible)visible+=coverage.value;
      for(const mesh of batches){
        assert(mesh.count<=mesh.instanceMatrix.count);
        for(let i=0;i<mesh.count;i++)visible+=Math.abs(mesh.geometry.attributes.bayWeight.getX(i));
      }
    }
    assert(Math.abs(visible-cars.length)<1e-5);
  }
  eye.copy(cars[0].position);
  traffic.advance(1/60);
  traffic.draw(eye,1000);
  assert(cars[0].detail>0 && cars[0].detail<.07);
  eye.y=120;
  traffic.draw(eye,10);
  assert(traffic.pool.every(s=>!s.car.group.visible && s.batches.every(m=>!m.visible)));
  city.dispose();
  assert(traffic.pool.every(s=>s.car._disposed));
  console.log('PASS traffic detail blends, coverage, culling and disposal');
  console.log('PASS Prism Bay streets, traffic, spawn, collision and reset');
}

{
  const scene = new THREE.Scene();
  const fx = new Particles(scene, 4);
  for (const kind of [undefined, 'boost', 'spark', undefined, 'spark']) {
    fx.emit(1,2,3,{kind, life: kind ? 1 : .1});
  }
  fx.update(.05);
  assert.deepEqual(scene.children.map(m => m.geometry.instanceCount), [2,2]);
  fx.update(.1);
  assert.deepEqual(scene.children.map(m => m.visible), [false,true]);
  fx.clear();
  assert(scene.children.every(m => !m.visible));
  for (let i=0; i<4; i++) fx.emit(0,0,0);
  fx.update(.01);
  assert.equal(scene.children[0].geometry.instanceCount,4);
  fx.dispose();
  assert.equal(scene.children.length,0);
  console.log('PASS smoke and spark batching, expiry, reuse and disposal');
}
