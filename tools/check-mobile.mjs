// Behavioral regressions using real game/controller methods with DOM/GPU boundaries
// replaced by small event fakes. These checks are not physical-device tests.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CARS } from '../js/cars.js';
import { Race } from '../js/race.js';
import { stepVehicle } from '../js/physics.js';

// Delayed/disjoint GPU samples must never stall or contaminate the HUD.
{
  const { createGpuMeter } = await import('../js/gpu-meter.js');
  assert.equal(createGpuMeter({getContext:()=>({})}), null);
  let disjoint=false, available=false, deleted=0, active=false, now=0;
  const gl = {
    QUERY_RESULT_AVAILABLE: 1, QUERY_RESULT: 2,
    getExtension:()=>({TIME_ELAPSED_EXT:3,GPU_DISJOINT_EXT:4}),
    createQuery:()=>({}), deleteQuery(){deleted++;}, isContextLost:()=>false,
    beginQuery(){assert(!active); active=true;}, endQuery(){assert(active); active=false;},
    getParameter:()=>disjoint,
    getQueryParameter(q,key){if(key===1)return available;assert(available);return 2e6;}
  };
  const meter = createGpuMeter({getContext:()=>gl},()=>now);
  const probe = meter.begin('full');
  probe.section('scene'); probe.section('bloom'); probe.end();
  now+=150;
  assert.equal(meter.begin('full'),undefined);
  available=true;
  meter.begin('full');
  assert.deepEqual(meter.average(),{scene:2,bloom:2});
  assert.match(meter.label(),/GPU 4.0 ms/);
  meter.section('grade'); meter.end();
  disjoint=true; now+=150; meter.begin('full');
  assert.equal(meter.label(),'');
  assert.equal(deleted,3);
}

class Element extends EventTarget {
  constructor() {
    super(); this.style = { setProperty() {} }; this.dataset = {}; this.hidden = false;
    this.classes = new Set(); this.captures = new Set(); this.childrenBySelector = new Map();
    this.classList = {
      add: (...keys) => keys.forEach(k => this.classes.add(k)),
      remove: (...keys) => keys.forEach(k => this.classes.delete(k)),
      contains: k => this.classes.has(k),
      toggle: (k, on = !this.classes.has(k)) => on ? this.classes.add(k) : this.classes.delete(k),
    };
  }
  set innerHTML(value) {
    this.html = value;
    for (const match of value.matchAll(/class="([^"]+)"(?: data-btn="([^"]+)")?/g)) {
      const child = new Element(); match[1].split(' ').forEach(c => this.childrenBySelector.set('.' + c, child));
      if (match[2]) child.dataset.btn = match[2];
    }
  }
  querySelector(s) { return this.childrenBySelector.get(s); }
  querySelectorAll(s) { return s === '[data-btn]' ? [...new Set(this.childrenBySelector.values())].filter(e => e.dataset.btn) : []; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { this.captures.delete(id); fire(this, 'lostpointercapture', { pointerId: id }); }
  getBoundingClientRect() { return { width: 152, height: 152 }; }
  setAttribute(k, v) { this[k] = v; }
  appendChild() {}
  remove() {}
  getContext() { return context; }
}
const context = new Proxy({
  createLinearGradient: () => ({ addColorStop() {} }),
  createRadialGradient: () => ({ addColorStop() {} }),
  createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
}, { get: (o, k) => k in o ? o[k] : () => {} });
function fire(target, type, props = {}) {
  const event = new Event(type, { cancelable: true });
  Object.entries(props).forEach(([k, v]) => Object.defineProperty(event, k, { value: v }));
  target.dispatchEvent(event);
}
const elements = new Map();
const doc = Object.assign(new EventTarget(), {
  hidden: false, body: new Element(), documentElement: new Element(),
  createElement: () => new Element(),
  getElementById: id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
});
globalThis.document = doc;
globalThis.window = Object.assign(new EventTarget(), { isSecureContext: true, DeviceOrientationEvent: function () {}, matchMedia: () => ({ matches: false }) });
globalThis.screen = { orientation: Object.assign(new EventTarget(), { angle: 0 }) };
globalThis.innerWidth = 1280; globalThis.innerHeight = 720;
globalThis.sessionStorage = { setItem() {}, getItem() { return null; } };
const { TouchControls, lateralTilt, tiltSteering, dragSteering, normalizeAngle } = await import('../js/touch.js');
const { Input, HumanController, SCHEMES } = await import('../js/input.js');
const { Game } = await import('../js/game.js');
const { UI } = await import('../js/ui.js');
const { Car } = await import('../js/car.js');
const { Track } = await import('../js/track.js');
const wallTrack = Object.assign(Object.create(Track.prototype), { width: 24, waypoints: [{ x: 0, z: 0 }], _normals: [{ nx: 1, nz: 0 }], branches: [], _nearestIdx: () => 0 });
const wallCar = { position: { x: 11, z: 0 }, vel: { x: 20, z: 60 } };
Track.prototype.constrain.call(wallTrack, wallCar);
assert.equal(wallCar.position.x, 10.5);
assert.equal(wallCar.vel.x, 0);
assert(wallCar.vel.z > 0 && wallCar.vel.z < 60, 'wall contact removes tangent speed through friction');
const rpmCar = new Car();
rpmCar.rpm = 900; assert.equal(rpmCar.rev(), 0);
rpmCar.rpm = 7600; assert.equal(rpmCar.rev(), 1);
rpmCar.reset(); assert.equal(rpmCar.rpm, 900);
rpmCar.dispose();
console.log('PASS wall collision friction, RPM audio mapping and reset');
const { ChaseCamera } = await import('../js/camera.js');
const { FullscreenControl } = await import('../js/fullscreen.js');

