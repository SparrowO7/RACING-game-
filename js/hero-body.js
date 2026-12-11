// Ultra-only hero shell: a Blender-modelled body (assets/car_<id>.glb) replaces the
// procedural coachwork. Wheels, brakes, halos, shadow and headlight pool stay procedural,
// so physics, steering and wheel spin are untouched. Each GLB loads once and cars
// clone it; geometry and the non-paint materials are shared, so cars never dispose them.
import * as THREE from 'three';
import { placeLampLights } from './car-lights.js';

// The GLB shell replaces the modern body only; a classic-look car (Kestrel R) keeps its own shell.
const USE_HERO_BODY = true;

// Each modern car has its own Blender body (assets/car_<id>.glb, built by
// tools/blender/build_cars.py at that car's real size). Anything without one falls
// back to the shared body, scaled to fit.
const OWN_BODY = new Set(['vector', 'torrent', 'apex', 'drifter']);
const pending = {};
function loadUrl(url) {
  pending[url] ??= import('../vendor/addons/loaders/GLTFLoader.js')
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url))
    .then((gltf) => gltf.scene);
  return pending[url];
}
function loadBody(car, lod) {
  const shared = () => loadUrl(lod ? 'assets/car_body_lod.glb' : 'assets/car_body.glb')
    .then((scene) => ({ scene, own: false }));
  if (!OWN_BODY.has(car.spec.id)) return shared();
  return loadUrl(`assets/car_${car.spec.id}.glb`)
    .then((scene) => ({ scene, own: true }), shared);
}

const GLB_LENGTH = 4.5, GLB_WIDTH = 1.94, GLB_TRACK = 1.02, GLB_WHEEL_R = 0.46;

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
  return hero;
}

// Show the hero shell (on = true) or the procedural one. Safe to call repeatedly.
// lod = true picks the light body; a car keeps whichever variant it built first.
export function setHeroBody(car, on, lod = false) {
  on = USE_HERO_BODY && !!on && car.isPlayer && car.spec.look !== 'classic';
  car._heroWanted = on;
  const apply = () => {
    const hero = car._heroWanted && car._hero;
    // Direct mesh children of the body are the batched procedural shell; groups
    // (wheel pivots) and sprites (lamp halos) are kept either way.
    for (const c of car.body.children) if (c.isMesh) c.visible = !hero;
    if (car._hero) car._hero.visible = !!hero;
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
