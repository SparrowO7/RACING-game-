// Authored district landmarks, batched by material to keep mobile draw calls bounded.
import * as THREE from 'three';
import { registerGlow } from './timeofday.js';

export function buildDistrict(group, track, theme, quality, glows) {
  const district = theme.district || 'harbor';
  let seed = [...district].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const material = (color, roughness = 0.8, metalness = 0.1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const concrete = material(0x596471), metal = material(0x253644, 0.45, 0.6), pale = material(0xd3d7cc);
  const glass = material(0x224956, 0.2, 0.7), wood = material(0x70584b), gold = material(0xe6a449, 0.5, 0.5);
  const colors = [material(0x287b89), material(0xb55543), material(0xd2b477), material(0x33495f)];
  const rock = [material(0x8d5947), material(0xb57654), material(0x613f39)];
  const glow = registerGlow(glows, new THREE.MeshStandardMaterial({ color: theme.accent, emissive: theme.accent, emissiveIntensity: 1.3 }), { floor: 0.16 });
  const warm = registerGlow(glows, new THREE.MeshStandardMaterial({ color: 0xffdca7, emissive: 0xffc078, emissiveIntensity: 1.2 }), { floor: 0.10 });
  const tail = registerGlow(glows, new THREE.MeshStandardMaterial({ color: 0x55080c, emissive: 0xff2030, emissiveIntensity: 1.6 }), { floor: 0.12 });
  const tyre = material(0x15171b, 0.9, 0.0);
  const batches = new Map();
  const dummy = new THREE.Object3D();
  const addBox = (mat, x, y, z, w, h, d, angle = 0) => {
    if (!batches.has(mat)) batches.set(mat, []);
    dummy.position.set(x, y, z); dummy.rotation.set(0, angle, 0); dummy.scale.set(w, h, d); dummy.updateMatrix();
    batches.get(mat).push(dummy.matrix.clone());
  };
  const anchor = (fraction, offset, radius, inside = false) => {
    const i = Math.floor(fraction * track.waypoints.length) % track.waypoints.length;
    const e = inside ? track.innerPoint(i, offset) : track.edgePoint(i, offset);
    if (track.distanceTo(e.x, e.z) < track.width / 2 + radius + 3) return null;
    return { ...e, angle: track.poseAt(i).heading };
  };
  const local = (a, mat, x, y, z, w, h, d) => {
    const c = Math.cos(a.angle), s = Math.sin(a.angle);
    addBox(mat, a.x + x * c + z * s, y, a.z - x * s + z * c, w, h, d, a.angle);
  };
  // Kerbside parked cars: three boxes plus tail lights, all folded into the shared batches.
  const parked = (a, x, z, color, flip) => {
    const c = Math.cos(a.angle), s = Math.sin(a.angle);
    const wx = a.x + x * c + z * s, wz = a.z - x * s + z * c;
    if (track.distanceTo(wx, wz) < track.width / 2 + 3.2) return;
    const d = flip ? -1 : 1;
    local(a, tyre, x, 0.34, z, 3.9, 0.62, 1.7);
    local(a, color, x, 0.72, z, 4.3, 0.55, 1.86);
    local(a, glass, x - 0.15 * d, 1.22, z, 2.2, 0.5, 1.62);
    local(a, color, x - 0.15 * d, 1.5, z, 2.0, 0.07, 1.55);
    local(a, tail, x - 2.16 * d, 0.82, z, 0.06, 0.16, 1.5);
  };
  const sign = (a, title, subtitle, width = 12, height = 4, y = 7) => {
    const canvas = document.createElement('canvas'); canvas.width = 768; canvas.height = 256;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#0b1820'; ctx.fillRect(0, 0, 768, 256);
    ctx.fillStyle = '#' + theme.accent.toString(16).padStart(6, '0'); ctx.fillRect(0, 0, 12, 256);
    ctx.fillRect(38, 205, 692, 3); ctx.font = 'bold 65px Arial'; ctx.fillText(title, 38, 113, 680);
    ctx.fillStyle = '#bdcdd3'; ctx.font = '22px Arial'; ctx.fillText(subtitle, 40, 167, 680);
    const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = registerGlow(glows, new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.7, side: THREE.DoubleSide }), { floor: 0.2 });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    board.position.set(a.x, y, a.z); board.rotation.y = a.angle; group.add(board);
  };

  // Human-scale frontage gives the road a street edge instead of isolated towers.
  if (district !== 'canyon' && district !== 'airport') {
    const count = quality.id === 'low' ? 12 : 22;
    for (let i = 0; i < count; i++) {
      if ((i + 0.3) / count * track.waypoints.length < 13) continue;
      const a = anchor((i + 0.3) / count, track.width / 2 + 17, 10);
      if (!a) continue;
      const center = track.waypoints[Math.floor((i + .3) / count * track.waypoints.length)];
      a.angle = Math.atan2(center.x - a.x, center.z - a.z);
      const h = Math.max(i % 5 === 0 ? 7.4 : 5, 5 + random() * 5);
      local(a, colors[i % 4], 0, h / 2, 0, 13, h, 7);
      local(a, concrete, 0, 0.22, 1, 15, 0.44, 11);
      local(a, metal, 0, h + 0.18, 0, 13.6, 0.36, 7.6);
      for (const x of [-4, 0, 4]) {
        local(a, glass, x, 2.05, 3.55, 3.2, 3.1, 0.08);
        local(a, warm, x, 3.7, 3.60, 3.1, 0.09, 0.10);
      }
      // Recessed glazing, door frames and upper apartment windows.
      local(a, metal, 0, 2.05, 3.62, .12, 3.1, .12);
      if (quality.id !== 'low') {
        for (const x of [-5.95, -2, 2, 5.95])
          local(a, pale, x, 2.25, 3.65, .3, 3.65, .42);
        if (h > 6.9 && i % 5 !== 0) {
          for (const x of [-4.5,-1.5,1.5,4.5]) {
            local(a, glass, x, h-1.55, 3.54, 2.3, 1.65, .12);
            local(a, i % 2 ? warm : pale, x, h-.82, 3.63, 2.3, .13, .1);
          }
          local(a, concrete, 0, h-2.45, 3.7, 13.2, .18, .65);
        }
        local(a, concrete, 3, h+.85, -1, 3.6, 1.34, 2.4);
        local(a, metal, 3, h+1.55, -1, 3.8, .14, 2.6);
      }
      local(a, glow, 0, 4.5, 3.7, 11, 0.10, 0.20);
      local(a, metal, 0, 4.1, 4.1, 13, 0.20, 1.2);
      if (quality.id !== 'low' && random() < 0.75) parked(a, -3.2 + random() * 2, 8.4, colors[(i + 1) % 4], random() < 0.5);
      if (quality.id !== 'low' && random() < 0.45) parked(a, 3.6, 8.4, [pale, metal, colors[(i + 3) % 4]][i % 3], random() < 0.5);
      if (i % 5 === 0) {
        const s = Math.sin(a.angle), c = Math.cos(a.angle);
        sign({x: a.x + s * 3.72, z: a.z + c * 3.72, angle: a.angle}, ['AFTER HOURS', 'MOTOR WORKS', 'PORT / 09', 'NIGHT MARKET', 'FUEL & CO.'][i / 5 % 5], 'OPEN LATE  /  STREET DIVISION', 9, 2.5, h - 1.45);
      }
    }
  }
  if (district === 'harbor') {
    for (let i = 0; i < 9; i++) {
      const a = anchor(i / 9 + 0.03, track.width / 2 + 45, 22, i % 2 === 0);
      if (!a) continue;
      local(a, concrete, 0, 0.14, 0, 30, 0.28, 30);
      for (let j = 0; j < 5; j++) {
        const x = (j % 3 - 1) * 6, y = j > 2 ? 5.5 : 1.9, z = j > 2 ? 0 : 5;
        local(a, colors[(i + j) % 4], x, y, z, 5.6, 3.6, 12);
        for (let rib = -5; rib <= 5; rib += 1) local(a, metal, x + 2.83, y, z + rib, 0.08, 3.45, 0.10);
      }
      if (i % 3 === 0) {
        for (const x of [-10, 10]) local(a, gold, x, 16, 0, 1.2, 32, 1.6);
        local(a, gold, 0, 32, 1, 25, 1.6, 3);
        local(a, gold, 0, 34, 1, 1.6, 1.2, 34);
        local(a, metal, 0, 25, 12, 0.10, 18, 0.10);
        local(a, gold, 0, 16, 12, 5, 0.4, 2);
        local(a, glass, 3, 30, 1, 3.5, 3, 3.5);
      }
    }
  } else if (district === 'canyon') {
    // One InstancedMesh per rock strata layer: 3 draw calls instead of ~174.
    const geometry = new THREE.CylinderGeometry(0.65, 1, 1, 7, 1);
    const mesas = [[], [], []], dummy = new THREE.Object3D();
    // SAMPLE: detailed cliffs on the first part of the lap only.
    const CLIFF_FROM = 0.07, CLIFF_TO = 0.25, realRocks = quality.id !== 'low';
    if (realRocks) buildCliffs(group, track, anchor, CLIFF_FROM, CLIFF_TO);
    for (let i = 0; i < 58; i++) {
      if (i < 4) continue; // leave room for the starting grandstands
      const a = anchor(i / 58, track.width / 2 + 24 + random() * 30, 17);
      if (!a) continue;
      const height = 16 + random() * 45, width = 9 + random() * 8;
      if (realRocks && i / 58 < CLIFF_TO) continue; // the detailed cliffs stand here
      for (let layer = 0; layer < 3; layer++) {
        dummy.position.set(a.x, height * (layer + 0.5) / 3, a.z); dummy.rotation.set(0, i * 0.8, 0);
        dummy.scale.set(width * (1 - layer * 0.16), height / 3, width * (1 - layer * 0.12));
        dummy.updateMatrix(); mesas[layer].push(dummy.matrix.clone());
      }
    }
    for (let layer = 0; layer < 3; layer++) {
      if (!mesas[layer].length) continue;
      const im = new THREE.InstancedMesh(geometry, rock[layer], mesas[layer].length);
      mesas[layer].forEach((m, k) => im.setMatrixAt(k, m));
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
      im.castShadow = true; im.receiveShadow = true; group.add(im);
    }
    const a = anchor(0.1, track.width / 2 + 25, 12);
    if (a) { a.angle += Math.PI / 2; sign(a, 'RAZOR PASS', 'RIDGE ROAD   /   SECTOR 01', 17, 5, 8); }
  } else if (district === 'airport') {
    for (let i = 0; i < 6; i++) {
      const a = anchor((i + 0.4) / 6, track.width / 2 + 50, 28);
      if (!a) continue;
      local(a, pale, 0, 6, 0, 36, 12, 25);
      local(a, metal, 0, 5, 12.6, 28, 9, 0.2);
      local(a, glow, 0, 10, 12.8, 29, 0.12, 0.3);
      local(a, concrete, 0, 0.12, 18, 42, 0.24, 15);
      for (let k = -3; k <= 3; k++) local(a, pale, k * 4, 5, 12.8, 0.10, 8, 0.1);
    }
    const a = { x: 0, z: 0, angle: 0 };
    local(a, concrete, 0, 17, 0, 7, 34, 7);
    local(a, pale, 0, 32, 0, 15, 2, 12);
    local(a, glass, 0, 35, 0, 13, 4, 10);
    local(a, metal, 0, 37.5, 0, 16, 1, 13);
    local(a, glow, 0, 38.1, 0, 16, 0.15, 13);
    local(a, metal, 0, 43, 0, 0.25, 10, 0.25);
    for (let i = -8; i <= 8; i++) {
      addBox(pale, i * 10, 0.08, 25, 5, 0.05, 0.7);
      addBox(glow, i * 10, 0.3, 31, 0.4, 0.5, 0.4);
    }
  } else if (district === 'marina') {
    // Piers and small yachts sit within the central water, safely inside the circuit.
    for (let i = -2; i <= 2; i++) {
      addBox(wood, 44 + i * 17, 0.45, 51, 3, 0.6, 48);
      for (let j = -1; j <= 1; j++) {
        const x = 44 + i * 17 + 6, z = 51 + j * 14;
        addBox(pale, x, 0.65, z, 5, 1.2, 10);
        addBox(glass, x, 1.6, z - 1, 3.4, 1.2, 4.6);
        addBox(pale, x, 2.3, z - 1, 3.8, 0.2, 5);
        addBox(metal, x, 5.5, z, 0.08, 9, 0.08);
      }
    }
    // A cable-stayed bridge beyond the course becomes a clear horizon landmark.
    const z = -track.extent.z - 100;
    addBox(concrete, 0, 12, z, 280, 2, 12);
    for (const x of [-65, 65]) {
      addBox(pale, x, 37, z, 3, 74, 4);
      for (const side of [-1, 1]) for (let j = 1; j <= 5; j++) {
        const start = new THREE.Vector3(x, 68, z), end = new THREE.Vector3(x + side * j * 12, 13, z);
        const delta = end.clone().sub(start);
        const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, delta.length(), 4), pale);
        cable.position.copy(start.add(end).multiplyScalar(0.5)); cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()); group.add(cable);
      }
    }
  } else if (district === 'downtown') {
    // Stepped signature tower with a floating illuminated crown.
    for (let i = 0; i < 5; i++) {
      addBox(glass, 0, 14 + i * 24, 0, 30 - i * 4, 28, 30 - i * 4);
      addBox(glow, 0, 28 + i * 24, 0, 30.5 - i * 4, 0.35, 30.5 - i * 4);
    }
    addBox(metal, 0, 141, 0, 0.8, 45, 0.8);
    addBox(pale, 0, 1, 0, 50, 2, 46);
  }
  // Modular spectator stands beside the grid. Reuse the district material batches.
  for (const i of [0, 4, 8]) {
    const stand = anchor(i / track.waypoints.length, track.width / 2 + 13, 9);
    if (!stand) continue;
    for (let row=0;row<5;row++) {
      const x=row*1.55-3, y=1.45+row*.84;
      local(stand,concrete,x,y/2,0,1.6,y,22);
      for(let seat=-10;seat<=10;seat++) {
        if (seat%7===0) continue;
        local(stand,random()<.28?pale:colors[1],x,y+.28,seat,.75,.54,.82);
      }
    }
    for (const z of [-10,0,10]) local(stand,metal,4.6,4.6,z,.32,9.2,.32);
    local(stand,metal,0,9.2,0,11,.45,23);
    local(stand,glow,-5.5,9.1,0,.18,.35,23);
    local(stand,warm,-4.8,8.9,0,.3,.15,21);
  }
  // Each material has one draw call, regardless of how many facade ribs it contains.
  const geo = new THREE.BoxGeometry(1, 1, 1);
  for (const [mat, matrices] of batches) {
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.castShadow = true; inst.receiveShadow = true; inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }
  // Unused palette entries never reach the scene's disposal traversal.
  for (const mat of [concrete, metal, pale, glass, wood, gold, ...colors, ...rock, glow, warm, tail, tyre]) {
    if (!batches.has(mat) && !group.getObjectsByProperty('material', mat).length) mat.dispose();
  }
}

