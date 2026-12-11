// Pure geometry for track shortcuts (no three.js, so Node checks can import it).
// A shortcut is a cubic Hermite branch that leaves the main loop at waypoint `a`
// and rejoins at waypoint `b` (b > a), using the main road's own heading at both
// ends so the fork and the merge read as smooth lane splits, not sharp turns.

function tangentAt(pts, i) {
  const n = pts.length, p = pts[(i - 1 + n) % n], q = pts[(i + 1) % n];
  const tx = q.x - p.x, tz = q.z - p.z, l = Math.hypot(tx, tz) || 1;
  return { x: tx / l, z: tz / l };
}

export function branchPath(pts, nrm, H, a, b, { k = 0.85, step = 6 } = {}) {
  const n = pts.length;
  if (b <= a || b - a >= n) return null;
  const p0 = pts[a % n], p1 = pts[b % n];
  const chord = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  if (chord < 1) return null;
  const t0 = tangentAt(pts, a % n), t1 = tangentAt(pts, b % n);
  const m = chord * k;
  const dense = [];
  const SUB = 160;
  for (let s = 0; s <= SUB; s++) {
    const t = s / SUB, t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    dense.push({
      x: h00 * p0.x + h10 * t0.x * m + h01 * p1.x + h11 * t1.x * m,
      z: h00 * p0.z + h10 * t0.z * m + h01 * p1.z + h11 * t1.z * m,
    });
  }
  const cum = [0];
  for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z));
  const length = cum[cum.length - 1];
  const count = Math.max(3, Math.round(length / step));
  const points = [];
  let j = 0;
  for (let i = 0; i <= count; i++) {
    const d = (i / count) * length;
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const span = cum[j + 1] - cum[j] || 1, f = (d - cum[j]) / span;
    points.push({ x: dense[j].x + (dense[j + 1].x - dense[j].x) * f, z: dense[j].z + (dense[j + 1].z - dense[j].z) * f });
  }
  const normals = points.map((_, i) => {
    const p = points[Math.max(0, i - 1)], q = points[Math.min(points.length - 1, i + 1)];
    const tx = q.x - p.x, tz = q.z - p.z, l = Math.hypot(tx, tz) || 1;
    return { nx: -tz / l, nz: tx / l };
  });
  const ha = H ? H[a % n] : 0, hb = H ? H[b % n] : 0;
  const heights = points.map((_, i) => {
    const u = i / count, s = u * u * (3 - 2 * u);
    return ha + (hb - ha) * s;
  });
  return { from: a, to: b, points, normals, heights, length };
}

// Closest branch sample to (x, z): { i, d2, lat } with `lat` the signed lateral
// offset along the branch normal.
export function nearestOnBranch(br, x, z) {
  let bi = 0, bd = Infinity;
  const P = br.points;
  for (let i = 0; i < P.length; i++) {
    const dx = x - P[i].x, dz = z - P[i].z, d = dx * dx + dz * dz;
    if (d < bd) { bd = d; bi = i; }
  }
  const nn = br.normals[bi];
  const lat = (x - P[bi].x) * nn.nx + (z - P[bi].z) * nn.nz;
  return { i: bi, d2: bd, lat };
}

// Fraction pairs -> waypoint index pairs for a loop of `n` points.
export function shortcutIndices(shortcuts, n) {
  return (shortcuts || []).map((s) => ({ a: Math.round(s.from * n), b: Math.round(s.to * n) }));
}
