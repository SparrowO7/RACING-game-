// Ultra-only roadside dressing: reflector posts, pools of neon light on the verge and
// a ring of distant beacon spires. Everything is instanced (five draw calls in all) and
// registered as a glow, so it dims by day and lights up with the rest of the city.
import * as THREE from 'three';
import { registerGlow } from './timeofday.js';

const MAGENTA = 0xff2d95;

function poolTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.35, 'rgba(255,255,255,0.35)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function buildUltraDressing(group, track, theme, glows) {
  const wp = track.waypoints, n = wp.length, half = track.width / 2;
  const nrm = track._normals, heights = track.heights || [];
  const accent = theme.accent ?? 0x22e3ff;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3();
  const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

  // A spot beside the road is usable if it is clear of every stretch of tarmac (the
  // circuit folds back on itself) and of the shortcut branch.
  const clear = (x, z, pad) => track.distanceTo(x, z) > half + pad && !track._inBranch(x, z, pad + 2);
  const raised = (i) => Math.abs(heights[i] || 0) > 0.3;

  // 1. Reflector posts just outside both barriers.
  const posts = [[], []];
  for (let i = 0; i < n; i += 4) {
    if (raised(i)) continue;
    for (const [k, side] of [[0, 1], [1, -1]]) {
      const off = half + 2.2;
      const x = wp[i].x + nrm[i].nx * off * side, z = wp[i].z + nrm[i].nz * off * side;
      if (clear(x, z, 1.6)) posts[k].push(x, z);
    }
  }
  const postGeo = new THREE.BoxGeometry(0.16, 1.1, 0.16); postGeo.translate(0, 0.55, 0);
  const capGeo = new THREE.BoxGeometry(0.2, 0.26, 0.2); capGeo.translate(0, 1.18, 0);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.6, metalness: 0.4 });
  const capMats = [accent, MAGENTA].map((c) => registerGlow(glows,
    new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2.2 }), { floor: 0.25 }));
  const total = posts[0].length / 2 + posts[1].length / 2;
  if (total) {
    const poles = new THREE.InstancedMesh(postGeo, postMat, total);
    let p = 0;
    for (let k = 0; k < 2; k++) {
      const list = posts[k], count = list.length / 2;
      if (!count) continue;
      const caps = new THREE.InstancedMesh(capGeo, capMats[k], count);
      for (let j = 0; j < count; j++) {
        m.makeTranslation(list[j * 2], 0, list[j * 2 + 1]);
        poles.setMatrixAt(p++, m); caps.setMatrixAt(j, m);
      }
      group.add(caps);
    }
    group.add(poles);
  }

  // 2. Soft pools of neon on the verge, alternating sides, as if spilled from signage.
  const pools = [];
  for (let i = 2; i < n; i += 11) {
    if (raised(i)) continue;
    const side = (i / 11) % 2 < 1 ? 1 : -1, off = half + 6;
    const x = wp[i].x + nrm[i].nx * off * side, z = wp[i].z + nrm[i].nz * off * side;
    if (clear(x, z, 4)) pools.push(x, z);
  }
  if (pools.length) {
    const poolMat = registerGlow(glows, new THREE.MeshBasicMaterial({
      map: poolTexture(), color: accent, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }), { floor: 0.0 });
    const disc = new THREE.InstancedMesh(new THREE.PlaneGeometry(9, 9), poolMat, pools.length / 2);
    for (let j = 0; j < pools.length / 2; j++) {
      m.compose(pos.set(pools[j * 2], 0.06, pools[j * 2 + 1]), flat, sc.set(1, 1, 1));
      disc.setMatrixAt(j, m);
    }
    disc.renderOrder = 1;
    group.add(disc);
  }

  // 3. Beacon spires on the horizon: thin dark masts with a lit crown, so the skyline
  // reads as a city at night rather than a flat backdrop.
  if (theme.district === 'canyon') return;
  let cx = 0, cz = 0, R = 0;
  for (const p of wp) { cx += p.x; cz += p.z; }
  cx /= n; cz /= n;
  for (const p of wp) R = Math.max(R, Math.hypot(p.x - cx, p.z - cz));
  let seed = 9173;
  const rnd = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const spires = [];
  for (let j = 0; j < 14; j++) {
    const a = (j / 14) * Math.PI * 2 + rnd() * 0.3, r = R + 140 + rnd() * 160;
    spires.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r, h: 70 + rnd() * 90 });
  }
  const mastGeo = new THREE.BoxGeometry(1, 1, 1); mastGeo.translate(0, 0.5, 0);
  const masts = new THREE.InstancedMesh(mastGeo, new THREE.MeshStandardMaterial({ color: 0x141a28, roughness: 0.8 }), spires.length);
  const crownMat = registerGlow(glows, new THREE.MeshStandardMaterial({ color: MAGENTA, emissive: MAGENTA, emissiveIntensity: 2.5 }), { floor: 0.2 });
  const crowns = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), crownMat, spires.length);
  spires.forEach((s, j) => {
    m.compose(pos.set(s.x, 0, s.z), q.identity(), sc.set(5, s.h, 5)); masts.setMatrixAt(j, m);
    m.compose(pos.set(s.x, s.h + 1.5, s.z), q.identity(), sc.set(6.5, 1.2, 6.5)); crowns.setMatrixAt(j, m);
  });
  group.add(masts, crowns);
}
