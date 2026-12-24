// World: atmosphere (gradient sky dome, stars, moon), lighting, a textured ground, and a
// rebuildable city built AROUND the current circuit.
//
// Every prop is placed from the track's own geometry, not from a bounding ellipse: props
// either sit at `track.edgePoint(i, offset)` — a point pushed straight out from the road
// edge along the centerline normal — or are rejected when `track.distanceTo()` says they'd
// land too close to the road. That's what keeps trees and buildings off the racing line on
// irregular, splined circuits.

import * as THREE from 'three';
import { addArcades } from './arcades.js';
import { skyTextureFor, timeById, DEFAULT_TIME, registerGlow, applyGlow } from './timeofday.js';
import { qualityById } from './quality.js';
import { buildDistrict } from './scenery.js';
import { buildUltraDressing } from './ultra-dressing.js';

const _DUMMY = new THREE.Object3D();
const BOX = new THREE.BoxGeometry(1, 1, 1);

// ---------- shared textures (built once) ----------
// Repeating bays, 8 across by 16 floors. Separate glass and interior
// masks keep the architecture readable in daylight with the lights off.
function facade(style, tint, lamp) {
  const surfaces = [0, 1].map(() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 256;
    return c;
  });
  const [glass, light] = surfaces.map(c => c.getContext('2d'));
  const rect = (ctx, color, ...box) => { ctx.fillStyle = color; ctx.fillRect(...box); };
  rect(glass, '#283445', 0, 0, 128, 256);
  rect(light, '#000000', 0, 0, 128, 256);
  let seed = 733 + style;
  const rand = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < 256; y += 16) {
    const occupied = rand() > .24;
    const sill = style === 1 ? 5 : 2;
    for (let x = 0; x < 128; x += 16) {
      const rib = style === 2 && x % 32 === 0 ? 4 : 1;
      const w = 16 - rib;
      rect(glass, tint, x + rib, y + 1, w, 15 - sill);
      glass.globalAlpha = .06 + rand() * .24;
      rect(glass, '#c7ecff', x + rib, y + 2, w, 5 + rand() * 6);
      glass.globalAlpha = 1;
      rect(glass, '#a6b8c2', x, y, rib, 16);
      if (occupied && rand() > .35) {
        light.globalAlpha = .45 + rand() * .55;
        rect(light, lamp, x + rib, y + 2, w, 2);
        light.globalAlpha *= .76;
        rect(light, lamp, x + rib, y + 4, w, 3 + rand() * (9 - sill));
        light.globalAlpha = 1;
        rect(light, '#050910', x + 9, y, 1, 16);
      }
    }
    rect(glass, style === 1 ? '#d7d5c6' : '#546475', 0, y + 16 - sill, 128, sill);
    if (style === 1) rect(glass, '#687784', 0, y + 12, 128, 2);
  }
  const [map, emissiveMap] = surfaces.map(canvas => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  });
  return new THREE.MeshStandardMaterial({ map, emissiveMap, emissive: 0xffffff,
    emissiveIntensity: 1.35, roughness: .36, metalness: .28 });
}

function discTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.5, 'rgba(226,236,255,0.6)');
  grad.addColorStop(1, 'rgba(226,236,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
function groundTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(0,0,0,0.10)';
  for (let i = 0; i < 1400; i++) g.fillRect(Math.random() * 256, Math.random() * 256, 1, 1);
  g.strokeStyle = 'rgba(150,170,255,0.10)'; g.lineWidth = 1;
  for (let i = 0; i <= 256; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(70, 70);
  return t;
}
function billboardTexture(text, accentHex) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#070a16'; g.fillRect(0, 0, 256, 128);
  g.strokeStyle = accentHex; g.lineWidth = 6; g.strokeRect(8, 8, 240, 112);
  g.fillStyle = accentHex; for (let i = 0; i < 3; i++) g.fillRect(28 + i * 20, 54, 10, 20);
  g.fillStyle = '#ffffff'; g.font = 'bold 54px Arial'; g.textBaseline = 'middle';
  g.fillText(text, 92, 64);
  return new THREE.CanvasTexture(c);
}

