// Validates every circuit in maps.js headlessly, before it ever reaches the GPU.
//
// A self-intersecting or self-touching centerline silently breaks three things at once:
// the asphalt ribbon triangulates into a knot, Track.constrain() can snap a car across to
// a different part of the lap, and the checkpoint lap counter can be skipped. So we check:
//   1. crossings must match the declared flyover count and have vertical clearance
//   2. no two distant points come closer than the full track width (sections overlapping)
//   3. corner radius stays drivable (a hairpin tighter than the car can turn is unfair)
//   4. sample spacing is uniform (physics, kerbs and dashes all assume it)
//   6. elevation ramps stay gentle (<= 12% grade) and the start line sits at ground level
//
// Run: node tools/check-tracks.mjs

import { MAPS } from '../js/maps.js';
import { controlPoints, splineLoop, loopNormals, loopBounds, elevationProfile } from '../js/trackgeom.js';
import { branchPath, shortcutIndices } from '../js/shortcut-geom.js';

function segmentsCross(a1, a2, b1, b2) {
  const d = (p, q, r) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  const d1 = d(b1, b2, a1), d2 = d(b1, b2, a2), d3 = d(a1, a2, b1), d4 = d(a1, a2, b2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

// Radius of the circle through three consecutive samples.
function cornerRadius(p0, p1, p2) {
  const a = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const b = Math.hypot(p2.x - p1.x, p2.z - p1.z);
  const c = Math.hypot(p2.x - p0.x, p2.z - p0.z);
  const area = Math.abs((p1.x - p0.x) * (p2.z - p0.z) - (p2.x - p0.x) * (p1.z - p0.z)) / 2;
  if (area < 1e-6) return Infinity;
  return (a * b * c) / (4 * area);
}

let failures = 0;

for (const m of MAPS) {
  const { points, length } = splineLoop(controlPoints(m.shape, m.rx, m.rz), 6);
  const n = points.length;
  const normals = loopNormals(points);
  const bounds = loopBounds(points);
  const problems = [];

  // 1. segment crossings (skip neighbours, which legitimately share endpoints)
  let crossings = 0;
  for (let i = 0; i < n; i++) {
    const a1 = points[i], a2 = points[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // wrap-around neighbour
      const b1 = points[j], b2 = points[(j + 1) % n];
      if (segmentsCross(a1, a2, b1, b2)) crossings++;
    }
  }
  if (crossings !== (m.flyovers ?? 0)) problems.push(`${crossings} crossings, expected ${m.flyovers ?? 0}`);
  const heights = elevationProfile(n, m.elev);
  let clearance = Infinity;

  // 2. distant sections crowding each other (would let cars jump between them).
  // Separation must be measured against the ALONG-LAP distance, taking the wrap-around
  // into account — points either side of index 0 are neighbours, not distant sections.
  const minSep = m.width * 1.15;
  const skip = Math.ceil(minSep / 6) + 6;
  let tooClose = 0, closest = Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const along = Math.min(j - i, n - (j - i));
      if (along < skip) continue;
      const d = Math.hypot(points[i].x - points[j].x, points[i].z - points[j].z);
      // Every pair of nearby samples must have room for the lower road,
      // chase camera, lamps and the upper slab, including off-centre lines.
      if (m.flyovers && d < minSep) {
        const gap = Math.abs(heights[i]-heights[j]);
        clearance = Math.min(clearance,gap);
        if (gap >= 8) continue;
      }
      if (d < closest) closest = d;
      if (d < minSep) tooClose++;
    }
  }
  if (tooClose) problems.push(`${tooClose} overlapping pair(s), closest ${closest.toFixed(1)}m < ${minSep.toFixed(1)}m`);

  // 3. drivable corner radius
  let minR = Infinity;
  for (let i = 0; i < n; i++) {
    const r = cornerRadius(points[(i - 2 + n) % n], points[i], points[(i + 2) % n]);
    if (r < minR) minR = r;
  }
  if (minR < 14) problems.push(`tightest corner radius ${minR.toFixed(1)}m is too sharp`);

  // 4. uniform sampling
  let minStep = Infinity, maxStep = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d < minStep) minStep = d;
    if (d > maxStep) maxStep = d;
  }
  if (maxStep / minStep > 1.5) problems.push(`uneven sampling ${minStep.toFixed(2)}..${maxStep.toFixed(2)}m`);

  // 5. Concave switchbacks can face away from the origin. Check winding
  // and the inward side of *every* tangent instead of sampling the midpoint.
  const area2 = points.reduce((sum,p,i) => {
    const q = points[(i+1)%n];
    return sum + p.x*q.z - q.x*p.z;
  }, 0);
  if (area2 <= 0) problems.push('reversed circuit winding');
  if (normals.some(({nx,nz},i) => {
    const a = points[(i+n-1)%n], b = points[(i+1)%n];
    const dx = b.x-a.x, dz = b.z-a.z;
    return !(dx*nz - dz*nx > .999 * Math.hypot(dx,dz));
  })) problems.push('invalid inward normal');

  // 6. elevation: gentle ramps, flat start (cars spawn at y = 0)
  let maxGrade = 0, maxH = 0;
  if (m.elev) {
    const h = heights;
    for (let i = 0; i < n; i++) {
      const a = points[i], b = points[(i + 1) % n];
      const g = Math.abs(h[(i + 1) % n] - h[i]) / Math.hypot(b.x - a.x, b.z - a.z);
      if (g > maxGrade) maxGrade = g;
      if (h[i] > maxH) maxH = h[i];
    }
    if (maxGrade > 0.12) problems.push(`ramp grade ${(maxGrade * 100).toFixed(1)}% is too steep`);
    if (Math.abs(h[0]) > 0.01) problems.push(`start line is raised ${h[0].toFixed(2)}m`);
  }

  // 7. shortcuts: a branch may share the main road only where it forks off and merges
  // back (one overlapping run at each end); in between it must keep a full road width
  // of grass from every other part of the lap, turn no tighter than the main loop
  // allows, and span exactly the middle checkpoint so lap counting still works.
  const scInfo = [];
  if (m.shortcuts) {
    const H = elevationProfile(n, m.elev);
    for (const { a, b } of shortcutIndices(m.shortcuts, n)) {
      const br = branchPath(points, normals, H, a, b, { k: m.shortcuts[scInfo.length].k ?? 0.5 });
      if (!br) { problems.push(`shortcut ${a}->${b} has no geometry`); scInfo.push('?'); continue; }
      const bp = br.points, bn = bp.length;
      const over = bp.map((q) => {
        let d = Infinity;
        for (const p of points) d = Math.min(d, Math.hypot(p.x - q.x, p.z - q.z));
        return d < m.width * 1.15;
      });
      let head = 0; while (head < bn && over[head]) head++;
      let tail = bn - 1; while (tail >= 0 && over[tail]) tail--;
      const stray = over.slice(head, tail + 1).filter(Boolean).length;
      if (head >= bn || tail < head + 3) problems.push(`shortcut ${a}->${b} never leaves the main road`);
      if (stray) problems.push(`shortcut ${a}->${b} touches the lap at ${stray} mid-branch point(s)`);
      let bR = Infinity, bG = 0;
      for (let i = 2; i < bn - 2; i++) bR = Math.min(bR, cornerRadius(bp[i - 2], bp[i], bp[i + 2]));
      for (let i = 0; i < bn - 1; i++) {
        const s = Math.hypot(bp[i + 1].x - bp[i].x, bp[i + 1].z - bp[i].z);
        bG = Math.max(bG, Math.abs(br.heights[i + 1] - br.heights[i]) / s);
      }
      if (bR < 14) problems.push(`shortcut ${a}->${b} corner ${bR.toFixed(1)}m too sharp`);
      if (bG > 0.12) problems.push(`shortcut ${a}->${b} grade ${(bG * 100).toFixed(1)}% too steep`);
      const gates = [Math.floor(n * 0.25), Math.floor(n * 0.5), Math.floor(n * 0.75)];
      const inside = gates.filter((g) => g > a && g < b);
      if (inside.length !== 1 || inside[0] !== gates[1]) problems.push(`shortcut ${a}->${b} must span only the middle checkpoint`);
      const mainLen = (b - a) * (length / n);
      scInfo.push(`-${Math.round(mainLen - br.length)}m`);
    }
  }

  const ok = problems.length === 0;
  if (!ok) failures++;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${m.name.padEnd(20)} ` +
    `${Math.round(length)}m  ${n} pts  minR ${minR === Infinity ? '-' : minR.toFixed(0) + 'm'}  ` +
    `extent ${bounds.extent.x.toFixed(0)}x${bounds.extent.z.toFixed(0)}` +
    (m.elev ? `  elev ${maxH.toFixed(1)}m @${(maxGrade * 100).toFixed(1)}%` : '') +
    (crossings ? `  ${crossings} flyovers (min deck gap ${clearance.toFixed(1)}m)` : '') +
    (scInfo.length ? `  shortcut ${scInfo.join(',')}` : '') +
    (ok ? '' : '\n      -> ' + problems.join('; '))
  );
}

console.log(failures ? `\n${failures} map(s) need fixing` : '\nAll maps valid');
process.exit(failures ? 1 : 0);
