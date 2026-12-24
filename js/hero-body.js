// Full-detail hero shell: a Blender-modelled body (assets/car_<id>.glb) replaces the
// procedural coachwork. Wheels, brakes, halos, shadow and headlight pool stay procedural,
// so physics, steering and wheel spin are untouched. Each GLB loads once and cars
// clone it; geometry and the non-paint materials are shared, so cars never dispose them.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/addons/utils/BufferGeometryUtils.js';
import { WHEELS } from './cars.js';
import { placeLampLights } from './car-lights.js';

// Kestrel uses its own lightweight shell with the classic wheels as its running gear.
const USE_HERO_BODY = true;

// Each modern car has its own Blender body (assets/car_<id>.glb, built by
// tools/blender/build_cars.py at that car's real size). Anything without one falls
// back to the shared body, scaled to fit.
const OWN_BODY = new Set(['kestrel', 'vector', 'torrent', 'apex', 'drifter']);
const pending = {};

// One vertex-coloured mesh for the diffuser, fins and rolled exhaust lips.
// Mounts measured in metres from each GLB's rear bumper.
function rearKit(car, hero) {
  const [back, base] = { vector:[2.37,.21], apex:[2.42,.21],
    torrent:[2.55,.29], drifter:[2.37,.24] }[car.spec.id];
  const own = obj => { car._disposables.push(obj); return obj; };
  // Legacy shells need a separate exhaust and diffuser.
  if (!car._heroGear) {
    const pos=[], normals=[], colors=[];
    function part(geo,x,y,z,color) {
      geo.translate(x,y,z);
      const col=new THREE.Color(color);
      const {position:p,normal:n}=geo.attributes;
      for(let i=0;i<(geo.index?.count ?? p.count);i++) {
        const k=geo.index ? geo.index.getX(i) : i;
        pos.push(p.getX(k),p.getY(k),p.getZ(k));
        normals.push(n.getX(k),n.getY(k),n.getZ(k));
        colors.push(col.r,col.g,col.b);
      }
      geo.dispose();
    }
    part(new THREE.BoxGeometry(1.73,.085,.26),0,base,-back+.08,0x151925);
    for(const k of [-2,-1,0,1,2])
      part(new THREE.BoxGeometry(.027,.125,.32),k*.19,base-.025,-back+.075,0x394052);
    for(const side of [-1,1]) for(const offset of [-.086,.086]) {
      const x=side*.655+offset, y=base+.121;
      part(new THREE.TorusGeometry(.072,.012,5,14),x,y,-back-.066,0xc5d4e5);
      part(new THREE.CircleGeometry(.069,14).rotateY(Math.PI),x,y,-back-.058,0x030408);
      part(new THREE.CylinderGeometry(.08,.08,.15,14,1,true).rotateX(Math.PI/2),x,y,-back+.01,0x687385);
    }
    const geo=own(new THREE.BufferGeometry());
    for(const [key,data] of Object.entries({position:pos,normal:normals,color:colors}))
      geo.setAttribute(key,new THREE.Float32BufferAttribute(data,3));
    hero.add(new THREE.Mesh(geo,own(new THREE.MeshStandardMaterial({
      vertexColors:true,metalness:.69,roughness:.32
    }))));
  }

  // A single road decal instead of two shadow-casting lights.
  const c=document.createElement('canvas'); c.width=128; c.height=128;
  const g=c.getContext('2d');
  if(car.spec.id==='vector') {
    // Bake a rippled, tapering reflection once, in the existing spill texture.
    // The top of this plane points towards the rear axle.
    let seed=918;
    const rand=()=> (seed=seed*16807%2147483647)/2147483647;
    for(let y=0;y<128;y++){
      const d=(y-47)/80, fade=Math.max(0,1-Math.abs(d)*(d<0?2:1));
      const jitter=(rand()-.5)*(2+Math.abs(d)*9);
      const width=43+rand()*4-6*d;
      const grad=g.createLinearGradient(64+jitter-width,0,64+jitter+width,0);
      for(const [at,alpha] of [[0,0],[.09,.9],[.22,.5],[.5,.36],[.78,.5],[.91,.9],[1,0]])
        grad.addColorStop(at,'rgba(255,255,255,'+alpha+')');
      g.globalAlpha=fade*fade*(.52+rand()*.48);
      g.fillStyle=grad;g.fillRect(0,y,128,1);
    }
    g.globalAlpha=1;
    for(let i=0;i<3;i++){
      g.beginPath();g.moveTo(26,42);g.quadraticCurveTo(64,61,102,42);
      g.strokeStyle=['#ffffff22','#ffffff44','#ffffffaa'][i];
      g.lineWidth=[15,6,2][i];g.stroke();
    }
  } else for(const x of [39,89]) {
    g.save(); g.translate(x,48); g.scale(.48,1);
    const glow=g.createRadialGradient(0,0,0,0,0,48);
    glow.addColorStop(0,'#ffffff'); glow.addColorStop(.35,'#ffffff77');
    glow.addColorStop(1,'#ffffff00'); g.fillStyle=glow; g.fillRect(-48,-48,96,96); g.restore();
  }
  const mat=own(new THREE.MeshBasicMaterial({map:own(new THREE.CanvasTexture(c)),
    color:0xff1029,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
  const spill=car.rearSpill=new THREE.Mesh(own(new THREE.PlaneGeometry(3.1,3.8)),mat);
  spill.rotation.x=-Math.PI/2; spill.position.set(0,.062,-back-.42);
  car.group.add(spill);
}
function loadUrl(url) {
  pending[url] ??= import('../vendor/addons/loaders/GLTFLoader.js')
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url))
    .then((gltf) => gltf.scene);
  return pending[url];
}
function loadBody(car, lod) {
  const shared = () => loadUrl(lod ? 'assets/car_body_lod.glb' : 'assets/car_body.glb')
    .then((scene) => ({ scene, own: false }));
  if (car.spec.id === 'kestrel') {
    return loadUrl('assets/car_kestrel.glb').then(scene => ({scene, own:true}));
  }
  if (!OWN_BODY.has(car.spec.id)) return shared();
  return loadUrl(`assets/car_${car.spec.id}.glb`)
    .then((scene) => ({ scene, own: true }), shared);
}

const GLB_LENGTH = 4.5, GLB_WIDTH = 1.94, GLB_TRACK = 1.02, GLB_WHEEL_R = 0.46;

// Wheel hardpoints and tyre widths from the corresponding Blender sources.
const runningGear = {
  drifter: {radius:.36, axle:1.35, rearTrack:.949, frontTrack:.938, rearScale:1.09},
  vector:  {radius:.386, axle:1.37, rearTrack:.976, frontTrack:.949, rearScale:1.12},
  torrent: {radius:.41,  axle:1.47, rearTrack:.978, frontTrack:.939, rearScale:1.10},
  apex:    {radius:.38,  axle:1.41, rearTrack:.964, frontTrack:.938, rearScale:1.12},
};

// Rotor faces sit at different depths behind each model's spokes.
// Radii and offsets are in wheel-local metres, before the rear axle scale.
const wheelFinish={
  vector:  {label:'VECTOR  /  ZERO', series:'PRISM  SPORT', color:0xff4414, depth:.124, rotor:.292, ink:'#a8b3c0'},
  kestrel: {label:'KESTREL  R', series:'GT  /  CIRCUIT', color:0xffbb21, rotor:.27, ink:'#ebf0ff'},
  torrent: {label:'TORRENT  V8', series:'STREET  RADIAL', color:0xef2420, depth:.133, rotor:.269, ink:'#ffecd0'},
  apex:    {label:'APEX  //  WEDGE', series:'ION  01', color:0x20efff, depth:.122, rotor:.295, ink:'#91edff'},
  drifter: {label:'TANDEM  RX', series:'D  /  SPEC', color:0xff267b, depth:.093, rotor:.246, ink:'#fff4ec'}
};

function wheelAtlas(car) {
  const id=car.spec.id, style=wheelFinish[id];
  const radius=runningGear[id]?.radius ?? .42;

  const c=document.createElement('canvas');
  c.width=c.height=512;
  const g=c.getContext('2d');
  g.translate(256,256);
  function ring(r,width,color){
    g.beginPath();g.arc(0,0,r,0,2*Math.PI);
    g.strokeStyle=color;g.lineWidth=width;g.stroke();
  }
  function dot(x,y,r,color){
    g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,2*Math.PI);g.fill();
  }
  g.fillStyle='#15171e';g.fillRect(-256,-256,512,512);
  ring(242,3,'#30343d');ring(213,3,'#353743');
  for(let i=0;i<72;i++){
    g.rotate(Math.PI/36);
    g.fillStyle=i%3?'#24262f':'#393d46';
    g.fillRect(-1,237,3,8);
    g.fillStyle='#090b11';g.fillRect(1,244,3,7);
  }
  if(id==='torrent') ring(205,5,style.ink);
  if(id==='drifter'||id==='kestrel'||id==='apex'){
    g.strokeStyle='#'+style.color.toString(16);g.lineWidth=id==='apex'?3:6;
    for(let i=0;i<2;i++){
      g.beginPath();g.arc(0,0,226,-.48,.48);g.stroke();g.rotate(Math.PI);
    }
  }
  g.textAlign='center';g.font=id==='torrent'?'900 23px Arial':'900 17px Arial';
  if(id==='kestrel')g.rotate(Math.PI/2);
  for(const word of [style.label,style.series]){
    g.save();g.rotate(-.032*(word.length-1));
    for(const letter of word){
      g.fillStyle=style.ink;g.fillText(letter,0,-220);g.rotate(.064);
    }
    g.restore();g.rotate(Math.PI);
  }
  const rotorScale=style.rotor*247/radius/187;
  g.scale(rotorScale,rotorScale);
  dot(0,0,187,'#272b32');
  for(let i=86;i<176;i+=2)ring(i,2.2,['#88939b','#90979d','#a4acb5'][i%3]);
  ring(176,3,'#c9cfda');ring(85,5,'#434753');
  for(let i=0;i<30;i++){
    g.rotate(Math.PI/15);
    if(id==='torrent'||id==='drifter'){
      if(i%2===0){
        g.strokeStyle='#353943';g.lineWidth=5;
        g.beginPath();g.moveTo(0,110);g.lineTo(24,163);g.stroke();
      }
    } else for(let j=0;j<4;j++)dot(6*j,112+j*17,4,'#252932');
    if(i%3===0)dot(0,68,6,'#bec9de');
  }
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  car._disposables.push(map);
  return map;
}

