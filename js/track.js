// Race track: a closed circuit built from hand-authored control points, smoothed with a
// closed Catmull-Rom spline and resampled at even arc length. That gives real circuit
// character — long straights, hairpins, chicanes, sweepers — instead of an oval.
//
// Everything downstream (AI waypoints, grid poses, asphalt ribbon, kerbs, guardrails,
// gates, lamps, the radar, and the boundary constraint) works off the resampled
// centerline plus its outward normals, so a new shape needs no other changes.
//
// At a flyover the two routes share x/z but never road height. Keep
// waypoint searches, barriers, and bridge supports on the correct deck.

import * as THREE from 'three';
import { controlPoints, splineLoop, loopNormals, loopBounds, elevationProfile } from './trackgeom.js';
import { registerGlow, applyGlow } from './timeofday.js';
import { ribbonBand, asphaltTexture, roadSurface, ROAD_REPEAT, puddleTexture, dressRoad, signTexture } from './road-design.js';
import { branchPath, nearestOnBranch, shortcutIndices } from './shortcut-geom.js';

const SHORTCUT_COLOR = 0xffb020;

const RAIL_INNER = 0x22e3ff; // cyan  = inside edge
const RAIL_OUTER = 0xff2d95; // magenta = outside edge
const GATE_COLOR = 0x8aff6b;

function checkerTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 32;
  const g = c.getContext('2d'), sq = 16;
  for (let y = 0; y < 2; y++) for (let x = 0; x < 16; x++) {
    g.fillStyle = ((x + y) % 2 === 0) ? '#f2f2f2' : '#111111';
    g.fillRect(x * sq, y * sq, sq, sq);
  }
  return new THREE.CanvasTexture(c);
}
function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.4, 'rgba(255,255,255,0.5)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const GLOW_TEX = glowTexture();

// Match the actual ribbon edges instead of dropping an entire six-metre
// barrier segment when just one end is inside the other road.
function ribbonEdges(points, normals, half, closed) {
  const edges = [];
  const sides = [half,-half].map(d => points.map((p,i) =>
    ({x:p.x+d*normals[i].nx, z:p.z+d*normals[i].nz})));
  for (const side of sides) {
    for (let i=1;i<side.length;i++) edges.push([side[i-1],side[i]]);
    if (closed) edges.push([side.at(-1),side[0]]);
  }
  if (!closed) for (const i of [0,points.length-1]) edges.push([sides[0][i],sides[1][i]]);
  return edges;
}

function clipRails(wall, rail, indices, closed, masks) {
  const count=wall.length/6;
  for (let i=0;i<count-(closed?0:1);i++) {
    const j=(i+1)%count, a=i*6, b=j*6;
    const x=wall[a], z=wall[a+2], dx=wall[b]-x, dz=wall[b+2]-z;
    const cuts=[0,1];
    for (const edges of masks) for (const [p,q] of edges) {
      const ux=q.x-p.x, uz=q.z-p.z, det=dx*uz-dz*ux;
      if (Math.abs(det)<1e-9) continue;
      const t=((p.x-x)*uz-(p.z-z)*ux)/det;
      const u=((p.x-x)*dz-(p.z-z)*dx)/det;
      if (t>0 && t<1 && u>=0 && u<=1) cuts.push(t);
    }
    cuts.sort((u,v)=>u-v);
    const vertex=t=>{
      if (t===0) return i*2;
      if (t===1) return j*2;
      const id=wall.length/3;
      for (const data of [wall,rail]) for(let k=0;k<6;k++)
        data.push(data[a+k]+t*(data[b+k]-data[a+k]));
      return id;
    };
    for(let k=1;k<cuts.length;k++) {
      const lo=cuts[k-1], hi=cuts[k], mid=(lo+hi)/2;
      if (hi-lo<1e-6) continue;
      const mx=x+dx*mid, mz=z+dz*mid;
      const hidden=masks.some(edges=>{
        let inside=false;
        for(const [p,q] of edges) {
          if ((p.z>mz)!==(q.z>mz) && mx<p.x+(mz-p.z)*(q.x-p.x)/(q.z-p.z)) inside=!inside;
        }
        return inside;
      });
      if (hidden) continue;
      const v=vertex(lo), w=vertex(hi);
      indices.push(v,v+1,w,v+1,w+1,w);
    }
  }
}

