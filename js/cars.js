// Car catalogue. Every car is pure data: performance numbers that physics.js reads, and
// body/style numbers that car.js builds geometry from. Nothing in the simulation special-
// cases a particular car, so adding one here is enough to make it selectable and drivable.
//
// Performance fields are multipliers around a 1.0 baseline (except topSpeedKmh), which
// keeps the handling model single-sourced: tune the model in physics.js, tune the cars here.
//
// Gear speeds correspond to the 7600 rpm limiter. Top gear has headroom above
// rated speed so aero drag and wheel force determine the steady top speed.

export const GEAR_FRACTIONS = [0.24, 0.38, 0.54, 0.72, 0.90, 1.12];
export const SHIFT_POINT = 0.88; // fraction of a gear's own cap where the up-shift unlocks

// Gear table for a given top speed. accel falls off in the taller gears.
export function gearsFor(topSpeedKmh, accelScale = 1) {
  const baseAccel = [7.0, 6.0, 5.1, 4.2, 3.4, 2.8];
  return GEAR_FRACTIONS.map((f, i) => {
    const max = topSpeedKmh * f;
    return {
      max,
      up: i === GEAR_FRACTIONS.length - 1 ? Infinity : max * SHIFT_POINT,
      accel: baseAccel[i] * accelScale * (topSpeedKmh / 250),
    };
  });
}

// Rear tyre multiplier shared by the garage and the tyre model.
export function rearGripFactor(spec) {
  return 1 / (1 + ((spec.driftiness ?? 1) - 1) * 0.55);
}

// Estimate mean acceleration to 100 km/h from the gears actually used.
// This accounts for car mass, gearing and shift points without running a
// simulation in the menu. The physics tests verify the order against timed runs.
function launchAcceleration(spec) {
  const target = 100 / 3.6;
  let speed = 0, seconds = 0;
  for (const gear of gearsFor(spec.topSpeedKmh, spec.accelScale)) {
    const next = Math.min(target, gear.up / 3.6);
    seconds += (next - speed) / gear.accel;
    if (next === target) break;
    speed = next;
  }
  return target / seconds * (1300 / (spec.massKg ?? 1300));
}

const STAT_RANGES = {
  topSpeedKmh: [215, 300],
  acceleration: [6.0, 7.12],
  handling: [0.80, 1.30],
  gripScale: [0.80, 1.30],
  nosPower: [0.85, 1.30],
};

function bar(value, [lo, hi]) {
  const t = (value - lo) / (hi - lo);
  return Math.max(1, Math.min(10, Math.round(1 + t * 9)));
}

export function statBars(spec) {
  const front = spec.gripScale, rear = front * rearGripFactor(spec);
  // Grip averages both axles. Handling favours a planted rear over extra
  // steering lock, which is useful for catching a slide but can feel twitchy.
  const handling = (spec.steerScale + rear + Math.min(rear,front)) / 3;
  return {
    'TOP SPEED': bar(spec.topSpeedKmh, STAT_RANGES.topSpeedKmh),
    ACCELERATION: bar(launchAcceleration(spec), STAT_RANGES.acceleration),
    HANDLING: bar(handling, STAT_RANGES.handling),
    GRIP: bar((front + rear) / 2, STAT_RANGES.gripScale),
    NITRO: bar(spec.nosPower, STAT_RANGES.nosPower),
  };
}

export const DEFAULT_SPEC = {
  id: 'default',
  name: 'Street',
  class: 'Balanced',
  topSpeedKmh: 250,
  accelScale: 1.0,
  gripScale: 1.0,
  steerScale: 1.0,
  nosPower: 1.0,
  driftiness: 1.0,
  paint: 0xff2d6b,
  accent: 0x22e3ff,
  body: {},
};