function wheelUV(geo,radius,side){
  const span=radius*512/247, pos=geo.attributes.position;
  const uv=new THREE.BufferAttribute(new Float32Array(pos.count*2),2);
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
    // Use a consistent projection across the tread, mirror the outer faces.
    const sign=side || (Math.abs(x)<.13 && Math.hypot(y,z)>radius*.95 ? 1 : Math.sign(x));
    uv.setXY(i,.5+sign*z/span,.5+y/span);
  }
  geo.setAttribute('uv',uv);
}

function finishClassicWheels(car){
  const {rubber,brake,trim}=car.classicGear;
  const map=wheelAtlas(car);
  brake.color.setHex(wheelFinish.kestrel.color);
  for(const mat of [rubber,trim]){
    mat.color.setHex(0xffffff);mat.map=map;mat.needsUpdate=true;
  }
  for(const spin of car._wheels){
    for(const mesh of spin.children){
      if(mesh.material===rubber || mesh.material===trim)
        wheelUV(mesh.geometry,car.spec.body.wheelR,Math.sign(spin.parent.position.x));
    }
  }
}

function detailedWheels(car,rig,tyres,source){
  const style=wheelFinish[car.spec.id];
  const rubber=tyres.material.clone();
  rubber.color.setHex(0xffffff);rubber.roughness=.64;rubber.map=wheelAtlas(car);
  const geo=source.clone();
  wheelUV(geo,runningGear[car.spec.id].radius);
  // The caliper follows steering but must not spin with the brake rotor.
  const scale=style.rotor/.292;
  const shape=new THREE.BoxGeometry(.032,.18*scale,.084*scale);
  const finish=new THREE.MeshStandardMaterial({color:style.color,emissive:new THREE.Color(style.color).multiplyScalar(.16),roughness:.32,metalness:.38});
  const clamps=new THREE.InstancedMesh(shape,finish,4);
  clamps.name='Player brake calipers';
  clamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  clamps.frustumCulled=false;
  rig.add(clamps);
  const instance=new THREE.Matrix4();
  const update=car._updateWheelInstances;
  car._updateWheelInstances=()=>{
    update();
    if(!clamps.visible)return;
    car._wheels.forEach((spin,i)=>{
      const pivot=spin.parent;
      instance.makeTranslation(Math.sign(pivot.position.x)*style.depth,0,(pivot.position.z>0?-.211:.211)*scale);
      clamps.setMatrixAt(i,instance.premultiply(pivot.matrixWorld));
    });
    clamps.instanceMatrix.needsUpdate=true;
  };
  car._disposables.push(geo,rubber,shape,finish,clamps);
  return {geo,rubber,clamps};
}