export class Track {
  constructor(config = {}) {
    this.district = config.district;
    this.name = config.name || 'Street Circuit';
    this.drift = !!config.drift;
    this.flyovers = config.flyovers || 0;
    this.accent = config.accent ?? RAIL_INNER;
    this.width = config.width ?? 24;
    this.lampStep = config.lampStep ?? 11;   // from the quality preset
    const rx = config.rx ?? 180, rz = config.rz ?? 120;
    const shape = config.shape ?? [[0, 1], [90, 1], [180, 1], [270, 1]];

    const loop = splineLoop(controlPoints(shape, rx, rz), 6);
    this.waypoints = loop.points;
    this.length = loop.length;

    // world-space bounds, used to place scenery clear of the circuit
    const b = loopBounds(this.waypoints);
    this.bounds = b;
    this.extent = b.extent;

    this._normals = loopNormals(this.waypoints);
    // Road height per waypoint (flyovers/ramps); flat when the map gives no profile.
    this.heights = elevationProfile(this.waypoints.length, config.elev);
    this._glows = [];          // lamps, rails, gates: dimmed in daylight
    this.group = new THREE.Group();
    this._lastIdx = new WeakMap(); // per-car search hint for constrain()
    // Shortcut branches: open roads that leave the loop and rejoin it later.
    const sc = config.shortcuts || [];
    this.branches = shortcutIndices(sc, this.waypoints.length)
      .map(({ a, b }, j) => branchPath(this.waypoints, this._normals, this.heights, a, b, { k: sc[j].k ?? 0.5 }))
      .filter(Boolean);
    for (const br of this.branches) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const p of br.points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
      const pad = this.width;
      br.bb = { x0: x0 - pad, x1: x1 + pad, z0: z0 - pad, z1: z1 + pad };
    }
    this._build();
  }

  // Point on the centerline offset sideways, plus the heading along the track there.
  poseAt(idxOffset = 0, lateral = 0) {
    const wp = this.waypoints, n = wp.length;
    const idx = ((Math.round(idxOffset) % n) + n) % n;
    const p = wp[idx], next = wp[(idx + 1) % n];
    const tx = next.x - p.x, tz = next.z - p.z, tl = Math.hypot(tx, tz) || 1;
    const nx = -tz / tl, nz = tx / tl;
    return { x: p.x + nx * lateral, z: p.z + nz * lateral, heading: Math.atan2(tx, tz) };
  }

  // Outward-offset point, used by world.js to place scenery that never lands on the road.
  edgePoint(i, outward) {
    const p = this.waypoints[i], nrm = this._normals[i];
    // -normal is the outer side of the loop (normals point inward for a CCW loop)
    return { x: p.x - nrm.nx * outward, z: p.z - nrm.nz * outward };
  }
  innerPoint(i, inward) {
    const p = this.waypoints[i], nrm = this._normals[i];
    return { x: p.x + nrm.nx * inward, z: p.z + nrm.nz * inward };
  }

  // Nearest centerline index, searched locally around the last known index for speed.
  _nearestIdx(x, z, car) {
    const wp = this.waypoints, n = wp.length;
    // The previous physics step (or network snapshot) already has the deck
    // height. Weight it enough to distinguish even the outermost drift line.
    const y = this.flyovers ? car?.position.y : undefined;
    const hint = car ? this._lastIdx.get(car) : undefined;
    let best = 0, bd = Infinity;
    if (hint !== undefined) {
      const span = 24;
      for (let k = -span; k <= span; k++) {
        const i = ((hint + k) % n + n) % n;
        const dy = y == null ? 0 : 2 * (this.heights[i] - y);
        const dx = wp[i].x - x, dz = wp[i].z - z, d = dx * dx + dz * dz + dy * dy;
        if (d < bd) { bd = d; best = i; }
      }
      // if the local window clearly lost the car, fall back to a full scan
      if (bd < (this.width * 3) ** 2 && Math.min(Math.abs(best-hint), n-Math.abs(best-hint)) < span) { if (car) this._lastIdx.set(car, best); return best; }
    }
    bd = Infinity;
    for (let i = 0; i < n; i++) {
      const dy = y == null ? 0 : 2 * (this.heights[i] - y);
      const dx = wp[i].x - x, dz = wp[i].z - z, d = dx * dx + dz * dz + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    if (car) this._lastIdx.set(car, best);
    return best;
  }

  // How far along the lap this car is, 0..n (used for race positions).

  // Distance from a world point to the centerline. world.js uses this to reject any
  // scenery that would land on (or too near) the road — the fix for trees on the track.
  distanceTo(x, z) {
    const wp = this.waypoints;
    let bd = Infinity;
    for (let i = 0; i < wp.length; i++) {
      const dx = wp[i].x - x, dz = wp[i].z - z, d = dx * dx + dz * dz;
      if (d < bd) bd = d;
    }
    for (const br of this.branches || []) {
      for (const p of br.points) {
        const dx = p.x - x, dz = p.z - z, d = dx * dx + dz * dz;
        if (d < bd) bd = d;
      }
    }
    return Math.sqrt(bd);
  }

  // Keep a car on the ribbon (anti-cheat + walls). Clamps it inside the track edge and
  // removes outward velocity. Returns the outward speed removed (m/s), 0 if safely inside.
  constrain(car, margin = 1.5) {
    const i = this._nearestIdx(car.position.x, car.position.z, car);
    const p = this.waypoints[i], nrm = this._normals[i];
    if (this.heights) this._applyHeight(car, i);
    const lat = (car.position.x - p.x) * nrm.nx + (car.position.z - p.z) * nrm.nz;
    const maxLat = this.width / 2 - margin;
    car._branch = null;
    if (Math.abs(lat) <= maxLat) return 0;
    // Off the main road: the car may be on a shortcut branch instead.
    let best = null, bestOver = Math.abs(lat) - maxLat;
    const x = car.position.x, z = car.position.z;
    for (const br of this.branches || []) {
      const bb = br.bb;
      if (x < bb.x0 || x > bb.x1 || z < bb.z0 || z > bb.z1) continue;
      const r = nearestOnBranch(br, x, z);
      if (r.d2 - r.lat * r.lat > 36) continue; // past an open end of the branch
      const o = Math.abs(r.lat) - maxLat;
      if (o < bestOver) { bestOver = o; best = { br, r }; }
      if (o <= 0) break;
    }
    if (best) {
      const { br, r } = best;
      this._applyBranchHeight(car, br, r.i);
      car._branch = { br, i: r.i };
      if (bestOver <= 0) return 0;
      return this._clampTo(car, br.normals[r.i], r.lat, maxLat);
    }
    return this._clampTo(car, nrm, lat, maxLat);
  }

  // Push a car back inside a road edge (normal `nrm`, lateral offset `lat`).
  _clampTo(car, nrm, lat, maxLat) {
    const s = Math.sign(lat), over = Math.abs(lat) - maxLat;
    car.position.x -= nrm.nx * s * over;
    car.position.z -= nrm.nz * s * over;
    const vn = (car.vel.x * nrm.nx + car.vel.z * nrm.nz) * s;
    let removed = 0;
    if (vn > 0) { car.vel.x -= vn * nrm.nx * s; car.vel.z -= vn * nrm.nz * s; removed = vn; }
    // Coulomb wall friction is proportional to the normal impulse.
    const tx = -nrm.nz, tz = nrm.nx;
    const tangentSpeed = car.vel.x * tx + car.vel.z * tz;
    const friction = Math.sign(tangentSpeed) * Math.min(Math.abs(tangentSpeed), removed * 0.35);
    car.vel.x -= friction * tx; car.vel.z -= friction * tz;
    car.speed = Math.hypot(car.vel.x, car.vel.z);
    car.speedKmh = car.speed * 3.6;
    return removed;
  }

  // Road height under (x,z) near waypoint i, linearly interpolated along the segment,
  // plus the grade along the track direction.
  heightAt(i, x, z) {
    const wp = this.waypoints, n = wp.length, H = this.heights;
    let a = i, b = (i + 1) % n;
    let dx = wp[b].x - wp[a].x, dz = wp[b].z - wp[a].z;
    let t = ((x - wp[a].x) * dx + (z - wp[a].z) * dz) / (dx * dx + dz * dz || 1);
    if (t < 0) {
      b = a; a = (i - 1 + n) % n;
      dx = wp[b].x - wp[a].x; dz = wp[b].z - wp[a].z;
      t = 1 + t * Math.hypot(wp[(i + 1) % n].x - wp[i].x, wp[(i + 1) % n].z - wp[i].z) / (Math.hypot(dx, dz) || 1);
    }
    t = Math.max(0, Math.min(1, t));
    const len = Math.hypot(dx, dz) || 1;
    return { h: H[a] + (H[b] - H[a]) * t, grade: (H[b] - H[a]) / len, tx: dx / len, tz: dz / len };
  }

  _applyHeight(car, i) {
    const r = this.heightAt(i, car.position.x, car.position.z);
    car.position.y = r.h;
    // slope seen by the car's nose: grade along the track times heading alignment
    const align = Math.sin(car.heading) * r.tx + Math.cos(car.heading) * r.tz;
    car._slope = Math.atan(r.grade * align);
  }

  _applyBranchHeight(car, br, i) {
    const P = br.points, H = br.heights, last = P.length - 1;
    const x = car.position.x, z = car.position.z;
    let j = Math.min(i, last - 1);
    const proj = (k) => {
      const ax = P[k + 1].x - P[k].x, az = P[k + 1].z - P[k].z, L2 = ax * ax + az * az || 1;
      return { t: ((x - P[k].x) * ax + (z - P[k].z) * az) / L2, ax, az, L: Math.sqrt(L2) };
    };
    let s = proj(j);
    if (s.t < 0 && j > 0) { j -= 1; s = proj(j); }
    const t = Math.max(0, Math.min(1, s.t));
    car.position.y = H[j] + (H[j + 1] - H[j]) * t;
    const grade = (H[j + 1] - H[j]) / s.L;
    const align = Math.sin(car.heading) * (s.ax / s.L) + Math.cos(car.heading) * (s.az / s.L);
    car._slope = Math.atan(grade * align);
  }

  // Lap-progress waypoint for a car; on a shortcut it maps along the branch to
  // the main-loop index span it bypasses, so progress keeps counting forward.
  progressIndex(car) {
    const b = car._branch;
    if (b) {
      const n = this.waypoints.length, len = b.br.points.length;
      return Math.round(b.br.from + (b.br.to - b.br.from) * b.i / (len - 1)) % n;
    }
    return this._nearestIdx(car.position.x, car.position.z, car);
  }

  // Checkpoint positions for main-loop gate index `g`: the main road point plus
  // the matching point on any shortcut that bypasses it.
  gatePoints(g) {
    const out = [this.waypoints[g]];
    for (const br of this.branches || []) {
      if (g <= br.from || g >= br.to) continue;
      const k = Math.round((g - br.from) / (br.to - br.from) * (br.points.length - 1));
      out.push(br.points[k]);
    }
    return out;
  }

  // Is (x, z) on (or within `pad` of) a shortcut road? Excludes past-the-end points.
  _inBranch(x, z, pad = 0) {
    for (const br of this.branches || []) {
      const bb = br.bb;
      if (x < bb.x0 || x > bb.x1 || z < bb.z0 || z > bb.z1) continue;
      const r = nearestOnBranch(br, x, z);
      if (r.d2 - r.lat * r.lat > 36) continue;
      if (Math.abs(r.lat) < this.width / 2 + pad) return true;
    }
    return false;
  }

  // Is main-road waypoint i within a few metres of a shortcut mouth?
  _mouthAt(i) {
    for (const br of this.branches || []) {
      const n = this.waypoints.length;
      for (const m of [br.from, br.to]) { const d = Math.abs(i - m); if (Math.min(d, n - d) <= 6) return true; }
    }
    return false;
  }

  // Build-time check: is (x, z) on (or within `pad` of) the main road?
  _inMain(x, z, pad = 0) {
    const wp = this.waypoints;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < wp.length; i++) {
      const dx = x - wp[i].x, dz = z - wp[i].z, d = dx * dx + dz * dz;
      if (d < bd) { bd = d; bi = i; }
    }
    const nn = this._normals[bi];
    const lat = (x - wp[bi].x) * nn.nx + (z - wp[bi].z) * nn.nz;
    return Math.abs(lat) < this.width / 2 + pad && bd - lat * lat < 36;
  }

  _build() {
    this._ribbon();
    if (this.flyovers) this._bridges();
    this._branchMeshes();
    this._dashes();
    this._kerbs();
    this._barriers();
    this._startLine();
    this._gantry();
    this._gates();
    this._lamps();
    dressRoad(this);
  }

  _ribbon() {
    const geo = roadSurface(this);
    const mesh = new THREE.Mesh(geo, this._roadMat = new THREE.MeshStandardMaterial({ color: 0xb2bac5, map: asphaltTexture(), vertexColors: true, roughness: 0.82, metalness: 0.08, side: THREE.DoubleSide }));
    // Let opaque vehicles and road paint reject hidden wet-road fragments.
    mesh.renderOrder = 5; mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // One continuous soffit and a single batch of concrete piers. Keep the
  // whole pier footprint clear of any road that runs underneath the deck.
  _bridges() {
    const wp = this.waypoints, n = wp.length, half = this.width / 2;
    const pos = [], idx = [], supports = [];
    const material = new THREE.MeshStandardMaterial({color:0x374155, roughness:.92, side:THREE.DoubleSide});
    for (let i=0; i<n; i++) {
      const h = this.heights[i], a = i*2, b = ((i+1)%n)*2;
      for (const side of [-half,half]) {
        const p = this.innerPoint(i,side);
        pos.push(p.x, h-1.1, p.z);
      }
      if (h>0 || this.heights[b/2]>0) idx.push(a,a+1,b,a+1,b+1,b);
      if (i%7 || h<2) continue;
      const p = wp[i];
      if (wp.some((q,j) => this.heights[j] < h-2 &&
          Math.hypot(p.x-q.x,p.z-q.z) < half+8)) continue;
      const matrix = new THREE.Matrix4().makeRotationY(this.poseAt(i).heading);
      matrix.scale(new THREE.Vector3(10,h-0.5,2.5)).setPosition(p.x,(h-0.5)/2,p.z);
      supports.push(matrix);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const piers = new THREE.InstancedMesh(new THREE.BoxGeometry(),material,supports.length);
    supports.forEach((m,i)=>piers.setMatrixAt(i,m));
    this.group.add(new THREE.Mesh(geo,material),piers);
  }

  // Shortcut branches: their own asphalt ribbon (drawn under the main road where
  // they merge), dashes, amber-railed walls, a SHORTCUT banner at the mouth and
  // a checkpoint gate where the branch passes the middle gate.
  _branchMeshes() {
    this._roadMats = [this._roadMat];
    if (!this.branches.length) return;
    const mat = this._roadMat.clone();
    mat.vertexColors = false; // shortcuts use the base asphalt without corner wear
    // Both ribbons have physical clearance. A slope-dependent depth bias
    // could push the shortcut below the ground at grazing camera angles.
    mat.polygonOffset = false;
    this._roadMats.push(mat);
    const half = this.width / 2, H = 1.05;
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x0f1320, roughness: 0.7, metalness: 0.2, side: THREE.DoubleSide });
    const railMat = new THREE.MeshBasicMaterial({ color: SHORTCUT_COLOR, side: THREE.DoubleSide });
    registerGlow(this._glows, railMat, { dimColor: true, floor: 0.45 });
    const dashMat = new THREE.MeshStandardMaterial({ color: 0xf1d68a, roughness: 0.65, emissive: 0x171307 });
    const pitch = new THREE.Quaternion(), right = new THREE.Vector3(1,0,0);
    const up = new THREE.Vector3(0, 1, 0);
    for (const br of this.branches) {
      const P = br.points, N = br.normals, Hh = br.heights, len = P.length;
      // road ribbon
      const pos = [], uvs = [], idx = [];
      let v = 0;
      for (let i = 0; i < len; i++) {
        if (i) v += Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z) / ROAD_REPEAT;
        const y = Hh[i] + 0.022;
        pos.push(P[i].x + N[i].nx * half, y, P[i].z + N[i].nz * half, P[i].x - N[i].nx * half, y, P[i].z - N[i].nz * half);
        uvs.push(0, v, 1, v);
      }
      for (let i = 0; i < len - 1; i++) { const a0 = i * 2, b0 = a0 + 1, a1 = a0 + 2, b1 = a0 + 3; idx.push(a0, b0, a1, b0, b1, a1); }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(idx); geo.computeVertexNormals();
      const road = new THREE.Mesh(geo, mat); road.renderOrder = 5; road.receiveShadow = true; this.group.add(road);

      // centre dashes, only where the branch is clear of the main road
      const dashes = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.35, 3), dashMat, Math.ceil(len / 2));
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p3 = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
      let dc = 0;
      for (let i = 0; i < len - 1; i += 2) {
        if (this._inMain(P[i].x, P[i].z, 1)) continue;
        const dx=P[i+1].x-P[i].x, dz=P[i+1].z-P[i].z;
        const slope=Math.atan2(Hh[i+1]-Hh[i],Math.hypot(dx,dz));
        q.setFromAxisAngle(up,Math.atan2(dx,dz)).multiply(pitch.setFromAxisAngle(right,-Math.PI/2-slope));
        p3.set(P[i].x, Hh[i] + 0.05, P[i].z); m.compose(p3, q, one); dashes.setMatrixAt(dc++, m);
      }
      dashes.count = dc; dashes.instanceMatrix.needsUpdate = true; this.group.add(dashes);

      const mainEdges=ribbonEdges(this.waypoints,this._normals,half,true);
      for (const s of [1, -1]) {
        const wallPos = [], railPos = [], wIdx = [];
        for (let i = 0; i < len; i++) {
          const ex = P[i].x + N[i].nx * half * s, ez = P[i].z + N[i].nz * half * s, top = Hh[i] + H;
          wallPos.push(ex, 0, ez, ex, top, ez);
          railPos.push(ex, top, ez, ex, top + 0.065, ez);

        }
        clipRails(wallPos,railPos,wIdx,false,[mainEdges]);
        if (!wIdx.length) continue;
        const wg = new THREE.BufferGeometry();
        wg.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
        wg.setIndex(wIdx); wg.computeVertexNormals();
        this.group.add(new THREE.Mesh(wg, wallMat));
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
        rg.setIndex(wIdx);
        this.group.add(new THREE.Mesh(rg, railMat));
      }

      // overhead SHORTCUT banner just past the mouth, where the branch clears the main road
      let si = 1;
      while (si < len - 2 && this._inMain(P[si].x, P[si].z, 2)) si++;
      si = Math.min(si + 1, len - 2);
      // Keep both sign supports clear of the adjacent racing line.
      while (si < len-2 && this._inMain(P[si].x,P[si].z,half+1.5)) si++;
      if (si < len-2) this._overhead(P[si], P[si + 1], Hh[si], 'SHORTCUT', 'RISKY  •  NARROW  •  FAST', SHORTCUT_COLOR);

      // checkpoint gate on the branch, matching the main-road middle gate
      const g = Math.floor(this.waypoints.length * 0.5);
      if (g > br.from && g < br.to) {
        const k = Math.round((g - br.from) / (br.to - br.from) * (len - 1));
        this._gateAt(P[k], P[Math.min(k + 1, len - 1)], Hh[k]);
      }
    }
  }

  // A banner on two posts spanning the road at `p`, facing along p -> next.
  _overhead(p, next, h0, title, sub, color) {
    const heading = Math.atan2(next.x - p.x, next.z - p.z), H = 5.2, half = this.width / 2 + 0.8;
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x202633, metalness: 0.5, roughness: 0.6 });
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, H + h0, 8), postMat);
      post.position.set(p.x + rx * half * s, (H + h0) / 2, p.z + rz * half * s);
      this.group.add(post);
    }
    const tex = signTexture(title, sub, color);
    const bannerMat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.7 });
    registerGlow(this._glows, bannerMat, { floor: 0.35 });
    const banner = new THREE.Mesh(new THREE.BoxGeometry(this.width + 1.6, 1.9, 0.3), bannerMat);
    banner.position.set(p.x, h0 + H, p.z); banner.rotation.y = heading; this.group.add(banner);
  }

  _gateAt(p, next, gh) {
    const heading = Math.atan2(next.x - p.x, next.z - p.z), H = 4.5, half = this.width / 2 + 0.6;
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    this._gatePostMat ||= new THREE.MeshStandardMaterial({ color: 0x1a2030, roughness: 0.6 });
    if (!this._gateBarMat) {
      this._gateBarMat = new THREE.MeshStandardMaterial({ color: 0x0c1420, emissive: GATE_COLOR, emissiveIntensity: 0.8 });
      registerGlow(this._glows, this._gateBarMat, { floor: 0.35 });
    }
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, H, 6), this._gatePostMat);
      post.position.set(p.x + rx * half * s, gh + H / 2, p.z + rz * half * s);
      this.group.add(post);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(this.width + 1.2, 0.5, 0.4), this._gateBarMat);
    bar.position.set(p.x, gh + H, p.z); bar.rotation.y = heading; this.group.add(bar);
  }

  _dashes() {
    const wp = this.waypoints, n = wp.length;
    if (this.district === 'downtown') {
      // Twin amber centre lines and dashed lane guides follow the sloped ribbon.
      const amber = new THREE.MeshBasicMaterial({color:0xd89532});
      const white = new THREE.MeshBasicMaterial({color:0xb9cadd, side:THREE.DoubleSide});
      const xyz = [];
      for (const side of [-1,1]) {
        ribbonBand(this,side*.11,side*.25,.055,amber);
        const offset = side*this.width*.23;
        for(let i=0;i<n;i++){
          const j=(i+1)%n;
          for(const [t,s] of [[.25,-1],[.25,1],[.72,1],[.25,-1],[.72,1],[.72,-1]]) {
            const d=offset+s*.082, a=this._normals[i], b=this._normals[j];
            xyz.push((wp[i].x+d*a.nx)*(1-t)+(wp[j].x+d*b.nx)*t,
              this.heights[i]*(1-t)+this.heights[j]*t+.055,
              (wp[i].z+d*a.nz)*(1-t)+(wp[j].z+d*b.nz)*t);
          }
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
      this.group.add(new THREE.Mesh(geo,white));
      return;
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0xf1d68a, roughness: 0.65, emissive: 0x171307 });
    const inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.35, 3), mat, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const pitch = new THREE.Quaternion(), right = new THREE.Vector3(1,0,0);
    const pos = new THREE.Vector3(), scl = new THREE.Vector3(1, 1, 1);
    let c = 0;
    for (let i = 0; i < n; i += 2) {
      const p = wp[i], next = wp[(i + 1) % n];
      const j=(i+1)%n, dx=next.x-p.x, dz=next.z-p.z;
      const slope=Math.atan2(this.heights[j]-this.heights[i],Math.hypot(dx,dz));
      q.setFromAxisAngle(up,Math.atan2(dx,dz)).multiply(pitch.setFromAxisAngle(right,-Math.PI/2-slope));
      pos.set(p.x+dx*.5, (this.heights[i]+this.heights[j])*.5 + 0.063, p.z+dz*.5); m.compose(pos, q, scl); inst.setMatrixAt(c++, m);
    }
    inst.count = c; inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
  }

  // Red/white rumble-strip kerbs wherever the centerline actually bends.
  _kerbs() {
    const wp = this.waypoints, n = wp.length, half = this.width / 2 - 0.3;
    const corners = [];
    for (let i = 0; i < n; i++) {
      const a0 = this._normals[i], a1 = this._normals[(i + 1) % n];
      if (a0.nx * a1.nx + a0.nz * a1.nz < 0.9994 && !this._mouthAt(i)) corners.push(i);
    }
    const geo = new THREE.BoxGeometry(1.0, 0.14, 1);
    const redMat = new THREE.MeshStandardMaterial({ color: 0xd21f2f, roughness: 0.6, emissive: 0x3a0608, emissiveIntensity: 0.4 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 });
    const cap = corners.length * 2 + 2;
    const red = new THREE.InstancedMesh(geo, redMat, cap);
    const white = new THREE.InstancedMesh(geo, whiteMat, cap);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const scl = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
    let ri = 0, wi = 0, c = 0;
    for (const i of corners) {
      const p = wp[i], nrm = this._normals[i];
      const j=(i+1)%n, next=wp[j], nn=this._normals[j];
      const useRed = (c % 2 === 0);
      for (const sideSign of [1, -1]) {
        // Fit each block to its own 3D edge segment, including the inside of hairpins.
        const offset=half*sideSign;
        const x=p.x+nrm.nx*offset, z=p.z+nrm.nz*offset;
        const dx=next.x+nn.nx*offset-x, dz=next.z+nn.nz*offset-z;
        const dy=this.heights[j]-this.heights[i];
        if (this._inBranch(x,z,1) || this._inBranch(x+dx,z+dz,1)) continue;
        pos.set(x+dx*.5,this.heights[i]+dy*.5+.07,z+dz*.5);
        scl.z=Math.hypot(dx,dy,dz)*.995;
        q.setFromEuler(new THREE.Euler(-Math.atan2(dy,Math.hypot(dx,dz)),Math.atan2(dx,dz),0,'YXZ'));
        m.compose(pos, q, scl);
        if (useRed) red.setMatrixAt(ri++, m); else white.setMatrixAt(wi++, m);
      }
      c++;
    }
    red.count = ri; white.count = wi;
    red.instanceMatrix.needsUpdate = true; white.instanceMatrix.needsUpdate = true;
    this.group.add(red); this.group.add(white);
  }

  // Low neon guardrails on both edges: dark wall + glowing top rail. Cyan inside,
  // magenta outside, so the circuit's direction always reads at a glance.
  _barriers() {
    const wp = this.waypoints, n = wp.length, half = this.width / 2, H = 1.05;
    const wall = (sideSign, railColor) => {
      const wallPos = [], railPos = [], idx = [];
      for (let i = 0; i < n; i++) {
        const p = wp[i], nrm = this._normals[i];
        const ex = p.x + nrm.nx * half * sideSign, ez = p.z + nrm.nz * half * sideSign;
        const top = this.heights[i] + H;   // on a flyover the wall becomes the bridge side
        const base = this.flyovers ? Math.max(0, this.heights[i] - 1.1) : 0;
        wallPos.push(ex, base, ez, ex, top, ez);
        railPos.push(ex, top, ez, ex, top + 0.065, ez);
      }
      const masks=this.branches.map(br=>ribbonEdges(br.points,br.normals,half,false));
      clipRails(wallPos,railPos,idx,true,masks);
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
      wg.setIndex(idx); wg.computeVertexNormals();
      this.group.add(new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x0f1320, roughness: 0.7, metalness: 0.2, side: THREE.DoubleSide })));
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
      rg.setIndex(idx);
      const railMat = new THREE.MeshBasicMaterial({ color: railColor, side: THREE.DoubleSide });
      registerGlow(this._glows, railMat, { dimColor: true, floor: 0.45 });
      this.group.add(new THREE.Mesh(rg, railMat));
    };
    wall(1, this.accent);
    wall(-1, RAIL_OUTER);
  }

  _startLine() {
    const pose = this.poseAt(0, 0);
    const band = new THREE.Mesh(new THREE.PlaneGeometry(this.width, 3),
      new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.8 }));
    band.rotation.x = -Math.PI / 2; band.rotation.z = pose.heading;
    band.position.set(pose.x, this.heights[0] + 0.06, pose.z);
    this.group.add(band);
  }

  _gantry() {
    const pose = this.poseAt(0, 0), H = 6, half = this.width / 2 + 1, h0 = this.heights[0];
    const rx = Math.cos(pose.heading), rz = -Math.sin(pose.heading);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x202633, metalness: 0.5, roughness: 0.6 });
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, H, 8), postMat);
      post.position.set(pose.x + rx * half * s, h0 + H / 2, pose.z + rz * half * s);
      post.castShadow = true; this.group.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(this.width + 2, 0.8, 0.8),
      new THREE.MeshStandardMaterial({ color: 0x151a26 }));
    beam.position.set(pose.x, h0 + H, pose.z); beam.rotation.y = pose.heading; this.group.add(beam);
    const tex = signTexture(this.name, 'N S R  /  NIGHT RUNNERS CLUB     •     START / FINISH', this.accent);
    const bannerMat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.6 });
    registerGlow(this._glows, bannerMat, { floor: 0.3 });
    const banner = new THREE.Mesh(new THREE.BoxGeometry(this.width, 2.8, 0.35), bannerMat);
    banner.position.set(pose.x, h0 + H + 0.8, pose.z); banner.rotation.y = pose.heading; this.group.add(banner);
  }

  _gates() {
    const n = this.waypoints.length, H = 4.5, half = this.width / 2 + 0.6;
    const postMat = new THREE.MeshStandardMaterial({ color: 0x1a2030, roughness: 0.6 });
    const barMat = new THREE.MeshStandardMaterial({ color: 0x0c1420, emissive: GATE_COLOR, emissiveIntensity: 0.8 });
    registerGlow(this._glows, barMat, { floor: 0.35 });
    for (const gi of [Math.floor(n * 0.25), Math.floor(n * 0.5), Math.floor(n * 0.75)]) {
      const pose = this.poseAt(gi, 0), gh = this.heights[gi];
      const rx = Math.cos(pose.heading), rz = -Math.sin(pose.heading);
      for (const s of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, H, 6), postMat);
        post.position.set(pose.x + rx * half * s, gh + H / 2, pose.z + rz * half * s);
        this.group.add(post);
      }
      const bar = new THREE.Mesh(new THREE.BoxGeometry(this.width + 1.2, 0.5, 0.4), barMat);
      bar.position.set(pose.x, gh + H, pose.z); bar.rotation.y = pose.heading; this.group.add(bar);
    }
  }

  _lamps() {
    // Instanced: one draw call each for poles, bulbs, light pools and halos (~90 → 4)
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a3f55, roughness: 0.7 });
    const bulbMat = new THREE.MeshStandardMaterial({ color: 0xffe8a3, emissive: 0xffd27a, emissiveIntensity: 1.8 });
    registerGlow(this._glows, bulbMat, { floor: 0.08 });
    const poleGeo = new THREE.CylinderGeometry(0.14, 0.18, 6, 8), bulbGeo = new THREE.BoxGeometry(0.6, 0.25, 0.6);
    const poolGeo = new THREE.CircleGeometry(5, 20); poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({ map: GLOW_TEX, color: 0xffcf8a, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    registerGlow(this._glows, poolMat, { floor: 0 });
    const n = this.waypoints.length, off = this.width / 2 + 2.5;
    const pts = [];
    for (let i = 0; i < n; i += this.lampStep) {
      const e = this.edgePoint(i, off); e.h = this.heights[i];
      if (!this._inBranch(e.x, e.z, 3)) pts.push(e);
    }
    // the shortcut is lit too (one side), so it reads as a real road at night
    for (const br of this.branches) {
      const P = br.points, N = br.normals, step = Math.max(2, this.lampStep);
      for (let k = step; k < P.length - step; k += step) {
        const x = P[k].x - N[k].nx * off, z = P[k].z - N[k].nz * off;
        if (!this._inMain(x, z, 3) && !this._inBranch(x, z, 1)) pts.push({ x, z, h: br.heights[k] });
      }
    }
    const c = pts.length; if (!c) return;
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, c), bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, c), pools = new THREE.InstancedMesh(poolGeo, poolMat, c);
    poles.castShadow = true;
    const m = new THREE.Matrix4(), haloPos = new Float32Array(c * 3);
    pts.forEach((e, k) => {
      // Bridge lamps start on the sidewalk, above any lower traffic.
      const base = this.flyovers ? e.h : 0;
      const poleHeight = 6 + e.h - base;
      m.makeScale(1, poleHeight / 6, 1).setPosition(e.x, base + poleHeight / 2, e.z); poles.setMatrixAt(k, m);
      m.makeTranslation(e.x, e.h + 6, e.z); bulbs.setMatrixAt(k, m);
      m.makeTranslation(e.x, e.h + 0.07, e.z); pools.setMatrixAt(k, m);
      haloPos[k * 3] = e.x; haloPos[k * 3 + 1] = e.h + 5.95; haloPos[k * 3 + 2] = e.z;
    });
    for (const im of [poles, bulbs, pools]) { im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); this.group.add(im); }
    const haloGeo = new THREE.BufferGeometry(); haloGeo.setAttribute('position', new THREE.BufferAttribute(haloPos, 3));
    const haloMat = new THREE.PointsMaterial({ map: GLOW_TEX, color: 0xffc978, size: 6, sizeAttenuation: true, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false });
    registerGlow(this._glows, haloMat, { floor: 0 });
    const halos = new THREE.Points(haloGeo, haloMat); halos.frustumCulled = false; this.group.add(halos);
  }

  // Scale every glowing track material to the current time of day (1 = night).
  // `wet` (Ultra) adds rain puddles: a roughness map whose dark patches turn the
  // asphalt into a mirror for the neon sky band, lamps and tail lights.
  setNightLevel(level, wet = false) {
    applyGlow(this._glows, level);
    const sunlit = level < 1;
    if (!wet || !this._puddles || this._sunlitRoad !== sunlit) {
      this._puddles?.dispose();
      this._puddles = wet ? puddleTexture(sunlit) : null;
      this._sunlitRoad = sunlit;
    }
    for (const m of this._roadMats || [this._roadMat]) if (m) {
      if (!!m.roughnessMap !== wet) m.needsUpdate = true;
      m.roughnessMap = this._puddles;
      this._wetRoad(m, level, wet);
    }
  }

  _wetRoad(m, level, wet) {
    if (wet) {

      // toned down: a hint of wet sheen, not a mirror
      m.roughness = 0.88 - 0.20 * level;
      m.metalness = 0.04 + 0.06 * level;
      m.envMapIntensity = 0.60 + 0.24 * level;
    } else {

      // glossier asphalt after dark so lamps and the sky band reflect off it
      m.roughness = 0.84 - 0.40 * level; m.metalness = 0.04 + 0.08 * level; m.envMapIntensity = 0.8;
    }
  }

  dispose() {
    const resources = new Set();
    this.group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      if (o.geometry) resources.add(o.geometry);
      if (o.material) {
        resources.add(o.material);
        for (const key of ['map', 'emissiveMap', 'roughnessMap']) if (o.material[key] && o.material[key] !== GLOW_TEX) resources.add(o.material[key]);
      }
    });
    resources.forEach(r => r.dispose());
  }
}