for (const [angle, beta, gamma] of [[0, 0, 20], [90, 20, 0], [180, 0, -20], [270, -20, 0], [-90, -20, 0], [450, 20, 0]]) {
  const right = lateralTilt(beta, gamma, angle), left = lateralTilt(-beta, -gamma, angle);
  assert(tiltSteering(right, 0) < 0, `screen-right tilt must turn right at ${angle}`);
  assert(tiltSteering(left, 0) > 0, `screen-left tilt must turn left at ${angle}`);
  assert.equal(tiltSteering(right, 0, true), -tiltSteering(right, 0));
}
assert.equal(normalizeAngle(359), -1);
assert(Math.abs(tiltSteering(-179, 179)) < 0.1, 'crossing beta wrap must not jump to full lock');
assert.equal(tiltSteering(1, 0), 0); assert.equal(lateralTilt(NaN, 0, 90), null);
assert.equal(lateralTilt(0, Infinity, 90), null);
assert.equal(dragSteering(-1000, 152), 1); assert.equal(dragSteering(1000, 152), -1);
// Hold a constant wheel angle while reclining the display, then cross
// vertical where DeviceOrientation switches Euler representations.
for (const direction of [1, -1]) {
  for (const turn of [-36, -20, 0, 20, 36]) {
    const d = Math.PI / 180;
    for (const pitch of [20, 25, 30, 45, 89.9, 90, 90.1, 100]) {
      const beta = Math.asin(Math.sin(pitch*d) * Math.sin(turn*d)) / d;
      const gamma = -Math.atan2(Math.sin(pitch*d) * Math.cos(turn*d), Math.cos(pitch*d)) / d;
      const b = pitch <= 90 ? beta : (beta < 0 ? -180 : 180) - beta;
      const g = pitch <= 90 ? gamma : gamma + 180;
      const roll = lateralTilt(direction*b, direction*g, direction*90);
      assert(Math.abs(roll - turn) < 1e-6, `wheel roll ${turn} at pitch ${pitch}, direction ${direction}`);
    }
  }
}
assert.equal(lateralTilt(0, 0, 0), 0);
assert(Math.abs(lateralTilt(0, 15, 0) - 15) < 1e-6, 'flat grip uses lean');
console.log('PASS tilt: explicit left/right across 6 rotations, single inversion, deadzone, wrap, invalid data');