// Project twill along the body instead of requiring new UVs in the shared GLB.
function carbonTrim(car,source){
  const c=document.createElement('canvas');
  c.width=c.height=64;
  const ctx=c.getContext('2d');
  for(let i=0;i<8;i++)for(let j=0;j<8;j++){
    const vertical=((i+j)%4)<2;
    ctx.fillStyle=vertical?'#222837':'#121723';ctx.fillRect(i*8,j*8,8,8);
    ctx.fillStyle=vertical?'#363d49':'#202633';
    for(let k=1;k<8;k+=3)
      ctx.fillRect(i*8+(vertical?k:0),j*8+(vertical?0:k),vertical?1:8,vertical?8:1);
  }
  const map=new THREE.CanvasTexture(c);
  map.wrapS=map.wrapT=THREE.RepeatWrapping;map.colorSpace=THREE.SRGBColorSpace;
  const mat=source.clone();
  mat.color.setHex(0xffffff);mat.map=map;mat.metalness=.32;mat.roughness=.29;
  mat.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
      vMapUv=mat2(.707,.707,-.707,.707)*vec2(position.x+.6*position.z,position.y-position.z)*7.;`);
  };
  car._disposables.push(map,mat);
  return mat;
}

// Reuse the four existing steering and spin matrices. Only two draws for
// all four tyres and alloys, with one merged vane layout per car.
function fitRunningGear(car, hero) {
  const {radius, axle, rearTrack, frontTrack, rearScale} = runningGear[car.spec.id];
  const masters = ['Tyre','Alloy','Vane'].map(name => hero.getObjectByName(name));
  if (!masters.every(o=>o?.isMesh)) return;
  const [tyre,barrel,vane] = masters.map(o=>o.geometry);
  masters.forEach(o=>o.removeFromParent());
  const rig=car.body.getObjectByName('running gear');
  const tyres=rig.getObjectByName('four instanced tyres');
  const rims=rig.getObjectByName('four instanced alloys');
  const wheel=WHEELS.find(w=>w.id===car.style.wheels) || WHEELS[0];
  const parts=[barrel];
  for(let i=0;i<wheel.spokes;i++){
    const angle=i*2*Math.PI/wheel.spokes;
    parts.push(vane.clone().rotateX(angle));
    if(wheel.id==='split5') parts.push(vane.clone().scale(1,1,-1).rotateX(angle+.04));
  }
  const rim=mergeGeometries(parts);
  parts.slice(1).forEach(g=>g.dispose());
  car._disposables.push(rim);
  const old=[tyres.geometry,rims.geometry,tyres.material];
  const kit=car.isPlayer ? detailedWheels(car,rig,tyres,tyre) : null;
  if(car.isPlayer && rims.material.isMaterial){
    // Neutral machined silver, so the sky does not tint the alloys purple.
    const alloy=rims.material.clone();
    alloy.color.set(0xd3d5d6);alloy.metalness=.4;alloy.roughness=.27;alloy.envMapIntensity=.32;
    rims.material=alloy;car._disposables.push(alloy);
  }
  const positions=car._wheels.map(w=>w.parent.position.clone());
  const oldRadius=car._wheelR;
  let active=false;
  car._heroGear = enabled => {
    if(enabled===active) return;
    active=enabled;
    tyres.geometry=enabled ? (kit?.geo ?? tyre) : old[0];
    if(kit){
      tyres.material=enabled ? kit.rubber : old[2];
      kit.clamps.visible=enabled;
    }
    rims.geometry=enabled ? rim : old[1];
    for(const m of [tyres.material,rims.material,car.paintMat,car.accentMat,car.headMat,car.tailMat]) {
      m.side=enabled ? THREE.DoubleSide : THREE.FrontSide;
      m.needsUpdate=true;
    }
    car._wheelR=enabled ? radius : oldRadius;
    car._wheels.forEach((w,i)=>{
      const p=w.parent, pos=positions[i], rear=pos.z<0;
      p.position.copy(pos); p.scale.setScalar(1);
      if(enabled) {
        p.position.set(Math.sign(pos.x)*(rear ? rearTrack : frontTrack),radius,rear ? -axle : axle);
        p.scale.x=rear ? rearScale : 1;
      }
    });
    car._updateWheelInstances();
  };
}

// Moving softbox highlights on the player's glass and clear paint. Sample a
// narrow city strip in reflected world direction, with parallax from travel.
function cityFinish(car) {
  const canvas=document.createElement('canvas');
  canvas.width=512; canvas.height=128;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#03060d'; ctx.fillRect(0,0,512,128);
  for(let i=0;i<16;i++){
    const x=i*32,y=18+(i*37)%53;
    ctx.fillStyle=['#67dfff','#ffc29a','#9dbaff','#ff579d'][i%4];
    ctx.fillRect(x,y,3,109-y);
    ctx.fillRect(x,y,27,2);
    for(let k=y+6;k<109;k+=7){
      ctx.fillStyle=(k+i)%4?'#405e85':'#bcd7ff';
      ctx.fillRect(x+6,k,19,2);
    }
  }
  const strip=new THREE.CanvasTexture(canvas);
  strip.wrapS=THREE.RepeatWrapping;
  strip.colorSpace=THREE.SRGBColorSpace;
  car._disposables.push(strip);
  // Bake bead highlights once. Local coordinates keep droplets on the car.
  let beads;
  if(car.bayRain){
    const tile=document.createElement('canvas');tile.width=tile.height=256;
    const g=tile.getContext('2d');
    let seed=97;
    const rand=()=>((seed=seed*16807%2147483647)/2147483647);
    for(let i=0;i<490;i++){
      const x=rand()*256,y=rand()*256,r=.6+rand()*1.75;
      g.fillStyle='#050918bb';g.beginPath();g.arc(x,y,r,0,6.284);g.fill();
      g.fillStyle='#b0efffdd';g.beginPath();g.arc(x-r*.35,y-r*.45,r*.56,0,6.284);g.fill();
    }
    beads=new THREE.CanvasTexture(tile);
    beads.wrapS=beads.wrapT=THREE.RepeatWrapping;
    car._disposables.push(beads);
  }
  function finish(mat,gain,paint=false){
    mat.customProgramCacheKey=()=> 'bay-finish2-'+gain+(paint?'-paint':'')+(beads?'-rain':'');
    mat.onBeforeCompile=shader=>{
      if(beads){
        shader.uniforms.beadMap={value:beads};
        shader.uniforms.rainMask=car.bayRain;
        shader.vertexShader='varying vec2 beadUv;\n'+shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\n beadUv=vec2(position.x+.36*position.y,position.z+.73*position.y)*1.27;');
        shader.fragmentShader='varying vec2 beadUv; uniform sampler2D beadMap; uniform float rainMask;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
          vec4 bead=texture2D(beadMap,beadUv);
          outgoingLight+=rainMask*bead.a*(bead.rgb*.34-outgoingLight*.36);
          #include <opaque_fragment>`);
      }
      shader.uniforms.bayStrip={value:strip};
      shader.uniforms.bayNight=car._bayNight;
      shader.fragmentShader='uniform sampler2D bayStrip; uniform float bayNight;\n'+shader.fragmentShader.replace(
        '#include <opaque_fragment>',`
        vec3 rv = inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
        vec3 wp = (vec4(-vViewPosition,0.) * viewMatrix).xyz + cameraPosition;
        float phase=dot(wp.xz,vec2(.0032,.0046));
        vec2 cityUV=vec2(atan(rv.z,rv.x)*.159155+phase,.17+rv.y*.85);
        // Real lacquer and glass reflect little face-on and a lot at the edges.
        float ndv=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
        float edge=pow(1.-ndv,3.);
        ${paint?`// Deeper colour as panels turn away, and shade under the sills.
        float up=inverseTransformDirection(normal,viewMatrix).y;
        outgoingLight*=mix(.68,1.04,smoothstep(0.,.75,ndv))*mix(.5,1.,smoothstep(-.8,.05,up));`:''}
        outgoingLight+=texture2D(bayStrip,cityUV).rgb * bayNight * ${gain} * (.5+1.6*edge) * smoothstep(-.14,.06,rv.y);
        #include <opaque_fragment>`);
    };
    mat.needsUpdate=true;
    return mat;
  }
  car._bayNight={value:car.nightLevel??1};
  finish(car.paintMat,.24,true);
  // Clear lamp lenses: a hot centre that falls off toward the rim.
  for(const lamp of [car.headMat,car.tailMat]){
    if(!lamp)continue;
    lamp.roughness=.16;
    lamp.customProgramCacheKey=()=> 'lamp-lens';
    lamp.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`
        #include <emissivemap_fragment>
        totalEmissiveRadiance*=.8+1.*pow(clamp(dot(normal,normalize(vViewPosition)),0.,1.),2.);`);
    };
    lamp.needsUpdate=true;
  }
  const glass=finish(new THREE.MeshStandardMaterial({color:0x1b3048,metalness:.28,roughness:.13,envMapIntensity:1.8}),.7);
  car._disposables.push(glass);
  return glass;
}

