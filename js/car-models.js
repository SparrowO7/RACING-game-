// Five low-poly silhouettes. +Z is forward; all dimensions are metres.
// Shell parts are merged by material; four tyres and alloys use two draw calls.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/addons/utils/BufferGeometryUtils.js';
import { WHEELS } from './cars.js';

export function buildCarModel(car) {
  const b = car.spec.body || {}, s = car.style;
  const L = b.length ?? 4.5, W = b.width ?? 1.94, R = b.wheelR ?? .46;
  const kind = b.profile || 'wedge', hover = kind === 'hover', rally = kind === 'rally';
  const Y = b.rideHeight ?? .52, wheel = WHEELS.find(w => w.id === s.wheels) || WHEELS[0];
  const own = r => { car._disposables.push(r); return r; };
  const material = (name, color, extra = {}) => {
    const m = own(new THREE.MeshStandardMaterial({ color, roughness: .38, metalness: .4, ...extra }));
    m.name = name; return m;
  };
  const paint = car.paintMat = material('coachwork', s.paint ?? car.spec.paint, { roughness: .235, metalness: .54, envMapIntensity: 1.35 });
  const glass = material('smoked glass', 0x142c46, { roughness: .16, metalness: .7 });
  const dark = material('carbon trim', 0x111724, { roughness: .85 });
  const accent = car.accentMat = material('neon trim', s.accent ?? car.spec.accent, {
    emissive: s.glow ?? car.spec.accent, emissiveIntensity: .65,
  });
  car.headMat = material('headlamps', 0xd9f7ff, { emissive: 0xa8eaff, emissiveIntensity: 1.6 });
  car.tailMat = material('brake lamps', 0xff2255, { emissive: 0xff163e, emissiveIntensity: 1.1 });
  const batches = new Map();
  const add = (g, m, x = 0, y = 0, z = 0) => {
    g.translate(x, y, z);
    const flat = g.index ? g.toNonIndexed() : g;
    if (flat !== g) g.dispose();
    if (!batches.has(m)) batches.set(m, []);
    batches.get(m).push(flat);
  };
  const box = (m, w, h, d, x, y, z) => add(new THREE.BoxGeometry(w, h, d), m, x, y, z);
  // Extrude a side profile across the width, with small bevels catching light.
  const profile = (points, width, m, x = 0, y = 0, z = 0) => {
    const shape = new THREE.Shape(points.map(([pz, py]) => new THREE.Vector2(pz, py)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: width, steps: 1, bevelEnabled: true,
      bevelSegments: 1, bevelSize: .035, bevelThickness: .035, curveSegments: 1 });
    g.translate(0, 0, -width / 2); g.rotateY(-Math.PI / 2); add(g, m, x, y, z);
  };
  const nose = L / 2, rear = -L / 2;
  const roof = kind === 'hatch' ? 1.75 : rally ? 1.65 : kind === 'muscle' ? 1.33 : 1.18;
  profile([[rear,.32],[nose,.32],[nose,kind === 'wedge' ? .48 : .72],
    [nose*.55,.87],[rear*.6,.91],[rear,.75]], W*.91, paint, 0, Y-.46, 0);
  profile([[-L*.30,.85],[L*.19,.85],[L*.04,roof],[-L*.20,roof]], W*.73, glass, 0, Y-.46, 0);
  box(paint,W*.76,.055,L*.25,0,roof+Y-.43,-L*.08);
  for (const side of [-1,1]) {
    box(accent,.055,.065,L*.78,side*W*.47,Y-.08,0);
    box(dark,.06,.08,L*.48,side*W*.38,Y+.48,-L*.05);
    box(paint,.19,.13,.30,side*W*.52,Y+.65,L*.12);
    box(car.tailMat,W*.28,.10,.07,side*W*.27,Y+.24,rear-.035);
  }
  box(dark,W*.82,.12,.14,0,Y-.10,nose);
  box(dark,W*.84,.13,.16,0,Y-.08,rear);
  if (kind === 'wedge') {
    for (const side of [-1,1]) {
      box(paint,.46,.20,.38,side*W*.29,Y+.24,L*.33);
      box(car.headMat,.38,.12,.035,side*W*.29,Y+.25,L*.33+.20);
      box(dark,.10,.30,.16,side*W*.32,Y+.48,-L*.38);
    }
    box(paint,W*1.02,.10,.38,0,Y+.68,-L*.38);
    for (let i=0;i<5;i++) box(dark,W*.52,.035,.065,0,Y+.47,-L*.25-i*.12);
  } else if (kind === 'muscle') {
    profile([[-.35,0],[.45,0],[.28,.27],[-.3,.27]], .65, dark,0,Y+.43,L*.24);
    box(accent,.48,.10,.04,0,Y+.61,L*.24+.31);
    for (const side of [-1,1]) {
      profile([[-.75,0],[.75,0],[.55,.32],[-.6,.32]], .30, paint,side*W*.44,Y+.17,-L*.29);
      box(car.headMat,.52,.14,.05,side*W*.29,Y+.18,nose+.04);
      box(accent,.14,.025,L*.36,side*.23,Y+.43,L*.26);
    }
  } else if (kind === 'hatch' || rally) {
    for (const side of [-1,1]) {
      const lamp = new THREE.CylinderGeometry(.20,.20,.06,16); lamp.rotateX(Math.PI/2);
      add(lamp,car.headMat,side*W*.29,Y+.21,nose+.04);
      if (rally) for (const z of [-L*.30,L*.30]) {
        box(dark,.35,.40,.055,side*W*.49,.30,z-.46);
        box(accent,.38,.09,.8,side*W*.47,Y+.22,z);
      }
    }
    if (rally) {
      box(dark,W*.7,.12,.25,0,roof+Y-.24,0);
      for (let i=0;i<4;i++) box(car.headMat,.22,.19,.16,(i-1.5)*.29,roof+Y-.12,.04);
      box(paint,W*.98,.10,.38,0,roof+Y-.36,-L*.3);
    }
  } else if (hover) {
    // Solid faired propulsion pods: no tyre or wheel geometry on the concept.
    for (const side of [-1,1]) {
      profile([[-L*.48,0],[L*.43,0],[L*.34,.34],[-L*.36,.40]], .40, paint,side*W*.45,.32,0);
      box(accent,.12,.09,L*.78,side*W*.55,.34,0);
      for (let i=0;i<10;i++) box(dark,.30,.025,.055,side*W*.46,.73,-L*.37+i*.14);
      const nozzle = new THREE.TorusGeometry(.20,.07,12,24);
      add(nozzle,accent,side*W*.43,.48,-L*.49);
    }
    box(car.headMat,W*.80,.055,.06,0,Y+.15,nose+.04);
    box(accent,W*.85,.06,L*.72,0,.29,0);
  }
  // Shared detailing. Everything reuses the six body materials, so draw calls stay put.
  const flank = W*.455+.04;                                    // a hair proud of the extruded side
  const tilt = (g, ax = 0, ay = 0) => { g.rotateX(ax); g.rotateY(ay); return g; };
  for (const side of [-1,1]) box(glass,.15,.09,.012,side*W*.52,Y+.65,L*.12-.156);
  box(dark,W*.86,.026,.17,0,Y-.19,nose+.05);                   // front splitter
  box(car.tailMat,W*.26,.026,.05,0,Y+.24,rear-.03);            // bar linking the tail lamps
  box(car.tailMat,W*.22,.03,.04,0,roof+Y-.41,-L*.205-.02);     // third brake light
  for (let i=0;i<4;i++) box(dark,.025,.07,.30,(i-1.5)*W*.13,Y-.20,rear+.09);   // diffuser fins
  if (!hover) {
    for (const side of [-1,1]) {
      for (const z of [L*.17,-L*.11]) box(dark,.012,.42,.014,side*flank,Y+.17,z);  // door shut lines
      box(dark,.018,.028,.13,side*(flank+.005),Y+.31,-L*.11+.16);                  // door pull
      for (const px of kind === 'muscle' ? [.24,.33] : [.30]) {                    // exhaust tips
        add(tilt(new THREE.CylinderGeometry(.055,.055,.12,8),Math.PI/2),dark,side*W*px,Y-.10,rear-.10);
        add(tilt(new THREE.CircleGeometry(.042,8),0,Math.PI),accent,side*W*px,Y-.10,rear-.161);
      }
    }
    const k = (roof-.85)/(L*.15), wy = Y+.39+k*.07+.035*Math.hypot(1,k)+.008;      // follow the screen rake
    for (const x of [-W*.13,W*.15])
      add(tilt(new THREE.BoxGeometry(W*.27,.014,.035),Math.atan(k)),dark,x,wy,L*.19-.07);  // wipers
    if (kind === 'wedge') for (const side of [-1,1]) {
      box(car.headMat,.38,.018,.03,side*W*.29,Y+.165,L*.33+.20);                   // DRL blade
      box(dark,.03,.16,.28,side*flank,Y+.20,-L*.165);                              // engine intake
    } else {
      box(dark,W*.30,.11,.03,0,Y+.10,nose+.045);                                   // grille
      box(accent,W*.30,.014,.032,0,Y+.165,nose+.05);                               // neon grille lip
      if (kind === 'muscle') for (const side of [-1,1])
        box(car.headMat,.52,.018,.03,side*W*.29,Y+.085,nose+.05);                  // DRL under the lamp
    }
    if (rally) {
      for (const side of [-1,1]) box(car.headMat,.16,.08,.03,side*W*.30,Y-.10,nose+.085);  // fog lamps
      box(accent,.06,.14,.03,W*.38,Y-.14,nose+.15);                                // tow strap
    }
  }
  for (const [m, parts] of batches) {
    const geometry = own(mergeGeometries(parts)); parts.forEach(g=>g.dispose());
    const mesh = new THREE.Mesh(geometry,m); mesh.name = `${kind} ${m.name}`;
    mesh.castShadow = true; mesh.receiveShadow = true; car.body.add(mesh);
  }
  car._wheelR = R;
  if (hover) return;
  const tyreMat = material('rubber',0x101117,{roughness:.95,metalness:0});
  const rimMat = material('alloy',wheel.rim,{roughness:.34,metalness:.55,envMapIntensity:.45});
  const tyreGeo = own(new THREE.TorusGeometry(R-.105,.105,8,24)); tyreGeo.rotateY(Math.PI/2);
  const rimParts = [];
  const ring = new THREE.TorusGeometry(R*.64,.045,4,24); ring.rotateY(Math.PI/2); rimParts.push(ring.toNonIndexed()); ring.dispose();
  for(let i=0;i<wheel.spokes;i++) {
    const spoke = new THREE.BoxGeometry(.13,.065,R*1.12); spoke.rotateX(i*Math.PI/wheel.spokes);
    rimParts.push(spoke.toNonIndexed()); spoke.dispose();
  }
  const rimGeo = own(mergeGeometries(rimParts)); rimParts.forEach(g=>g.dispose());
  const rig = new THREE.Group(); rig.name='running gear'; car.body.add(rig);
  const tyres = own(new THREE.InstancedMesh(tyreGeo,tyreMat,4));
  const rims = own(new THREE.InstancedMesh(rimGeo,rimMat,4));
  tyres.name='four instanced tyres'; rims.name='four instanced alloys';
  for(const mesh of [tyres,rims]) { mesh.castShadow=true; mesh.frustumCulled=false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); rig.add(mesh); }
  const states=[];
  for(const z of [L*.30,-L*.30]) for(const side of [-1,1]) {
    const pivot=new THREE.Group(), spin=new THREE.Group(); pivot.add(spin);
    pivot.position.set(side*(b.trackWidth??W*.52),R,z);
    if(z>0) car._frontPivots.push(pivot); car._wheels.push(spin); states.push(pivot);
  }
  car._updateWheelInstances = () => {
    states.forEach((p,i)=>{p.updateMatrixWorld(true); const matrix=p.children[0].matrixWorld; tyres.setMatrixAt(i,matrix); rims.setMatrixAt(i,matrix);});
    tyres.instanceMatrix.needsUpdate=true; rims.instanceMatrix.needsUpdate=true;
  };
  car._updateWheelInstances();
}