const WINDOW_MATS = [
  facade(0, '#306588', '#bfeeff'),
  facade(1, '#385668', '#ffda98'),
  facade(2, '#494a68', '#ffcfbf'),
];
const NEON_MATS = [
  new THREE.MeshStandardMaterial({ color: 0xff2d95, emissive: 0xff2d95, emissiveIntensity: 1.5 }),
  new THREE.MeshStandardMaterial({ color: 0x22e3ff, emissive: 0x22e3ff, emissiveIntensity: 1.5 }),
  new THREE.MeshStandardMaterial({ color: 0xffb347, emissive: 0xffb347, emissiveIntensity: 1.3 }),
];
const SKYLINE_MAT = new THREE.MeshBasicMaterial({ color: 0x0a0e1e });
const BILLBOARD_WORDS = ['NEON', 'DRIFT', 'V-MAX', 'RUN', 'TURBO', '240'];

const MAX_STARS = 700;

export class World {
  constructor(scene, qualityId = 'high') {
    this.scene = scene;
    this.q = qualityById(qualityId);
    this.cityGroup = null;
    this._spinners = [];
    this._groundTex = groundTexture();

    // Two glow registries: `_glows` for the module-level materials shared across every
    // map, `_cityGlows` for the ones a single buildCity() creates (and which are dropped
    // when the map changes). Both get scaled by the time of day.
    this._glows = [];
    this._cityGlows = [];
    for (const m of WINDOW_MATS) registerGlow(this._glows, m, { floor: 0.06 });
    for (const m of NEON_MATS) registerGlow(this._glows, m, { floor: 0.08 });

    this.time = timeById(DEFAULT_TIME);
    this.nightLevel = this.time.nightLevel;
    this._buildStatic();
  }