const touch = new TouchControls();
fire(touch._wheel, 'pointerdown', { pointerId: 1, clientX: 100, button: 0 });
fire(touch._wheel, 'pointermove', { pointerId: 1, clientX: 1000 });
assert.equal(touch.steer, -1, 'captured drag outside the wheel still steers');
fire(touch._wheel, 'lostpointercapture', { pointerId: 1 }); assert.equal(touch.steer, 0);
fire(touch._wheel, 'pointerdown', { pointerId: 2, clientX: 100, button: 0 });
fire(touch._wheel, 'pointermove', { pointerId: 2, clientX: 30 }); assert.equal(touch.steer, 1);
fire(touch._wheel, 'pointercancel', { pointerId: 2 }); assert.equal(touch.steer, 0);
const pedal = touch._root.querySelectorAll('[data-btn]').find(b => b.dataset.btn === 'throttle');
for (const id of [3, 4]) fire(pedal, 'pointerdown', { pointerId: id, button: 0 });
fire(pedal, 'pointerup', { pointerId: 3 }); assert.equal(touch.throttle, 1);
fire(window, 'blur'); assert.equal(touch.throttle, 0); assert.equal(touch.steer, 0);
fire(pedal, 'pointerdown', { pointerId: 5, button: 0 });
doc.hidden = true; fire(doc, 'visibilitychange'); doc.hidden = false; assert.equal(touch.throttle, 0);
touch.setTilt(true); touch._handleTilt({ beta: 0, gamma: 0 }); touch._handleTilt({ beta: 0, gamma: 25 });
assert(touch.steer < 0);
screen.orientation.angle = 90; fire(screen.orientation, 'change');
touch._handleTilt({ beta: 30, gamma: 0 }); assert.equal(touch.steer, 0, 'rotation recalibrates');
touch._handleTilt({ beta: 10, gamma: 0 }); assert(touch.steer > 0);
assert(Math.abs(lateralTilt(179, -89, 90)-1)<.001, 'vertical grip must not cause full lock');
touch.setRange(18);
touch._handleTilt({ beta: 0, gamma: 0 });
fire(touch._wheel,'pointerdown',{pointerId:11,clientX:90,button:0});
fire(touch._wheel,'pointermove',{pointerId:11,clientX:200});
touch._handleTilt({beta: 15, gamma: 0});
assert.equal(touch.steer,-1,'thumb overrides sensor');
fire(touch._wheel,'pointerup',{pointerId:11});
assert(touch.steer>0,'release restores sensor');
{ // ◀ ▶ answer at once, with extra lock; release is instant.
  touch._press('left', true); assert.equal(touch.steer, 1.4, 'arrow steers fully at once');
  assert.equal(touch.gripAssist, 1.3, 'phone turns get extra grip');
  touch._press('left', false); touch._press('right', true);
  assert.equal(touch.steer, -1.4, 'changing direction is instant');
  touch._press('handbrake', true); assert.equal(touch.steer, -1, 'handbrake drift keeps normal lock');
  assert.equal(touch.gripAssist, 1, 'handbrake drift keeps stock grip');
  touch._press('handbrake', false); touch._press('right', false);
}
touch.setVisible(false); touch._handleTilt({ beta: 80, gamma: 0 }); assert.equal(touch.steer, 0);
touch.setVisible(true); touch.setTilt(false);
window.DeviceOrientationEvent.requestPermission = async () => 'denied';
await touch.toggleTilt(); assert.equal(touch.tiltEnabled, false);
delete window.DeviceOrientationEvent.requestPermission;
touch.dispose();
console.log('PASS touch: captured outside drag, cancellation, lost capture, multi-touch pedals, blur, hidden page, rotation, pause, permission denial');

const input = new Input(), keyboard = new HumanController(input, SCHEMES.wasd);
fire(window, 'keydown', { code: 'KeyA' }); assert.equal(keyboard.steer, 1);
input.clear(); fire(window, 'keydown', { code: 'KeyD' }); assert.equal(keyboard.steer, -1);
fire(window, 'keydown', { code: 'KeyW' }); assert.equal(keyboard.throttle, 1);
fire(window, 'blur'); input.beginFrame(); assert.equal(keyboard.throttle, 0); assert.equal(keyboard.steer, 0);
assert.equal(input.justPressed('KeyW'), false);
console.log('PASS desktop: WASD sign conventions and focus cleanup unchanged');

