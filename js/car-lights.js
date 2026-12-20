// Lamp glow for every car builder. The lamp meshes themselves are emissive, but on a
// bright track that reads as "painted on". These additive halos sit just proud of the
// head and tail lamps and a soft light pool falls on the road ahead at night, so the
// lights read as lit whether or not bloom is running. Positions are measured from the
// meshes that use car.headMat / car.tailMat, so any body (procedural, classic or the
// Blender hero shell) gets halos where its lamps actually are.
import * as THREE from 'three';

let GLOW_TEX = null;
function glowTexture() {
  if (GLOW_TEX) return GLOW_TEX;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.65)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  GLOW_TEX = new THREE.CanvasTexture(c);
  GLOW_TEX.colorSpace = THREE.SRGBColorSpace;
  return GLOW_TEX;
}

const _inv = new THREE.Matrix4(), _m = new THREE.Matrix4(), _box = new THREE.Box3();

// Union box (in car.body space) of every visible-or-not mesh under `root` that uses `mat`.
function lampBox(car, root, mat) {
  const out = new THREE.Box3();
  car.body.updateWorldMatrix(true, true);
  _inv.copy(car.body.matrixWorld).invert();
  const skip = root === car._hero ? null : car._hero;   // procedural pass ignores the hero shell
  const walk = (o) => {
    if (o === skip) return;
    visit(o);
    for (const c of o.children) walk(c);
  };
  const visit = (o) => {
    if (!o.isMesh || o.userData.lampHalo) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!mats.includes(mat)) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    _m.multiplyMatrices(_inv, o.matrixWorld);
    out.union(_box.copy(o.geometry.boundingBox).applyMatrix4(_m));
  };
  walk(root);
  return out.isEmpty() ? null : out;
}

// Two halo points per lamp cluster: near the outer ends of the lamp box, on its face.
function haloPositions(box, front) {
  const half = Math.max(0.18, Math.min(box.max.x, -box.min.x) * 0.78);
  const y = (box.min.y + box.max.y) / 2;
  const z = front ? box.max.z + 0.06 : box.min.z - 0.06;
  return [-half, y, z, half, y, z];
}

function setPositions(points, arr) {
  const g = points.geometry;
  g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  g.computeBoundingSphere();
}

export function addLampLights(car) {
  if (!car.headMat || !car.tailMat || car._headHalo) return;
  const own = r => { car._disposables.push(r); return r; };
  const tex = glowTexture();
  const pointsMat = (color, size) => own(new THREE.PointsMaterial({
    map: tex, color, size, sizeAttenuation: true, transparent: true, opacity: 0.5,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  car.headHaloMat = pointsMat(0xd8f4ff, 1.15);
  car.tailHaloMat = pointsMat(0xff2a3c, 0.95);
  car._tailHaloSize = 0.95;
  const mk = (mat) => {
    const p = new THREE.Points(own(new THREE.BufferGeometry()), mat);
    p.userData.lampHalo = true; p.frustumCulled = false; p.renderOrder = 2;
    car.body.add(p); return p;
  };
  car._headHalo = mk(car.headHaloMat);
  car._tailHalo = mk(car.tailHaloMat);

  // Light pool on the road ahead; lives on the group so it stays flat when the body pitches.
  car.beamMat = own(new THREE.MeshBasicMaterial({
    map: tex, color: 0xcfeaff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
    depthWrite: false, fog: true,
  }));
  const beam = new THREE.Mesh(own(new THREE.PlaneGeometry(4.2, 11)), car.beamMat);
  beam.rotation.x = -Math.PI / 2; beam.userData.lampHalo = true; beam.renderOrder = 1;
  car._beam = beam; car.group.add(beam);

  placeLampLights(car, car.body);
}

// Re-measure the lamps under `root` (call again when a hero shell replaces the body).
export function placeLampLights(car, root) {
  if (!car._headHalo) return;
  const L = car.spec.body?.length ?? 4.5, W = car.spec.body?.width ?? 1.94;
  const head = lampBox(car, root, car.headMat), tail = lampBox(car, root, car.tailMat);
  const fallback = (front) => new THREE.Box3(
    new THREE.Vector3(-W * 0.36, 0.6, front ? L / 2 - 0.1 : -L / 2),
    new THREE.Vector3(W * 0.36, 0.8, front ? L / 2 : -L / 2 + 0.1));
  setPositions(car._headHalo, haloPositions(head || fallback(true), true));
  setPositions(car._tailHalo, haloPositions(tail || fallback(false), false));
  // Kestrel's high stop lamp is part of the brake batch, not a main lens.
  if (car.spec.id==='drifter') {
    const fitted = root===car._hero && !!car._heroGear;
    if (fitted) {
      setPositions(car._headHalo,[-.59,.586,2.346,.59,.586,2.346]);
      setPositions(car._tailHalo,[-.625,.765,-2.38,.625,.765,-2.38]);
    }
    car.headHaloMat.size=fitted ? .56 : 1.15;
    car.tailHaloMat.size=car._tailHaloSize=fitted ? .52 : .95;
  }
  if (car.spec.id==='apex') {
    const fitted = root===car._hero && !!car._heroGear;
    if (fitted) {
      setPositions(car._headHalo,[-.704,.373,2.451,.704,.373,2.451]);
      setPositions(car._tailHalo,[-.735,.73,-2.43,.735,.73,-2.43]);
    }
    car.headHaloMat.size=fitted ? .59 : 1.15;
    car.tailHaloMat.size=car._tailHaloSize=fitted ? .58 : .95;
  }
  if (car.spec.id==='torrent') {
    const fitted = root===car._hero && !!car._heroGear;
    if (fitted) {
      setPositions(car._headHalo,[-.65,.612,2.584,.65,.612,2.584]);
      setPositions(car._tailHalo,[-.604,.731,-2.564,.604,.731,-2.564]);
    }
    car.headHaloMat.size=fitted ? .68 : 1.15;
    car.tailHaloMat.size=car._tailHaloSize=fitted ? .62 : .95;
  }
  if (car.spec.id==='vector') {
    const gt=root===car._hero && !!car._heroGear;
    if(gt) {
      setPositions(car._headHalo,[-.654,.335,2.408,.654,.335,2.408]);
      // Sample the Blender light bridge in body space. Reuse the halo draw.
      const strip=[], width=tail ? (tail.max.x-tail.min.x)*.5 : .98;
      for(let i=-16;i<=16;i++){
        const t=Math.abs(i)/16;
        strip.push(width*i/16,.704+.082*t*t-.062*Math.cos(Math.PI*t),-2.445+.121*t**3);
      }
      setPositions(car._tailHalo,strip);
    }
    car.headHaloMat.size=gt ? .58 : 1.15;
    car.tailHaloMat.size=car._tailHaloSize=gt ? .34 : .95;
  }
  if (car.spec.id === 'kestrel' && root === car._hero) {
    setPositions(car._headHalo, [-.665,.443,2.388,.665,.443,2.388]);
    setPositions(car._tailHalo, [-.646,.712,-2.391,.646,.712,-2.391]);
    car.headHaloMat.size = .55;
    car.tailHaloMat.size = car._tailHaloSize = .56;
  } else if (car.spec.id === 'kestrel') {
    setPositions(car._headHalo, [-.575,.681,1.825,.575,.681,1.825]);
    setPositions(car._tailHalo, [-.575,.966,-1.825,.575,.966,-1.825]);
    car.headHaloMat.size = .59;
    car.tailHaloMat.size = car._tailHaloSize = .53;
  }
  const nose = (head || fallback(true)).max.z;
  car._beam.position.set(0, 0.06, nose + 6.2);
}