export const CARS = [
  {
    id: 'vector', massKg: 1300,
    name: 'Vector Zero',
    class: 'Balanced',
    blurb: 'Neon canopy coupe. Balanced handling, wide track and a glowing light bar.',
    topSpeedKmh: 250,
    accelScale: 1.0, gripScale: 1.0, steerScale: 1.0, nosPower: 1.0, driftiness: 1.0,
    paint: 0xff2d6b, accent: 0x22e3ff,
    body: {
      profile: 'wedge',
      length: 4.5, width: 1.94, rideHeight: 0.52, cabinLen: 1.95, cabinHeight: 0.44,
      wing: 'tall', scoop: true, canards: true, wheelR: 0.46, trackWidth: 1.02,
    },
  },
  {
    id: 'kestrel', massKg: 1150,
    name: 'Kestrel R',
    look: 'classic',   // uses the classic procedural model (vehicle-classic.js)
    class: 'Grip',
    blurb: 'Light, precise and planted through tight bends. Gives up speed on long straights.',
    topSpeedKmh: 228,
    accelScale: 1.08, gripScale: 1.22, steerScale: 1.18, nosPower: 0.9, driftiness: 0.8,
    paint: 0x8aff6b, accent: 0xffffff,
    body: {
      profile: 'hatch',
      length: 3.5, width: 1.74, rideHeight: 0.50, cabinLen: 2.1, cabinHeight: 0.52,
      wing: 'ducktail', scoop: false, canards: false, wheelR: 0.42, trackWidth: 0.96,
    },
  },
  {
    id: 'torrent', massKg: 1550,
    name: 'Torrent V8',
    class: 'Muscle',
    blurb: 'Quickest off the line. Brake early and feed in power as you straighten out.',
    topSpeedKmh: 262,
    accelScale: 1.25, gripScale: 0.98, steerScale: 0.95, nosPower: 1.15, driftiness: 1.10, slideRecovery: 3,
    paint: 0xffd23f, accent: 0xff2d95,
    body: {
      profile: 'muscle',
      length: 4.9, width: 2.06, rideHeight: 0.56, cabinLen: 1.8, cabinHeight: 0.46,
      wing: 'ducktail', scoop: true, canards: false, wheelR: 0.50, trackWidth: 1.08,
    },
  },
  {
    id: 'apex', massKg: 1350,
    name: 'Apex Wedge',
    class: 'Top speed',
    blurb: 'Highest top speed and strongest nitro. Smooth steering pays off in fast sweepers.',
    topSpeedKmh: 288,
    accelScale: 0.95, gripScale: 1.09, steerScale: 0.96, nosPower: 1.25, driftiness: 0.95, slideRecovery: 1.5,
    paint: 0x22e3ff, accent: 0xff2d95,
    body: {
      profile: 'wedge',
      length: 4.7, width: 2.02, rideHeight: 0.44, cabinLen: 1.7, cabinHeight: 0.38,
      wing: 'tall', scoop: false, canards: true, wheelR: 0.45, trackWidth: 1.06,
    },
  },
  {
    id: 'drifter', massKg: 1250,
    name: 'Tandem RX',
    class: 'Drift',
    blurb: 'Tap the handbrake mid-turn for a wider slide. Centre the steering to catch it.',
    topSpeedKmh: 238,
    accelScale: 1.05, gripScale: 1.08, steerScale: 1.14, nosPower: 0.95, driftiness: 1.44, slideRecovery: 4,
    paint: 0xffffff, accent: 0xff2d95,
    body: {
      profile: 'rally',
      length: 4.4, width: 1.9, rideHeight: 0.72, cabinLen: 1.9, cabinHeight: 0.42,
      wing: 'tall', scoop: false, canards: true, wheelR: 0.45, trackWidth: 1.0,
    },
  },
];

export function carById(id) { return CARS.find((c) => c.id === id) || CARS[0]; }

// Wheel and underglow options, applied on top of a car's own look.
export const WHEELS = [
  { id: 'split5', name: 'Split 5', spokes: 5, rim: 0xb6c0cf, dish: 0.30 },
  { id: 'mesh', name: 'Mesh', spokes: 10, rim: 0x8e97a6, dish: 0.26 },
  { id: 'bronze', name: 'Bronze 6', spokes: 6, rim: 0xc08a4a, dish: 0.28 },
  { id: 'black', name: 'Matte Black', spokes: 5, rim: 0x2a2d35, dish: 0.30 },
];

export const PAINTS = [
  { id: 'crimson', name: 'Crimson', hex: 0xff2d6b },
  { id: 'cyan', name: 'Ion', hex: 0x22e3ff },
  { id: 'amber', name: 'Amber', hex: 0xffd23f },
  { id: 'lime', name: 'Lime', hex: 0x8aff6b },
  { id: 'violet', name: 'Violet', hex: 0x9b6bff },
  { id: 'white', name: 'Pearl', hex: 0xf2f4f8 },
  { id: 'graphite', name: 'Graphite', hex: 0x3a3f4b },
];

export const GLOWS = [
  { id: 'cyan', name: 'Cyan', hex: 0x22e3ff },
  { id: 'pink', name: 'Pink', hex: 0xff2d95 },
  { id: 'amber', name: 'Amber', hex: 0xffb347 },
  { id: 'lime', name: 'Lime', hex: 0x8aff6b },
  { id: 'none', name: 'Off', hex: 0x000000 },
];
