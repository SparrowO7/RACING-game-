// Run with node tools/check-lod.mjs. Load real GLBs without a browser or server.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { CARS } from '../js/cars.js';
import { QUALITY } from '../js/quality.js';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
const ctx=new Proxy({createLinearGradient:()=>({addColorStop(){}}),createRadialGradient:()=>({addColorStop(){}})}, {get:(o,k)=>o[k]||(()=>{})});
globalThis.document={createElement:()=>({getContext:()=>ctx})};
const {Car}=await import('../js/car.js');
const {prepareRival,updateRival}=await import('../js/car-lod.js');
const {setHeroBody}=await import('../js/hero-body.js');
GLTFLoader.prototype.loadAsync=async function(url) {
  const b=await readFile(new URL('../'+url,import.meta.url));
  return this.parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
};
async function loaded(car) {
  while(car._heroLoading) await new Promise(r=>setTimeout(r,5));
  assert.ok(car._hero?.visible);
}
const eye=new THREE.Vector3();
function measure(car) {
  let draws=0,triangles=0;
  car.group.traverseVisible(o=>{
    if(!o.isMesh && !o.isPoints) return;
    draws++;
    if(o.isMesh) triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3*(o.isInstancedMesh?o.count:1);
  });
  return {draws,triangles};
}
for(const spec of CARS) {
  const car=new Car({spec});
  prepareRival(car,QUALITY.ultra);
  const at=(z,level)=>{
    eye.z=z;
    updateRival(car,eye);
    const {mid,far}=car._lod;
    assert.equal(car._lod.level,level);
    assert.deepEqual([car.body.visible,mid.visible,far.visible],[level===0,level===1,level===2]);
    if(level) {
      const proxy=level===1?mid:far;
      assert.equal(proxy.children[1].material,car.tailMat);
      assert.equal(proxy.children[2].material,car.headMat);
      assert.equal(measure(car).draws,3);
    }
  };
  at(10,0); at(100,2); await loaded(car); at(105,2);
  const far=measure(car);
  at(75,2); at(70,1); at(80,1); at(21,1);
  const mid=measure(car);
  at(18,0); at(23,0);
  const near=measure(car);
  assert.ok(far.triangles<mid.triangles && mid.triangles<near.triangles);
  assert.ok(far.triangles<250 && mid.triangles<650);
  const count=car._disposables.length;
  for(let i=0;i<50;i++){at(25,1);at(87,2);at(1,0)}
  assert.equal(car._disposables.length,count);
  console.log(spec.name,near,mid,far);
  assert.ok(!car.group.getObjectByName('Player brake calipers'));
  car.dispose();
  const local=new Car({spec}); local.isPlayer=true;
  prepareRival(local,QUALITY.low); setHeroBody(local,true);
  await loaded(local);
  eye.z=400; updateRival(local,eye);
  assert.ok(!local._lod && local.body.visible && local._hero.visible);
  const brakes=local.group.getObjectByName('Player brake calipers');
  if(spec.id==='kestrel'){
    assert.ok(local.classicGear.rubber.map);
    assert.equal(local.classicGear.trim.map,local.classicGear.rubber.map);
    for(const spin of local._wheels){
      assert.ok(spin.children.some(m=>m.material===local.classicGear.trim));
      assert.ok(spin.parent.children.some(m=>m.material===local.classicGear.brake));
    }
  } else {
    assert.equal(brakes.count,4);
    const matrices=()=>Array.from(brakes.instanceMatrix.array);
    local.syncVisuals(0);
    const initial=matrices();
    local.fwdSpeed=10;
    local.syncVisuals(.1);
    assert.deepEqual(matrices(),initial,'Calipers must not spin with the tyres');
    local.steer=.35;
    local.syncVisuals(.1);
    assert.notDeepEqual(matrices(),initial,'Front calipers should follow steering');
    setHeroBody(local,false);
    assert.ok(!brakes.visible);
    setHeroBody(local,true);
    assert.ok(brakes.visible);
  }
  local.dispose();
  const low=new Car({spec});
  prepareRival(low,QUALITY.low);
  eye.z=4; updateRival(low,eye); assert.ok(!low._heroLoading && !low._hero);
  eye.z=65; updateRival(low,eye); assert.equal(low._lod.level,2);
  low.dispose();
}

// Exercise the real spawn and render hooks without a GPU or network connection.
const {Game}=await import('../js/game.js');
const game=Object.assign(Object.create(Game.prototype),{
  qualityId:'ultra',scene:new THREE.Scene(),_viewWidth:1600,_viewHeight:900,
  track:{poseAt:(x,z)=>({x,z,heading:0})}, renderMode:'fast',
  renderer:{render(){},setScissorTest(){},setViewport(){},setScissor(){}},
  players:[],ais:[],remotes:[],
});
const driver=()=>({car:game._mk('drifter',{},0,0,true),camera:{cam:new THREE.PerspectiveCamera()}});
game.players=[driver()];
for(const mode of ['single','online']){
  game.mode=mode;
  const slots=mode==='single'?game.ais:game.remotes;
  for(const [i,z] of [8,44,130].entries()) slots.push({car:game._mk(CARS[i].id,{},0,z,false)});
  game._render();
  assert.deepEqual(slots.map(r=>r.car._lod.level),[0,1,2]);
  await loaded(slots[0].car);
  game.players[0].camera.cam.position.z=130;
  game._render();
  assert.deepEqual(slots.map(r=>r.car._lod.level),[2,2,0]);
  for(const r of slots) { game.scene.remove(r.car.group); r.car.dispose(); }
  slots.length=0;
  game.players[0].camera.cam.position.z=0;
}
game.players.push(driver());game.mode='coop';
await Promise.all(game.players.map(p=>loaded(p.car)));
game.players[1].car.position.z=500;
game._render();
for(const p of game.players){
  assert.ok(!p.car._lod && p.car._hero.visible && p.car.body.visible);
  p.car.dispose();
}
console.log('PASS AI, remote slots, split-screen and player model retention');
