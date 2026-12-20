// Kestrel R. Procedural coachwork in metres, +Z forward.
import * as THREE from 'three';
import { WHEELS } from './cars.js';

export function buildClassicVehicle(car) {
  const b = car.spec.body || {}, style = car.style;
  const L = b.length ?? 4.5, W = b.width ?? 1.94, tw = .795;
  const R = b.wheelR ?? 0.46;
  const wheelStyle = WHEELS.find(w => w.id === style.wheels) || WHEELS[0];
  const own = x => { car._disposables.push(x); return x; };
  const mat = (color, roughness = 0.4, metalness = 0.2) => own(new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  const paint = own(new THREE.MeshPhysicalMaterial({ color: style.paint ?? car.spec.paint, metalness: 0.48, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.16 }));
  const dark = mat(0x10151c, 0.64), rubber = mat(0x12151a, 0.9), trim = mat(0x303b48, 0.35, 0.7);
  const glass = own(new THREE.MeshPhysicalMaterial({ color: 0x183543, metalness: 0.38, roughness: 0.12, clearcoat: 1 }));
  // Rims keep their own colour: lower metalness and env strength stop the neon sky tinting them purple.
  const alloy = own(new THREE.MeshStandardMaterial({ color: wheelStyle.rim, roughness: 0.34, metalness: 0.55, envMapIntensity: 0.45 }));
  const brake = mat(0xe94032, 0.5);
  car.classicGear={rubber,brake,trim};
  car.paintMat = paint;
  const accent = mat(style.accent ?? car.spec.accent ?? 0x22e3ff, 0.35, 0.5);
  const mesh = (geo, material, parent = car.body) => {
    const m = new THREE.Mesh(own(geo), material); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
  };
  const box = (material, w, h, d, x, y, z, parent = car.body) => {
    const m = mesh(new THREE.BoxGeometry(w, h, d), material, parent); m.position.set(x, y, z); return m;
  };
  const beam = (a, b, radius, material) => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), delta = end.clone().sub(start);
    const m = mesh(new THREE.CylinderGeometry(radius, radius, delta.length(), 6), material);
    m.position.copy(start.add(end).multiplyScalar(0.5)); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()); return m;
  };

  // Kestrel R | compact time-attack hatch. Stations run tail to nose.
  const axles = [-1.14, 1.12];
  const sides = [-1, 1];
  car.headMat = own(new THREE.MeshStandardMaterial({color:0xf6fcff, emissive:0xb9f5ff, emissiveIntensity:1.6}));
  car.tailMat = own(new THREE.MeshStandardMaterial({color:0xff1224, emissive:0xff0316, emissiveIntensity:1.1}));
  car.accentMat = accent;
  glass.color.setHex(0x101e32);
  paint.roughness = .21;
  paint.clearcoatRoughness = .13;
  for (const m of [paint,glass,dark,trim,accent,car.headMat,car.tailMat]) m.side=THREE.DoubleSide;

  // Indexed grids give continuous reflections across curved panels. Split
  // the grids at hard folds so the shoulder and sill stay crisp.
  function surface(m, rows) {
    const g = new THREE.BufferGeometry(), ids = [], n = rows[0].length;
    for(let i=1;i<rows.length;i++) for(let j=1;j<n;j++){
      const a=(i-1)*n+j-1;
      ids.push(a,a+n,a+1,a+1,a+n,a+n+1);
    }
    g.setAttribute('position',new THREE.Float32BufferAttribute(rows.flat(2),3));
    g.setIndex(ids); g.computeVertexNormals(); mesh(g,m);
  }
  const quad=(m,a,b,c,d)=>surface(m,[[a,b],[d,c]]);
  const range=(n,fn)=>Array.from({length:n+1},(_,i)=>fn(i/n));
  const sq=x=>x*x;
  function section(z){
    const dz=Math.min(...axles.map(a=>Math.abs(z-a)));
    const flare=Math.exp(-sq(dz/.48)), tip=(Math.abs(z)/1.75)**8;
    const w=.89+(z<0 ? .21 : .12)*flare-.095*tip;
    const h=.971-.089*z-.04*sq(z/1.75);
    const arch=dz<.462 ? R+Math.sqrt(.462**2-dz*dz) : .187;
    const shoulder=h+.108*flare+.046*Math.max(z,0)*flare;
    return {w,h,arch,shoulder};
  }
  const stations=range(60,t=>3.5*t-1.75);
  for(const a of axles) for(const sign of sides)
    for(const d of [.445,.456,.461,.462,.463]) stations.push(a+sign*d);
  stations.sort((a,b)=>a-b);
  function bonnet(x,z) {
    const {w,h,shoulder}=section(z);
    const t=Math.abs(x)/w;
    return t<.5 ? h+.026-.024*t : h+.014+(shoulder-h-.014)*(t-.5)/.32;
  }
  for(const s of sides){
    const rows=stations.map(z=>{
      const {w,h,arch,shoulder:y}=section(z);
      const p=(x,v)=>[x*s,v,z];
      return [p(0,h+.026),p(.5*w,h+.014),p(.82*w,y),p(.91*w,y-.009),
        p(.98*w,y-.042),p(w,y-.091),p(w-.015,Math.max(arch,y-.153)),
        p(w-.028,Math.max(arch,.37)),p(w,arch)];
    });
    surface(paint,rows.map(r=>r.slice(0,6)));
    surface(paint,rows.map(r=>r.slice(5)));
    for(const a of axles){
      // Rolled lips with a dark inner wheel well.
      const arc=range(24,t=>{
        const angle=t*Math.PI;
        return [.455,.474,.493].map((rad,i)=>{
          const z=a+Math.cos(angle)*rad;
          return [s*(section(z).w+[.012,.022,.004][i]),R+Math.sin(angle)*rad,z];
        });
      });
      surface(paint,arc);
      surface(dark,arc.map(([p])=>[p,[s*.53,p[1],p[2]]]));
      for(const sign of sides) {
        if(a<0 && sign<0) continue;
        box(dark,.045,.245,.034,s*section(a+sign*.465).w,.305,a+sign*.465);
      }
    }
    const hood=(m,x1,x2,z1,z2,lift)=>surface(m,range(10,t=>{
      const z=z1+(z2-z1)*t;
      return [x1,x2].map(x=>[s*x,bonnet(x,z)+lift,z]);
    }));
    hood(dark,.187,.396,1.018,1.34,.008);
    for(let j=0;j<4;j++) hood(trim,.194,.39,1.037+j*.074,1.068+j*.074,.017);
    hood(dark,.464,.474,.84,1.72,.006);
    hood(accent,.477,.495,.84,1.72,.007);
    box(dark,.15,.102,1.35,s*.875,.175,0);
    box(accent,.029,.018,1.3,s*.946,.16,0);
    // Door graphic follows the waist taper, with two swept cuts.
    function stripe(m,z0,z1,y0,y1,dy){
      surface(m,range(16,t=>{
        const z=z0+(z1-z0)*t,y=y0+(y1-y0)*t;
        return [[s*(section(z).w+.003),y,z],[s*(section(z).w+.003),y+dy,z]];
      }));
    }
    stripe(dark,-.655,.64,.211,.211,.098);
    surface(dark,range(20,t=>{
      const z=-.655+.958*t, end=z+.263*t;
      return [[s*(section(z).w+.005),.295,z],[s*(section(end).w+.005),.584-.052*t,end]];
    }));
    stripe(accent,-.65,.566,.592,.539,.018);
    for(const z of [-.53,-.415,-.3]) {
      const point=(v,y)=>[s*(section(v).w+.013),y,v];
      quad(paint,point(z,.31),point(z+.058,.31),point(z+.18,.545),point(z+.122,.545));
    }
    for(const z of [-.596,.557]) beam([s*(section(z).w-.014),.32,z],[s*(section(z).w-.008),.839,z],.006,dark);
    box(dark,.037,.033,.18,s*.915,.815,-.43);
  }
  box(dark,1.34,.09,3.38,0,.228,0);
  for(const a of axles) box(dark,1.26,.572,.92,0,.52,a);
  // Wraparound glazing. A crowned roof and bowed screens share the same edges.
  function cabin(t,u) {
    const x=2*u-1, a=Math.abs(x), curve=1-x*x;
    const rear=-1.57+.42*t-.084*curve, front=.825-.731*t+.088*curve;
    const w=.824-.186*t+.018*Math.sin(t*Math.PI);
    return {rear,front,x:x*w, y:1.023+.45*t+.055*t*curve};
  }
  for(const front of [true,false]) {
    function wind(t,u) {
      const c=cabin(t,u);
      return [c.x,c.y-(front ? .12:.012)*(1-t),front?c.front:c.rear];
    }
    surface(glass,range(8,i=>range(16,u=>wind(i,u))));
    for(const u of [0,1]) beam(wind(0,u),wind(1,u),.044,paint);
    for(const t of [0,1]) for(let i=0;i<8;i++) beam(wind(t,i/8),wind(t,(i+1)/8),.019,dark);
  }
  surface(dark,range(10,t=>range(16,u=>{
    const c=cabin(1,u);
    return [c.x,c.y+.036*Math.sin(t*Math.PI),c.rear+(c.front-c.rear)*t];
  })));
  for(const s of sides) {
    const side=(t,v,offset=0)=>{
      const {rear,front,x,y}=cabin(t,1);
      return [s*(x+offset),y-.12*v*(1-t),rear+(front-rear)*v];
    };
    surface(glass,range(8,t=>[side(t,0),side(t,1)]));
    for(const [a,b,m] of [[0,.126,paint],[.126,.151,dark],[.409,.456,dark],[.965,1,dark]])
      surface(m,range(8,t=>[side(t,a,.009),side(t,b,.009)]));
    beam(side(1,0),side(1,1),.031,paint);
    beam(side(0,0),side(0,1),.025,dark);
    surface(paint,range(32,v=>{
      const p=side(0,v);
      return [p,[s*.83,section(p[2]).shoulder-.035,p[2]]];
    }));
    beam(side(.12,.9),[s*.991,1.074,.481],.023,dark);
    const mirror=mesh(new THREE.SphereGeometry(1,12,7),paint);
    mirror.scale.set(.138,.06,.096);mirror.position.set(s*1.01,1.082,.47);
    box(glass,.18,.059,.018,s*1.013,1.085,.396);
    // Twin uprights and swept endplates.
    beam([s*.514,1.46,-1.15],[s*.514,1.565,-1.41],.039,dark);
    quad(paint,[s*.795,1.529,-1.65],[s*.795,1.654,-1.65],[s*.795,1.582,-1.28],[s*.795,1.503,-1.28]);
  }
  box(dark,1.588,.052,.343,0,1.575,-1.462).rotation.x=.127;
  box(accent,1.567,.014,.017,0,1.62,-1.632);
  box(car.tailMat,.386,.024,.026,0,1.544,-1.596);
  box(dark,.042,.087,.164,0,1.591,-.915).rotation.x=-.35;

  // Bowed bumpers. Coordinates are projected onto the same curve for
  // the lamp masks, splitters and air blades to avoid floating trim.
  for(const f of sides){
    const front=f>0;
    const face=(x,y,d=0)=>[x,y,f*(1.75+.065*(1-sq(x/.82))+d)];
    const band=(m,x1,x2,y1,y2,h,d)=>surface(m,range(12,t=>{
      const x=x1+(x2-x1)*t,y=y1+(y2-y1)*t;
      return [face(x,y,d),face(x,y+h,d)];
    }));
    const top=front ? .797:1.084;
    // Return the nose and tail skins into the outer fenders.
    for(const sign of sides) {
      const {w,h,shoulder:y}=section(f*1.75);
      const rim=[[0,h+.026],[.5*w,h+.014],[.82*w,y],[.91*w,y-.009],[.98*w,y-.042],[w,y-.091],
        [w-.015,y-.153],[w-.028,.37],[w,.187]];
      surface(paint,rim.map(([x,v],i)=>{
        const edge=i<5 ? face(sign*x,top-.047,-.01) : face(sign*.82,Math.min(v,top-.047));
        return [[x*sign,v,f*1.75],edge];
      }));
    }
    surface(paint,range(24,t=>{
      const x=(t*2-1)*.82;
      return [[x,.18,f*1.635],face(x,.218),face(x,top-.094),face(x,top-.047,-.01)];
    }));
    if(front) band(dark,-.82,.82,.205,.205,.068,.013);
    else {
      // Upturned diffuser, rising towards the wheel openings.
      surface(dark,range(24,t=>{
        const x=(2*t-1)*.82, v=Math.abs(x)/.82;
        return [face(x,.175,.021),face(x,.445+.192*v*v,.026)];
      }));
      band(car.tailMat,-.067,.067,.293,.293,.05,.042);
    }
    band(dark,-.816,.816,top-.237,top-.237,.179,.014);
    band(accent,-.09,.002,top-.139,top-.182,.019,.03);
    band(accent,0,.09,top-.182,top-.139,.019,.03);
    for(const s of sides){
      const blade=(m,a,b,y1,y2,h,d=.027)=>band(m,s*a,s*b,y1,y2,h,d);
      const led=front?car.headMat:car.tailMat;
      blade(led,.236,.773,top-.137,top-.097,.029);
      blade(led,.779,.695,top-.096,top-.204,.029);
      for(let k=0;k<3;k++) blade(led,.37+.089*k,.41+.089*k,top-.195,top-.151,.023);
      if(front) blade(dark,.56,.79,.302,.263,.24);
      if(front) for(let i=0;i<3;i++) blade(trim,.59,.757,.327+i*.061,.305+i*.061,.018,.039);
      if(front){
        surface(dark,range(10,t=>[face(s*t*.548,.264,.026),face(s*t*.444,.507,.026)]));
        blade(trim,.438,.546,.495,.266,.015,.044);
        for(let j=0;j<6;j++) blade(trim,.035+j*.069,.045+j*.069,.295,.295,.204,.034);
        for(let i=0;i<5;i++) blade(trim,0,.526-i*.018,.284+i*.044,.284+i*.044,.011,.041);
        blade(accent,0,.806,.167,.167,.019);
        box(dark,.079,.063,.386,s*.824,.164,1.606);
      } else {
        blade(car.tailMat,.117,.244,.951,.948,.011);
        blade(trim,.24,.815,.454,.631,.019,.038);
        blade(car.tailMat,.545,.753,.59,.667,.021,.046);
        // Recessed extraction vents underneath the tail signature.
        for(let i=0;i<3;i++) blade(dark,.315,.762,.735-i*.052,.792-i*.04,.026,.029);
        const x=s*.404;
        const pipe=mesh(new THREE.TorusGeometry(.084,.014,6,20),alloy);
        pipe.position.set(x,.332,-1.861);
        const hole=mesh(new THREE.CircleGeometry(.084,20),dark);
        hole.position.set(x,.332,-1.856);
        const tube=mesh(new THREE.CylinderGeometry(.094,.094,.18,20,1,true),trim);
        tube.rotation.x=Math.PI/2;tube.position.set(x,.332,-1.77);
      }
    }
    box(dark,front ? 1.687 : 1.12,.06,.304,0,.155,f*1.691);
  }
  for(let i=-2;i<=2;i++) box(trim,.027,.177,.4,.122*i,.192,-1.74).rotation.x=.18;
  box(dark,.489,.156,.041,0,.604,-1.816);
  // Slashed K and R insignia inlaid in the rear plate.
  for(const [x,y,u,v] of [[.122,.558,.122,.653],[.122,.594,.051,.651],[.107,.608,.048,.557],
    [-.029,.556,-.029,.653],[-.029,.653,-.115,.653],[-.115,.653,-.115,.608],
    [-.115,.608,-.029,.608],[-.064,.608,-.121,.556]])
    beam([x,y,-1.846],[u,v,-1.846],.009,x>0?accent:paint);

  // Pinch the lower rear valance to expose both slicks. Transform only
  // fixed coachwork, before adding the independently steered wheel groups.
  for(const part of car.body.children) {
    part.updateMatrix();
    const g=part.geometry.applyMatrix4(part.matrix), pos=g.attributes.position;
    part.position.set(0,0,0); part.quaternion.identity(); part.scale.setScalar(1);
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
      const tuck=THREE.MathUtils.smoothstep(-z,1.52,1.75)*
        (1-THREE.MathUtils.smoothstep(y,.28,.896));
      const roof=Math.max(0,y-1.06);
      const corner=THREE.MathUtils.smoothstep(Math.abs(x),.49,.83);
      // Sweep the outer arch up behind the wheel, keeping the tread exposed.
      const cut=THREE.MathUtils.smoothstep(-z,1.54,1.604)*
        THREE.MathUtils.smoothstep(Math.abs(x),.806,.915);
      const lift=Math.max(0,.56-y)*cut;
      pos.setXYZ(i,x*(1-.27*tuck*corner),y-.256*roof+.135*tuck*corner+lift,
        z+.094*tuck*corner+.15*roof*Math.max(0,-z));
    }
    g.computeVertexNormals();
  }
  // The rotating wheel is a group: spokes, rim and sidewall rotate about its X axle.
  const tyreProfile = [
    [0.80, -0.150], [0.90, -0.161], [0.955, -0.157], [0.985, -0.142], [1,-.118], [1,-.081],[.97,-.072],[1,-.063],[1,-.012],[.97,0],
    [1,.012],[1,.063],[.97,.072],[1,.081],[1,.118], [0.985, 0.142], [0.955, 0.157], [0.90, 0.161], [0.80, 0.150],
  ].map(([r, y]) => new THREE.Vector2(r * R, y));
  // The lathe tyre and the barrel are open shells, so both faces must draw.
  rubber.side = alloy.side = THREE.DoubleSide;
  // Brakes belong to the steering pivot so calipers do not rotate with the wheel.
  for (const x of [-tw, tw]) for (const z of axles) {
    const s = Math.sign(x), pivot = new THREE.Group(), rolling = new THREE.Group();
    const rear=z<0;
    pivot.position.set(rear ? s*.893 : x, R, z); car.body.add(pivot); pivot.add(rolling);
    // Lathed tyre: rounded shoulders, bulging sidewalls and a centre tread groove.
    const tyre = mesh(new THREE.LatheGeometry(tyreProfile, 32), rubber, rolling); tyre.rotation.z = Math.PI / 2;
    if(rear) tyre.scale.y=1.22;
    // A rubber backplate closes the wheel and an open alloy barrel gives the rim real depth;
    // both are round, so they can ride in the rolling group without an extra draw call.
    const well = mesh(new THREE.CircleGeometry(R * 0.81, 24), rubber, rolling);
    well.rotation.y = s * Math.PI / 2; well.position.x = s * 0.10;
    const barrel = mesh(new THREE.CylinderGeometry(R * 0.76, R * 0.76, 0.07, 32, 1, true), alloy, rolling);
    barrel.rotation.z = Math.PI / 2; barrel.position.x = s * 0.13;
    // Drilled-look rotor with its hat, then the caliper.
    const rotor = mesh(new THREE.CylinderGeometry(R * 0.64, R * 0.64, 0.022, 28), trim, rolling);
    rotor.rotation.z = Math.PI / 2; rotor.position.x = s * 0.13;
    const hat = mesh(new THREE.CylinderGeometry(R * 0.3, R * 0.3, 0.05, 16), trim, rolling);
    hat.rotation.z = Math.PI / 2; hat.position.x = s * 0.145;
    box(brake, 0.042, R * 0.62, R * 0.24, s * 0.145, R * 0.12, -R * 0.47, pivot).rotation.x = 0.25;
    batchMeshes(pivot, own);
    // Deep-dish rim: outer lip, a stepped inner ring, spokes, hub, five lug nuts and a centre cap.
    const lip = mesh(new THREE.TorusGeometry(R * 0.785, 0.018, 5, 30), alloy, rolling);
    lip.rotation.y = Math.PI / 2; lip.position.x = s * (rear ? .197 : .165);
    const step = mesh(new THREE.TorusGeometry(R * 0.70, 0.008, 4, 30), alloy, rolling);
    step.rotation.y = Math.PI / 2; step.position.x = s * (rear ? .193 : .176);
    // Forged spokes with a recessed hub and swept Y branches.
    const point=(a,r,depth)=>new THREE.Vector3(s*depth,R*r*Math.cos(a),R*r*Math.sin(a));
    function spoke(from,to,width) {
      const axis=to.clone().sub(from);
      const strut=box(alloy,.024,axis.length()+.01,width,0,0,0,rolling);
      strut.position.copy(from).lerp(to,.5);
      strut.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),axis.normalize());
    }
    const offset=rear ? .203 : .184;
    for(let i=0;i<wheelStyle.spokes;i++){
      const a=i*2*Math.PI/wheelStyle.spokes;
      const fork=point(a+.085,.398,.199);
      spoke(point(a,.14,.17),fork,.048);
      for(const sign of wheelStyle.id==='split5' ? sides : [1])
        spoke(fork,point(a+.094+sign*.193,.772,offset),.027);
    }
    // Opposed sidewall markings rotate with the rubber.
    for(const a of [0,Math.PI]) for(let k=-2;k<=2;k++) {
      const mark=box(alloy,.006,.021,k===0 ? .057 : .032,0,0,0,rolling);
      mark.position.copy(point(a+.129*k,.892,rear ? .198 : .163));
      mark.rotation.x=a+.129*k;
    }
    const hub = mesh(new THREE.CylinderGeometry(R * 0.17, R * 0.19, 0.05, 16), alloy, rolling);
    hub.rotation.z = Math.PI / 2; hub.position.x = s * .166;
    // Centre-lock nut and recessed spindle.
    const cap = mesh(new THREE.CylinderGeometry(.052,.057,.044,6), alloy, rolling);
    cap.rotation.z = Math.PI / 2; cap.position.x = s*.207;
    const spindle = mesh(new THREE.CylinderGeometry(.027,.029,.012,12),rubber,rolling);
    spindle.rotation.z = Math.PI/2; spindle.position.x=s*.23;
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
