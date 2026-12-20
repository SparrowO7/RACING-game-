// Third-person chase camera: smooth position + look-at follow with slight lag,
// speed-based FOV, turn look-ahead, a hood cam, a cockpit cam, and a slow orbit
// around the car once the race is over. Deliberately not rigidly parented to the
// car (except the seat/hood views) so it lags and leans a touch, which reads as "speed".

import * as THREE from 'three';
import { damp, clamp } from './utils.js';

export const CAMERA_MODES = [
  { id: 'far', name: 'FAR CHASE', back: 9, height: 3.79, ahead: 8, lookHeight: 1.61 },
  { id: 'close', name: 'CLOSE CHASE', back: 5.82, height: 2.32, ahead: 9, lookHeight: 1.58 },
  { id: 'hood', name: 'HOOD', back: 6.3, height: 2.7, ahead: 8, lookHeight: 1.15 },
  { id: 'cockpit', name: 'COCKPIT / DRIVER', back: 6.3, height: 2.7, ahead: 8, lookHeight: 1.15 },
];

export class ChaseCamera {
  constructor(aspect, mode = 'far') {
    this.baseFov = 59;
    this.maxFov = 80;
    this.cam = new THREE.PerspectiveCamera(this.baseFov, aspect, 0.1, 3000);
    this._pos = new THREE.Vector3(0, 5, -12);
    this._look = new THREE.Vector3();
    this.shake = 0;
    this.shakePhase = 0;
    this.mode = CAMERA_MODES.some(m => m.id === mode) ? mode : 'far';
    const preset = CAMERA_MODES.find(m => m.id === this.mode);
    this._back = preset.back; this._height = preset.height;
    this._ahead = preset.ahead; this._lookHeight = preset.lookHeight;
    this._driverBlend = this.mode === 'cockpit' ? 1 : 0; // seat view
    this._hoodBlend = this.mode === 'hood' ? 1 : 0;      // bonnet view
    this._initialized = false;
    this._eye = new THREE.Vector3(); this._target = new THREE.Vector3();
    this._hoodEye = new THREE.Vector3();
    // turn look-ahead: smoothed yaw rate (rad/s) of the followed car
    this._lastHeading = null; this._yawRate = 0; this._turnLook = 0;
    // finish orbit
    this._orbit = 0; this._orbitAngle = 0;
    this._resources = [];
    this._buildInterior();
  }

  setMode(id) {
    if (!CAMERA_MODES.some(m => m.id === id)) return false;
    this.mode = id; return true;
  }

  // Next camera mode id (used by the C key).
  static nextMode(id) {
    const i = CAMERA_MODES.findIndex(m => m.id === id);
    return CAMERA_MODES[(i + 1) % CAMERA_MODES.length].id;
  }

  get hideCarBody() { return this._driverBlend > 0.70 && this._orbit < 0.3; }

