// Classic procedural car (the Oct build on 1race.netlify.app) — restored as the default look.
// Procedural coachwork: metres, +Z forward. Visual geometry never enters physics.
import * as THREE from 'three';
import { WHEELS } from './cars.js';

export function buildClassicVehicle(car) {
  const b = car.spec.body || {}, style = car.style;
  const L = b.length ?? 4.5, W = b.width ?? 1.94, Y = b.rideHeight ?? 0.52;
  const R = b.wheelR ?? 0.46, tw = b.trackWidth ?? 1.02;
  const profile = b.profile || 'coupe', wedge = profile === 'wedge', muscle = profile === 'muscle', hatch = profile === 'hatch';
  const wheelStyle = WHEELS.find(w => w.id === style.wheels) || WHEELS[0];
  const own = x => { car._disposables.push(x); return x; };
  const mat = (color, roughness = 0.4, metalness = 0.2) => own(new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  const paint = own(new THREE.MeshPhysicalMaterial({ color: style.paint ?? car.spec.paint, metalness: 0.48, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.16 }));
  const dark = mat(0x10151c, 0.64), rubber = mat(0x12151a, 0.9), trim = mat(0x303b48, 0.35, 0.7);
  const glass = own(new THREE.MeshPhysicalMaterial({ color: 0x183543, metalness: 0.38, roughness: 0.12, clearcoat: 1 }));
  // Rims keep their own colour: lower metalness and env strength stop the neon sky tinting them purple.
  const alloy = own(new THREE.MeshStandardMaterial({ color: wheelStyle.rim, roughness: 0.34, metalness: 0.55, envMapIntensity: 0.45 }));
  const brake = mat(0xe94032, 0.5);
  car.paintMat = paint;
  const accent = mat(style.accent ?? car.spec.accent ?? 0x22e3ff, 0.35, 0.5);
  const mesh = (geo, material, parent = car.body) => {
    const m = new THREE.Mesh(own(geo), material); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
  };
  const box = (material, w, h, d, x, y, z, parent = car.body) => {
    const m = mesh(new THREE.BoxGeometry(w, h, d), material, parent); m.position.set(x, y, z); return m;
  };
  const panel = (points, material) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]); g.computeVertexNormals();
    material.side = THREE.DoubleSide;
    return mesh(g, material);
  };
  const beam = (a, b, radius, material) => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), delta = end.clone().sub(start);
    const m = mesh(new THREE.CylinderGeometry(radius, radius, delta.length(), 6), material);
    m.position.copy(start.add(end).multiplyScalar(0.5)); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()); return m;
  };

  // A continuous shell with narrowed nose, raised shoulders and real wheel openings.
  const axles = [-tw * 1.47, tw * 1.45], positions = [], indices = [], sections = 72;
  for (let i = 0; i <= sections; i++) {
    const z = -L / 2 + L * i / sections;
    const end = Math.pow(Math.abs(z / (L / 2)), 5);
    const width = W / 2 * (1 - end * (wedge ? 0.19 : 0.10));
    const front = Math.max(0, z / (L / 2));
    let top = Y + 0.38 - front * front * (wedge ? 0.24 : muscle ? 0.06 : 0.13);
    let bottom = Y - 0.26;
    for (const axle of axles) {
      const dz = Math.abs(z - axle), radius = R + 0.065;
      if (dz < radius) bottom = Math.max(bottom, R + Math.sqrt(radius * radius - dz * dz));
      top = Math.max(top, R + 0.17 + Math.sqrt(Math.max(0, (R + 0.1) ** 2 - dz * dz)) * 0.82);
    }
    const flare = Math.max(...axles.map(a => Math.exp(-(((z - a) / 0.63) ** 2)))) * 0.11;
    const x = width + flare;
    const ring = [[-x, bottom], [-x, top - 0.08], [-width * 0.76, top], [width * 0.76, top], [x, top - 0.08], [x, bottom]];
    for (const [rx, ry] of ring) positions.push(rx, Math.max(ry, bottom), z);
    if (i < sections) for (let j = 0; j < 5; j++) {
      const a = i * 6 + j, c = a + 6; indices.push(a, c, a + 1, c, c + 1, a + 1);
    }
  }
  const shell = new THREE.BufferGeometry(); shell.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shell.setIndex(indices); shell.computeVertexNormals(); mesh(shell, paint);
  box(dark, W * 0.74, 0.14, L * 0.91, 0, Y - 0.2, 0);
  for (const side of [-1, 1]) {
    box(dark, 0.14, 0.16, L * 0.40, side * W * 0.51, Y - 0.21, 0);
    box(accent, 0.025, 0.032, L * 0.39, side * W * 0.55, Y - 0.13, 0);
    // Rolled fender lips follow the tyre opening, instead of hiding it with a block.
    for (const z of axles) {
      const lip = mesh(new THREE.TorusGeometry(R + 0.08, 0.04, 6, 24, Math.PI), paint);
      lip.rotation.y = Math.PI / 2; lip.position.set(side * (W / 2 + 0.10), R, z);
    }
    box(dark, 0.025, 0.11, 0.38, side * W * 0.507, Y + 0.08, -0.59);
    box(trim, 0.028, 0.028, 0.2, side * W * 0.514, Y + 0.20, -0.39);
  }

  // Raked glazing and individually framed side windows; each profile has its own roof.
  const base = Y + 0.36, roof = base + (b.cabinHeight ?? 0.44) + 0.08;
  const cb = hatch ? -1.45 : muscle ? -1.20 : -1.30;
  const cf = wedge ? 0.94 : hatch ? 0.80 : 0.73;
  const rb = hatch ? -1.20 : muscle ? -0.88 : -0.82;
  const rf = wedge ? 0.22 : muscle ? 0.10 : 0.16;
  const bw = W * 0.41, rw = W * (wedge ? 0.31 : 0.34);
  panel([[-bw, base, cf], [bw, base, cf], [rw, roof, rf], [-rw, roof, rf]], glass);
  panel([[bw, base, cb], [-bw, base, cb], [-rw, roof, rb], [rw, roof, rb]], glass);
  panel([[-rw, roof + 0.012, rb], [-rw, roof + 0.012, rf], [rw, roof + 0.012, rf], [rw, roof + 0.012, rb]], paint);
  for (const s of [-1, 1]) {
    panel([[s * bw, base, cb], [s * bw, base, cf], [s * rw, roof, rf], [s * rw, roof, rb]], glass);
    for (const [bz, rz] of [[cb, rb], [cf, rf]]) beam([s * bw, base, bz], [s * rw, roof, rz], 0.043, paint);
    beam([s * bw, base, -0.52], [s * rw, roof, -0.52], 0.035, dark);
    beam([s * bw, base, cb], [s * bw, base, cf], 0.026, trim);
    beam([s * rw, roof, rb], [s * rw, roof, rf], 0.025, paint);
    box(dark, 0.18, 0.04, 0.06, s * W * 0.47, base + 0.1, cf - 0.08);
    box(paint, 0.21, 0.12, 0.24, s * W * 0.55, base + 0.14, cf - 0.10);
    box(glass, 0.17, 0.075, 0.012, s * W * 0.55, base + 0.14, cf - 0.225);
  }
  // Sculpted front fascia, recessed intakes, thin running lights and rear diffuser.
  const frontY = Y + (wedge ? 0.10 : 0.23);
  box(paint, W * 0.89, 0.34, 0.18, 0, frontY - 0.12, L / 2 - 0.04);
  box(dark, W * 0.94, 0.08, 0.38, 0, Y - 0.23, L / 2 - 0.06);
  box(dark, W * 0.44, 0.16, 0.025, 0, frontY - 0.15, L / 2 + 0.057);
  for (const s of [-1, 1]) {
    box(dark, W * 0.21, 0.13, 0.025, s * W * 0.33, frontY - 0.15, L / 2 + 0.058);
    if (b.canards) box(dark, 0.20, 0.04, 0.30, s * W * 0.46, frontY - 0.21, L / 2);
    for (let i = 0; i < 3; i++) box(trim, W * 0.18, 0.012, 0.03, s * W * 0.33, frontY - 0.19 + i * 0.045, L / 2 + 0.07);
  }
  car.headMat = own(new THREE.MeshStandardMaterial({ color: 0xeeffff, emissive: 0xbceeff, emissiveIntensity: 1.6 }));
  car.tailMat = own(new THREE.MeshStandardMaterial({ color: 0xff1838, emissive: 0xff0528, emissiveIntensity: 1.1 }));
  for (const s of [-1, 1]) {
    box(dark, W * 0.30, 0.12, 0.07, s * W * 0.29, frontY + 0.025, L / 2 + 0.045);
    box(car.headMat, W * 0.26, 0.035, 0.025, s * W * 0.29, frontY + 0.052, L / 2 + 0.09);
    box(car.headMat, 0.035, 0.073, 0.026, s * W * 0.41, frontY + 0.015, L / 2 + 0.091);
  }
  box(paint, W * 0.90, 0.38, 0.15, 0, Y + 0.12, -L / 2 + 0.025);
  box(dark, W * 0.87, 0.15, 0.045, 0, Y + 0.20, -L / 2 - 0.055);
  box(car.tailMat, W * 0.80, 0.034, 0.028, 0, Y + 0.24, -L / 2 - 0.083);
  for (const s of [-1, 1]) for (let i = 0; i < (muscle ? 3 : 2); i++) {
    box(car.tailMat, 0.06, 0.075, 0.03, s * (W * 0.33 - i * 0.1), Y + 0.20, -L / 2 - 0.085);
  }
  box(dark, W * 0.87, 0.18, 0.35, 0, Y - 0.17, -L / 2 + 0.03);
  for (let i = -2; i <= 2; i++) box(trim, 0.032, 0.18, 0.42, i * 0.24, Y - 0.18, -L / 2 + 0.03);
  box(trim, 0.38, 0.12, 0.018, 0, Y + 0.015, -L / 2 - 0.065);
  for (const s of [-1, 1]) {
    const pipe = mesh(new THREE.TorusGeometry(0.085, 0.018, 8, 16), alloy);
    pipe.position.set(s * W * 0.34, Y - 0.12, -L / 2 - 0.17);
    const hole = mesh(new THREE.CircleGeometry(0.075, 16), dark); hole.rotation.y = Math.PI;
    hole.position.copy(pipe.position); hole.position.z += 0.012;
  }
  if (b.scoop) {
    box(dark, W * 0.30, 0.07, 0.6, 0, Y + 0.37, 1.10);
    for (let i = 0; i < 3; i++) box(trim, W * 0.27, 0.022, 0.035, 0, Y + 0.414, 0.91 + i * 0.17);
  }
  if (muscle) for (const s of [-1, 1]) box(dark, 0.18, 0.014, 1.02, s * 0.22, Y + 0.34, 1.30);
  if (b.wing === 'tall') {
    for (const s of [-1, 1]) box(dark, 0.07, 0.39, 0.18, s * W * 0.33, Y + 0.51, -L / 2 + 0.27);
    box(dark, W * 1.04, 0.065, 0.40, 0, Y + 0.73, -L / 2 + 0.21);
    box(accent, W * 1.04, 0.025, 0.035, 0, Y + 0.74, -L / 2 + 0.015);
    for (const s of [-1, 1]) box(dark, 0.045, 0.21, 0.45, s * W * 0.52, Y + 0.77, -L / 2 + 0.21);
  } else {
    const lip = box(paint, W * 0.88, 0.10, 0.25, 0, Y + 0.37, -L / 2 + 0.10); lip.rotation.x = -0.24;
  }

  // Surface detail: these follow the lofted shell exactly so nothing floats or sinks.
  const shellTop = z => {
    const front = Math.max(0, z / (L / 2));
    let top = Y + 0.38 - front * front * (wedge ? 0.24 : muscle ? 0.06 : 0.13);
    for (const a of axles) top = Math.max(top, R + 0.17 + Math.sqrt(Math.max(0, (R + 0.1) ** 2 - (z - a) ** 2)) * 0.82);
    return top;
  };
  const shellSide = z => W / 2 * (1 - Math.pow(Math.abs(z / (L / 2)), 5) * (wedge ? 0.19 : 0.10))
    + Math.max(...axles.map(a => Math.exp(-(((z - a) / 0.63) ** 2)))) * 0.11;
  const onTop = (material, w, h, d, x, z) => {
    const m = box(material, w, h, d, x, shellTop(z) + h / 2 - 0.004, z);
    m.rotation.x = -Math.atan2(shellTop(z + 0.02) - shellTop(z - 0.02), 0.04); return m;
  };
  for (const side of [-1, 1]) {
    // Door shut lines either side of the door, plus a sill crease along its bottom.
    for (const z of [cf - 0.16, -0.52]) box(dark, 0.012, 0.42, 0.014, side * (shellSide(z) + 0.002), Y + 0.12, z);
    box(dark, 0.012, 0.012, cf - 0.16 + 0.52, side * (shellSide(0) + 0.002), Y - 0.09, (cf - 0.16 - 0.52) / 2);
    // Hood character lines and vented louvres over the front arches.
    const x = side * W * 0.27;
    for (let i = 0; i < 6; i++) {
      const z0 = cf + 0.12 + i * 0.12;
      if (z0 + 0.12 > L / 2 - 0.12) break;
      beam([x, shellTop(z0) + 0.006, z0], [x, shellTop(z0 + 0.12) + 0.006, z0 + 0.12], 0.007, dark);
    }
    const ventZ = axles[1] - 0.12;
    onTop(dark, 0.30, 0.016, 0.26, side * W * 0.15, ventZ);
    for (let i = 0; i < 4; i++) onTop(trim, 0.28, 0.022, 0.018, side * W * 0.15, ventZ - 0.09 + i * 0.06);
    // Projector lenses inside each headlight housing.
    for (const dx of [-0.085, 0.085]) {
      const lens = mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.02, 14), car.headMat);
      lens.rotation.x = Math.PI / 2; lens.position.set(side * W * 0.29 + dx, frontY + 0.005, L / 2 + 0.085);
      const ring = mesh(new THREE.TorusGeometry(0.036, 0.007, 5, 14), trim);
      ring.position.set(side * W * 0.29 + dx, frontY + 0.005, L / 2 + 0.094);
    }
    // Tow-hook covers and side reflectors.
    box(car.tailMat, 0.012, 0.035, 0.09, side * (shellSide(-L / 2 + 0.2) + 0.004), Y + 0.02, -L / 2 + 0.2);
    box(car.headMat, 0.012, 0.03, 0.08, side * (shellSide(L / 2 - 0.22) + 0.004), Y + 0.05, L / 2 - 0.22);
  }
  // Fuel filler door on the right rear quarter.
  box(dark, 0.01, 0.14, 0.14, shellSide(-1.0) + 0.002, Y + 0.22, -1.0);
  box(paint, 0.01, 0.12, 0.12, shellSide(-1.0) + 0.006, Y + 0.22, -1.0);
  // Cowl panel and two wipers resting on the base of the windscreen.
  const glassAt = t => [base + (roof - base) * t, cf + (rf - cf) * t];
  { const [cy, cz] = glassAt(0.02); box(dark, W * 0.80, 0.025, 0.07, 0, cy - 0.005, cz + 0.04); }
  for (const [x0, x1] of [[-0.62, -0.08], [0.02, 0.56]]) {
    const [y0, z0] = glassAt(0.05), [y1, z1] = glassAt(0.09);
    beam([x0, y0 + 0.012, z0 + 0.008], [x1, y1 + 0.012, z1 + 0.008], 0.009, dark);
  }
  // Roof: shark-fin antenna; hatchbacks get a roof spoiler carrying the third brake light.
  const fin = box(dark, 0.045, 0.07, 0.16, 0, roof + 0.045, rb + 0.22); fin.rotation.x = -0.28;
  if (hatch) {
    const roofWing = box(paint, rw * 2.05, 0.035, 0.24, 0, roof + 0.018, rb - 0.06); roofWing.rotation.x = 0.1;
    box(car.tailMat, W * 0.26, 0.022, 0.02, 0, roof - 0.012, rb - 0.17);
    // Rear wiper parked on the hatch glass.
    const at = t => [base + (roof - base) * t, cb + (rb - cb) * t];
    const [y0, z0] = at(0.12), [y1, z1] = at(0.26);
    beam([0.04, y0 + 0.012, z0 - 0.01], [-0.36, y1 + 0.012, z1 - 0.01], 0.008, dark);
  } else {
    box(car.tailMat, W * 0.22, 0.02, 0.02, 0, roof - 0.01, rb - 0.03);
  }
  // Front and rear badges, front number plate, splitter accent edge and a rear fog light.
  box(accent, 0.11, 0.035, 0.012, 0, frontY - 0.06, L / 2 + 0.075);
  box(trim, 0.34, 0.085, 0.012, 0, frontY - 0.255, L / 2 + 0.068);
  box(accent, W * 0.90, 0.014, 0.022, 0, Y - 0.262, L / 2 + 0.12);
  box(accent, 0.14, 0.022, 0.012, 0, Y + 0.10, -L / 2 - 0.058);
  box(car.tailMat, 0.09, 0.05, 0.02, 0, Y - 0.12, -L / 2 - 0.155);

  // The rotating wheel is a group: spokes, rim and sidewall rotate about its X axle.
  const tyreProfile = [
    [0.80, -0.150], [0.90, -0.161], [0.955, -0.157], [0.985, -0.142], [1, -0.118], [1, -0.03], [0.982, -0.024],
    [0.982, 0.024], [1, 0.03], [1, 0.118], [0.985, 0.142], [0.955, 0.157], [0.90, 0.161], [0.80, 0.150],
  ].map(([r, y]) => new THREE.Vector2(r * R, y));
  // The lathe tyre and the barrel are open shells, so both faces must draw.
  rubber.side = alloy.side = THREE.DoubleSide;
  // Brakes belong to the steering pivot so calipers do not rotate with the wheel.
  for (const x of [-tw, tw]) for (const z of axles) {
    const s = Math.sign(x), pivot = new THREE.Group(), rolling = new THREE.Group();
    pivot.position.set(x, R, z); car.body.add(pivot); pivot.add(rolling);
    // Lathed tyre: rounded shoulders, bulging sidewalls and a centre tread groove.
    const tyre = mesh(new THREE.LatheGeometry(tyreProfile, 36), rubber, rolling); tyre.rotation.z = Math.PI / 2;
    // A rubber backplate closes the wheel and an open alloy barrel gives the rim real depth;
    // both are round, so they can ride in the rolling group without an extra draw call.
    const well = mesh(new THREE.CircleGeometry(R * 0.81, 24), rubber, rolling);
    well.rotation.y = s * Math.PI / 2; well.position.x = s * 0.10;
    const barrel = mesh(new THREE.CylinderGeometry(R * 0.76, R * 0.76, 0.07, 32, 1, true), alloy, rolling);
    barrel.rotation.z = Math.PI / 2; barrel.position.x = s * 0.13;
    // Drilled-look rotor with its hat, then the caliper.
    const rotor = mesh(new THREE.CylinderGeometry(R * 0.64, R * 0.64, 0.022, 28), trim, pivot);
    rotor.rotation.z = Math.PI / 2; rotor.position.x = s * 0.13;
    const hat = mesh(new THREE.CylinderGeometry(R * 0.3, R * 0.3, 0.05, 16), trim, pivot);
    hat.rotation.z = Math.PI / 2; hat.position.x = s * 0.145;
    box(brake, 0.042, R * 0.62, R * 0.24, s * 0.145, R * 0.12, -R * 0.47, pivot).rotation.x = 0.25;
    batchMeshes(pivot, own);
    // Deep-dish rim: outer lip, a stepped inner ring, spokes, hub, five lug nuts and a centre cap.
    const lip = mesh(new THREE.TorusGeometry(R * 0.785, 0.024, 8, 36), alloy, rolling);
    lip.rotation.y = Math.PI / 2; lip.position.x = s * 0.165;
    const step = mesh(new THREE.TorusGeometry(R * 0.70, 0.011, 6, 36), alloy, rolling);
    step.rotation.y = Math.PI / 2; step.position.x = s * 0.176;
    for (let i = 0; i < wheelStyle.spokes; i++) {
      const a = i / wheelStyle.spokes * Math.PI * 2;
      const spoke = box(alloy, 0.036, R * 0.56, 0.05, s * 0.185, Math.cos(a) * R * 0.40, Math.sin(a) * R * 0.40, rolling);
      spoke.rotation.x = a; spoke.rotation.y = s * 0.12;
      const root = box(alloy, 0.03, R * 0.14, 0.072, s * 0.172, Math.cos(a) * R * 0.66, Math.sin(a) * R * 0.66, rolling);
      root.rotation.x = a;
    }
    const hub = mesh(new THREE.CylinderGeometry(R * 0.17, R * 0.19, 0.05, 16), alloy, rolling);
    hub.rotation.z = Math.PI / 2; hub.position.x = s * 0.19;
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * Math.PI * 2;
      const nut = mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 6), alloy, rolling);
      nut.rotation.z = Math.PI / 2; nut.position.set(s * 0.218, Math.cos(a) * R * 0.11, Math.sin(a) * R * 0.11);
    }
    const cap = mesh(new THREE.CylinderGeometry(R * 0.065, R * 0.075, 0.03, 12), rubber, rolling);
    cap.rotation.z = Math.PI / 2; cap.position.x = s * 0.222;
    car._wheels.push(rolling);
    batchMeshes(rolling, own);
    if (z > 0) car._frontPivots.push(pivot);
  }
  car._wheelR = R;
  batchMeshes(car.body, own);

  // Soft contact shadow and underbody light avoid a hard floating rectangle.
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d'), gradient = ctx.createRadialGradient(32, 32, 6, 32, 32, 32);
  gradient.addColorStop(0, '#fff'); gradient.addColorStop(0.45, '#ffffffaa'); gradient.addColorStop(1, '#ffffff00');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 64, 64); const texture = own(new THREE.CanvasTexture(c));
  const shadow = own(new THREE.MeshBasicMaterial({ map: texture, color: 0x000000, transparent: true, opacity: 0.62, depthWrite: false }));
  const contact = mesh(new THREE.PlaneGeometry(W * 1.6, L * 1.26), shadow, car.group);
  contact.rotation.x = -Math.PI / 2; contact.position.y = 0.045; contact.castShadow = false;
  if (style.glow !== 0 && style.glow !== undefined) {
    // A white/grey glow turns into a flat white blob under bloom, so near-neutral glows use the paint hue.
    const glowColor = new THREE.Color(style.glow), hsl = {};
    glowColor.getHSL(hsl);
    if (hsl.s < 0.25 || hsl.l > 0.85) glowColor.set(style.paint ?? car.spec.paint);
    car.glowMat = own(new THREE.MeshBasicMaterial({ map: texture, color: glowColor, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false }));
    const glow = mesh(new THREE.PlaneGeometry(W * 1.25, L * 0.95), car.glowMat, car.group);
    glow.rotation.x = -Math.PI / 2; glow.position.y = 0.052; glow.castShadow = false;
  }
}

// Merge stationary pieces by material; steering and rotating groups stay independent.
function batchMeshes(group, own) {
  const batches = new Map();
  for (const child of [...group.children]) {
    if (!child.isMesh) continue;
    child.updateMatrix();
    const copy = child.geometry.clone().applyMatrix4(child.matrix);
    const g = copy.index ? copy.toNonIndexed() : copy;
    if (g !== copy) copy.dispose();
    if (!batches.has(child.material)) batches.set(child.material, []);
    batches.get(child.material).push(g);
    group.remove(child);
  }
  for (const [material, geometries] of batches) {
    const merged = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) {
      if (!geometries.every(g => g.getAttribute(name))) continue;
      const count = geometries.reduce((n, g) => n + g.getAttribute(name).array.length, 0);
      const values = new Float32Array(count); let offset = 0;
      for (const g of geometries) { const a = g.getAttribute(name).array; values.set(a, offset); offset += a.length; }
      merged.setAttribute(name, new THREE.BufferAttribute(values, geometries[0].getAttribute(name).itemSize));
    }
    geometries.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(own(merged), material); mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh);
  }
}