// Test the actual loop suspension gate and menu methods, using real lap/countdown logic.
const game = Object.create(Game.prototype);
const car = new Car({ spec: CARS[0] }); car.isPlayer = true; car.position.set(100, 0, 0);
const track = { waypoints: Array.from({ length: 16 }, (_, i) => ({ x: Math.cos(i / 16 * Math.PI * 2) * 100, z: Math.sin(i / 16 * Math.PI * 2) * 100 })) };
Object.assign(game, { input, players: [{ car, camera: new ChaseCamera(1) }], ais: [], race: new Race(), paused: false, portraitBlocked: false, audio: { engine() {} }, clock: { getDelta: () => 0.03 }, totalLaps: 1, inMainMenu: false, mode: 'single', _timeScale: 1 });
game.race.setup(track, 1, [car]);
const ui = Object.create(UI.prototype); game.ui = ui;
ui.game = game; ui.menu = new Element(); ui.finish = new Element(); ui.menu.classList.add('hidden');
ui.menu.childrenBySelector.set('.panel', new Element()); ui.refresh = () => {};
game._setupRace = () => game.race.setup(track, game.totalLaps, [car]);
let drawsPaused = 0, advances = 0;
game._render = () => drawsPaused++;
game._update = dt => { advances++; game.race.update(dt); };
for (let repeat = 0; repeat < 3; repeat++) {
  drawsPaused = 0;
  ui.open(); const remaining = game.race.countdown, time = game.race.time;
  for (let frame = 0; frame < 100; frame++) game._loop();
  assert.equal(game.race.countdown, remaining); assert.equal(game.race.time, time); assert.equal(advances, 0);
  assert(drawsPaused > 0 && drawsPaused <= 37);
  const count = drawsPaused;
  ui.close(); game._loop(); assert.equal(drawsPaused, count + 1); assert(game.race.countdown < remaining); advances = 0;
}
game.race.phase = 'racing'; ui.open(); const raceTime = game.race.time;
game.setLaps(2); assert.equal(game.paused, true, 'lap selection must not unpause');
assert.equal(game.race.phase, 'countdown'); game._loop(); assert.equal(game.race.countdown, 3);
ui.close(); game.race.phase = 'racing';
for (const i of [4, 8, 12, 0, 4, 8, 12, 0]) {
  car.position.set(track.waypoints[i].x, 0, track.waypoints[i].z); game._loop();
}
assert.equal(game.race.phase, 'finished'); assert.equal(game.race.entryOf(car).lap, 2);
ui.open(); ui.close(); assert(!ui.finish.classList.contains('hidden'), 'finished results return after menu');
game.exitToMenu(); assert(game.paused && game.inMainMenu); assert.equal(game.race.countdown, 3);
game._loop(); assert.equal(game.race.countdown, 3); ui.close(); assert.equal(game.inMainMenu, false);
game.portraitBlocked = true; const before = game.race.countdown; game._loop(); assert.equal(game.race.countdown, before);
game.portraitBlocked = false; doc.hidden = true; game._loop(); doc.hidden = false; assert.equal(game.race.countdown, before);
assert.equal(Game.prototype.isSuspended.call({ paused: true }), true);
console.log('PASS menu: repeated countdown pause/resume, active race, lap settings, lap completion, results, exit/start, portrait and hidden-page suspension');

{ // AI difficulty: the real setAIDifficulty on a stub game, with a fake localStorage we can inspect.
  const saved = new Map(), calls = [];
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const useStorage = (value) => Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value });
  useStorage({ setItem: (k, v) => saved.set(k, String(v)), getItem: (k) => saved.get(k) ?? null });
  const fake = { aiDifficulty: 'normal', mode: 'single', ui: { refresh: () => calls.push('refresh') },
    _spawnCars: () => calls.push('spawn'), _setupRace: () => calls.push('setup'), _resize: () => calls.push('resize') };
  const set = (id) => Game.prototype.setAIDifficulty.call(fake, id);
  set('hard');
  assert.equal(fake.aiDifficulty, 'hard'); assert.equal(saved.get('nsr.difficulty'), 'hard');
  assert.deepEqual(calls, ['spawn', 'setup', 'resize', 'refresh'], 'SINGLE: a new difficulty respawns the grid');
  calls.length = 0;
  for (const bad of ['hard', 'toString', '__proto__', 'HARD', 'bogus', undefined, null]) set(bad);
  assert.equal(fake.aiDifficulty, 'hard'); assert.equal(saved.get('nsr.difficulty'), 'hard');
  assert.deepEqual(calls, [], 'same or unknown ids are ignored');
  fake.mode = 'coop'; set('easy');
  assert.equal(fake.aiDifficulty, 'easy'); assert.equal(saved.get('nsr.difficulty'), 'easy');
  assert.deepEqual(calls, ['refresh'], 'COOP: no AI rivals, so no respawn');
  useStorage({ setItem() { throw new Error('quota'); }, getItem: () => null });
  calls.length = 0; fake.mode = 'single'; set('normal');
  assert.equal(fake.aiDifficulty, 'normal');
  assert.deepEqual(calls, ['spawn', 'setup', 'resize', 'refresh'], 'a storage failure must not block the change');
  if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage); else delete globalThis.localStorage;
  console.log('PASS difficulty: setAIDifficulty validates ids, saves the choice, survives storage errors, respawns only in SINGLE');
}