// ---- Razor Pass cliffs -------------------------------------------------
// Two shared rock shapes, instanced: 2 draw calls for the whole section.
// Layers and shading are baked into vertex colours, so no extra lights or maps.
function buildCliffs(group, track, anchor, from, to) {
  let seed = 7331;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: rockTexture(rnd) });
  const lists = [[], []], dummy = new THREE.Object3D();
  const put = (a, r, h, sink) => {
    dummy.position.set(a.x, -sink, a.z);
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    dummy.scale.set(r, h, r * (0.8 + rnd() * 0.2));
    dummy.updateMatrix();
    lists[rnd() < 0.5 ? 0 : 1].push(dummy.matrix.clone());
  };
  const half = track.width / 2, steps = Math.round(track.length * (to - from) / 17);
  for (let k = 0; k < steps; k++) {
    const f = from + (to - from) * (k + rnd() * 0.4) / steps;
    for (const inside of [false, true]) {
      const r = 10 + rnd() * 5, a = anchor(f, half + r * 1.15 + 6 + rnd() * 6, r * 1.15, inside);
      if (a) put(a, r, (inside ? 9 : 17) + rnd() * (inside ? 9 : 22), 0.5);
      // Fallen boulders at the foot of the wall.
      const b = 0.9 + rnd() * 1.8, c = anchor(f + 0.003, half + b + 4 + rnd() * 4, b * 1.2, inside);
      if (c) put(c, b, b * (1 + rnd() * 0.5), b * 0.25);
    }
  }
  lists.forEach((list, v) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(cliffGeometry(v * 37.7), material, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
    mesh.name = 'razor-cliffs'; mesh.castShadow = true; mesh.receiveShadow = true;
    group.add(mesh);
  });
}