  _buildStatic() {
    const scene = this.scene;
    scene.background = new THREE.Color(0x141d3e);
    scene.fog = new THREE.Fog(0x241a44, 300, 1100);

    // Lights are created once and re-coloured by applyTime(), so switching time of day
    // never rebuilds the scene graph or re-allocates shadow maps.
    this.hemi = new THREE.HemisphereLight(0xafc4ff, 0x2a2550, 1.0);
    scene.add(this.hemi);

    const sun = new THREE.DirectionalLight(0xfff0d6, 1.3);
    sun.position.set(160, 220, 100);
    sun.castShadow = this.q.shadows;
    sun.shadow.mapSize.set(this.q.shadowMap, this.q.shadowMap);
    const s = 340;
    sun.shadow.camera.left = -s; sun.shadow.camera.right = s; sun.shadow.camera.top = s; sun.shadow.camera.bottom = -s;
    sun.shadow.camera.near = 10; sun.shadow.camera.far = 760; sun.shadow.bias = -0.0004;
    scene.add(sun); this.sun = sun;

    this.fill = new THREE.DirectionalLight(0xff4fae, 0.3);
    this.fill.position.set(-140, 70, -170);
    scene.add(this.fill);

    this.groundMat = new THREE.MeshStandardMaterial({ color: 0x12162c, roughness: 1, map: this._groundTex });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), this.groundMat);
    // Let the track and cars populate depth before shading large background surfaces.
    ground.renderOrder = 90;
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

    this._sky();
  }

  _sky() {
    this._skyCanvas = skyTextureFor(timeById(DEFAULT_TIME));
    this._skyTex = new THREE.CanvasTexture(this._skyCanvas);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(2200, 32, 16),
      new THREE.MeshBasicMaterial({ map: this._skyTex, side: THREE.BackSide, fog: false, depthWrite: false }));
    dome.renderOrder = 100; this.scene.add(dome);
    this.dome = dome;
    dome.frustumCulled = false;
    // Center independently for each split-screen camera, avoiding sky parallax.
    dome.onBeforeRender = (_, scene, camera) => dome.matrixWorld.copyPosition(camera.matrixWorld);

    const N = MAX_STARS, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = Math.random() * Math.PI * 2, v = Math.random() * 0.55 + 0.05, R = 2000;
      pos[i * 3] = Math.cos(u) * Math.cos(v * Math.PI / 2) * R;
      pos[i * 3 + 1] = Math.sin(v * Math.PI / 2) * R;
      pos[i * 3 + 2] = Math.sin(u) * Math.cos(v * Math.PI / 2) * R;
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xcfe0ff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.85, fog: false, depthWrite: false }));
    this.stars.renderOrder = -1; this.scene.add(this.stars);
    // draw range rather than a rebuild, so quality can change without re-allocating
    this.stars.geometry.setDrawRange(0, this.q.stars);

    this._disc = discTexture();
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._disc, color: 0xdfe8ff, fog: false, depthWrite: false, transparent: true }));
    this.moon.scale.set(190, 190, 1); this.moon.position.set(-760, 700, -1350); this.scene.add(this.moon);

    // A second disc stands in for the sun; invisible at night, it anchors the daytime sky.
    this.sunDisc = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._disc, color: 0xfff3cf, fog: false, depthWrite: false, transparent: true, opacity: 0 }));
    this.sunDisc.scale.set(150, 150, 1); this.scene.add(this.sunDisc);
  }

  // A single baked panorama replaces the gradient. Keep the small canvas for
  // reflections and as a fallback while a new time of day loads.
  _loadSky(id) {
    if (typeof Image === 'undefined' || this._skyId === id) return;
    this._skyId = id;
    const material = this.dome.material;
    if (material.map !== this._skyTex) material.map.dispose();
    material.map = this._skyTex;
    const image = new Image();
    image.decoding = 'async';
    this._pendingSky = image;
    image.onload = () => {
      if (this._pendingSky !== image) return;
      this._pendingSky = null;
      const map = new THREE.Texture(image);
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = THREE.RepeatWrapping;
      // The bake spans -6 to +90 degrees. Clamp below the horizon.
      map.repeat.y = 180 / 96;
      map.offset.y = 1 - map.repeat.y;
      map.needsUpdate = true;
      material.map = map;
      this.sunDisc.visible = false;
    };
    image.onerror = () => {
      if (this._pendingSky === image) this._pendingSky = this._skyId = null;
    };
    image.src = new URL('../assets/sky-' + id + '.webp', import.meta.url).href;
  }

  // Switch time of day. `theme` is the current map, so the ground can keep part of its
  // identity tint while still reading as daylight.
  applyTime(preset, theme = {}, renderer = null, ultra = false) {
    this.time = preset;
    this.nightLevel = preset.nightLevel;

    // repaint the dome gradient in place
    const fresh = skyTextureFor(preset);
    const ctx = this._skyCanvas.getContext('2d');
    ctx.clearRect(0, 0, this._skyCanvas.width, this._skyCanvas.height);
    ctx.drawImage(fresh, 0, 0);
    this._skyTex.needsUpdate = true;
    this._loadSky(preset.id);
    // Frame the sunset off-centre on the starting straight.
    const yaw = preset.id === 'dusk' && theme.district !== 'downtown' ? -56 * Math.PI / 180 : 0;
    this.dome.rotation.y = yaw;

    this.scene.fog.color.setHex(preset.fog.color);
    this.scene.fog.near = preset.fog.near * .48;
    this.scene.fog.far = preset.fog.far * this.q.fogScale;
    if (theme.district === 'downtown' && preset.id === 'night') {
      this.scene.fog.color.setHex(0x342c66);
      this.scene.fog.near = 32;
      this.scene.fog.far = 310*this.q.fogScale;
    }
    this.scene.background.setHex(preset.fog.color);

    this.hemi.color.setHex(preset.hemi.sky);
    this.hemi.groundColor.setHex(preset.hemi.ground);
    this.hemi.intensity = preset.hemi.intensity;

    this.sun.color.setHex(preset.key.color);
    this.sun.intensity = preset.key.intensity;
    this.sun.position.set(...preset.key.pos).applyEuler(this.dome.rotation);

    this.fill.color.setHex(preset.fill.color);
    this.fill.intensity = preset.fill.intensity;
    this.fill.position.set(...preset.fill.pos);

    if (renderer) renderer.toneMappingExposure = preset.exposure;
    // A small, filtered environment gives paint and glazing broad sky reflections.
    // Rebuild only on a time change, not every map or quality change.
    // No neon signs in the canyon, so its road must not reflect any.
    const canyon = theme.district === 'canyon';
    const envKey = preset.id + (ultra ? ':ultra' : '') + (canyon ? ':canyon' : '');
    if (renderer && this._environmentTime !== envKey) {
      const c = document.createElement('canvas'); c.width = 512; c.height = 256;
      const g = c.getContext('2d'); g.drawImage(this._skyCanvas, 0, 0, 512, 256);
      const band = g.createLinearGradient(0, 75, 0, 165);
      band.addColorStop(0, '#e5f3ff00'); band.addColorStop(0.45, preset.id === 'day' ? '#e5f3ff' : preset.id === 'dusk' ? '#ffc397' : (ultra && preset.nightLevel > 0.3 ? '#2a3546' : '#8eaac3')); band.addColorStop(1, '#14202e00');
      g.fillStyle = band; g.fillRect(0, 75, 512, 90);
      // Ultra after dark: a ring of city neon around the horizon, so the wet road,
      // paint and glass pick up coloured streaks instead of a flat grey band.
      if (preset.nightLevel > 0.3 && !canyon) {
        // Bake strip lights into the existing reflection probe once per time change.
        for (let i=0; i<12; i++) {
          const x=i*43, y=82+(i%3)*9;
          g.fillStyle='#101326'; g.fillRect(x,y,35,47);
          g.fillStyle=['#9cfaff','#ffe0bd','#ff3879'][i%3];
          g.fillRect(x,y,3,38); g.fillRect(x,y,34,3);
        }
        const neon = ['#ff2d95', '#22e3ff', '#ffb02e', '#ffffff', '#9b5cff', '#22e3ff', '#ff2d95', '#ffd2a0'];
        let s = 77;
        const rnd = () => ((s = (1664525 * s + 1013904223) >>> 0) / 4294967296);
        g.globalAlpha = Math.min(1, preset.nightLevel);
        for (let i = 0; i < 46; i++) {
          const x = rnd() * 512, y = 112 + rnd() * 34, w = 3 + rnd() * 16, h = 2 + rnd() * 9;
          g.fillStyle = neon[i % neon.length];
          g.fillRect(x, y, w, h);
        }
        g.globalAlpha = 1;
      }
      const texture = new THREE.CanvasTexture(c); texture.mapping = THREE.EquirectangularReflectionMapping; texture.colorSpace = THREE.SRGBColorSpace;
      const pmrem = new THREE.PMREMGenerator(renderer);
      const target = pmrem.fromEquirectangular(texture);
      this.scene.environment = target.texture;
      this._environment?.dispose(); this._environment = target; this._environmentTime = envKey;
      texture.dispose(); pmrem.dispose();
    }

    this.stars.material.opacity = preset.stars;
    this.stars.visible = preset.stars > 0.01;
    this.moon.material.opacity = preset.moon;
    this.moon.visible = preset.moon > 0.01;

    const sd = preset.sunDisc;
    this.sunDisc.material.opacity = sd.opacity;
    this.sunDisc.material.color.setHex(sd.color);
    this.sunDisc.position.set(...sd.pos).applyEuler(this.dome.rotation);
    this.sunDisc.scale.set(sd.scale, sd.scale, 1);
    this.sunDisc.visible = sd.opacity > 0.01 && this.dome.material.map === this._skyTex;

    this._applyGround(theme);
    applyGlow(this._glows, this.nightLevel);
    applyGlow(this._cityGlows, this.nightLevel);
  }

  _applyGround(theme = {}) {
    const base = theme.ground !== undefined ? theme.ground : 0x12162c;
    this.groundMat.color.setHex(base);
    const mix = this.time?.groundMix;
    if (mix) this.groundMat.color.lerp(new THREE.Color(mix.color), mix.t);
  }

  // (Re)build scenery around `track`. All placement is derived from the track geometry.
  buildCity(track, theme = {}) {
    if (this.cityGroup) {
      this.scene.remove(this.cityGroup);
      const shared = new Set([...WINDOW_MATS, ...NEON_MATS, SKYLINE_MAT]);
      const resources = new Set();
      this.cityGroup.traverse((o) => {
        if (o.geometry && o.geometry !== BOX) resources.add(o.geometry);
        if (o.material && !shared.has(o.material)) {
          resources.add(o.material);
          for (const key of ['map', 'emissiveMap']) if (o.material[key]) resources.add(o.material[key]);
        }
        if (o.isInstancedMesh) o.dispose();
      });
      resources.forEach(r => r.dispose());
    }
    this._spinners = [];
    this._cityGlows = [];
    this._batches = new Map();
    const group = new THREE.Group();
    const accent = theme.accent ?? 0x22e3ff;
    if (theme.ground !== undefined) this.groundMat.color.setHex(theme.ground);

    this._plots = [];
    this._facades = WINDOW_MATS.map(() => ({pos:[], uv:[], idx:[]}));
    this.track = track;
    this.clearance = track.width / 2 + 10; // nothing solid closer than this to the road

    if (track.free) {
      track.skyline(this);
      this._skyline(group, track);
    } else {
    if (!['canyon', 'airport'].includes(theme.district)) this._trees(group, track, theme);
    this._billboards(group, track, accent);
    if (!['canyon', 'airport'].includes(theme.district)) this._towers(group, track, theme);
    this._infield(group, track, theme, accent);
    if (theme.district !== 'canyon') this._skyline(group, track);
    buildDistrict(group, track, theme, this.q, this._cityGlows);
    if (this.q.ultra) buildUltraDressing(group, track, theme, this._cityGlows);
    }
    this._finishTowers(group);
    addArcades(group,track,theme,this.q);
    this._flushBatches(group);

    // Only reorder opaque scenery. Transparent lights retain their blending order.
    for (const obj of group.children) {
      if (obj.isMesh && !obj.material.transparent) {
        obj.renderOrder = WINDOW_MATS.includes(obj.material) ? 50 : 20;
      }
    }
    this.cityGroup = group;
    this.scene.add(group);
  }

  // Trees hugging the outside of the circuit — offset along the centerline normal, so
  // they follow every curve instead of cutting across it.
  _trees(group, track, theme) {
    const n = track.waypoints.length;
    const slots = [];
    for (let i = 0; i < n; i += this.q.treeStep) {
      if (i <= 11 || i >= n - 3 || Math.random() < 0.45) continue; // grid stands
      const off = track.width / 2 + 6 + Math.random() * 16;
      const e = track.edgePoint(i, off);
      if (track.distanceTo(e.x, e.z) < track.width / 2 + 5) continue;
      slots.push(e);
    }
    if (!slots.length) return;

    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.3, 1.9, 6);
    const leafGeo = new THREE.IcosahedronGeometry(1.6, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3520, roughness: 1 });
    const leafMat = new THREE.MeshStandardMaterial({ color: theme.palms ? 0x2f9e62 : 0x2f7d46, roughness: 1 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, slots.length);
    const leaves = new THREE.InstancedMesh(leafGeo, leafMat, slots.length);
    trunks.castShadow = true; leaves.castShadow = true;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < slots.length; i++) {
      const e = slots[i];
      const k = 0.85 + Math.random() * 0.95;
      q.setFromAxisAngle(up, Math.random() * Math.PI);
      sc.set(k, k, k);
      pos.set(e.x, 0.95 * k, e.z); m.compose(pos, q, sc); trunks.setMatrixAt(i, m);
      pos.set(e.x, 3.1 * k, e.z); m.compose(pos, q, sc); leaves.setMatrixAt(i, m);
    }
    trunks.instanceMatrix.needsUpdate = true; leaves.instanceMatrix.needsUpdate = true;
    group.add(trunks); group.add(leaves);
  }

  _billboards(group, track, accent) {
    const accentHex = '#' + accent.toString(16).padStart(6, '0');
    const postMat = new THREE.MeshStandardMaterial({ color: 0x1a1f2e, roughness: 0.7 });
    const n = track.waypoints.length, count = 6;
    for (let b = 0; b < count; b++) {
      const i = Math.floor((b / count) * n) + 7;
      const idx = (b === 0 ? 15 : i) % n;
      const e = track.edgePoint(idx, track.width / 2 + 15);
      if (track.distanceTo(e.x, e.z) < track.width / 2 + 9) continue; // keep clear of shortcut roads
      const road = track.waypoints[idx];
      const face = Math.atan2(road.x - e.x, road.z - e.z); // look back at the road
      const g = new THREE.Group(); g.position.set(e.x, 0, e.z); g.rotation.y = face;
      for (const px of [-5, 5]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 11, 6), postMat);
        post.position.set(px, 5.5, 0); g.add(post);
      }
      const tex = billboardTexture(BILLBOARD_WORDS[b % BILLBOARD_WORDS.length], accentHex);
      const panelMat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.0 });
      registerGlow(this._cityGlows, panelMat, { floor: 0.22 });
      const panel = new THREE.Mesh(new THREE.BoxGeometry(13, 6.5, 0.4), panelMat);
      panel.position.set(0, 12, 0); g.add(panel);
      group.add(g);
    }
  }

  // Lit towers set well back from the outside of the circuit.
  // Instancing: collect transforms per (geometry, material, shadow) and emit one
  // InstancedMesh per bucket at the end of buildCity — hundreds of boxes → a few calls.
  _put(geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, shadow = false, rx = 0, ry = 0, rz = 0) {
    const key = geo.uuid + mat.uuid + (shadow ? 1 : 0);
    let b = this._batches.get(key);
    if (!b) { b = { geo, mat, shadow, list: [] }; this._batches.set(key, b); }
    const o = _DUMMY; o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(sx, sy, sz); o.updateMatrix();
    b.list.push(o.matrix.clone());
  }
  _flushBatches(group) {
    for (const b of this._batches.values()) {
      const im = new THREE.InstancedMesh(b.geo, b.mat, b.list.length);
      b.list.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
      im.castShadow = b.shadow; im.receiveShadow = b.shadow;
      group.add(im);
    }
    this._batches.clear();
  }
  // One indexed mesh per facade style. World-sized UVs keep storeys
  // consistent across both the podium and the narrower upper floors.
  _tower(x, z, w, h, d, neonChance) {
    const style = Math.floor(Math.random() * 3);
    const lit = Math.random() < neonChance;
    if (this.track.distanceTo(x, z) < this.clearance + Math.hypot(w, d) / 2) return;
    if (this._plots.some(p => Math.abs(x-p.x) < (w+p.w)/2+2 && Math.abs(z-p.z) < (d+p.d)/2+2)) return;
    this._plots.push({x,z,w,d});
    const {pos, uv, idx} = this._facades[style];
    const floors = Math.round(h / 3.5);
    const offset = Math.floor(Math.abs(x+z)) % 16;
    const tier = (bottom, top, scale, taper = 1) => {
      const a = w*scale/2, b = d*scale/2;
      const cut = style === 0 ? .53 : style === 1 ? .22 : 0;
      const u = a*(1-cut), v = b*(1-cut);
      const ring = cut ? [[-u,-b],[u,-b],[a,-v],[a,v],[u,b],[-u,b],[-a,v],[-a,-v]]
                       : [[-a,-b],[a,-b],[a,b],[-a,b]];
      const lo = bottom*3.5, hi = top*3.5;
      for (let i=0; i<ring.length; i++) {
        const [ax,az] = ring[i], [bx,bz] = ring[(i+1)%ring.length];
        const k = pos.length/3;
        pos.push(x+ax,lo,z+az, x+bx,lo,z+bz, x+bx*taper,hi,z+bz*taper, x+ax*taper,hi,z+az*taper);
        const span = Math.max(1, Math.round(Math.hypot(ax-bx,az-bz)/2.35))/8;
        const s = i/8, t = (bottom+offset)/16, end = (top+offset)/16;
        uv.push(s,t, s+span,t, s+span,end, s,end);
        idx.push(k,k+3,k+1,k+1,k+3,k+2);
      }
      const k = pos.length/3;
      for (const [dx,dz] of ring) {
        pos.push(x+dx*taper,hi,z+dz*taper); uv.push(.04,.004);
      }
      for (let i=2; i<ring.length; i++) idx.push(k,k+i,k+i-1);
    };
    const split = Math.floor(floors * (style === 1 ? .34 : .72));
    tier(0, split, 1);
    tier(split, floors, style === 1 ? .72 : .88, style === 0 ? .68 : 1);
    const roof = floors * 3.5;
    if (style === 2) {
      tier(floors, floors+2, .55);
      this._put(BOX, SKYLINE_MAT, x, roof+11, z, .45, 8, .45);
    } else if (style === 1 && this.q.id !== 'low') {
      // Projecting terrace slabs, inset at the chamfered corners.
      for (let f=split; f<floors; f+=3)
        this._put(BOX, SKYLINE_MAT, x, f*3.5+.12, z, w*.78, .24, d*.78);
    }
    if (lit) {
      const size = [.4,.53,.57][style];
      this._put(BOX, NEON_MATS[style], x, roof+.2, z, w*size, .4, d*size);
    }
  }
  _finishTowers(group) {
    this._facades.forEach(({pos,uv,idx}, i) => {
      if (!idx.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, WINDOW_MATS[i]);
      mesh.userData.reflectCity = true;
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    });
    this._plots = this._facades = null;
  }
  _towers(group, track, theme) {
    const n = track.waypoints.length;
    const step = theme.infield === 'industrial' ? Math.max(3, this.q.towerStep - 2) : this.q.towerStep;
    for (let i = 0; i < n; i += step) {
      const off = track.width / 2 + 34 + Math.random() * 70;
      const e = track.edgePoint(i, off);
      if (track.distanceTo(e.x, e.z) < this.clearance + 14) continue;
      const w = 12 + Math.random() * 13, d = 12 + Math.random() * 13, h = 20 + Math.random() * 62;
      this._tower(e.x, e.z, w, h, d, 0.6);
    }
  }

  // Infield water and planting complement the district's authored landmarks.
  // Candidate positions are rejected unless they clear the road by `clearance`.
  _infield(group, track, theme, accent) {
    const kind = theme.infield ?? 'plaza';
    const ex = track.extent.x, ez = track.extent.z;

    // scatter infield dressing, rejecting anything near the road
    const tryPlace = (make, attempts) => {
      for (let k = 0; k < attempts; k++) {
        const x = (Math.random() - 0.5) * 2 * ex * 0.8;
        const z = (Math.random() - 0.5) * 2 * ez * 0.8;
        if (track.distanceTo(x, z) < this.clearance + 8) continue;
        if (kind === 'water' && Math.hypot((x-44)/70,(z-51)/48) < 1) continue;
        if (Math.hypot(x, z) < (theme.district === 'downtown' ? 45 : 12)) continue;
        make(x, z);
      }
    };

    if (kind === 'water') {
      const waterMat = new THREE.MeshStandardMaterial({ color: 0x174d62, roughness: 0.25, metalness: 0.6 });
      const water = new THREE.Mesh(new THREE.CircleGeometry(1, 64), waterMat);
      water.scale.set(65, 43, 1);
      water.position.set(44, 0, 51);
      water.rotation.x = -Math.PI / 2; water.position.y = 0.035; group.add(water);
    }
    if (theme.palms) {
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4326, roughness: 1 });
      const frondMat = new THREE.MeshStandardMaterial({ color: 0x2f9e62, roughness: 1, side: THREE.DoubleSide });
      const trunkGeo = new THREE.CylinderGeometry(0.25, 0.4, 7, 6), frondGeo = new THREE.ConeGeometry(0.6, 4.2, 4);
      tryPlace((x, z) => {
        this._put(trunkGeo, trunkMat, x, 3.5, z, 1, 1, 1, true, 0, 0, (Math.random() - 0.5) * 0.3);
        for (let i = 0; i < 6; i++) {
          this._put(frondGeo, frondMat, x, 7, z, 1, 1, 1, false, 0, (i / 6) * Math.PI * 2, (Math.PI / 2.6) * Math.cos((i / 6) * Math.PI * 2));
        }
      }, 14);
    }
    if (kind === 'industrial' && theme.district !== 'canyon') {
      const crateMat = new THREE.MeshStandardMaterial({ color: 0x3a2f22, roughness: 0.9 });
      tryPlace((x, z) => {
        const sz = 2.5 + Math.random() * 3;
        this._put(BOX, crateMat, x, sz / 2, z, sz, sz, sz, true);
      }, 22);
    }
    if (theme.district === 'downtown') {
      const count = kind === 'towers' ? 14 : 7;
      tryPlace((x, z) => {
        const w = 11 + Math.random() * 11, d = 11 + Math.random() * 11;
        const h = (kind === 'towers' ? 30 : 16) + Math.random() * 45;
        this._tower(x, z, w, h, d, 0.5);
      }, count);
    }
  }

  _skyline(group, track) {
    const ex = track.extent.x, ez = track.extent.z;
    for (let i = 0; i < this.q.skyline; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rx = ex + 330 + Math.random() * 560, rz = ez + 330 + Math.random() * 560;
      const w = 16 + Math.random() * 28, h = 40 + Math.random() * 160;
      const x = Math.cos(ang) * rx, z = Math.sin(ang) * rz;
      this._put(BOX, SKYLINE_MAT, x, h / 2, z, w, h, 16 + Math.random() * 28);
      // Setbacks and spires share the silhouette batch.
      if (i % 3 !== 0) this._put(BOX, SKYLINE_MAT, x, h*1.055, z, w*.63, h*.11, 12);
      if (i % 3 === 1) this._put(BOX, SKYLINE_MAT, x, h*1.19, z, 1.6, h*.16, 1.6);
      if (Math.random() < 0.25) this._put(BOX, NEON_MATS[(Math.random() * NEON_MATS.length) | 0], x, h * [1,1.27,1.11][i%3] + .6, z, w * 0.5, 1.2, 1.2);
    }
  }

  update(dt) { for (const s of this._spinners) s.obj.rotation.y += s.speed * dt; }

  // Apply the parts of a quality preset that can change without rebuilding the scene.
  // Scenery density (trees/towers/skyline) is baked into buildCity, so the caller reloads
  // the map after this to pick those up.
  setQuality(qualityId) {
    this.q = qualityById(qualityId);
    this.sun.castShadow = this.q.shadows;
    if (this.sun.shadow.mapSize.x !== this.q.shadowMap) {
      // the existing shadow render target is the wrong size; drop it so three rebuilds it
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(this.q.shadowMap, this.q.shadowMap);
    }
    this.stars.geometry.setDrawRange(0, this.q.stars);
    if (this.time) this.scene.fog.far = this.time.fog.far * this.q.fogScale;
  }

  // Ground tint only — sky, fog and lighting all come from the time-of-day preset now.
  setGroundTheme(theme) { this._applyGround(theme); }
}