// Exercise the real post passes with a recording renderer. A slow frame sample
// must never change a manually selected mode or downscale the scene.
{
  const { RENDER_MODES } = await import('../js/quality.js');
  const { createBloom } = await import('../js/post.js');
  assert.deepEqual(RENDER_MODES, ['fast', 'mixed', 'full']);
  const draws = [];
  const renderer = {
    shadowMap: {}, domElement: { width: 960, height: 540 }, autoClear: true,
    getSize: v => v.set(960, 540), getPixelRatio: () => 1,
    getRenderTarget() { return this.target; }, setRenderTarget(t) { this.target = t; },
    clear() {}, render() { draws.push(this.target); },
  };
  const g = Object.assign(Object.create(Game.prototype), {
    renderer, qualityId: 'ultra', _syncBloom() {}, isSuspended: () => false,
    resolutionChosen: true, autoRes: { reset() {} }, _resize() {},
    ui: { refresh() {}, showResolution() {}, meter: {}, lastRate: {} },
  });
  for (const mode of RENDER_MODES) {
    g.setRenderMode(mode);
    g.setRenderMode('auto');
    for (let i = 0; i < 100; i++) g._sampleFrames(1/20);
    assert.equal(g.renderMode, mode);
    assert.ok(g.ui.meter.textContent.endsWith(mode.toUpperCase()));
    assert.equal(renderer.shadowMap.enabled, mode === 'full');
    if (mode === 'fast') continue;
    const mixed = mode === 'mixed';
    const post = await createBloom(renderer, new THREE.Scene(), { cinematic:true, mixed });
    draws.length = 0;
    post.setSize(960, 540);
    post.setNight(1);
    post.render(new THREE.PerspectiveCamera());
    assert.deepEqual([draws[0].width, draws[0].height, draws[0].samples], [960, 540, mixed ? 0 : 4]);
    assert.equal(draws.length - 1, mixed ? 6 : 13);
    assert.equal(draws.at(-1), null);
    assert.equal(renderer.autoClear, true);
    draws.length = 0;
    Object.assign(renderer.domElement, { width:1910, height:915 });
    post.setSize(1910, 915);
    post.render(new THREE.PerspectiveCamera());
    assert.deepEqual([draws[0].width, draws[0].height], [1910, 915]);
    const brightPixels = draws[1].width * draws[1].height;
    assert(brightPixels > 0 && brightPixels <= (mixed ? 131000 : 294000));
    Object.assign(renderer.domElement, { width:960, height:540 });
    post.dispose();
  }
  const compact = await createBloom(renderer, new THREE.Scene(), { cinematic:true, compactGlow:true });
  Object.assign(renderer.domElement,{width:1600,height:900});
  compact.setSize(1600,900);
  draws.length = 0;
  const phases = [];
  compact.render(new THREE.PerspectiveCamera(), 1/60, {section:key=>phases.push(key)});
  assert.deepEqual(phases,['bloom','grade']);
  assert.deepEqual([draws[0].width,draws[0].height,draws[0].samples],[1600,900,4]);
  assert.deepEqual([draws[1].width,draws[1].height],[480,270]);
  assert.equal(draws.length,14);
  compact.dispose();
  console.log('PASS rendering: fixed modes, scene resolution, shadows, MSAA and post passes');
}

const sizes = [];
game.resolutionChosen = true; // a picked resolution must be used exactly
game.renderer = { setSize: (...args) => sizes.push(args) };
window.visualViewport = { width: 844, height: 390 }; game._resize();
assert.deepEqual(sizes.at(-1), [844, 390, false]);
window.visualViewport = {width:1910,height:915};
for (const [percent,x,y] of [[85,1624,778],[70,1337,641],[60,1146,549],[100,1910,915]]) {
  game.resolution=percent; game._resize();
  assert.deepEqual(sizes.at(-1), [x,y,false]);
  assert.equal(game.players[0].camera.cam.aspect,1910/915);
}
window.visualViewport = {width:844,height:390}; game._resize(); assert.equal(game.players[0].camera.cam.aspect, 844 / 390);
game.mode = 'coop'; window.visualViewport = { width: 390, height: 844 }; game._resize();
assert.equal(game.players[0].camera.cam.aspect, 195 / 844);
delete window.visualViewport;
console.log('PASS viewport: mobile landscape/portrait renderer dimensions and split-screen camera aspect');

