// The car: physics state, a per-car gearbox, and procedural geometry built from a spec.
//
// Nothing here is hard-coded to a particular vehicle. `spec.body` drives the silhouette
// (profile, dimensions, ride height, wing and wheel style) and `spec` drives the gearbox,
// while physics.js reads the same spec for grip/steer/accel. Customisation (paint, accent,
// wheels, underglow) is layered on top as plain data, so visual changes can never alter
// how a car drives.

import * as THREE from 'three';
import { gearsFor, DEFAULT_SPEC } from './cars.js';
import { clamp } from './utils.js';
import { buildVehicle } from './vehicle-design.js';

// Visual suspension only. Pitch/roll limits in radians, natural frequency
// in rad/s, damping ratio. The tyre solver remains the source of acceleration.
const inverseBody = new THREE.Quaternion();
const ride = {
  vector:  [.026, .032, 17, .76],
  kestrel: [.032, .041, 15, .71],
  torrent: [.046, .054, 12, .64],
  apex:    [.021, .026, 19, .81],
  drifter: [.035, .049, 15, .66],
};

export class Car {
  constructor(opts = {}) {
    this.spec = opts.spec || DEFAULT_SPEC;
    this.style = opts.style || {};
    this.isPlayer = false;

    this.group = new THREE.Group();
    this.group.rotation.order = 'YXZ';
    this.body = new THREE.Group();   // leans / squats independently of the heading
    this.group.add(this.body);
    this.position = this.group.position;

    this.gears = gearsFor(this.spec.topSpeedKmh, this.spec.accelScale);

    // physics state
    this.heading = 0;
    this.vel = { x: 0, z: 0 };
    this.steer = 0;
    this.yawRate = 0;
    this.speed = 0; this.speedKmh = 0; this.fwdSpeed = 0; this.latSpeed = 0;
    this.slipAngle = 0; this.drifting = false; this.driftHard = false;
    this.gear = 0; this.rpm = 900; this.longAccel = 0; this.frontLoad = 1; this.rearLoad = 1;
    this.nos = 100; this.nosActive = false;
    this.surfaceGrip = 1;
    this.nightLevel = 1;      // 1 = night: lights and underglow at full strength
    this._braking = false;
    this._roll = 0; this._pitch = 0;

    this._frontPivots = [];
    this._wheels = [];
    this._rims = [];
    this._disposables = [];
    this._spawn = { x: 0, z: 0, heading: 0 };
    this._build();
    this._ride = ride[this.spec.id] || ride.kestrel;
    this._pitchRate = this._rollRate = this._heaveRate = this._heave = 0;
    // Keep both classic wheel pivots and instanced tyres under the same
    // visibility/LOD parent. Cancel only the sprung part of its transform.
    this._gear = this.body.getObjectByName('running gear');
    if (!this._gear && this._wheels.length) {
      this._gear = new THREE.Group();
      this.body.add(this._gear);
      for (const wheel of this._wheels) this._gear.add(wheel.parent);
    }
  }

  _build() { buildVehicle(this); }

  setSpawn(x, z, heading = 0) { this._spawn = { x, z, heading }; this.reset(); }

  reset() {
    this.position.set(this._spawn.x, 0, this._spawn.z);
    this.heading = this._spawn.heading;
    this.vel.x = 0; this.vel.z = 0;
    this.steer = 0; this.yawRate = 0;
    this.speed = 0; this.speedKmh = 0; this.fwdSpeed = 0; this.latSpeed = 0;
    this.slipAngle = 0; this.drifting = false; this.driftHard = false;
    this.gear = 0; this.rpm = 900; this.longAccel = 0; this.frontLoad = 1; this.rearLoad = 1; this.nos = 100; this.nosActive = false;
    this.surfaceGrip = 1;
    this.hbAmt = 0; this.liftMem = 0; this.driftState = false;
    this._roll = 0; this._pitch = 0;
    this._pitchRate = this._rollRate = this._slope = 0;
    this._lastGrade = undefined;
    this._heaveRate = this._heave = 0;
    this._braking = false;
    this.syncVisuals(0);
  }

  // --- gearbox (per-car table) ---
  shiftUp() {
    if (this.gear >= this.gears.length - 1) return false;
    if (this.speedKmh >= this.gears[this.gear].up) { this.gear++; return true; }
    return false;
  }
  shiftDown() { if (this.gear > 0) { this.gear--; return true; } return false; }
  canShiftUp() { return this.gear < this.gears.length - 1 && this.speedKmh >= this.gears[this.gear].up; }
  canShiftDown() { return this.gear > 0 && this.speedKmh < this.gears[this.gear - 1].up * 0.6; }

  // Rev fraction within the current gear — drives the engine note and any tacho.
  rev() {
    return Math.max(0, Math.min(1, ((this.rpm || 900) - 900) / 6700));
  }

