// Two-axle vehicle dynamics with a six-speed engine and load-sensitive tyres.
import { clamp, damp } from './utils.js';
import { gearsFor, DEFAULT_SPEC, rearGripFactor } from './cars.js';

const KMH = 3.6;

// Gearing for the baseline car. Each Car builds its own table from its spec, so this is
// only the fallback for anything constructed without one.
export const GEARS = gearsFor(DEFAULT_SPEC.topSpeedKmh, DEFAULT_SPEC.accelScale);

// Baseline handling model. Cars scale these through their spec rather than overriding
// them, so there is exactly one place to tune how the game drives.
export const CAR = {
  reverseMaxKmh: 28,
  reverseAccel: 8,
  brakeForce: 17,
  rollDrag: 0.22,

  // steering: quick at low speed, progressively less lock as speed rises so a fast
  // corner stays planted instead of snapping into oversteer on a moderate input
  maxSteer: 0.56,
  steerFalloff: 0.74,
  steerResponse: 13,
  steerReturn: 17,
  counterSteerBonus: 0.35,  // extra steering authority while sliding, to catch it
  liftSteerBonus: 0.45,     // extra lock at speed when off the throttle (lift-off turn-in)
  liftFrontGrip: 0.12,      // front grip gained when lifting (weight moves onto the nose)

  // chassis
  wheelBase: 2.95,
  frontDist: 1.35,          // CG -> front axle
  rearDist: 1.60,           // CG -> rear axle
  yawInertia: 1.75,         // radius of gyration squared
  maxYawRate: 2.9,

  // Axle lateral acceleration limits at baseline load (m/s²).
  gripFront: 7.5,
  gripRear: 9.5,
  handbrakeGrip: 0.34,      // rear grip multiplier while handbraking
  handbrakeDrag: 3.2,       // m/s² of braking from the locked rear wheels
  throttleGripLoss: 0.0,    // (superseded by the rear friction circle below)
  brakeRearLoss: 0.14,      // trail-braking rotation

  // Steering assist: at speed the front wheels never steer far past the tyre's peak slip
  // angle. A keyboard is always full lock, and full lock at 140 km/h put the front tyres
  // deep past their peak — the car pushed wide no matter what. Capping the slip keeps the
  // front at its best grip, so turning in actually turns.
  frontSlipLimit: 0.2,      // rad (~11.5 deg; force there is ~96% of peak)

  // Rear friction circle (RWD): engine force uses up rear grip, so power mid-corner swings
  // the tail. Lower gears = more torque = more swing. This is the "press W again and the
  // car rotates more" feel.
  powerOversteer: 1.25,
  // Engine braking on lift: decel at the limiter in a given gear, as a share of that gear's
  // drive. Lifting now actually pitches weight onto the nose.
  engineBrake: 0.32,

  // weight transfer (fraction of load moved at full accel/brake), with suspension lag so a
  // lift or a stab of throttle mid-corner has a moment to act before the chassis settles
  loadTransfer: 0.42,
  loadRate: 7,

  // drift
  throttleStab: 0.5,        // rear grip given up when you get back on throttle after a lift
  driftEnterSlip: 0.24,     // rad of slip that starts a power slide without the handbrake
  driftExitSlip: 0.08,
  driftMaxAngle: 0.72,      // ~41 deg: past this the chassis damps yaw instead of spinning
  driftMaxAngleHB: 0.95,    // handbrake held lets it swing further (L-turns, hairpins)
  driftPull: 1.05,          // rad/s the velocity bends toward the nose under throttle
  driftSpeedLoss: 3.2,      // m/s² max speed bleed in a drift at full throttle
  driftSpeedLossLift: 8,    // ... and off throttle

  // nitrous
  nosThrust: 8,
  nosDrain: 36,             // % per second held
  nosRefill: 6.5,           // % per second regained
};

// Normalized simplified Pacejka curve: peak at seven degrees, gradual falloff.
export function tyreForce(slip, limit) {
  const shape = 1.5;
  const stiffness = Math.tan(Math.PI / (2 * shape)) / (7 * Math.PI / 180);
  return limit * Math.sin(shape * Math.atan(stiffness * slip));
}

export function engineTorque(rpm) {
  const t = clamp(rpm / 7600, 0, 1.5);
  return Math.max(0.45, 1 - 0.65 * (t - 0.55) ** 2);
}

