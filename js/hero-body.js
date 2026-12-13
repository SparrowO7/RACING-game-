// Full-detail hero shell: a Blender-modelled body (assets/car_<id>.glb) replaces the
// procedural coachwork. Wheels, brakes, halos, shadow and headlight pool stay procedural,
// so physics, steering and wheel spin are untouched. Each GLB loads once and cars
// clone it; geometry and the non-paint materials are shared, so cars never dispose them.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/addons/utils/BufferGeometryUtils.js';
import { WHEELS } from './cars.js';
import { placeLampLights } from './car-lights.js';

// Kestrel uses its own lightweight shell with the classic wheels as its running gear.
const USE_HERO_BODY = true;

// Each modern car has its own Blender body (assets/car_<id>.glb, built by
// tools/blender/build_cars.py at that car's real size). Anything without one falls
// back to the shared body, scaled to fit.
const OWN_BODY = new Set(['kestrel', 'vector', 'torrent', 'apex', 'drifter']);
const pending = {};

// One vertex-coloured mesh for the diffuser, fins and rolled exhaust lips.
// Mounts measured in metres from each GLB's rear bumper.
function rearKit(car, hero) {
  const [back, base] = { vector:[2.37,.21], apex:[2.42,.21],
    torrent:[2.55,.29], drifter:[2.37,.24] }[car.spec.id];
  const own = obj => { car._disposables.push(obj); return obj; };
  // Legacy shells need a separate exhaust and diffuser.
  if (!car._heroGear) {
    const pos=[], normals=[], colors=[];
    function part(geo,x,y,z,color) {
      geo.translate(x,y,z);
      const col=new THREE.Color(color);
      const {position:p,normal:n}=geo.attributes;
      for(let i=0;i<(geo.index?.count ?? p.count);i++) {
        const k=geo.index ? geo.index.getX(i) : i;
        pos.push(p.getX(k),p.getY(k),p.getZ(k));
        normals.push(n.getX(k),n.getY(k),n.getZ(k));
        colors.push(col.r,col.g,col.b);
      }
      geo.dispose();
    }
    part(new THREE.BoxGeometry(1.73,.085,.26),0,base,-back+.08,0x151925);
    for(const k of [-2,-1,0,1,2])
      part(new THREE.BoxGeometry(.027,.125,.32),k*.19,base-.025,-back+.075,0x394052);
    for(const side of [-1,1]) for(const offset of [-.086,.086]) {
      const x=side*.655+offset, y=base+.121;
      part(new THREE.TorusGeometry(.072,.012,5,14),x,y,-back-.066,0xc5d4e5);
      part(new THREE.CircleGeometry(.069,14).rotateY(Math.PI),x,y,-back-.058,0x030408);
      part(new THREE.CylinderGeometry(.08,.08,.15,14,1,true).rotateX(Math.PI/2),x,y,-back+.01,0x687385);
    }
    const geo=own(new THREE.BufferGeometry());
    for(const [key,data] of Object.entries({position:pos,normal:normals,color:colors}))
      geo.setAttribute(key,new THREE.Float32BufferAttribute(data,3));
    hero.add(new THREE.Mesh(geo,own(new THREE.MeshStandardMaterial({
      vertexColors:true,metalness:.69,roughness:.32
    }))));
  }

  // A single road decal instead of two shadow-casting lights.
  const c=document.createElement('canvas'); c.width=128; c.height=128;
  const g=c.getContext('2d');
  for(const x of [39,89]) {
    g.save(); g.translate(x,48); g.scale(.48,1);
    const glow=g.createRadialGradient(0,0,0,0,0,48);
    glow.addColorStop(0,'#ffffff'); glow.addColorStop(.35,'#ffffff77');
    glow.addColorStop(1,'#ffffff00'); g.fillStyle=glow; g.fillRect(-48,-48,96,96); g.restore();
  }
  const mat=own(new THREE.MeshBasicMaterial({map:own(new THREE.CanvasTexture(c)),
    color:0xff1029,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
  const spill=car.rearSpill=new THREE.Mesh(own(new THREE.PlaneGeometry(3.1,3.8)),mat);
  spill.rotation.x=-Math.PI/2; spill.position.set(0,.062,-back-.42);
  car.group.add(spill);
}
function loadUrl(url) {
  pending[url] ??= import('../vendor/addons/loaders/GLTFLoader.js')
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url))
    .then((gltf) => gltf.scene);
  return pending[url];
}
function loadBody(car, lod) {
  const shared = () => loadUrl(lod ? 'assets/car_body_lod.glb' : 'assets/car_body.glb')
    .then((scene) => ({ scene, own: false }));
  if (car.spec.id === 'kestrel') {
    return loadUrl('assets/car_kestrel.glb').then(scene => ({scene, own:true}));
  }
  if (!OWN_BODY.has(car.spec.id)) return shared();
  return loadUrl(`assets/car_${car.spec.id}.glb`)
    .then((scene) => ({ scene, own: true }), shared);
}

const GLB_LENGTH = 4.5, GLB_WIDTH = 1.94, GLB_TRACK = 1.02, GLB_WHEEL_R = 0.46;

// Wheel hardpoints and tyre widths from the corresponding Blender sources.
const runningGear = {
  drifter: {radius:.36, axle:1.35, rearTrack:.949, frontTrack:.938, rearScale:1.09},
  vector:  {radius:.386, axle:1.37, rearTrack:.976, frontTrack:.949, rearScale:1.12},
  torrent: {radius:.41,  axle:1.47, rearTrack:.978, frontTrack:.939, rearScale:1.10},
  apex:    {radius:.38,  axle:1.41, rearTrack:.964, frontTrack:.938, rearScale:1.12},
};

// Reuse the four existing steering and spin matrices. Only two draws for
// all four tyres and alloys, with one merged vane layout per car.
function fitRunningGear(car, hero) {
  const {radius, axle, rearTrack, frontTrack, rearScale} = runningGear[car.spec.id];
  const masters = ['Tyre','Alloy','Vane'].map(name => hero.getObjectByName(name));
  if (!masters.every(o=>o?.isMesh)) return;
  const [tyre,barrel,vane] = masters.map(o=>o.geometry);
  masters.forEach(o=>o.removeFromParent());
  const rig=car.body.getObjectByName('running gear');
  const tyres=rig.getObjectByName('four instanced tyres');
  const rims=rig.getObjectByName('four instanced alloys');
  const wheel=WHEELS.find(w=>w.id===car.style.wheels) || WHEELS[0];
  const parts=[barrel];
  for(let i=0;i<wheel.spokes;i++){
    const angle=i*2*Math.PI/wheel.spokes;
    parts.push(vane.clone().rotateX(angle));
    if(wheel.id==='split5') parts.push(vane.clone().scale(1,1,-1).rotateX(angle+.04));
  }
  const rim=mergeGeometries(parts);
  parts.slice(1).forEach(g=>g.dispose());
  car._disposables.push(rim);
  const old=[tyres.geometry,rims.geometry];
  const positions=car._wheels.map(w=>w.parent.position.clone());
  const oldRadius=car._wheelR;
  let active=false;
  car._heroGear = enabled => {
    if(enabled===active) return;
    active=enabled;
    tyres.geometry=enabled ? tyre : old[0];
    rims.geometry=enabled ? rim : old[1];
    for(const m of [tyres.material,rims.material,car.paintMat,car.accentMat,car.headMat,car.tailMat]) {
      m.side=enabled ? THREE.DoubleSide : THREE.FrontSide;
      m.needsUpdate=true;
    }
    car._wheelR=enabled ? radius : oldRadius;
    car._wheels.forEach((w,i)=>{
      const p=w.parent, pos=positions[i], rear=pos.z<0;
      p.position.copy(pos); p.scale.setScalar(1);
      if(enabled) {
        p.position.set(Math.sign(pos.x)*(rear ? rearTrack : frontTrack),radius,rear ? -axle : axle);
        p.scale.x=rear ? rearScale : 1;
      }
    });
    car._updateWheelInstances();
  };
}

function makeHero(car, src, own) {
  const hero = src.clone(true);
  const b = car.spec.body || {};
  // A car's own body is modelled at its real size. The shared body is stretched instead:
  // length follows the wheelbase (procedural axles scale with trackWidth) so the arches
  // stay over the wheels; height follows wheel size.
  if (!own) {
    const zs = b.trackWidth ? b.trackWidth / GLB_TRACK : (b.length ?? GLB_LENGTH) / GLB_LENGTH;
    hero.scale.set((b.width ?? GLB_WIDTH) / GLB_WIDTH, (b.wheelR ?? GLB_WHEEL_R) / GLB_WHEEL_R, zs);
  }
  if (own && runningGear[car.spec.id]) fitRunningGear(car, hero);
  hero.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const swap = (m) => {
      // Paint follows the player's colour; lamps share the car's lit materials so
      // brake lights and night levels keep working.
      // Per-car GLB materials are named like "Paint.apex".
      const n = (m.name || '').split('.')[0];
      if (n === 'Paint' && car.paintMat) return car.paintMat;
      if (n === 'Accent' && car.accentMat) return car.accentMat;
      if (n === 'HeadLamp' && car.headMat) return car.headMat;
      if (n === 'TailLamp' && car.tailMat) return car.tailMat;
      return m;
    };
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
  if (own && car.spec.id !== 'kestrel') rearKit(car, hero);
  return hero;
}

// Show the hero shell (on = true) or the procedural one. Safe to call repeatedly.
// lod = true picks the light body; a car keeps whichever variant it built first.
export function setHeroBody(car, on, lod = false) {
  const gt = car.spec.id === 'kestrel';
  on = USE_HERO_BODY && (gt || (!!on && (car.isPlayer || car._lod?.detailed) && car.spec.look !== 'classic'));
  car._heroWanted = on;
  const apply = () => {
    const hero = car._heroWanted && car._hero;
    // Direct mesh children of the body are the batched procedural shell; groups
    // (wheel pivots) and sprites (lamp halos) are kept either way.
    for (const c of car.body.children) if (c.isMesh) c.visible = !hero;
    car._heroGear?.(!!hero);
    if (gt && hero && !car._gtFitted) {
      car._gtFitted = true;
      car._wheelR = .382;
      for (const wheel of car._wheels) {
        const pivot = wheel.parent;
        const rear = pivot.position.z < 0;
        pivot.position.set(Math.sign(pivot.position.x)*(rear ? .93 : .904),.382,rear ? -1.38 : 1.38);
        pivot.scale.set(rear ? .99 : .95,.382/.42,.382/.42);
      }
      for (const m of car.group.children) {
        if (m.isMesh && !m.userData.lampHalo && m.geometry.type === 'PlaneGeometry') {
          m.scale.set(1.16,1.31,1);
        }
      }
    }
    if (car._hero) car._hero.visible = !!hero;
    if (car.rearSpill) car.rearSpill.visible = !!hero && car.body.visible;
    placeLampLights(car, hero ? car._hero : car.body);
  };
  if (!on || car._hero) { apply(); return; }
  if (car._heroLoading) return;
  car._heroLoading = true;
  loadBody(car, lod).then(({ scene, own }) => {
    if (car._disposed) return;
    car._hero = makeHero(car, scene, own);
    car.body.add(car._hero);
    apply();
  }).catch((e) => console.warn('hero body unavailable', e))
    .finally(() => { car._heroLoading = false; });
}