  // Use the current deck, never a global nearest-road query at crossings.
  _followRoad(track, slope) {
    const i = track?.heights && !this._branch ? track._lastIdx?.get(this) : undefined;
    if (i == null && !this._articulated) return;
    this._articulated = i != null;
    const sin = Math.sin(this.heading), cos = Math.cos(this.heading);
    for (const w of this._wheels) {
      const p = w.parent.position;
      p.y = this._wheelR;
      if (i == null) continue;
      const x = this.position.x + cos*p.x + sin*p.z;
      const z = this.position.z - sin*p.x + cos*p.z;
      const surface = track.heightAt(i,x,z).h;
      p.y += clamp(surface - this.position.y - Math.sin(slope)*p.z, -.055, .055);
    }
  }

  syncVisuals(dt, track) {
    this.group.rotation.y = this.heading;

    const [dive, lean, omega, damping] = this._ride;
    // Local +Z points forward. Positive X pitch lowers the front.
    const accel = this.longAccel || (this._braking && this.fwdSpeed > 2 ? -14 : 0);
    const pitch = -dive * clamp(accel / 15, -.99, .75) * clamp(Math.abs(this.fwdSpeed) / 2, 0, 1);
    const roll = lean * clamp(this.fwdSpeed * this.yawRate / 15, -1, 1);
    // Stable on slow frames, no per-wheel raycasts or physics feedback.
    const slope = this._slope || 0;
    // A change in road grade gives the sprung shell a short compression
    // or extension impulse. Constant inclines and flat streets stay quiet.
    const change = slope - (this._lastGrade ?? slope);
    this._lastGrade = slope;
    this._heaveRate = clamp(this._heaveRate - change*this.fwdSpeed*.42, -.85, .85);
    if (Math.abs(this._heaveRate) < 1e-5 && Math.abs(this._heave) < 1e-6) this._heave = this._heaveRate = 0;
    const steps = Math.ceil(Math.min(dt, .1) * 120);
    const h = steps > 0 ? Math.min(dt, .1) / steps : 0;
    for (let i = 0; i < steps; i++) {
      this._pitchRate += h * omega * (omega * (pitch - this._pitch) - 2 * damping * this._pitchRate);
      this._rollRate += h * omega * (omega * (roll - this._roll) - 2 * damping * this._rollRate);
      this._heaveRate -= h * omega * (omega * this._heave + 2 * damping * this._heaveRate);
      this._heave += h * this._heaveRate;
      this._pitch += h * this._pitchRate;
      this._roll += h * this._rollRate;
    }
    this.body.position.y = this._heave;
    this.body.rotation.set(this._pitch - slope, 0, this._roll);
    // (Rx(grade + pitch) Rz(roll))^-1 Rx(grade)
    if (this._gear) {
      this._gear.rotation.set(-this._pitch, 0, -this._roll, 'ZXY');
      // Invert the body translation in local space.
      this._gear.position.set(0, -this._heave, 0);
      if (this._heave) this._gear.position.applyQuaternion(inverseBody.copy(this.body.quaternion).invert());
      this._followRoad(track, slope);
    }

    for (const pivot of this._frontPivots) pivot.rotation.y = this.steer;
    const spin = (this.fwdSpeed * dt) / this._wheelR;
    for (const w of this._wheels) w.rotation.x -= spin;
    for (const r of this._rims) r.rotation.x -= spin;
    this._updateWheelInstances?.();

    // Lights read differently by time of day: tail lamps stay legible under braking even
    // in sunlight (they are a gameplay signal), while the decorative underglow all but
    // disappears. `nightLevel` is 1 at night and ~0.18 at midday.
    const n = this.nightLevel;
    if(this._bayNight)this._bayNight.value=n;
    const braking = this._braking && this.fwdSpeed > 1;
    // Lamps always read as lit (daytime running lights); night only makes them stronger.
    this.tailMat.emissiveIntensity = braking ? 3.2 : (0.9 + 0.6 * n);
    this.headMat.emissiveIntensity = 1.1 + 0.9 * n;
    if (this.headHaloMat) this.headHaloMat.opacity = 0.25 + 0.5 * n;
    if (this.beamMat) this.beamMat.opacity = 0.32 * n * n;
    if (this.rearSpill) this.rearSpill.material.opacity = (braking ? .42 : this.spec.id==='vector' ? .24 : .15) * n * n;
    if (this.tailHaloMat) {
      const bridge = this.spec.id==='vector' && this._hero?.visible;
      this.tailHaloMat.opacity = bridge ? (braking ? .42 : .07+.16*n) : (braking ? 1.0 : 0.3 + 0.4 * n);
      this.tailHaloMat.size = (this._tailHaloSize || 0.95) * (braking ? 1.5 : 1);
    }
    if (this.glowMat) {
      const base = this.nosActive ? 0.7 : (this.drifting ? 0.5 : 0.35);
      this.glowMat.opacity = base * (0.08 + 0.92 * n);
    }
  }

  // Release the geometry and materials this car created (called when swapping cars/maps).
  dispose() {
    this._disposed = true;
    for (const d of this._disposables) d.dispose?.();
    this._disposables.length = 0;
  }
}