export function stepVehicle(car, input, dt) {
  // Also bound the integration interval for headless callers.
  while (dt > 1 / 120 + 1e-9) {
    integrateVehicle(car, input, 1 / 120);
    dt -= 1 / 120;
  }
  if (dt > 0) integrateVehicle(car, input, dt);
}

function integrateVehicle(car, input, dt) {
  const spec = car.spec || DEFAULT_SPEC;
  const gears = car.gears || GEARS;
  const topSpeed = (spec.topSpeedKmh || 250) / KMH;

  const h = car.heading;
  const fx = Math.sin(h), fz = Math.cos(h);   // forward
  const sx = Math.cos(h), sz = -Math.sin(h);  // side (+X at heading 0)

  let vFwd = car.vel.x * fx + car.vel.z * fz;
  let vSide = car.vel.x * sx + car.vel.z * sz;

  const throttle = input.throttle, brake = input.brake;
  const handbrake = !!input.handbrake;

  // ---- nitrous ----
  const wantNos = !!input.nos && car.nos > 1 && vFwd > 3;
  car.nosActive = wantNos;
  if (wantNos) car.nos = Math.max(0, car.nos - CAR.nosDrain * dt);
  else car.nos = Math.min(100, car.nos + CAR.nosRefill * dt);

  // Wheel speed couples the six-speed engine to the road. Torque falls at high
  // rpm and the limiter cuts fuel; resistance, rather than a speed clamp, sets top speed.
  const gear = gears[car.gear] || gears[0];
  const revFraction = Math.abs(vFwd) * KMH / gear.max;
  car.rpm = Math.max(900, revFraction * 7600);
  const torque = engineTorque(car.rpm);
  const massScale = 1300 / (spec.massKg || 1300);
  const engine = car.rpm < 7600 ? gear.accel * torque * throttle * massScale : 0;
  // Engine braking off throttle: stronger in low gears and high rpm.
  const engineBraking = vFwd > 1
    ? CAR.engineBrake * gear.accel * massScale * clamp(revFraction, 0.15, 1) * (1 - throttle)
    : 0;
  const topGear = gears[gears.length - 1];
  // Balance top-gear wheel force against drag at the catalogue's rated speed.
  const drag = (topGear.accel * engineTorque(7600 / 1.12) * massScale - CAR.rollDrag)
    / (topSpeed * topSpeed);
  let aLong = engine - engineBraking;
  if (wantNos) aLong += CAR.nosThrust * (spec.nosPower ?? 1);
  if (handbrake && vFwd > 1) aLong -= CAR.handbrakeDrag;
  if (brake > 0) {
    if (vFwd > 0.4) aLong -= CAR.brakeForce * brake;
    else aLong -= CAR.reverseAccel * brake * Math.max(0, 1 + vFwd / (CAR.reverseMaxKmh / KMH));
  }
  aLong -= Math.sign(vFwd) * (CAR.rollDrag * Math.min(Math.abs(vFwd), 1) + drag * vFwd * vFwd);
  car.longAccel = aLong;

  // ---- steering: smoothed, speed-sensitive, with counter-steer authority ----
  const speedNorm = clamp(Math.abs(vFwd) / topSpeed, 0, 1);
  let steerCap = CAR.maxSteer * (spec.steerScale ?? 1) * (1 - CAR.steerFalloff * speedNorm);
  // Extra lock to catch a slide — but ONLY while actually counter-steering, i.e. steering
  // against the yaw. Granting it whenever the car was sliding created a feedback loop
  // (slide -> more lock -> more front force -> more yaw -> more slide) that spun the car
  // out on moderate inputs.
  const yawNow = car.yawRate || 0;
  const countering = input.steer !== 0 && Math.sign(input.steer) !== Math.sign(yawNow);
  if (countering) {
    const slideAmount = clamp(Math.abs(vSide) / 9, 0, 1);
    steerCap *= 1 + CAR.counterSteerBonus * slideAmount;
  }
  // Arcade lift-off turn-in: release the throttle at speed and the nose bites harder.
  // Scales with speed so low-speed handling is unchanged.
  const lift = clamp(1 - throttle, 0, 1) * clamp(speedNorm * 2.2, 0, 1);
  steerCap *= 1 + CAR.liftSteerBonus * lift;
  let steerTarget = input.steer * steerCap;
  // Real-car reverse: while backing up, LEFT swings the REAR left (nose goes right).
  // The tyre model otherwise kept the forward yaw sign in reverse, which felt inverted.
  if (vFwd < -0.5) steerTarget = -steerTarget;
  // Slip-limit assist: point the front wheels no further than frontSlipLimit past the
  // direction the front axle is actually travelling. Full lock then means "max grip", not
  // "scrub wide" — and in a slide the same rule naturally counter-steers for you.
  if (vFwd > 0) {
    const assist = clamp((vFwd - 6) / 8, 0, 1);
    if (assist > 0) {
      const frontDir = Math.atan2(vSide + yawNow * CAR.frontDist, Math.max(vFwd, 2.2));
      const lim = CAR.frontSlipLimit * (1 + 0.25 * lift);
      const limited = clamp(steerTarget, frontDir - lim, frontDir + lim);
      steerTarget += (limited - steerTarget) * assist;
    }
  }
  // Only help the player unwind a turn. Holding a direction still gives
  // full lift-off bite and the same rear slip when power comes back on.
  const unwind = car.isPlayer && !handbrake && !car.driftState
    ? clamp((vFwd - 9) / 23, 0, 1) * (1 - (car.hbAmt || 0)) : 0;
  let rate = input.steer === 0 ? CAR.steerReturn : CAR.steerResponse;
  if (input.steer === 0) rate += 3 * unwind;
  else if (car.steer * input.steer < 0 && car.steer * steerTarget < 0) {
    // Quicker through centre on a left/right switch, normal turn-in beyond it.
    rate += 4 * unwind;
  }
  car.steer = damp(car.steer, steerTarget, rate, dt);

  // ---- weight transfer: longitudinal accel moves load between the axles ----
  // Lagged like a real suspension: lift mid-corner and the nose takes a moment to dip,
  // stab the throttle and the squat builds over ~0.15 s. Those transients are the tools.
  car.loadShift = damp(car.loadShift ?? 0, clamp(aLong / 14, -1, 1), CAR.loadRate, dt);
  const loadShift = car.loadShift;                       // -1 hard brake .. +1 hard accel
  const loadFront = clamp(1 - CAR.loadTransfer * loadShift, 0.45, 1.6);
  const loadRear  = clamp(1 + CAR.loadTransfer * loadShift, 0.45, 1.6);

  // ---- tyre forces from slip angles ----
  // Below walking pace the slip-angle math is ill-conditioned, so blend to a kinematic
  // steering model and damp out any sideways velocity.
  const tireBlend = clamp(Math.abs(vFwd) / 4.5, 0, 1);
  const vRef = Math.max(Math.abs(vFwd), 2.2);           // denominator floor
  const yaw = car.yawRate || 0;

  const slipFront = Math.atan2(vSide + yaw * CAR.frontDist, vRef) - car.steer;
  const slipRear  = Math.atan2(vSide - yaw * CAR.rearDist, vRef);

  // Surface grip affects both axles. Drift tuning only loosens the rear.
  const gripScale = (spec.gripScale ?? 1) * (car.surfaceGrip ?? 1) *
    (car.driftState ? 1 : input.gripAssist ?? 1);
  let gripR = CAR.gripRear * loadRear * gripScale * rearGripFactor(spec);
  // Handbrake ramps in fast and lets go gently, so a flick rotates and the exit is clean.
  car.hbAmt = damp(car.hbAmt ?? 0, handbrake ? 1 : 0, handbrake ? 14 : 4.5, dt);
  gripR *= 1 - (1 - CAR.handbrakeGrip) * car.hbAmt;
  gripR *= 1 - CAR.throttleGripLoss * throttle;
  if (brake > 0 && vFwd > 2) gripR *= 1 - CAR.brakeRearLoss;
  // Throttle stab: lift mid-corner (nose loads, car tucks in) then get back on the gas and
  // the unloaded rear steps out for a moment — the lift / re-press rhythm that rotates
  // the car through a tight L-turn. The memory of the lift fades about a second later.
  const steering = Math.abs(input.steer);
  if (throttle < 0.35 && vFwd > 8 && steering > 0.3) {
    car.liftMem = Math.min(1, (car.liftMem ?? 0) + 3.2 * dt);
  } else {
    car.liftMem = (car.liftMem ?? 0) * Math.exp(-1.3 * dt);
  }
  gripR *= 1 - CAR.throttleStab * car.liftMem * throttle * steering * clamp((vFwd - 8) / 10, 0, 1);
  // Rear friction circle: drive force spends rear grip, leaving less to hold the tail.
  const drive = Math.max(0, engine + (wantNos ? CAR.nosThrust * (spec.nosPower ?? 1) : 0));
  const use = clamp(drive * CAR.powerOversteer * tireBlend / Math.max(gripR, 0.5), 0, 0.9);
  gripR *= Math.sqrt(1 - use * use);
  const gripF = CAR.gripFront * loadFront * gripScale * (1 + CAR.liftFrontGrip * lift);

  // Force opposes slip, peaks at seven degrees, then falls toward sliding grip.
  const fyFront = -tyreForce(slipFront, gripF);
  const fyRear  = -tyreForce(slipRear, gripR);
  car.frontLoad = loadFront; car.rearLoad = loadRear;
  car.frontSlip = slipFront; car.rearSlip = slipRear;

  const aSide = (fyFront * Math.cos(car.steer) + fyRear) * tireBlend;
  const yawAcc = (fyFront * CAR.frontDist * Math.cos(car.steer) - fyRear * CAR.rearDist) / CAR.yawInertia;

  // ---- integrate yaw (blending to kinematic at crawl speed) ----
  let yawRate = yaw + yawAcc * dt * tireBlend;
  const yawKinematic = (vFwd / CAR.wheelBase) * Math.tan(car.steer);
  yawRate = yawRate * tireBlend + yawKinematic * (1 - tireBlend);
  yawRate = clamp(yawRate, -CAR.maxYawRate, CAR.maxYawRate);
  // Max drift angle: past it, rotation that would open the slide further is soaked up,
  // so a committed slide holds its angle instead of spinning. The handbrake allows more.
  const slipNow = Math.atan2(vSide, Math.max(vFwd, 0.5));
  const maxAng = CAR.driftMaxAngle + (CAR.driftMaxAngleHB - CAR.driftMaxAngle) * car.hbAmt;
  if (vFwd > 3 && Math.abs(slipNow) > maxAng && yawRate * slipNow < 0) {
    const over = Math.abs(slipNow) - maxAng;
    yawRate *= Math.exp(-dt * 18 * clamp(over / 0.15, 0, 1));
  }
  // A released key can leave a loose rear axle rotating well after a tap.
  // Fade this correction out before drift entry, and never aim at the track.
  if (unwind && input.steer === 0 && !brake && throttle > 0 && yawRate * slipNow < 0) {
    const fade = clamp((CAR.driftEnterSlip - Math.abs(slipNow)) / .12, 0, 1);
    yawRate *= Math.exp(-dt * .85 * unwind * fade);
  }
  // Help the rear settle when the driver centres the steering after a slide.
  // Holding the turn, countersteering and handbrake inputs stay fully manual.
  if (spec.slideRecovery && car.isPlayer && car.driftState && !handbrake &&
      !brake && input.steer === 0 && yawRate * slipNow < 0) {
    yawRate *= Math.exp(-dt * spec.slideRecovery * (1 - car.hbAmt));
  }
  car.yawRate = yawRate;
  car.heading += yawRate * dt;

  const spd0 = Math.hypot(car.vel.x, car.vel.z);
  // Integrate forces in world space. Rotating a body-frame velocity after Euler
  // cross terms adds energy during slides; world forces avoid that numerical feedback.
  car.vel.x += (fx * (aLong - fyFront * Math.sin(car.steer) * tireBlend) + sx * aSide) * dt;
  car.vel.z += (fz * (aLong - fyFront * Math.sin(car.steer) * tireBlend) + sz * aSide) * dt;
  const nfx = Math.sin(car.heading), nfz = Math.cos(car.heading);
  const nsx = Math.cos(car.heading), nsz = -Math.sin(car.heading);
  vFwd = car.vel.x * nfx + car.vel.z * nfz;
  vSide = car.vel.x * nsx + car.vel.z * nsz;
  if (tireBlend < 1) vSide *= Math.exp(-(1 - tireBlend) * 9 * dt);

  // ---- drift state: a held slide carries speed and throttle drives it where the nose points ----
  const spd = Math.hypot(vFwd, vSide);
  const slipSigned = Math.atan2(vSide, Math.max(vFwd, 0.5));
  const slipAbs = Math.abs(slipSigned);
  if (car.driftState) {
    if (slipAbs < CAR.driftExitSlip || spd < 8 || vFwd <= 0) car.driftState = false;
  } else if (spd > 12 && vFwd > 0 &&
      (slipAbs > CAR.driftEnterSlip || (car.hbAmt > 0.5 && slipAbs > 0.1))) {
    car.driftState = true;
  }
  if (car.driftState && brake === 0) {
    // Throttle swings the velocity toward the heading (the car "drives out" of the slide
    // along its nose) without losing speed — that is what turns a slide into an L-turn.
    const turn = Math.min(slipAbs, CAR.driftPull * throttle * dt) * Math.sign(slipSigned);
    const c = Math.cos(turn), s = Math.sin(turn);
    const nf = vFwd * c + vSide * s, ns = vSide * c - vFwd * s;
    vFwd = nf; vSide = ns;
    // Cap how fast a slide scrubs speed: arcade drift keeps momentum.
    const loss = CAR.driftSpeedLossLift + (CAR.driftSpeedLoss - CAR.driftSpeedLossLift) * throttle
      + CAR.handbrakeDrag * car.hbAmt;
    const minSpd = spd0 - loss * dt;
    const now = Math.hypot(vFwd, vSide);
    if (now < minSpd && now > 0.1) {
      const k = Math.min(minSpd, spd0) / now;
      vFwd *= k; vSide *= k;
    }
  }
  car.vel.x = nfx * vFwd + nsx * vSide;
  car.vel.z = nfz * vFwd + nsz * vSide;
  car.position.x += car.vel.x * dt;
  car.position.z += car.vel.z * dt;

  // ---- bookkeeping for visuals, audio and HUD ----
  car.fwdSpeed = vFwd;
  car.latSpeed = vSide;
  car.speed = Math.hypot(car.vel.x, car.vel.z);
  car.speedKmh = car.speed * KMH;
  car.slipAngle = Math.abs(Math.atan2(vSide, Math.max(Math.abs(vFwd), 0.5)));
  car.drifting = car.slipAngle > 0.17 && car.speed > 7;   // ~10 degrees of slip
  car.driftHard = car.slipAngle > 0.34 && car.speed > 9;
}