function valueNoise(x, y, z) {
  const hash = (a, b, c) => { const n = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return n - Math.floor(n); };
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  const ease = t => t * t * (3 - 2 * t), mix = (a, b, t) => a + (b - a) * t;
  const u = ease(x - X), v = ease(y - Y), w = ease(z - Z);
  const row = (j, k) => mix(hash(X, Y + j, Z + k), hash(X + 1, Y + j, Z + k), u);
  return mix(mix(row(0, 0), row(1, 0), v), mix(row(0, 1), row(1, 1), v), w);
}

// Unit rock: radius about 1, y from 0 to 1.
function cliffGeometry(offset) {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 20, 12, false), pos = geo.attributes.position;
  const colours = new Float32Array(pos.count * 3), c = new THREE.Color();
  const bands = [0x7a4030, 0xa65f40, 0xc98d62, 0x9a5138, 0xb87850, 0xd6a578, 0xa86245].map(h => new THREE.Color(h));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = pos.getY(i) + 0.5, rim = Math.hypot(x, z);
    const gully = valueNoise(x * 2.6 + offset, h * 0.7, z * 2.6 + 9);
    const chip = valueNoise(x * 5 + offset, h * 9, z * 5 + 3);
    const ledge = valueNoise(offset, h * 6, 5);
    // Steep walls with ledges, wider at the foot, cut by vertical gullies.
    const r = 1.02 - 0.3 * h + 0.16 * Math.pow(1 - h, 4) + (ledge - 0.5) * 0.2 + (gully - 0.5) * 0.5 + (chip - 0.5) * 0.14;
    const top = h > 0.99;
    const y = h + (top ? (gully - 0.6) * 0.22 : 0) + (h > 0.01 && !top ? (chip - 0.5) * 0.05 : 0);
    pos.setXYZ(i, x * r, y, z * r);
    const t = Math.min(0.999, Math.max(0, h * 0.94 + (gully - 0.5) * 0.08)) * (bands.length - 1), b = Math.floor(t);
    const blend = Math.min(1, Math.max(0, (t - b - 0.3) * 2.5));
    c.copy(bands[b]).lerp(bands[b + 1], blend);
    // Baked shade: dark in gullies and near the ground, dusty on top.
    const shade = (0.5 + 0.5 * Math.min(1, h * 3.5)) * (0.55 + 0.65 * gully) * (0.85 + 0.3 * chip);
    c.multiplyScalar(top && rim < 0.99 ? 1.05 : shade * 1.12);
    colours.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4, uv.getY(i) * 2);
  geo.computeVertexNormals();
  return geo;
}

// One small grey grain texture (128 x 128) with thin layers and cracks.
function rockTexture(rnd) {
  const n = 128, data = new Uint8Array(n * n * 4);
  const layers = Array.from({ length: n }, () => rnd());
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = x / n * Math.PI * 2, wx = Math.cos(a) * 3 + 20, wz = Math.sin(a) * 3 + 20;
    const bend = Math.round(valueNoise(wx, 2, wz) * 10);
    const layer = layers[(y + bend) % n], patch = valueNoise(wx * 3, Math.abs(y - n / 2) / 7, wz * 3);
    const crack = valueNoise(wx * 4, Math.abs(y - n / 2) / 40, wz * 4 + 7);
    let v = 205 + (layer - 0.5) * 46 + (patch - 0.5) * 60 + (rnd() - 0.5) * 34;
    if (Math.abs(crack - 0.5) < 0.025) v *= 0.68;
    v = Math.max(60, Math.min(255, v));
    data.set([v, v, v, 255], (y * n + x) * 4);
  }
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace; texture.needsUpdate = true;
  return texture;
}