// Keep the centre exhaust open. Add a recessed heat shield and metallic
// edges to the diffuser blades in a single player-only batch.
function vectorTrim(car,hero){
  const pieces=[];
  for(const side of [-1,1]){
    for(let i=0;i<4;i++){
      const x=.112+.206*i;
      pieces.push(new THREE.BoxGeometry(.012,.14+.094*x,.018)
        .rotateX(.21).translate(side*x,.173+.049*x,-2.445+.32*x*x));
    }
    for(let i=0;i<5;i++){
      const x=.405+i*.107;
      pieces.push(new THREE.BoxGeometry(.015,.19,.03)
        .rotateZ(side*.29).translate(side*x,.417+.13*(x-.5),-2.225));
    }
  }
  const geo=mergeGeometries(pieces);
  pieces.forEach(p=>p.dispose());
  const mat=new THREE.MeshStandardMaterial({color:0x758ca7,metalness:.68,roughness:.32});
  car._disposables.push(geo,mat);
  hero.add(new THREE.Mesh(geo,mat));
}

function makeHero(car, src, own) {
  const hero = src.clone(true);
  const glass = car.isPlayer && own ? cityFinish(car) : null;
  const b = car.spec.body || {};
  // A car's own body is modelled at its real size. The shared body is stretched instead:
  // length follows the wheelbase (procedural axles scale with trackWidth) so the arches
  // stay over the wheels; height follows wheel size.
  if (!own) {
    const zs = b.trackWidth ? b.trackWidth / GLB_TRACK : (b.length ?? GLB_LENGTH) / GLB_LENGTH;
    hero.scale.set((b.width ?? GLB_WIDTH) / GLB_WIDTH, (b.wheelR ?? GLB_WHEEL_R) / GLB_WHEEL_R, zs);
  }
  if (own && runningGear[car.spec.id]) fitRunningGear(car, hero);
  hero.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const swap = (m) => {
      // Paint follows the player's colour; lamps share the car's lit materials so
      // brake lights and night levels keep working.
      // Per-car GLB materials are named like "Paint.apex".
      const n = (m.name || '').split('.')[0];
      if (glass && n === 'Carbon') return carbonTrim(car,m);
      if (glass && n === 'Glass') return glass;
      if (n === 'Paint' && car.paintMat) return car.paintMat;
      if (n === 'Accent' && car.accentMat) return car.accentMat;
      if (n === 'HeadLamp' && car.headMat) return car.headMat;
      if (n === 'TailLamp' && car.tailMat) return car.tailMat;
      return m;
    };
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
  if (own && car.spec.id !== 'kestrel') rearKit(car, hero);
  if (glass && car.spec.id==='vector') vectorTrim(car,hero);
  return hero;
}

