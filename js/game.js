// Game orchestrator: renderer, scene, world, track, cars, cameras, input, race, UI, audio,
// effects, radar, and the loop.
//
// Modes: single (you + 3 gear-handicapped AI) and coop (2 humans, split-screen).
// Wired here: the 4-speed gearbox, nitrous, a speedbreaker-style slow-mo, lap/checkpoint
// race with countdown, track-boundary enforcement, selectable maps and lap counts, the
// Most-Wanted radar, the ESC menu, procedural audio and the particle/skid effects.

import * as THREE from 'three';
import { createGpuMeter } from './gpu-meter.js';
import { RoadMirror } from './road-mirror.js';
import { hostContacts, receiveContacts, acceptState, motion } from './net-contacts.js';
import { World } from './world.js';
import { FreeCity } from './free-city.js';
import { Track } from './track.js';
import { Car } from './car.js';
import { setHeroBody } from './hero-body.js';
import { prepareRival, updateRival } from './car-lod.js';
import { ChaseCamera, CAMERA_MODES } from './camera.js';
import { FullscreenControl } from './fullscreen.js';
import { Input, HumanController, SCHEMES } from './input.js';
import { AIController, AI_DIFFICULTY } from './ai.js';
import { stepVehicle, resolveCarCollisions } from './physics.js';
import { CARS, carById } from './cars.js';
import { Race, DriftChain, formatTime, loadBest, saveBest } from './race.js';
import { MAPS } from './maps.js';
import { UI } from './ui.js';
import { TIMES, timeById, detectSystemTime, watchSystemTime } from './timeofday.js';
import { haptic, setHaptics, hapticsSupported } from './haptics.js';
import { qualityById, detectQuality, QUALITY_LIST, RENDER_MODES, RESOLUTION_STEPS, renderSize } from './quality.js';
import { AutoResolution } from './autores.js';
import { createBloom } from './post.js';
import { TouchControls, isTouchDevice } from './touch.js';
import { GameAudio } from './audio.js';
import { Soundscape } from './ambience.js';
import { Particles, SkidMarks } from './effects.js';
import { Rain } from './weather.js';
import { Minimap } from './minimap.js';
import { clamp, damp } from './utils.js';
import { Net } from './net.js';

const P1_COLOR = 0xff2d6b;
const P2_COLOR = 0x3fa9ff;
const AI_COLORS = [0x22e3ff, 0xffd23f, 0x8aff6b];
const SLOWMO_SCALE = 0.42;
const SB_DRAIN = 42;   // speedbreaker meter % per second
const SB_REFILL = 11;
const PHYSICS_STEP = 1 / 120;   // max integration step: keeps fast cars from tunnelling