const fsDoc = Object.assign(new EventTarget(), { documentElement: {}, fullscreenEnabled: true, fullscreenElement: null });
fsDoc.documentElement.requestFullscreen = async opts => { assert.equal(opts.navigationUI, 'hide'); fsDoc.fullscreenElement = fsDoc.documentElement; fire(fsDoc, 'fullscreenchange'); };
fsDoc.exitFullscreen = async () => { fsDoc.fullscreenElement = null; fire(fsDoc, 'fullscreenchange'); };
const button = new Element(), status = new Element(); let resizeCount = 0;
const fs = new FullscreenControl(button, status, () => resizeCount++, fsDoc);
await fs.toggle(); assert.equal(button.textContent, 'EXIT FULLSCREEN'); assert.equal(button['aria-pressed'], 'true');
await fs.toggle(); assert.equal(button.textContent, 'FULLSCREEN');
const oldScreen = Object.getOwnPropertyDescriptor(globalThis, 'screen');
const locks = [], setLock = (lock) => Object.defineProperty(globalThis, 'screen', { configurable: true, value: { orientation: { lock } } });
setLock(async (o) => { locks.push(o); });
await fs.toggle(); assert.deepEqual(locks, ['landscape']); await fs.toggle(); assert.equal(locks.length, 1);
for (const refuse of [async () => { throw new Error('No'); }, () => { throw new Error('No'); }]) {
  setLock(refuse); await fs.toggle(); assert.equal(button.textContent, 'EXIT FULLSCREEN'); assert.equal(status.textContent, ''); await fs.toggle();
}
if (oldScreen) Object.defineProperty(globalThis, 'screen', oldScreen); else delete globalThis.screen;
console.log('PASS landscape: locked in fullscreen on phones, and a refusal never blocks fullscreen');
fsDoc.documentElement.requestFullscreen = async () => { throw new Error('Refused'); };
await fs.toggle(); assert.match(status.textContent, /refused/); assert.equal(button.disabled, false);
fsDoc.documentElement.requestFullscreen = undefined; await fs.toggle(); assert.match(status.textContent, /unavailable/);
assert(resizeCount >= 3); fs.dispose();
console.log('PASS fullscreen: enter/exit, browser event synchronization, rejection, unsupported fallback, resize callbacks');

for (const spec of CARS) {
  const vehicle = new Car({ spec }), camera = new ChaseCamera(16 / 9);
  camera.update(vehicle, 1 / 60); assert.equal(camera.mode, 'far'); assert.equal(camera._back, 9);
  const farPosition = camera.cam.position.clone(); camera.setMode('close'); camera.update(vehicle, 1 / 60);
  assert(camera.cam.position.distanceTo(farPosition) < 0.8, 'switch must interpolate');
  for (let frame = 0; frame < 180; frame++) camera.update(vehicle, 1 / 60);
  assert(camera.cam.position.distanceTo(vehicle.position) < farPosition.distanceTo(vehicle.position));
  camera.setMode('cockpit');
  for (let frame = 0; frame < 180; frame++) camera.update(vehicle, 1 / 60);
  assert(camera.hideCarBody && camera.interior.visible);
  for (let frame = 0; frame < 600; frame++) {
    stepVehicle(vehicle, { throttle: 1, brake: 0, steer: Math.sin(frame / 60) * 0.8, handbrake: frame > 200 && frame < 260, nos: frame < 90 }, 1 / 60);
    if (frame % 120 === 0) camera.addShake(1);
    camera.update(vehicle, 1 / 60, vehicle.nosActive);
    assert(camera.cam.position.y >= 1.05);
    const delta = camera.cam.position.clone().sub(vehicle.position);
    assert(Math.hypot(delta.x, delta.z) < 0.6, 'driver camera must stay attached in turns/drift');
    assert(camera.cam.getWorldDirection(new THREE.Vector3()).dot(new THREE.Vector3(Math.sin(vehicle.heading), 0, Math.cos(vehicle.heading))) > 0.99);
    assert([...camera.cam.position, ...camera.cam.quaternion].every(Number.isFinite));
  }
  camera.resize(390 / 844); assert.equal(camera.cam.aspect, 390 / 844);
  camera.setMode('far'); for (let i = 0; i < 180; i++) camera.update(vehicle, 1 / 60);
  assert(!camera.hideCarBody && !camera.interior.visible);
  camera.dispose(); vehicle.dispose();
}
input.dispose(); car.dispose(); game.players[0].camera.dispose();
console.log('PASS cameras: all cars, stationary/moving switches, close framing, driver seat attachment, corners, drift, impact shake, resize, far restoration');
console.log('Mobile/menu/camera regression checks passed; browser/device checks remain separate.');