  _buildInterior() {
    // Camera-local approximation: external coachwork is unchanged. Negative Z is
    // forward in camera space, so the dashboard remains below the road sightline.
    const group = new THREE.Group(); this.cam.add(group); this.interior = group;
    const material = new THREE.MeshStandardMaterial({ color: 0x101921, roughness: 0.8 });
    const trim = new THREE.MeshBasicMaterial({ color: 0x22e3ff });
    this._resources.push(material, trim);
    const add = (geo, mat, x, y, z) => {
      this._resources.push(geo); const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); group.add(m); return m;
    };
    add(new THREE.BoxGeometry(1.5, 0.17, 0.38), material, 0, -0.43, -0.73);
    add(new THREE.BoxGeometry(0.65, 0.008, 0.014), trim, -0.14, -0.33, -0.53);
    this.driverWheel = add(new THREE.TorusGeometry(0.16, 0.016, 6, 24), material, -0.16, -0.32, -0.48);
    const hub = add(new THREE.BoxGeometry(0.22, 0.035, 0.025), material, -0.16, -0.32, -0.48);
    this.driverWheel.add(hub); group.remove(hub); hub.position.set(0, 0, 0);
    for (const side of [-1, 1]) {
      const pillar = add(new THREE.BoxGeometry(0.025, 0.55, 0.04), material, side * 0.68, -0.06, -0.77);
      pillar.rotation.z = side * -0.22;
    }
    group.visible = false;
  }

  resize(aspect) { this.cam.aspect = aspect; this.cam.updateProjectionMatrix(); }

  // amount ~ 0..1 collision intensity
  addShake(amount) { this.shake = Math.min(this.shake + amount, 1.4); }

  // finished: true once this player's race is over -> slow cinematic orbit
  update(car, dt, nos = false, finished = false) {
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const sx = Math.cos(car.heading), sz = -Math.sin(car.heading);
    const cy = car.position.y || 0;
    const preset = CAMERA_MODES.find(m => m.id === this.mode);
    for (const [field, target] of [['_back', preset.back], ['_height', preset.height], ['_ahead', preset.ahead], ['_lookHeight', preset.lookHeight]]) {
      this[field] = damp(this[field], target, 6, dt);
    }
    const snap = v => (v > 0.999 ? 1 : v < 0.001 ? 0 : v);
    this._driverBlend = snap(damp(this._driverBlend, this.mode === 'cockpit' ? 1 : 0, 6, dt));
    this._hoodBlend = snap(damp(this._hoodBlend, this.mode === 'hood' ? 1 : 0, 6, dt));
    this._orbit = snap(damp(this._orbit, finished ? 1 : 0, 1.2, dt));
    // At rest the spring has no follow lag. Keep the bumper and the first
    // metre of reflected light in frame, fading back to close chase by 45 km/h.
    const clearance = this.mode==='close' ? 1.65 * (1-THREE.MathUtils.smoothstep(Math.abs(car.speed),0,12.5)) : 0;
    // Follow the sprung shell gently without changing the parked framing.
    const dive = clamp((car._pitch || 0) * 30, -1, 1) * (1 - this._orbit);
    const back = this._back + clearance - .17 * dive, height = this._height - .045 * dive + (car._heave || 0) * .6, ahead = this._ahead;

    // yaw rate -> look into the corner (and swing the chase cam slightly outside).
    // A positive heading change turns the nose toward +side (sx, sz).
    if (this._lastHeading === null) this._lastHeading = car.heading;
    let dh = car.heading - this._lastHeading;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    this._lastHeading = car.heading;
    if (dt > 1e-4) this._yawRate = damp(this._yawRate, clamp(dh / dt, -3, 3), 5, dt);
    const speedNorm = clamp(car.speed / ((car.spec?.topSpeedKmh || 250) / 3.6), 0, 1);
    this._turnLook = damp(this._turnLook, clamp(this._yawRate * (0.4 + speedNorm), -1.6, 1.6), 3, dt);
    const turn = this._turnLook;

    // desired position: behind + above the car, pushed slightly to the outside of a
    // slide / corner so a drift reads from the camera as well as the car
    const slide = clamp((car.latSpeed || 0) / 12, -1, 1);
    const side = slide * 2.2 + turn * 0.9;
    const dx = car.position.x - fx * back - sx * side;
    const dz = car.position.z - fz * back - sz * side;
    const follow = 6; // responsiveness (lower = more lag)
    if (!this._initialized) {
      this._pos.set(dx, height + cy, dz);
      this._look.set(car.position.x + fx * ahead, this._lookHeight + cy, car.position.z + fz * ahead);
      this._initialized = true;
    }
    this._pos.x = damp(this._pos.x, dx, follow, dt);
    this._pos.y = damp(this._pos.y, height + cy, follow, dt);
    this._pos.z = damp(this._pos.z, dz, follow, dt);
    if (this._pos.y < cy + 1.3) this._pos.y = cy + 1.3; // never clip through ground

    // collision shake
    let shx = 0, shy = 0;
    if (this.shake > 0.001) {
      this.shakePhase += dt * 48;
      const t = this.shakePhase, kick = Math.min(.5, this.shake * this.shake);
      shx = (.56*Math.sin(t) + .22*Math.sin(1.48*t)) * kick;
      shy = (.44*Math.cos(.83*t) + .17*Math.sin(1.31*t)) * kick;
      this.shake = damp(this.shake, 0, 4, dt);
    }
    // Rigid views: seat (cockpit) and bonnet (hood) are locked to the car body.
    const body = car.spec?.body || {};
    const ride = body.rideHeight ?? 0.52;
    const seatY = Math.max(1.10, ride + 0.36 + (body.cabinHeight ?? 0.44) * 0.70);
    this._eye.set(car.position.x + sx * 0.30 + fx * 0.05, cy + seatY, car.position.z + sz * 0.30 + fz * 0.05);
    const hoodFwd = (body.length ?? 4.5) * 0.16, hoodY = ride + 0.82;
    this._hoodEye.set(car.position.x + fx * hoodFwd, cy + hoodY, car.position.z + fz * hoodFwd);
    const rigid = Math.max(this._driverBlend, this._hoodBlend);
    const rigidEye = this._hoodBlend >= this._driverBlend ? this._hoodEye : this._eye;
    this.cam.position.copy(this._pos).lerp(rigidEye, rigid);
    const shakeScale = 1 - rigid * 0.85;
    this.cam.position.x += shx * shakeScale;
    this.cam.position.y = Math.max(cy + 1.05, this.cam.position.y + shy * shakeScale);

    // look a little ahead of the car, biased into the slide and into the corner
    const lookSide = slide * 3.2 + turn * 2.4;
    this._look.x = damp(this._look.x, car.position.x + fx * ahead + sx * lookSide, follow, dt);
    this._look.y = damp(this._look.y, this._lookHeight + cy, follow, dt);
    this._look.z = damp(this._look.z, car.position.z + fz * ahead + sz * lookSide, follow, dt);
    const rigidSide = slide * 0.5 + turn * 1.6;
    this._target.set(rigidEye.x + fx * 30 + sx * rigidSide, rigidEye.y - this._hoodBlend * 0.6, rigidEye.z + fz * 30 + sz * rigidSide);
    this._target.lerpVectors(this._look, this._target, rigid);

    // finish orbit: slow cinematic circle around the car, blended in over ~2 s
    if (this._orbit > 0) {
      this._orbitAngle += dt * 0.5;               // full 360 every ~12.5 s
      const a = car.heading + Math.PI * 0.85 + this._orbitAngle;
      const r = 6.6 + Math.sin(this._orbitAngle * 0.5) * 0.8;
      const oy = cy + 1.7 + Math.sin(this._orbitAngle * 0.7) * 0.7;
      const ox = car.position.x + Math.sin(a) * r, oz = car.position.z + Math.cos(a) * r;
      const k = this._orbit, p = this.cam.position;
      p.set(p.x + (ox - p.x) * k, p.y + (oy - p.y) * k, p.z + (oz - p.z) * k);
      this._target.x += (car.position.x - this._target.x) * k;
      this._target.y += (cy + 0.8 - this._target.y) * k;
      this._target.z += (car.position.z - this._target.z) * k;
    } else this._orbitAngle = 0;

    this.cam.lookAt(this._target);
    this.interior.visible = this._driverBlend > 0.96 && this._orbit < 0.3;
    this.driverWheel.rotation.z = -(car.steer || 0) * 2.2;

    // speed-based FOV, with an extra punch on nitrous
    let targetFov = this.baseFov + (this.maxFov - this.baseFov) * speedNorm;
    if (nos) targetFov += 7;
    targetFov += this._driverBlend * 6 + this._hoodBlend * 4;
    targetFov += (58 - targetFov) * this._orbit;
    this.cam.fov = damp(this.cam.fov, targetFov, nos ? 9 : 4, dt);
    this.cam.updateProjectionMatrix();
  }

  dispose() { this._resources.forEach(r => r.dispose()); this._resources.length = 0; }
}