export class Game {
  constructor(canvas) {
    // Some phones refuse a 'high-performance' context (GPU blocklist, low memory,
    // after a GPU reset). Fall back to plainer requests before giving up.
    const tries = [
      { antialias: false, powerPreference: 'high-performance' },
      { antialias: false },
      { antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: false, depth: true, stencil: false },
    ];
    let lastErr;
    for (const opts of tries) {
      try { this.renderer = new THREE.WebGLRenderer({ canvas, ...opts }); break; }
      catch (e) { lastErr = e; console.warn('WebGL context failed with', opts, e); }
    }
    if (!this.renderer) throw lastErr;
    // Phones can take the GPU away (memory, app switching). Pause instead of racing on blind.
    this.renderer.domElement.addEventListener('webglcontextlost', () => this.ui?.open());
    this.renderer.domElement.addEventListener('webglcontextrestored', () => this._resize());
    // Full uses 4x MSAA in its scene target. Fast and Mixed skip multisampling.
    this.renderMode = 'fast';
    this.showFps = true;
    this.resolution = 100;
    // Follows the frame rate until the player picks a resolution themselves.
    this.autoRes = new AutoResolution(RESOLUTION_STEPS);
    this.resolutionChosen = false;
    try {
      let saved = Number(localStorage.getItem('nsr-resolution'));
      if (saved === 50) saved = 60;
      if (RESOLUTION_STEPS.includes(saved)) { this.resolution = saved; this.resolutionChosen = true; }
      const mode = localStorage.getItem('nsr-render-mode');
      if (RENDER_MODES.includes(mode)) this.renderMode = mode;
      this.showFps = localStorage.getItem('nsr-fps') !== 'off';
      if (mode === 'auto') localStorage.setItem('nsr-render-mode', this.renderMode);
    } catch {}
    this._resetSample();
    this.qualityId = detectQuality();
    const q = qualityById(this.qualityId);
    this.renderer.shadowMap.enabled = q.shadows && this.renderMode === 'full';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;

    this.scene = new THREE.Scene();
    this.world = new World(this.scene, this.qualityId);
    this.input = new Input();
    this.race = new Race();
    this.race.onLap = (e) => this._onLap(e);
    this.race.onKnockout = (e, left) => this._onKnockout(e, left);

    this.audio = new GameAudio();
    this.soundscape = new Soundscape(this.audio);
    const unlock = () => this.audio.init();
    window.addEventListener('keydown', unlock, { once: true });
    window.addEventListener('pointerdown', unlock, { once: true });

    this.particles = new Particles(this.scene, q.particles);
    this.skids = new SkidMarks(this.scene, q.skidMarks);
    this.rain = new Rain(this.scene);
    this.minimap = new Minimap(document.getElementById('radar-canvas'));

    this.players = [];
    this.ais = [];
    this.mode = 'single';
    this.remotes = []; this.roster = []; this.round = 0; this.netStatus = ''; this.net = new Net(); this._bindNet();
    this.mapIndex = 0;
    this.lapsOverride = null;
    this.totalLaps = MAPS[0].laps;
    // Follow the device theme like a website does, until the player picks a time.
    this.timeAuto = true;
    this.timeId = detectSystemTime();
    this._stopWatchingTheme = watchSystemTime((id) => {
      if (this.timeAuto) { this.timeId = id; this._applyTime(); this.ui?.refresh(); }
    });

    // car selection + customisation (set from the garage screen)
    this.p1Car = CARS[0].id;
    this.p2Car = CARS[1].id;
    this.p1Style = { paint: P1_COLOR, accent: 0x22e3ff, wheels: 'split5', glow: 0x22e3ff };
    this.p2Style = { paint: P2_COLOR, accent: 0xffffff, wheels: 'mesh', glow: 0x3fa9ff };

    this.paused = false;
    this.inMainMenu = false;
    this.portraitBlocked = false;
    this.cameraMode = 'close';
    try {
      const saved = sessionStorage.getItem('nsr-camera-mode');
      if (CAMERA_MODES.some(m => m.id === saved)) this.cameraMode = saved;
    } catch { /* Storage can be unavailable in private/embedded contexts. */ }
    // AI difficulty (menu): remembered between visits; NORMAL is the tuned default.
    this.aiDifficulty = 'normal';
    try {
      const d = localStorage.getItem('nsr.difficulty');
      if (Object.hasOwn(AI_DIFFICULTY, d)) this.aiDifficulty = d;
    } catch { /* private mode */ }
    // GEARBOX (menu / G key): MANUAL = up-shift yourself with E (down-shifts are automatic), AUTO = the box shifts for you.
    this.gearSettings = { autoShift: false };
    try {
      if (localStorage.getItem('nsr.gearbox') === 'auto') this.gearSettings.autoShift = true;
    } catch { /* private mode */ }
    this._finishShown = false;
    this._lastCount = 99;
    this._timeScale = 1;

    this.dom = {
      hud: document.getElementById('hud'),
      p1box: document.getElementById('p1-speed'),
      p1speed: document.querySelector('#p1-speed .val'),
      p1gear: document.getElementById('p1-gear'),
      p1shift: document.getElementById('p1-shift'),
      p1nos: document.getElementById('p1-nos'),
      p2box: document.getElementById('p2-speed'),
      p2speed: document.querySelector('#p2-speed .val'),
      p2gear: document.getElementById('p2-gear'),
      p2shift: document.getElementById('p2-shift'),
      p2nos: document.getElementById('p2-nos'),
      lap: document.getElementById('lap'),
      laps: document.getElementById('laps'),
      pos: document.getElementById('pos'),
      cars: document.getElementById('cars'),
      time: document.getElementById('time'),
      countdown: document.getElementById('countdown'),
      speedLines: document.getElementById('speed-lines'),
      drift: document.getElementById('drift-meter'),
      driftText: document.getElementById('drift-text'),
    };

    // Use the same scale artwork, but each car drives its own needle.
    this.dom.p2box.prepend(this.dom.p1box.querySelector('.bay-scale').cloneNode(true));

    // On a touch device the on-screen controls become player 1's input. They implement
    // the same controller interface, so nothing downstream changes.
    this.hapticsOn = true;
    this.hapticsAvailable = hapticsSupported();
    this.touch = isTouchDevice() ? new TouchControls({
      onGear: auto => this.setGearbox(auto ? 'auto' : 'manual'),
    }) : null;
    if (this.touch) {
      document.body.classList.add('touch-device');
      try { this.touch.setAutoShift(localStorage.getItem('nsr.gearbox') !== 'manual'); } catch {}
      this.gearSettings.autoShift = this.touch.autoShift;
      this._watchOrientation();
    }

    this.ui = new UI(this);

    this._onResize = () => this._resize();
    window.addEventListener('resize', this._onResize);
    window.visualViewport?.addEventListener('resize', this._onResize);
    screen.orientation?.addEventListener('change', this._onResize);
    this.fullscreen = new FullscreenControl(document.getElementById('fullscreen-button'), document.getElementById('display-status'), this._onResize);
    this._onSuspend = () => this.ui.open();
    window.addEventListener('blur', this._onSuspend);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this._onSuspend(); });
    this.clock = new THREE.Clock();
    this._loop = this._loop.bind(this);

    const params = new URLSearchParams(window.location.search);
    this.compactGlow = params.get('glow') !== 'wide';
    if (params.get('gpu') === '1') {
      this.gpuMeter = createGpuMeter(this.renderer);
      this.showFps = true;
      this.ui.meter.hidden = false;
    }
    const circuit = params.get('circuit');
    const previewTime = params.get('time');
    if (TIMES.some(t => t.id === previewTime)) { this.timeAuto = false; this.timeId = previewTime; }
    const startMap = MAPS.findIndex(m => m.name.toLowerCase().replaceAll(' ', '-') === circuit);
    if (circuit === 'prism-bay' && !this.touch) this.mode = 'free';
    if (this.mode === 'free' && params.get('bay') === 'max') this._bayProfile(true);
    this.loadMap(Math.max(0, startMap));
    this._syncBloom();
  }

  // Reuse a matching pipeline across quality changes. A later selection always
  // wins, even if a previous dynamic import has not resolved yet.
  _syncBloom() {
    const q = qualityById(this.qualityId);
    const cinematic = !!q.ultra, mixed = this.renderMode === 'mixed';
    const key = q.bloom && this.renderMode !== 'fast' ? this.renderMode + ':' + cinematic : null;
    if (key === this._bloomKey) return;
    this._bloomKey = key;
    const token = this._bloomToken = (this._bloomToken || 0) + 1;
    this.bloom?.dispose();
    this.bloom = null;
    if (!key) return;
    createBloom(this.renderer, this.scene, { cinematic, mixed, compactGlow: this.compactGlow }).then((b) => {
      if (token !== this._bloomToken) { b.dispose(); return; }
      this.bloom = b;
      b.setNight(timeById(this.timeId).nightLevel,!!this.track?.free);
      this._resize();
    }).catch((e) => {
      if (token !== this._bloomToken) return;
      this._bloomKey = null;
      console.warn('bloom unavailable', e);
    });
  }

  // ---------- setup ----------
  // `specId` picks the vehicle from the catalogue; `style` is the player's customisation.
  _mk(specId, style, idxOffset, lateral, isPlayer) {
    const car = new Car({ spec: carById(specId), style });
    car.isPlayer = isPlayer;
    if(isPlayer && this.track?.free) this.track.fitBayCar(car);
    // Local drivers keep their Blender models at every distance and quality.
    if (isPlayer) setHeroBody(car, true);
    else prepareRival(car, qualityById(this.qualityId));
    car._skidLast = null; car._smokeT = 0; car._wasBraking = false;
    car._hitCd = 0; car._prevStage = undefined; car._handbrake = false;
    car._wasNos = false; car.sb = 100; car.driftScore = 0;
    const pose = this.track.poseAt(idxOffset, lateral);
    car.setSpawn(pose.x, pose.z, pose.heading);
    this.scene.add(car.group);
    return car;
  }

  _removeCars() {
    for (const p of this.players) {
      this.scene.remove(p.car.group, p.camera.cam); p.car.dispose(); p.camera.dispose();
    }
    for (const a of this.ais) { this.scene.remove(a.car.group); a.car.dispose(); }
    for (const r of this.remotes || []) { this.scene.remove(r.car.group); r.car.dispose(); }
    this.remotes = [];
    this.players = [];
    this.ais = [];
  }

  _spawnCars() {
    this._removeCars();
    const n = this.track.waypoints.length;

    const keys = this.mode === 'coop' ? SCHEMES.wasd : SCHEMES.solo;
    const p1Control = this.touch || new HumanController(this.input, keys, this.gearSettings);

    if (this.mode === 'online') {
      // Use the same grid order on every device, including after a seat was vacated.
      this.roster.forEach(({slot,car,style},i)=>{
        const mine=slot===this.net.slot;
        const vehicle=this._mk(car,style,-2*Math.floor(i/2),i%2 ? 5 : -5,mine);
        vehicle.seat=slot;
        if (mine) this.players.push({car:vehicle,control:p1Control,camera:new ChaseCamera(1,this.cameraMode)});
        else this.remotes.push({slot,car:vehicle,buf:[]});
      });
      this.dom.hud.classList.remove('coop');
    } else if (this.mode === 'free') {
      const car=this._mk(this.p1Car,this.p1Style,0,0,true);
      this.players.push({car,control:p1Control,camera:new ChaseCamera(1,this.cameraMode)});
      this.dom.hud.classList.remove('coop');
    } else if (this.mode === 'coop') {
      const c1 = this._mk(this.p1Car, this.p1Style, 0, -5, true);
      const c2 = this._mk(this.p2Car, this.p2Style, 0, 5, true);
      this.players.push({ car: c1, control: p1Control, camera: new ChaseCamera(1, this.cameraMode) });
      this.players.push({ car: c2, control: new HumanController(this.input, SCHEMES.arrows, this.gearSettings), camera: new ChaseCamera(1, this.cameraMode) });
      this.dom.hud.classList.add('coop');
    } else {
      const c1 = this._mk(this.p1Car, this.p1Style, 0, -5, true);
      this.players.push({ car: c1, control: p1Control, camera: new ChaseCamera(1, this.cameraMode) });
      // Grid alongside the player: three racing-line AIs with their own personalities.
      const styles = [...CARS];
      for (let i = styles.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [styles[i], styles[j]] = [styles[j], styles[i]];
      }
      const grid = [
        { idxOffset: 0, lateral: 5, personality: { aggression: 0.3, consistency: 0.95 } },
        { idxOffset: -3, lateral: -5, personality: { aggression: 0.6, consistency: 0.85 } },
        { idxOffset: -3, lateral: 5, personality: { aggression: 0.85, consistency: 0.75 } },
      ];
      const others = () => this._allCars().map((o) => o.car);
      const rivals = () => this.players.map((p) => p.car);
      for (let i = 0; i < grid.length; i++) {
        const g = grid[i];
        const car = this._mk(styles[i].id, {}, g.idxOffset, g.lateral, false);
        const startIdx = ((g.idxOffset % n) + n) % n;
        this.ais.push({ car, control: new AIController(car, this.track.waypoints, {
          startIdx, normals: this.track._normals, width: this.track.width,
          difficulty: this.aiDifficulty || 'normal', personality: g.personality, others, rivals,
          peers: () => this.ais.map((a) => a.control),   // running order -> human-like mistakes
        }) });
      }
      this.dom.hud.classList.remove('coop');
    }
    const night = timeById(this.timeId).nightLevel;
    for (const [index, p] of this.players.entries()) {
      p.car.nightLevel = night; this.scene.add(p.camera.cam); p.camera.update(p.car, 0.25);
      p.camera.interior.traverse(o => o.layers.set(index + 1));
      p.camera.cam.layers.enable(index + 1); // each split-screen camera sees only its cabin
    }
    for (const a of this.ais) a.car.nightLevel = night;
    for (const r of this.remotes || []) r.car.nightLevel = night;
  }

  _allCars() {
    return [
      ...this.players.map((p) => ({ car: p.car, color: '#ffffff', isPlayer: true })),
      ...this.ais.map((a, i) => ({ car: a.car, color: '#' + AI_COLORS[a.slot ?? i].toString(16).padStart(6, '0'), isPlayer: false })),
      ...(this.remotes || []).map((r,i)=>({car:r.car,color:['#ff3df0','#ffb532','#55ff95'][i],isPlayer:false})),
    ];
  }

  _setupRace() {
    const cars = [...this.players.map((p) => p.car), ...this.ais.map((a) => a.car)];
    for (const r of this.remotes || []) cars.push(r.car);
    this.ais.forEach((a, i) => { a.slot ??= i; }); // map colour stays with its car after a knockout
    this.race.setup(this.track, this.totalLaps, cars, { knockout: this.mode === 'knockout' });
    for (const p of this.players) p.chain = this.track.drift ? new DriftChain() : null;
    this.recordKey = MAPS[this.mapIndex].recordKey ?? this.track.name;
    this.bestLap = this.track.free ? 0 : loadBest(this.recordKey);
    if (this.track.free) {
      this.race.phase='racing';
      this.race.countdown=0;
      this.track.traffic.reset();
    }
    this._newRecord = false;
    this._flashLap('');
    this._finishShown = false;
    this._lastCount = 99;
    this.skids?.clear();
    this.particles?.clear();
  }

  // ---------- public actions (used by UI) ----------
  // Keep the Free Drive override out of global preferences. Restore before
  // building any circuit, including the circuit picker and online starts.
  _bayProfile(max) {
    if (!!this.bayOriginal === max) return false;
    const profile = max ? { qualityId:'ultra', renderMode:'full', resolution:100 } : this.bayOriginal;
    const { qualityId, renderMode, resolution } = this;
    this.bayOriginal = max ? {qualityId, renderMode, resolution} : null;
    this.renderMode = profile.renderMode;
    this.resolution = profile.resolution;
    const rebuild = qualityId !== profile.qualityId;
    if (rebuild) this._configureQuality(profile.qualityId);
    this.renderer.shadowMap.enabled = qualityById(this.qualityId).shadows && this.renderMode === 'full';
    this._syncBloom();
    this.autoRes.reset();
    this._resetSample();
    return rebuild;
  }

  driveBay(max) {
    if (this.touch) return;
    if (this.net?.active || this.mode==='online') return;
    const rebuild = this._bayProfile(max);
    if (this.mode !== 'free') this.setGameMode('free');
    else if (rebuild) this.loadMap(this.mapIndex);
    else { this._resize(); this.ui?.refresh(); }
  }

  loadMap(i) {
    if (this.bayOriginal && this.mode !== 'free') this._bayProfile(false);
    this.mapIndex = i;
    const free=this.mode==='free';
    this.dom.hud.classList.toggle('free-drive',free);
    const m = MAPS[free ? 0 : i];
    if (this.track) { this.scene.remove(this.track.group); this.track.dispose(); }
    this.track = free ? new FreeCity(qualityById(this.qualityId)) : new Track({
      rx: m.rx, rz: m.rz, width: m.width, shape: m.shape, name: m.name, district: m.district, accent: m.accent, elev: m.elev,
      lampStep: qualityById(this.qualityId).lampStep, shortcuts: m.shortcuts, drift: m.drift, flyovers: m.flyovers,
    });
    this.scene.add(this.track.group);
    this.mirror?.dispose();
    this.world.buildCity(this.track, m);
    this.mirror = ['high','ultra'].includes(this.qualityId) && m.district !== 'canyon'
      ? new RoadMirror(this.world.cityGroup, this.track, this.qualityId === 'ultra') : null;
    this._applyTime();
    this.totalLaps = this.lapsOverride ?? m.laps;
    this.minimap.setTrack(this.track);
    this._spawnCars();
    this._setupRace();
    this._resize();
    this.ui?.refresh();
    this._netConfigChanged();
  }

  // Push the current time-of-day preset into the world, the track's glowing props and
  // every car's lights, so one setting drives all of them.
  _applyTime() {
    const preset = timeById(this.timeId);
    const ultra = !!qualityById(this.qualityId).ultra;
    this.world.applyTime(preset, MAPS[this.track?.free ? 0 : this.mapIndex], this.renderer, ultra);
    // The canyon is a dry desert: no rain and no puddles.
    const canyon = !this.track?.free && MAPS[this.mapIndex].district === 'canyon';
    const wet = ultra && preset.nightLevel > 0.3 && !canyon;
    this.wetStrength = preset.id === 'night' ? .86 : preset.id === 'dusk' ? .36 : 0;
    this.track?.setNightLevel(preset.nightLevel, wet || (!!this.mirror && this.wetStrength > 0));
    this.rain?.setIntensity(wet ? 1 : 0);
    this.bloom?.setNight(preset.nightLevel,!!this.track?.free);
    if(this.track?.free){
      if(preset.id==='night'){
        this.scene.fog.color.setHex(0x354764);
        this.scene.fog.near=18;
        this.scene.fog.far*=.84;
        this.world.hemi.intensity*=1.18;
      }
      this.track._raining=wet;
      this.wetStrength*=.89;
      for(const p of this.players)if(p.car.bayRain)p.car.bayRain.value=wet?1:0;
    }
    for (const p of this.players) p.car.nightLevel = preset.nightLevel;
    for (const a of this.ais) a.car.nightLevel = preset.nightLevel;
    for (const r of this.remotes || []) r.car.nightLevel = preset.nightLevel;
    document.body.dataset.tod = preset.id;
  }

  // Suspend the simulation while the portrait prompt covers the driving view.
  _watchOrientation() {
    const check = () => {
      this.portraitBlocked = window.innerHeight > window.innerWidth;
      document.body.classList.toggle('portrait', this.portraitBlocked);
      if (this.portraitBlocked) this.ui?.open();
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    screen.orientation?.addEventListener('change', check);
  }

  // Change graphics quality. Resolution, shadows, star count and fog apply immediately;
  // scenery density and the effect pools are baked at build time, so those are rebuilt.
  setQuality(id) {
    if (!QUALITY_LIST.some((q) => q.id === id)) return;
    this._configureQuality(id);
    this.loadMap(this.mapIndex);
    this._syncBloom();
    this._resize();
  }

  _configureQuality(id) {
    this.qualityId = id;
    this.autoRes.reset();
    this._resetSample();
    const q = qualityById(id);

    this.renderer.shadowMap.enabled = q.shadows && this.renderMode === 'full';
    this.world.setQuality(id);

    this.particles.dispose();
    this.skids.dispose();
    this.particles = new Particles(this.scene, q.particles);
    this.skids = new SkidMarks(this.scene, q.skidMarks);

  }

  setTimeOfDay(id) {
    if (id === 'auto') {
      this.timeAuto = true;
      this.timeId = detectSystemTime();
    } else {
      if (!TIMES.some((t) => t.id === id)) return;
      this.timeAuto = false;
      this.timeId = id;
    }
    this._applyTime();
    this.ui?.refresh();
    this._netConfigChanged();
  }

  setHapticsEnabled(on) { this.hapticsOn = !!on; setHaptics(this.hapticsOn); this.ui?.refresh(); }

  setGameMode(mode) {
    if (this.touch && (mode === 'coop' || mode === 'free')) return; // phones: no split screen or Prism Bay
    if (mode === this.mode) return;
    if (this.mode === 'online' && mode !== 'online' && this.net.active) { this._leaving = true; this.net.close(); this._leaving = false; this.netStatus = ''; }
    const changeCity = this.mode === 'free' || mode === 'free';
    this.mode = mode;
    if (changeCity) return this.loadMap(this.mapIndex);
    this._spawnCars();
    this._setupRace();
    this._resize();
    this.ui?.refresh();
  }

  setLaps(n) {
    this.lapsOverride = n;
    this.totalLaps = n;
    if (this.mode === 'online' && this.net.role === 'guest') { this.ui?.refresh(); return; }
    this.restart();
    this.ui?.refresh();
    this._netConfigChanged();
  }

  // GEARBOX (menu / G key): AUTO or MANUAL for the keyboard players, remembered between visits.
  // Touch keeps its own on-screen AUTO/MAN button (it defaults to AUTO, thumbs are busy).
  setGearbox(mode) {
    const auto = mode === 'auto';
    this.gearSettings.autoShift = auto;
    this.touch?.setAutoShift(auto);
    try { localStorage.setItem('nsr.gearbox', auto ? 'auto' : 'manual'); } catch { /* private mode */ }
    this.ui?.refresh();
  }

  // AI DIFFICULTY (menu): rivals' pace + how often they slip. Remembered between visits.
  // Skill is baked into each AI's speed profile, so the grid is respawned (single mode only).
  setAIDifficulty(id) {
    if (!Object.hasOwn(AI_DIFFICULTY, id) || id === this.aiDifficulty) return;
    this.aiDifficulty = id;
    try { localStorage.setItem('nsr.difficulty', id); } catch { /* private mode */ }
    if (this.mode === 'single' || this.mode === 'knockout') { this._spawnCars(); this._setupRace(); this._resize(); }
    this.ui?.refresh();
  }

  // Garage: pick a vehicle for a player slot. Respawns so the change is immediate.
  setCar(slot, specId) {
    if (slot === 2) this.p2Car = specId; else this.p1Car = specId;
    const spec = carById(specId), target = slot === 2 ? 'p2Style' : 'p1Style';
    this[target] = { ...this[target], paint: spec.paint, accent: spec.accent, glow: spec.accent };
    this._spawnCars();
    this._setupRace();
    this._resize();
    this.ui?.refresh();
    this._netConfigChanged();
  }

  // Garage: paint / accent / wheels / underglow. Visual only — never touches the spec,
  // so customising a car can't change how it drives.
  setStyle(slot, patch) {
    const target = slot === 2 ? 'p2Style' : 'p1Style';
    this[target] = { ...this[target], ...patch };
    this._spawnCars();
    this._setupRace();
    this._resize();
    this.ui?.refresh();
    this._netConfigChanged();
  }

  restart() {
    this.input.clear(); this.touch?.release();
    const knockout = this.mode === 'knockout';
    if (knockout) this._spawnCars(); // cars that were knocked out come back
    for (const p of this.players) p.car.reset();
    for (const a of this.ais) { a.car.reset(); a.control.reset?.(); }
    for (const r of this.remotes || []) { r.car.reset(); r.buf.length=0; }
    this._setupRace();
    if (knockout) this._resize();
    this.ui.hideFinish();
    // Preserve pause: changing lap count from settings must not start a hidden race.
    this.inMainMenu = false;
  }

  setPaused(on) {
    this.paused = !!on;
    this.input.clear(); this.touch?.setVisible(!on);
    this._timeScale = 1;
    this.audio.engine(0, 0, 0, false);
    this.clock?.getDelta(); // discard elapsed wall time on a pause/resume boundary
    document.body.classList.toggle('menu-open', this.paused);
  }

  exitToMenu() {
    this.restart(); this.inMainMenu = true; this.ui.open();
    this.ui.menu.querySelector('.panel').scrollTop = 0;
  }

  _isFinished(car) {
    const r = this.race;
    if (!r) return false;
    const e = r.entries?.find((x) => x.car === car);
    return !!(e?.finished || r.phase === 'finished');
  }

  setCameraMode(id) {
    if (!CAMERA_MODES.some(m => m.id === id)) return;
    this.cameraMode = id;
    for (const p of this.players) p.camera.setMode(id);
    try { sessionStorage.setItem('nsr-camera-mode', id); } catch { /* Optional storage. */ }
    this.ui.refresh();
  }

  // Online races never pause: the opponent keeps driving while our menu is open.
  isSuspended() {
    if (this.preparing) return true;
    if (this.mode === 'online') return this.portraitBlocked;
    return this.paused || this.portraitBlocked || document.hidden;
  }

  // ---------- loop ----------
  // Automatic only while the player has not chosen; the Prism Bay MAX profile keeps full size.
  get _autoResolution() { return !this.resolutionChosen && !this.bayOriginal; }

  _resize() {
    const w = Math.max(1, Math.round(window.visualViewport?.width ?? innerWidth));
    const h = Math.max(1, Math.round(window.visualViewport?.height ?? innerHeight));
    // Use physical pixels for renderer, split viewports and post targets.
    // CSS keeps the canvas and HUD at the full viewport size.
    const ratio = Math.min(window.devicePixelRatio || 1, qualityById(this.qualityId).pixelRatio);
    const [rw, rh] = renderSize(w, h, ratio, this._autoResolution ? this.autoRes.percent : this.resolution ?? 100);
    this._viewWidth = rw; this._viewHeight = rh;
    document.documentElement.style.setProperty('--game-width', `${w}px`);
    document.documentElement.style.setProperty('--game-height', `${h}px`);
    this.renderer.setSize(rw, rh, false);
    this.bloom?.setSize(rw, rh);
    this.ui?.showResolution(rw, rh);
    const aspect = this.mode === 'coop' ? (w / 2) / h : w / h;
    for (const p of this.players) p.camera.resize(aspect);
  }

  start() { this.renderer.setAnimationLoop(this._loop); }
  stop() { this.renderer.setAnimationLoop(null); this.gpuMeter?.reset(); }

  setResolution(percent) {
    if (!RESOLUTION_STEPS.includes(percent)) return;
    // Picking the step already shown still counts: it switches the automatic one off.
    if (this.resolution === percent && this.resolutionChosen) return;
    this.resolutionChosen = true;
    this.resolution = percent;
    try { localStorage.setItem('nsr-resolution', String(percent)); } catch {}
    this._resetSample();
    this._resize();
    this.ui.refresh();
  }

  _resetSample() {
    this._frames = this._elapsed = 0;
    this._warmup = 1;
  }

  setRenderMode(mode) {
    if (!RENDER_MODES.includes(mode)) return;
    this.renderMode = mode;
    try { localStorage.setItem('nsr-render-mode', mode); } catch {}
    this.renderer.shadowMap.enabled = mode === 'full' && qualityById(this.qualityId).shadows;
    this._syncBloom();
    this.autoRes.reset();
    this._resetSample();
    this._resize();
    this.ui?.refresh();
  }

  _sampleFrames(dt) {
    if (this.isSuspended() || dt<=0 || dt>1) {
      this._frames = this._elapsed = 0;
      return;
    }
    if (this._warmup>0) { this._warmup-=dt; return; }
    this._frames++;
    this._elapsed+=dt;
    if (this._elapsed<1) return;
    const fps = this._frames / this._elapsed;
    this._frames=this._elapsed=0;
    const canvas=this.renderer.domElement;
    const label=Math.round(fps)+' FPS  ·  '+canvas.width+'×'+canvas.height+'  ·  '+this.renderMode.toUpperCase();
    const glow = this.bloom?.compact && !this.bloom.mixed ? ' · COMPACT GLOW' : '';
    this.ui.meter.textContent=label + glow + (this.mode !== 'coop' && this.gpuMeter ? this.gpuMeter.label() : '');
    this.ui.lastRate.textContent=label;
    if (this._autoResolution && this.autoRes.sample(fps)) { this._resetSample(); this._resize(); }
  }

  // Tilt steering never touches the screen, so without this a phone dims mid-race.
  _keepAwake(on) {
    if (on === this._awake) return;
    this._awake = on;
    if (!on) { this._wakeLock?.release().catch(() => {}); this._wakeLock = null; return; }
    navigator.wakeLock?.request('screen').then((lock) => {
      if (!this._awake) { lock.release().catch(() => {}); return; }
      this._wakeLock = lock;
    }).catch(() => {});
  }

  _loop() {
    this._keepAwake(!this.isSuspended());
    const frameDt = this.clock.getDelta();
    this._sampleFrames(frameDt);
    let raw = Math.min(frameDt, 1 / 20);
    this.input.beginFrame();

    if (this.input.justPressed('Escape')) this.ui.toggle();
    if (!this.net?.active && this.mode !== 'online' && this.input.justPressed('Digit1')) this.setGameMode('single');
    if (!this.net?.active && this.mode !== 'online' && this.input.justPressed('Digit2')) this.setGameMode('coop');
    if (this.input.justPressed('KeyV')) this.setCameraMode(ChaseCamera.nextMode(this.cameraMode));
    if (this.input.justPressed('KeyG')) this.setGearbox(this.gearSettings.autoShift ? 'manual' : 'auto');

    // Keep menu input responsive, but avoid drawing the paused backdrop at monitor rate.
    if (this.isSuspended()) {
      if (this._previewDt != null) {
        this._previewDt += frameDt;
        if (document.hidden || this._previewDt < 1 / 12) return;
        raw = Math.min(this._previewDt, 0.1);
      }
      this._previewDt = 0;
    } else {
      this._previewDt = null;
      this._update(raw);
    }
    // Settings preview is visual only; no race/AI/physics advances while paused.
    const cameraDt = this.isSuspended() ? raw : raw * this._timeScale;
    for (const p of this.players) p.camera.update(p.car, cameraDt, p.car.nosActive && !this.isSuspended(), this._isFinished(p.car));
    this.rain?.update(cameraDt, this.mode === "free" ? Math.abs(this.players[0]?.car.speed || 0) : 0);
    this._render(cameraDt);
    const suspended = this.isSuspended();
    this.soundscape?.update({
      district: this.track?.district ?? MAPS[this.mapIndex].district,
      time: this.timeId,
      racing: !suspended && this.race.phase === 'racing',
      speed: suspended ? 0 : this.players[0]?.car.speedKmh,
    });
  }

  _update(raw) {
    if (this.isSuspended()) return;
    // --- speedbreaker: hold to slow the whole simulation, drains its own meter ---
    const p0 = this.players[0];
    let wantSlow = false;
    if (p0 && ['single', 'knockout', 'free'].includes(this.mode) && this.race.phase === 'racing') {
      wantSlow = p0.control.slowmo && p0.car.sb > 1;
    }
    if (p0) {
      if (wantSlow) p0.car.sb = Math.max(0, p0.car.sb - SB_DRAIN * raw);
      else p0.car.sb = Math.min(100, p0.car.sb + SB_REFILL * raw);
    }
    this._timeScale = damp(this._timeScale, wantSlow ? SLOWMO_SCALE : 1, 9, raw);
    const dt = raw * this._timeScale;

    if (this.mode==='online' && this.race.phase==='countdown' && this.greenAt) {
      // Align the green light on the monotonic clock even across loading hitches.
      this.race.countdown=Math.min(3,(this.greenAt-performance.now())/1000);
      if (this.race.countdown<=0) this.race.phase='racing';
    } else if (this.mode === 'free') this.race.time += dt;
    else this.race.update(dt);
    this._raceAudioCues();
    const racing = this.race.phase === 'racing';

    if (racing) {
      // Per-frame, once-only work: gear shifts and reset are edge-triggered, so running
      // them inside the substep loop below would fire a single key press several times.
      for (const p of this.players) {
        const c = p.control, car = p.car;
        // Down-shifts are always automatic. Up-shifts: AUTO does them itself; MANUAL holds
        // the car on the limiter at the gear's top until E is pressed — except under nitrous,
        // where the box keeps climbing so the boost is never wasted against the limiter.
        const manual = c.autoShift === false;
        if ((!manual || car.nosActive) && car.canShiftUp()) { car.shiftUp(); this.audio.shift(); haptic('shift'); }
        else if (car.canShiftDown()) { car.shiftDown(); this.audio.shift(); haptic('shift'); }
        if (c.shiftUpPressed && car.shiftUp()) { this.audio.shift(); haptic('shift'); }
        if (c.resetPressed) { car.reset(); p.chain?.end(); }
        car._handbrake = c.handbrake;
        car._braking = c.brake > 0;

        const brakingHard = c.brake > 0 && car.fwdSpeed > 14;
        if (brakingHard && !car._wasBraking) this.audio.brake();
        car._wasBraking = brakingHard;
      }

      // Physics runs on fixed substeps. At 245 km/h a car covers ~2.3 m in a 1/30 s
      // frame, which is the whole length of a car body — enough to skip clean past a
      // rival or a barrier between two tests. Capping each integration step keeps that
      // travel well below the contact size, so nothing tunnels at any frame rate.
      let remaining = dt;
      let guard = 0;
      while (remaining > 1e-5 && guard++ < 16) {
        const h = Math.min(PHYSICS_STEP, remaining);
        remaining -= h;
        this._physicsStep(h);
      }

      for (const p of this.players) {
        const car = p.car;
        if (car.nosActive && !car._wasNos) { this.audio.nos(); if (this.mode === 'free') this.bloom?.pulse?.('boost',1); p.camera.addShake(0.18); haptic('nos'); }
        car._wasNos = car.nosActive;
        car._hitCd = Math.max(0, car._hitCd - dt);
      }

      // visuals and effects run once per frame on the full delta
      for (const a of this.ais) { a.car.syncVisuals(dt); this._carEffects(a.car, dt); }
      for (const p of this.players) {
        p.chain?.update(p.car, dt);
        p.car.syncVisuals(dt, this.track);
        this._carEffects(p.car, dt);
      }
    }

    // engine tone from player 1
    if (racing && p0) {
      this.audio.engine(p0.car.speedKmh, p0.car.rev(), p0.control.throttle, p0.car.nosActive);
    } else {
      this.audio.engine(0, 0, 0, false);
    }

    if (this.mode === 'online') {
      // The host still officiates guest vs guest after crossing the line.
      if (this.race.phase === 'finished' && this.net.role === 'host') {
        for (let left = dt; left > 0; left -= PHYSICS_STEP) hostContacts(this, Math.min(left, PHYSICS_STEP));
      }
      this._netTick(raw);
      for (const r of this.remotes) this._updateRemote(raw,r);
    }
    this.world.update(dt);
    this.particles.update(dt);
    this._updateHud();

    if (this.race.phase === 'finished' && !this._finishShown) this._showFinish();
  }

  _raceAudioCues() {
    if (this.race.phase === 'countdown') {
      const num = Math.ceil(this.race.countdown);
      if (num !== this._lastCount) {
        this._lastCount = num;
        if (num >= 1 && num <= 3) { this.audio.countdownBeep(); haptic('count'); }
      }
    } else if (this._lastCount !== 0) {
      this._lastCount = 0;
      if (this.race.phase === 'racing') { this.audio.go(); haptic('go'); }
    }
    for (const p of this.players) {
      const e = this.race.entryOf(p.car);
      if (!e) continue;
      if (p.car._prevStage === undefined) { p.car._prevStage = e.stage; continue; }
      if (e.stage !== p.car._prevStage) { p.car._prevStage = e.stage; this.audio.checkpoint(); haptic('checkpoint'); }
    }
  }

  // tyre smoke + skid marks, driven by the slip angle from the tyre model
  _carEffects(car, dt) {
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const rx = Math.cos(car.heading), rz = -Math.sin(car.heading);
    const rearX = car.position.x - fx * 1.5, rearZ = car.position.z - fz * 1.5;
    const smoking = car.drifting || (car._handbrake && car.speed > 6) || (car._braking && car.speed > 18);

    // drift scoring: how long and how hard you hold the slide
    if (car.drifting) car.driftScore += car.slipAngle * car.speed * dt * 6;
    else car.driftScore = damp(car.driftScore, 0, 3, dt);

    if (car.drifting && car.speed > 6) {
      if (!car._skidLast || Math.hypot(car.position.x - car._skidLast.x, car.position.z - car._skidLast.z) > 0.55) {
        this.skids.add(rearX + rx * 1.02, rearZ + rz * 1.02, car.heading, car.position.y);
        this.skids.add(rearX - rx * 1.02, rearZ - rz * 1.02, car.heading, car.position.y);
        car._skidLast = { x: car.position.x, z: car.position.z };
      }
    }

    car._smokeT -= dt;
    if (smoking && car._smokeT <= 0) {
      car._smokeT = 0.03;
      const puff = car.driftHard ? 0.52 : 0.38;
      for (const side of [-1.02, 1.02]) {
        this.particles.emit(rearX + rx * side, car.position.y + 0.3, rearZ + rz * side, {
          color: 0xdcdce6, opacity: puff, life: 0.65, scale: 0.55, grow: 2.6,
          vx: (Math.random() - 0.5) * 1.4 - fx * 1.8, vy: 0.8 + Math.random() * 0.7, vz: (Math.random() - 0.5) * 1.4 - fz * 1.8,
        });
      }
    }

    // nitrous flame out of the exhausts
    if (car.nosActive) {
      for (const side of [-0.4, 0.4]) {
        this.particles.emit(car.position.x - fx * 2.4 + rx * side, car.position.y + 0.35, car.position.z - fz * 2.4 + rz * side, {
          kind: 'boost', color: 0x66ccff, opacity: 0.8, life: 0.2, scale: 0.3, grow: 0.7,
          vx: -fx * 7, vy: 0.5, vz: -fz * 7,
        });
        // white-hot core and a longer violet afterglow trail
        this.particles.emit(car.position.x - fx * 2.3 + rx * side, car.position.y + 0.33, car.position.z - fz * 2.3 + rz * side, {
          kind: 'boost', color: 0xeef8ff, opacity: 0.95, life: 0.08, scale: 0.18, grow: 0.4,
          vx: -fx * 9, vy: 0.2, vz: -fz * 9,
        });
        if (Math.random() < 0.5) this.particles.emit(car.position.x - fx * 2.6 + rx * side, car.position.y + 0.4, car.position.z - fz * 2.6 + rz * side, {
          kind: 'boost', color: 0xb066ff, opacity: 0.28, life: 0.35, scale: 0.22, grow: 0.9,
          vx: -fx * 3 + (Math.random() - 0.5), vy: 0.7, vz: -fz * 3 + (Math.random() - 0.5),
        });
      }
    }
  }

  _sparks(car) {
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    this._sparksAt(car.position.x + fx * 2.4, car.position.z + fz * 2.4, 1, car.position.y);
  }

  _sparksAt(x, z, strength = 1, height = 0) {
    const count = Math.max(3, Math.round(8 * strength));
    const spread = 5 + 5 * strength;
    for (let i = 0; i < count; i++) {
      this.particles.emit(x, height + 0.6, z, {
        kind: 'spark', color: 0xff8a3d, opacity: 0.9, life: 0.4, scale: 0.22, grow: 0.5,
        vx: (Math.random() - 0.5) * spread, vy: 1 + Math.random() * 3, vz: (Math.random() - 0.5) * spread,
      });
    }
  }

  _shiftPrompt(el, car, control) {
    if (!el) return;
    // Only nag in MANUAL: in AUTO the box shifts by itself.
    // Down-shifts are automatic and nitrous up-shifts by itself, so the only prompt is
    // "press your up-shift key now".
    const manual = control?.autoShift === false;
    const up = manual && !car.nosActive && car.canShiftUp();
    el.classList.toggle('show', up);
    const key = control instanceof TouchControls ? 'GEAR ▲' : (control === this.players[1]?.control ? '.' : 'E');
    if (el.textContent !== key) el.textContent = key;
  }

  // One fixed physics substep: integrate every car, resolve car-to-car contacts against
  // that consistent snapshot, then clamp each car back inside the track. The order is
  // deliberate — resolving contacts per-car would let a rival push a car that had not
  // moved yet, and clamping before the contact pass would let a push shove a car through
  // the barrier.
  _physicsStep(h) {
    for (const a of this.ais) {
      a.control.update(h);
      stepVehicle(a.car, a.control, h);
    }
    for (const p of this.players) {
      stepVehicle(p.car, p.control, h);
    }

    this.track.traffic?.advance(h);
    this._resolveContacts(h);

    for (const a of this.ais) this.track.constrain(a.car);
    for (const p of this.players) {
      const car = p.car;
      const wallHit = Math.max(this.track.traffic?.contact(car) || 0, this.track.constrain(car));
      if (wallHit > 7) {
        p.chain?.end();
        p.camera.addShake(Math.min(0.6, wallHit / 40));
        this._sparks(car);
        if (car._hitCd <= 0) {
          if (this.mode === 'free') this.bloom?.pulse?.('hit', Math.min(1,wallHit/25));
          this.audio.collision(Math.min(wallHit / 30, 1));
          haptic('crash', wallHit / 30);
          car._hitCd = 0.3;
        }
      }
    }
  }

  // Car-to-car contacts, plus the feedback that sells them: sparks at the contact point,
  // a camera kick and a thud for whichever player was involved.
  _resolveContacts(h) {
    if (this.mode === 'online') {
      if (this.net.role === 'host') hostContacts(this, h);
      return;
    }
    const all = [...this.players.map((p) => p.car), ...this.ais.map((a) => a.car)];
    this._contactEffects(resolveCarCollisions(all));
  }

  _contactEffects(contacts) {
    if (!contacts.length) return;

    for (const hit of contacts) {
      if (hit.impact < 2) continue;                 // ignore gentle rubbing
      this._sparksAt(hit.x, hit.z, Math.min(hit.impact / 14, 1), hit.a?.position.y);
      for (const p of this.players) {
        if (p.car !== hit.a && p.car !== hit.b) continue;
        p.camera.addShake(Math.min(0.5, hit.impact / 26));
        if (p.car._hitCd <= 0) {
          this.audio.collision(Math.min(hit.impact / 20, 1));
          haptic(hit.impact > 10 ? 'crash' : 'bump', hit.impact / 20);
          p.car._hitCd = 0.25;
        }
      }
    }
  }

  _updateHud() {
    const p1 = this.players[0];
    if (p1) {
      setRev(this.dom.p1box, p1.car.rpm);
      setReadout(this.dom.p1speed, Math.round(p1.car.speedKmh));
      setReadout(this.dom.p1gear, 'G' + (p1.car.gear + 1) + (p1.control?.autoShift !== false ? ' A' : ' M'));
      this._shiftPrompt(this.dom.p1shift, p1.car, p1.control);
      this.dom.p1nos.style.width = p1.car.nos + '%';
      this.dom.p1box.classList.toggle('nos-active', p1.car.nosActive);
    }
    if (this.mode === 'coop' && this.players[1]) {
      const p2 = this.players[1];
      setRev(this.dom.p2box, p2.car.rpm);
      setReadout(this.dom.p2speed, Math.round(p2.car.speedKmh));
      setReadout(this.dom.p2gear, 'G' + (p2.car.gear + 1) + (p2.control?.autoShift !== false ? ' A' : ' M'));
      this._shiftPrompt(this.dom.p2shift, p2.car, p2.control);
      this.dom.p2nos.style.width = p2.car.nos + '%';
      this.dom.p2box.classList.toggle('nos-active', p2.car.nosActive);
    }

    if (p1) {
      const e = this.race.entryOf(p1.car);
      if (e) {
        setReadout(this.dom.lap, Math.min(e.lap + 1, this.race.knockout ? this.race.totalLaps : this.totalLaps));
        setReadout(this.dom.laps, this.race.knockout ? this.race.totalLaps : this.totalLaps);
        setReadout(this.dom.pos, this.race.positionOf(p1.car));
        setReadout(this.dom.cars, this.race.entries.length);
      }
      // drift readout
      const chain = p1.chain;
      const show = chain ? chain.score > 10 : p1.car.drifting && p1.car.driftScore > 40;
      this.dom.drift.classList.toggle('show', show);
      if (show) this.dom.driftText.textContent = chain
        ? 'DRIFT  ' + Math.round(chain.score) + '  ×' + chain.multiplier
        : 'DRIFT  ' + Math.round(p1.car.driftScore);
      // radar
      if (this.mode !== 'coop') {
        const accent = '#' + (this.track?.free ? 0x55e4ed : MAPS[this.mapIndex].accent).toString(16).padStart(6, '0');
        this.minimap.draw(p1.car, this._allCars(), accent);
      }
    }
    setReadout(this.dom.time, formatTime(this.race.time));
    const best = document.getElementById('best');
    if (best) best.textContent = this.bestLap ? formatTime(this.bestLap) : '--:--';

    const cd = this.dom.countdown;
    if (this.race.phase === 'countdown') {
      cd.textContent = String(Math.max(1, Math.ceil(this.race.countdown)));
      cd.classList.add('show');
    } else if (this.race.phase === 'racing' && this.race.time < 0.8) {
      cd.textContent = 'GO!';
      cd.classList.add('show');
    } else {
      cd.classList.remove('show');
    }

    if (this.dom.speedLines) {
      const sp = p1 ? p1.car.speedKmh : 0;
      const nos = !!(p1 && p1.car.nosActive);
      const spd = Math.max(nos ? 0.85 : 0, Math.min(1, (sp - 140) / 120));
      if (Math.abs(spd - (this._spdFx ?? -1)) > 0.02) { this._spdFx = spd; this.dom.speedLines.style?.setProperty?.('--spd', spd.toFixed(2)); }
      const shaderLines = this.mode === 'free' && this.bloom?.cinematic;
      if (shaderLines) this.bloom.setLines(sp > 170 || nos ? spd : 0);
      this.dom.speedLines.classList.toggle('show', !shaderLines && (sp > 170 || nos));
      this.dom.speedLines.classList.toggle('nos', nos);
    }
    if (this.bloom?.cinematic) {
      const sp = p1 ? p1.car.speedKmh : 0;
      this.bloom.setSpeed(Math.max(0, Math.min(1, (sp - 60) / 220)));
    }
  }

  _onLap(e) {
    const record = !this.bestLap || e.lastLap < this.bestLap;
    if (record) {
      this.bestLap = e.lastLap;
      this._newRecord = true;
      saveBest(this.recordKey, e.lastLap);
    }
    if (this.mode === 'online') this._sendRace({ t:'lap', lap:e.lap });
    const who = this.mode === 'coop' ? (e.car === this.players[0].car ? 'P1 · ' : 'P2 · ') : '';
    this._flashLap(who + (record ? 'NEW BEST ' : 'LAP ') + formatTime(e.lastLap), record);
  }

  /** Knockout: the last car of each lap leaves the race. */
  _onKnockout(e, left) {
    if (e.car.isPlayer) return; // _showFinish() tells the player
    const i = this.ais.findIndex((a) => a.car === e.car);
    if (i >= 0) this.ais.splice(i, 1);
    this.scene.remove(e.car.group); e.car.dispose();
    this._flashLap(left > 1 ? `RIVAL KNOCKED OUT · ${left} LEFT` : 'RIVAL KNOCKED OUT');
  }

  _flashLap(text, record = false) {
    const el = document.getElementById('lap-flash');
    if (!el) return;
    clearTimeout(this._flashTimer);
    el.textContent = text;
    el.classList.toggle('record', record);
    el.classList.toggle('show', !!text);
    if (text) this._flashTimer = setTimeout(() => el.classList.remove('show'), 2500);
  }

  _showFinish() {
    this._finishShown = true;
    haptic('finish');
    const w = this.race.winner;
    let html;
    if (this.mode === 'online') {
      const me = this.race.entryOf(this.players[0].car);
      if (!this.finishSent) {
        this.finishSent=true;
        if (this.net.role==='host') this._recordFinish(0,me.time);
        else this._sendRace({t:'finish',time:me.time});
      }
      const place=this.finishSeats.indexOf(this.net.slot)+1;
      html = '<div class="kicker">ONLINE · '+this.roster.length+' DRIVERS</div><h2>'+
        (place ? ['','1ST','2ND','3RD','4TH'][place] : 'FINISHED')+'</h2>';
      html += `<p>Time <b>${formatTime(me?.time ?? w?.time)}</b>`;
    } else if (this.mode === 'coop') {
      const which = w.car === this.players[0].car ? 'PLAYER 1' : 'PLAYER 2';
      html = `<div class="kicker">RACE OVER</div><h2>${which} WINS</h2>`;
      html += `<p>Time <b>${formatTime(w.time)}</b>`;
    } else {
      const pos = this.race.positionOf(this.players[0].car);
      const place = ['1st', '2nd', '3rd', '4th'][pos - 1] || pos + 'th';
      const title = this.mode !== 'knockout' ? 'FINISHED' : pos === 1 ? 'LAST ONE STANDING' : 'KNOCKED OUT';
      html = `<div class="kicker">${title}</div><h2 class="place p${pos}">${place}</h2>`;
      html += `<p>Time <b>${formatTime(w.time)}</b>`;
    }
    html += ` · Best lap <b>${formatTime(w?.bestLap)}</b>${this._newRecord ? ' · <span class="rec">NEW RECORD</span>' : ''}`
      + ` · Track record <b>${formatTime(this.bestLap)}</b></p>`;
    if (this.track.drift) {
      const scores = this.players.map((p,i) => (this.mode === 'coop' ? 'P'+(i+1)+' ' : '') + p.chain.best);
      html += '<p>Best drift chain <b>' + scores.join(' · ') + '</b></p>';
    }
    this.ui.showFinish(html);
  }

  // Lobby stays outside the online simulation until the host locks the grid.
  _driver(slot) { return {slot,car:this.p1Car,style:{...this.p1Style}}; }

  async hostOnline() { return this._enterRoom(); }
  async joinOnline(code) { return this._enterRoom(String(code||'').trim().toUpperCase()); }

  async _enterRoom(code) {
    if (this.net.active || this.connecting) return;
    if (code!==undefined && !/^[A-Z0-9]{5}$/.test(code)) {
      this.netStatus='Enter a five-character room code.'; this.ui.refresh(); return;
    }
    if (this.mode==='free') this.setGameMode('single');
    const attempt=this.connecting={};
    this.netStatus=code?'Joining room…':'Creating room…'; this.ui.refresh();
    try {
      if (code) await this.net.join(code);
      else {
        await this.net.host();
        if (this.connecting!==attempt) return;
        this.roster=[this._driver(0)];
        this._publishRoom();
      }
    } catch(e) {
      if (this.connecting!==attempt) return;
      this.net.close(); this.netStatus=e.message || 'Could not connect.';
    } finally {
      if (this.connecting===attempt) { this.connecting=null; this.ui.refresh(); }
    }
  }

  leaveOnline(reason='') {
    clearTimeout(this.prepareTimer);
    this.connecting=null; this.preparing=false; this.room=null; this.roster=[];
    this.net.close(); this.netStatus=reason; this.greenAt=null;
    if (this.mode==='online') { this.setGameMode('single'); this.ui.hideFinish(); }
    this.ui.refresh();
  }

  _publishRoom() {
    if (this.net.role!=='host') return;
    this.room={t:'lobby',roster:this.roster,mapIndex:this.mapIndex,laps:this.totalLaps,timeId:this.timeId};
    this.net.send(this.room);
    this.netStatus=this.roster.length===1?'Share the room code with friends.':'Start when everyone has joined.';
    this.ui.refresh();
  }

  _netConfigChanged() {
    if (!this.room || this.mode==='online' || this.preparing) return;
    if (this.net.role==='host') { this.roster[0]=this._driver(0); this._publishRoom(); }
    else this.net.send({t:'hello',...this._driver(this.net.slot)});
  }

  startOnline() {
    if (this.net.role!=='host' || !this.room || this.preparing || this.roster.length<2 ||
        this.roster.length!==this.net.links.size+1) return;
    this.net.locked=true;
    this.readySeats=new Set([0]); this.clockOffsets=new Map();
    this.roster[0]=this._driver(0);
    const cfg={...this.room,t:'prepare',round:++this.round};
    this._prepare(cfg);
    this.prepareTimer=setTimeout(()=>{ if (this.preparing) this.returnLobby(); },20000);
    this.net.send(cfg);
  }

  _prepare(cfg) {
    this.preparing=true; this.round=cfg.round; this.greenAt=null;
    this.hitId=0; this.lastEffect=0; this.stateId=0; this._netAcc=0;
    this.roster=cfg.roster; this.finishSent=false; this.finishSeats=[];
    this.mode='online'; this.lapsOverride=cfg.laps;
    this.timeAuto=false; this.timeId=cfg.timeId;
    this.netStatus='Loading grid · waiting for drivers…';
    this.loadMap(cfg.mapIndex);
    this.ui.hideFinish(); this.ui.refresh();
  }

  _go() {
    clearTimeout(this.prepareTimer);
    this.preparing=false; this.netStatus='Race in progress';
    this.race.countdown=3;
    this.ui.close();
  }

  returnLobby() {
    if (this.net.role!=='host') return;
    clearTimeout(this.prepareTimer); this.preparing=false; this.net.locked=false;
    this._waitingScreen();
    this._publishRoom();
  }

  _waitingScreen() {
    this.preparing=false;
    if (this.mode==='online') {
      this.mode='single'; this._spawnCars(); this._setupRace(); this._resize();
    }
    this.ui.open(); this.ui.showPage(8);
  }

  _sendRace(m) { this.net.send({...m,round:this.round,from:this.net.slot}); }

  _recordFinish(slot,time) {
    if (this.finishSeats.includes(slot)) return;
    this.finishSeats.push(slot);
    this.net.send({t:'finish',from:slot,round:this.round,time,order:this.finishSeats.length});
  }

  _depart(slot) {
    this.roster=this.roster.filter(d=>d.slot!==slot);
    if (this.mode!=='online') { this._publishRoom(); return; }
    if (this.net.role==='host') {
      if (this.preparing) { this.returnLobby(); return; }
      this.net.send({t:'left',slot,round:this.round});
    }
    const r=this.remotes.find(r=>r.slot===slot);
    if (!r) return;
    this.remotes=this.remotes.filter(x=>x!==r);
    this.scene.remove(r.car.group); r.car.dispose();
    this.race.entries=this.race.entries.filter(e=>e.car!==r.car);
    this._flashLap('P'+(slot+1)+' LEFT'); this.ui.refresh();
  }

  _bindNet() {
    const n=this.net;
    n.on('connect',()=>{
      this.netStatus='Connected · waiting for host';
      n.send({t:'hello',...this._driver(n.slot)});
    });
    n.on('hello',m=>{
      if (n.role!=='host' || n.locked || !n.links.has(m.from)) return;
      const driver={slot:m.from,car:carById(m.car).id,style:m.style || {}};
      this.roster=[this._driver(0),...this.roster.filter(d=>d.slot && d.slot!==m.from),driver]
        .sort((a,b)=>a.slot-b.slot);
      this._publishRoom();
    });
    const valid=m=>Array.isArray(m.roster) && m.roster.length<=4 &&
      m.roster.some(d=>d?.slot===n.slot) && m.roster.every(d=>d && CARS.some(c=>c.id===d.car)) &&
      Number.isInteger(m.mapIndex) && MAPS[m.mapIndex] && TIMES.some(t=>t.id===m.timeId) &&
      Number.isInteger(m.laps) && m.laps>0 && m.laps<=8;
    n.on('lobby',m=>{
      if (n.role!=='guest'||!valid(m)) return;
      this.room=m; this.roster=m.roster; this.netStatus='Waiting for host to start.';
      if (this.mode==='online') this._waitingScreen();
      this.ui.refresh();
    });
    n.on('prepare',m=>{
      if (n.role!=='guest'||!valid(m)||m.roster.length<2) return;
      this.room=m; this._prepare(m); n.send({t:'ready',round:this.round});
    });
    n.on('ready',m=>{
      if (n.role!=='host'||!this.preparing||m.round!==this.round) return;
      if (!Number.isFinite(m.echo)) {
        n.sendTo(m.from,{t:'sync',round:this.round,stamp:performance.now()});
        return;
      }
      if (!Number.isFinite(m.clock)) return;
      this.clockOffsets.set(m.from,m.clock-(performance.now()+m.echo)/2);
      this.readySeats.add(m.from);
      if (this.roster.every(d=>this.readySeats.has(d.slot))) {
        this.greenAt=performance.now()+3500;
        for (const [slot,offset] of this.clockOffsets) n.sendTo(slot,{t:'go',round:this.round,green:this.greenAt+offset});
        this._go();
      }
    });
    n.on('sync',m=>{
      if (this.preparing && m.round===this.round) n.send({t:'ready',round:m.round,echo:m.stamp,clock:performance.now()});
    });
    n.on('go',m=>{
      if (this.preparing && m.round===this.round && Number.isFinite(m.green)) {
        this.greenAt=m.green; this._go();
      }
    });
    n.on('contacts',m=>receiveContacts(this,m));
    n.on('depart',slot=>this._depart(slot));
    n.on('left',m=>{ if(m.round===this.round) this._depart(m.slot); });
    for (const kind of ['state','lap','finish']) n.on(kind,m=>{
      if (this.mode!=='online'||m.round!==this.round) return;
      if (kind==='finish' && n.role==='guest' && m.from===n.slot) {
        this.finishSeats[m.order-1]=m.from;
        if (this._finishShown) this._showFinish();
        return;
      }
      const r=this.remotes.find(x=>x.slot===m.from);
      if (!r) return;
      if (kind==='state') {
        if (acceptState(this,r,m) && n.role==='host') n.send(m,m.from);
      } else if (kind==='lap') {
        if (n.role==='host') n.send(m,m.from);
        if (m.lap>1) this._flashLap('P'+(m.from+1)+' · LAP '+m.lap);
      } else {
        if (n.role==='host') this._recordFinish(m.from,m.time);
        else this.finishSeats[m.order-1]=m.from;
        const e=this.race.entryOf(r.car);
        if (e) { e.finished=true; e.finishOrder=this.finishSeats.indexOf(m.from)+1; }
      }
    });
    n.on('disconnect',()=>{
      this.leaveOnline('Host disconnected. Create or join another room.');
      this._waitingScreen();
    });
    n.on('error',e=>{ this.netStatus=e.message || 'Connection error'; this.ui.refresh(); });
  }

  requestRematch() {
    if (this.net.role==='host' && this.finishSeats.length>=this.roster.length) this.returnLobby();
    else { this.ui.open(); this.ui.showPage(8); }
  }

  _netTick(raw) {
    if (!this.net.connected) return;
    this._netAcc = (this._netAcc || 0) + raw;
    if (this._netAcc < this.net.sendInterval) return;
    this._netAcc %= this.net.sendInterval;
    const c = this.players[0]?.car;
    if (!c) return;
    this._sendRace({t:'state', ...motion(c), seq:++this.stateId, ack:this.hitId, stamp:performance.now()});
  }

  // Render the opponent ~100 ms in the past, interpolating between two snapshots.
  _updateRemote(dt,R) {
    if (!R || !R.buf.length) return;
    const car = R.car, b = R.buf;
    const t = performance.now() - this.net.interpDelay;
    while (b.length > 2 && b[1].rt <= t) b.shift();
    let a = b[0], z = b[1] || b[0];
    let k = z.rt > a.rt ? clamp((t - a.rt) / (z.rt - a.rt), 0, 1) : 1;
    if (t < a.rt) k = 0;
    const lerp = (p, q) => p + (q - p) * k;
    car.position.set(lerp(a.x, z.x), lerp(a.y, z.y), lerp(a.z, z.z));
    let dh = z.h - a.h;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    car.heading = a.h + dh * k;
    car.steer = lerp(a.s, z.s);
    car.fwdSpeed = lerp(a.f, z.f); car.latSpeed = lerp(a.l, z.l);
    // Contacts need world-space velocity, including the sideways drift component.
    const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
    car.vel.x = sin * car.fwdSpeed + cos * car.latSpeed;
    car.vel.z = cos * car.fwdSpeed - sin * car.latSpeed;
    car.speed = Math.hypot(car.fwdSpeed, car.latSpeed);
    car.speedKmh = lerp(a.k, z.k);
    car.slipAngle = Math.atan2(Math.abs(car.latSpeed), Math.max(1, Math.abs(car.fwdSpeed)));
    car.nosActive = !!z.n; car.drifting = !!z.d; car._braking = !!z.b;
    car.syncVisuals(dt);
    this._carEffects(car, dt);
  }

  _render(dt) {
    const w = this._viewWidth ?? innerWidth, h = this._viewHeight ?? innerHeight, r = this.renderer;
    const split = this.mode === 'coop' && this.players.length === 2;
    const post = !split && this.bloom;
    const renderPlayer = (p) => {
      const eye = p.camera.cam.position;
      this.track?.updateStreet?.(eye,this.track.traffic.time);
      this.track?.traffic?.draw(eye,this.scene.fog?.far ?? p.camera.cam.far,p.camera.cam);
      for (const a of this.ais) updateRival(a.car, eye);
      for (const r of this.remotes) updateRival(r.car, eye);
      const visible = p.car.group.visible;
      if (p.camera.hideCarBody) p.car.group.visible = false;
      const probe = !split && this.showFps && !this.isSuspended() ?
        this.gpuMeter?.begin([this.mode,this.mapIndex,this.qualityId,this.renderMode,this.timeId,w,h].join('/')) : undefined;
      try {
        if (this.mirror && this.wetStrength) probe?.section('mirror');
        this.mirror?.capture(r, p.camera.cam, p.car.position.y, split ? 0 : this.wetStrength);
        probe?.section(post && !post.cinematic && !post.mixed ? 'scene+post' : 'scene');
        if (post) post.render(p.camera.cam, dt, probe);
        else r.render(this.scene, p.camera.cam);
      }
      finally { probe?.end(); p.car.group.visible = visible; }
    };
    if (this.mode === 'coop' && this.players.length === 2) {
      r.setScissorTest(true);
      r.setViewport(0, 0, w / 2, h); r.setScissor(0, 0, w / 2, h);
      renderPlayer(this.players[0]);
      r.setViewport(w / 2, 0, w / 2, h); r.setScissor(w / 2, 0, w / 2, h);
      renderPlayer(this.players[1]);
      r.setScissorTest(false);
      r.setViewport(0, 0, w, h);
    } else if (this.players[0]) {
      renderPlayer(this.players[0]);
    }
  }
}

function setRev(box, rpm) {
  const angle = Math.round(Math.max(0, Math.min(8000, rpm || 0)) * 264 / 8000) + 'deg';
  if (box.style.getPropertyValue('--rev') !== angle) box.style.setProperty('--rev', angle);
}

function setReadout(el, value) {
  const next = String(value);
  if (el.textContent !== next) el.textContent = next;
}