// ---------------------------------------------------------------------------
// Car-to-car collisions.
//
// Each car is approximated by two circles along its length rather than one big circle:
// a single circle around a 4.5 x 1.9 m car is either too wide (cars bounce while still
// visually side by side) or too short (they interpenetrate nose to tail). Two circles
// behave like a capsule and get both cases right.
//
// Resolution uses inverse masses: separate the overlap, then exchange the velocity
// component along the contact normal with low restitution so contact bleeds speed and
// nudges cars aside instead of launching them. Tangential motion is left alone, so you
// can lean on a rival through a corner and slide along them.
//
// Returns the contacts that happened, so the caller can add shake, sparks and sound.
const BODY_CIRCLES = [
  { along: 1.15, radius: 1.12 },
  { along: -1.15, radius: 1.12 },
];
const RESTITUTION = 0.2;
// Hard hits bounce more, scrub more speed and spin the cars: a 20 km/h nudge just
// leans on the rival, a 150 km/h T-bone sends both cars rotating.
const HARD_HIT = 30;        // m/s closing speed treated as a full-strength crash
const SPIN_GAIN = 0.4;      // fraction of the rigid-body yaw response we keep (tyres eat the rest)
const MAX_SPIN_KICK = 2.4;  // rad/s per contact

export function resolveCarCollisions(cars) {
  const contacts = [];

  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];

      // cheap reject before the 4 circle-pair tests
      const cdx = b.position.x - a.position.x, cdz = b.position.z - a.position.z;
      if (cdx * cdx + cdz * cdz > 36) continue;
      // Same coordinates on separate flyover decks are not a contact.
      if (Math.abs(a.position.y - b.position.y) > 2.5) continue;

      const afx = Math.sin(a.heading), afz = Math.cos(a.heading);
      const bfx = Math.sin(b.heading), bfz = Math.cos(b.heading);

      // find the deepest of the four circle pairs and resolve that one
      let best = null;
      for (const ca of BODY_CIRCLES) {
        const ax = a.position.x + afx * ca.along, az = a.position.z + afz * ca.along;
        for (const cb of BODY_CIRCLES) {
          const bx = b.position.x + bfx * cb.along, bz = b.position.z + bfz * cb.along;
          const dx = bx - ax, dz = bz - az;
          const d2 = dx * dx + dz * dz;
          const minD = ca.radius + cb.radius;
          if (d2 >= minD * minD) continue;
          const d = Math.sqrt(d2);
          const pen = minD - (d > 1e-6 ? d : 0);
          if (!best || pen > best.pen) {
            // if the centres coincide, push along the line between the car origins
            const fallback = Math.hypot(cdx, cdz) || 1;
            best = {
              pen,
              nx: d > 1e-6 ? dx / d : cdx / fallback,
              nz: d > 1e-6 ? dz / d : cdz / fallback,
              x: d > 1e-6 ? ax + dx * 0.5 : (a.position.x + b.position.x) / 2,
              z: d > 1e-6 ? az + dz * 0.5 : (a.position.z + b.position.z) / 2,
            };
          }
        }
      }
      if (!best) continue;

      // The deepest circle pair gives the contact depth, but its normal can point the
      // WRONG WAY once two cars have interpenetrated: in a nose-to-tail overlap the
      // deepest pair is the follower's front circle against the leader's rear circle,
      // which by then sits *behind* it, so separating along that normal drives the cars
      // further into each other. Flip the normal whenever it opposes the direction the
      // other car's body actually lies in.
      const centreLen = Math.hypot(cdx, cdz);
      if (centreLen > 1e-4) {
        if (best.nx * (cdx / centreLen) + best.nz * (cdz / centreLen) < 0) {
          best.nx = -best.nx; best.nz = -best.nz;
        }
      } else {
        // perfectly coincident: push apart sideways relative to the first car
        best.nx = Math.cos(a.heading); best.nz = -Math.sin(a.heading);
      }

      // separate
      const invA = 1 / (a.spec?.massKg || 1300);
      const invB = 1 / (b.spec?.massKg || 1300);
      const invTotal = invA + invB;
      const moveA = best.pen * invA / invTotal, moveB = best.pen * invB / invTotal;
      a.position.x -= best.nx * moveA; a.position.z -= best.nz * moveA;
      b.position.x += best.nx * moveB; b.position.z += best.nz * moveB;

      // exchange the approaching velocity along the normal
      const rvn = (b.vel.x - a.vel.x) * best.nx + (b.vel.z - a.vel.z) * best.nz;
      let impact = 0;
      if (rvn < 0) {
        impact = -rvn;
        const hard = Math.min(1, impact / HARD_HIT);
        const e = RESTITUTION + hard * 0.3;
        const imp = -(1 + e) * rvn / invTotal;
        a.vel.x -= imp * invA * best.nx; a.vel.z -= imp * invA * best.nz;
        b.vel.x += imp * invB * best.nx; b.vel.z += imp * invB * best.nz;

        // yaw kick from an off-centre hit: torque = lever arm x impulse about +y,
        // inertia of a 4.5 x 1.9 m box ~ m * 2.0
        for (const [c, inv, sgn] of [[a, invA, -1], [b, invB, 1]]) {
          const rx = best.x - c.position.x, rz = best.z - c.position.z;
          const jx = sgn * imp * best.nx, jz = sgn * imp * best.nz;
          const kick = (rz * jx - rx * jz) * inv / 2.0 * SPIN_GAIN;
          const k = Math.max(-MAX_SPIN_KICK, Math.min(MAX_SPIN_KICK, kick));
          c.yawRate = Math.max(-2.9, Math.min(2.9, (c.yawRate || 0) + k));
        }
        // crumple: big hits grind the cars' sideways sliding toward a common velocity
        // (bodywork friction). Pulling both toward the mass-weighted mean keeps momentum.
        if (impact > 8) {
          const grind = Math.min(0.5, (impact - 8) / 40);
          const tx = -best.nz, tz = best.nx;
          const rvt = (b.vel.x - a.vel.x) * tx + (b.vel.z - a.vel.z) * tz;
          const jt = rvt * grind / invTotal;
          a.vel.x += jt * invA * tx; a.vel.z += jt * invA * tz;
          b.vel.x -= jt * invB * tx; b.vel.z -= jt * invB * tz;
        }
      }

      for (const c of [a, b]) {
        c.speed = Math.hypot(c.vel.x, c.vel.z);
        c.speedKmh = c.speed * KMH;
      }
      contacts.push({ a, b, impact, x: best.x, z: best.z });
    }
  }

  return contacts;
}