// Show the hero shell (on = true) or the procedural one. Safe to call repeatedly.
// lod = true picks the light body; a car keeps whichever variant it built first.
export function setHeroBody(car, on, lod = false) {
  const gt = car.spec.id === 'kestrel';
  on = USE_HERO_BODY && (gt || (!!on && (car.isPlayer || car._lod?.detailed) && car.spec.look !== 'classic'));
  car._heroWanted = on;
  const apply = () => {
    const hero = car._heroWanted && car._hero;
    // Direct mesh children of the body are the batched procedural shell; groups
    // (wheel pivots) and sprites (lamp halos) are kept either way.
    for (const c of car.body.children) if (c.isMesh) c.visible = !hero;
    car._heroGear?.(!!hero);
    if (gt && hero && !car._gtFitted) {
      car._gtFitted = true;
      car._wheelR = .382;
      for (const wheel of car._wheels) {
        const pivot = wheel.parent;
        const rear = pivot.position.z < 0;
        pivot.position.set(Math.sign(pivot.position.x)*(rear ? .93 : .904),.382,rear ? -1.38 : 1.38);
        pivot.scale.set(rear ? .99 : .95,.382/.42,.382/.42);
      }
      if(car.isPlayer) finishClassicWheels(car);
      for (const m of car.group.children) {
        if (m.isMesh && !m.userData.lampHalo && m.geometry.type === 'PlaneGeometry') {
          m.scale.set(1.16,1.31,1);
        }
      }
    }
    if (car._hero) car._hero.visible = !!hero;
    if (car.rearSpill) car.rearSpill.visible = !!hero && car.body.visible;
    placeLampLights(car, hero ? car._hero : car.body);
  };
  if (!on || car._hero) { apply(); return; }
  if (car._heroLoading) return;
  car._heroLoading = true;
  loadBody(car, lod).then(({ scene, own }) => {
    if (car._disposed) return;
    car._hero = makeHero(car, scene, own);
    car.body.add(car._hero);
    apply();
  }).catch((e) => console.warn('hero body unavailable', e))
    .finally(() => { car._heroLoading = false; });
}
