import * as THREE from 'three';
import { registerGlow } from './timeofday.js';

// One shared canvas per page. The full road width fits across the image,
// keeping the gutters at the edges even where the circuit changes direction.
export const ROAD_REPEAT = 32;
let asphaltCanvas;
function makeAsphalt() {
  const n = 1024, c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d'), image = ctx.createImageData(n, n);
  let seed = 8192;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  // Toroidal value noise gives soft aggregate clusters and broad variations
  // in the seal coat, without a visible horizontal line at each repeat.
  function noise(size) {
    const a = Float32Array.from({length:size*size}, () => rand()-.5);
    return (x,y) => {
      x *= size/n; y *= size/n;
      const i=x|0, j=y|0, k=(i+1)%size, r=(j+1)%size;
      const u=x-i, v=y-j;
      return (a[j*size+i]*(1-u)+a[j*size+k]*u)*(1-v)
           + (a[r*size+i]*(1-u)+a[r*size+k]*u)*v;
    };
  }
  const coarse=noise(12), stone=noise(128);
  for (let x=0; x<n; x++) {
    const edge=Math.min(x,n-1-x);
    const shoulder=13*Math.max(0,1-edge/67);
    // Faint wheel paths in each half, not heavy black racing stripes.
    let wear=0;
    for(const centre of [248,328,696,776]) wear+=7*Math.exp(-(((x-centre)/23)**2));
    const base=83-shoulder-wear+3*(rand()-.5);
    for(let y=0; y<n; y++) {
      const i=(y*n+x)*4, fleck=rand();
      const value=base+coarse(x,y)*17+stone(x,y)*24+(rand()-.5)*42+
        (fleck<.034 ? -22 : fleck>.975 ? 35 : 0);
      image.data[i]=value; image.data[i+1]=value+3; image.data[i+2]=value+7;
      image.data[i+3]=255;
    }
  }
  ctx.putImageData(image,0,0);
  // Fine bitumen joints, interrupted by small resurfaced sections.
  function seam(x,y,dx,dy,steps) {
    ctx.beginPath(); ctx.moveTo(x,y);
    for(let k=0;k<steps;k++){
      x+=dx+(rand()-.5)*6; y+=dy+(rand()-.5)*5;
      ctx.lineTo(x,y);
    }
    ctx.strokeStyle='rgba(12,16,22,.19)';ctx.lineWidth=3;ctx.stroke();
    ctx.strokeStyle='rgba(6,9,13,.43)';ctx.lineWidth=1;ctx.stroke();
  }
  for(const [x,y,w,h] of [[101,164,78,113],[844,638,86,54],[390,764,42,28]]){
    ctx.fillStyle='rgba(20,24,31,.23)';ctx.fillRect(x,y,w,h);
    ctx.strokeStyle='rgba(7,11,17,.35)';ctx.lineWidth=1.5;ctx.strokeRect(x,y,w,h);
    for(let i=0;i<190;i++){
      ctx.fillStyle=i%2?'#10141a38':'#b6bbbf18';
      ctx.fillRect(x+w*rand(),y+h*rand(),1+3*rand(),1);
    }
    seam(x,y,-1,-4,14);
  }
  seam(61,489,5,1,32); seam(934,318,-4,2,24);
  seam(487,378,1,5,29); seam(507,441,4,2,11);
  for(const s of [0,1]){
    // Slotted drains outside the painted edge lines.
    // Reflective studs sit inside the stripe. Keep them in the map so
    // the same perspective filtering handles distance and elevation.
    for(let j=0;j<4;j++){
      const u=s ? n-62 : 56, v=64+j*256;
      ctx.fillStyle='#171c26';ctx.fillRect(u-1,v-1,8,7);
      ctx.fillStyle='#b2bec8';ctx.fillRect(u,v,6,5);
      ctx.fillStyle='#fff6cc';ctx.fillRect(u+1,v+2,4,2);
    }
    const x=s ? n-35 : 11, y=s ? 227 : 726;
    ctx.fillStyle='#282e37';ctx.fillRect(x,y,24,42);
    ctx.fillStyle='#656c71';ctx.fillRect(x+1,y+1,22,40);
    ctx.fillStyle='#161d24';
    for(let j=0;j<10;j++)ctx.fillRect(x+3,y+2+4*j,18,2.5);
    ctx.fillStyle='#15192355';ctx.fillRect(s?n-40:39,0,1,n);
    for(let i=0;i<3300;i++){
      const d=rand()**2*77;
      ctx.fillStyle=i%4?'#12182448':'#abb4c333';
      ctx.fillRect(s?n-d:d,rand()*n,1+rand()*2,1+rand()*2);
    }
  }
  return c;
}

export function asphaltTexture() {
  const t = new THREE.CanvasTexture(asphaltCanvas ??= makeAsphalt());
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.colorSpace=THREE.SRGBColorSpace;
  t.anisotropy=4;
  return t;
}

// Bake a pair of tyre paths into the road mesh. A smoothed signed bend
// pulls the line toward the inside apex and fades it out on the exit.
export function roadSurface(track) {
  const pts=track.waypoints, n=pts.length, half=track.width/2;
  const pos=[],uv=[],colors=[],idx=[];
  const repeats=Math.max(1,Math.round(track.length/ROAD_REPEAT));
  const span=Math.max(1,Math.round(14*n/track.length));
  const bend=pts.map((p,i)=>{
    const a=pts[(i+n-span)%n], b=pts[(i+span)%n];
    const u=Math.atan2(p.z-a.z,p.x-a.x), v=Math.atan2(b.z-p.z,b.x-p.x);
    return Math.atan2(Math.sin(v-u),Math.cos(v-u));
  });
  const lanes=[-2.8,-1.4,-1.08,-.8,-.53,0,.53,.8,1.08,1.4,2.8];
  const stride=lanes.length+2;
  for(let row=0;row<=n;row++){
    const i=row%n, p=pts[i], normal=track._normals[i];
    const turn=(bend[(i+n-span)%n]+2*bend[i]+bend[(i+span)%n])/4;
    const intensity=Math.min(1,Math.abs(turn)*2.7);
    const apex=(half-4)*Math.tanh(turn*2.6);
    const strength=intensity*(.80+.14*Math.sin(i*1.76)+.06*Math.sin(i*.654));
    function vertex(offset,shade){
      pos.push(p.x+offset*normal.nx,track.heights[i]+.03,p.z+offset*normal.nz);
      uv.push(.5-offset/track.width,row*repeats/n);
      colors.push(shade,shade,shade);
    }
    vertex(half,1);
    for(const lane of lanes){
      const tread=Math.max(0,1-Math.abs(Math.abs(lane)-.94)/.49);
      const shade=1-strength*(.19*Math.max(0,1-Math.abs(lane)/2.8)+.34*tread);
      vertex(apex-lane,shade);
    }
    vertex(-half,1);
    if(row===n)break;
    for(let k=0;k<stride-1;k++){
      const a=row*stride+k,b=a+stride;
      idx.push(a,a+1,b,a+1,b+1,b);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(idx);geo.computeVertexNormals();
  return geo;
}

// Seamless roughness map for the wet Ultra road: mostly matte asphalt (white = 1.0)
// with soft dark puddles (~0.12) that become mirrors. Blobs are drawn wrapped across
// the tile edges so the repeat never shows a seam. Linear data, not sRGB.
export function puddleTexture(sunlit = false) {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e6e6e6'; ctx.fillRect(0, 0, S, S);
  let seed = 4242;
  const rnd = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  for (let k = 0; k < 65; k++) {
    const x = rnd() * S, y = rnd() * S, r = 9 + rnd() * 31, sx = 0.32 + rnd() * 0.93;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      ctx.save(); ctx.translate(x + ox, y + oy); ctx.scale(sx, 1);
      const g = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, r);
      g.addColorStop(0, 'rgba(30,30,30,0.95)'); g.addColorStop(0.6, 'rgba(60,60,60,0.7)'); g.addColorStop(1, 'rgba(60,60,60,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
  }
  // Compress the roughness range before upload. Low sun on a smooth puddle
  // otherwise creates a very bright specular peak that bleeds across the HUD view.
  if (sunlit) {
    ctx.fillStyle = 'rgba(226,226,226,.60)';
    ctx.fillRect(0, 0, S, S);
  }
  // Break up specular pools with fine aggregate in the existing roughness map.
  // Avoid a second render pass or an extra texture sample on the road.
  ctx.fillStyle='rgba(240,240,240,.19)';
  for(let j=0;j<4300;j++)ctx.fillRect(rnd()*S,rnd()*S,1+4*rnd(),1);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

export function ribbonBand(track, inner, outer, y, material, follow = true, gap = false) {
  const positions = [], indices = [], n = track.waypoints.length;
  // gap: leave the band open where a shortcut road leaves or rejoins the main loop.
  const mid = (inner + outer) / 2;
  const open = (i) => {
    if (!gap || !track.branches?.length) return false;
    const p = track.waypoints[i], nn = track._normals[i];
    return track._inBranch(p.x + nn.nx * mid, p.z + nn.nz * mid, Math.abs(outer - inner) / 2);
  };
  for (let i = 0; i < n; i++) {
    const p = track.waypoints[i], normal = track._normals[i];
    const yy = y + (follow && track.heights ? track.heights[i] : 0);
    for (const offset of [inner, outer]) positions.push(p.x + normal.nx * offset, yy, p.z + normal.nz * offset);
    const a = i * 2, b = ((i + 1) % n) * 2;
    if (open(i) || open((i + 1) % n)) continue;
    indices.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices); g.computeVertexNormals(); material.side = THREE.DoubleSide;
  const m = new THREE.Mesh(g, material); m.receiveShadow = true; track.group.add(m);
}

// Connected outside-wall panels. U always increases in the direction of
// travel, so a single texture points down the road on both lefts and rights.
function driftPanels(track, turns) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#100d25'; ctx.fillRect(0,0,512,128);
  ctx.fillStyle = '#9b53ff'; ctx.fillRect(0,0,512,6); ctx.fillRect(0,122,512,6);
  for (let i=0;i<4;i++) {
    const x=128*i+11;
    ctx.fillStyle = i===0 ? '#ffffff' : '#b5ff39';
    ctx.beginPath();
    ctx.moveTo(x,18); ctx.lineTo(x+52,18); ctx.lineTo(x+106,64);
    ctx.lineTo(x+52,110); ctx.lineTo(x,110); ctx.lineTo(x+54,64);
    ctx.closePath(); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const pos=[], uv=[], idx=[], n=turns.length;
  for (let i=0;i<n;i++) {
    const j=(i+1)%n, bend=(turns[i]+turns[j])/2;
    if (Math.abs(bend)<.19) continue;
    const d=-Math.sign(bend)*(track.width/2+.18);
    const base=pos.length/3;
    for (const k of [i,j]) {
      const p=track.waypoints[k], normal=track._normals[k];
      const x=p.x+d*normal.nx, z=p.z+d*normal.nz, y=track.heights[k]+1.06;
      pos.push(x,y,z, x,y+1.85,z);
    }
    uv.push(0,0, 0,1, 1,0, 1,1);
    idx.push(base,base+1,base+2,base+1,base+3,base+2);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(idx);
  const panels=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map:tex,side:THREE.DoubleSide,toneMapped:false}));
  panels.name='Drift chevrons';
  track.group.add(panels);
}

export function dressRoad(track) {
  const half = track.width / 2;
  const pavement = new THREE.MeshStandardMaterial({ color: 0x515b66, roughness: 0.9 });
  const stripe = new THREE.MeshStandardMaterial({ color: 0xe0e5e4, roughness: 0.63, emissive: 0x101519 });
  for (const side of [-1, 1]) {
    ribbonBand(track, side * (half + 0.12), side * (half + 4.2), 0.12, pavement, !!track.flyovers, true); // follow flyover decks
    ribbonBand(track, side * (half - 1.3), side * (half - 1.12), 0.052, stripe, true, true);
  }
  const postMat = new THREE.MeshStandardMaterial({ color: 0x677887, roughness: 0.4, metalness: 0.7 });
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 1.2, 0.18), postMat, track.waypoints.length);
  const dummy = new THREE.Object3D(); let count = 0;
  for (let i = 0; i < track.waypoints.length; i += 3) for (const side of [-1, 1]) {
    const p = track.waypoints[i], normal = track._normals[i];
    if (track.branches?.length && track._inBranch(p.x + normal.nx * (half + 0.10) * side, p.z + normal.nz * (half + 0.10) * side, 0.5)) continue;
    dummy.position.set(p.x + normal.nx * (half + 0.10) * side, 0.65 + (track.heights?.[i] || 0), p.z + normal.nz * (half + 0.10) * side);
    dummy.rotation.y = track.poseAt(i).heading; dummy.updateMatrix(); posts.setMatrixAt(count++, dummy.matrix);
  }
  posts.count = count; posts.instanceMatrix.needsUpdate = true; track.group.add(posts);
  // Braking references ahead of a major bend, measured along the spline.
  // Each distance shares a single instanced plane across the whole lap.
  const pts=track.waypoints, n=pts.length, step=track.length/n;
  const turnAt=i=>{
    const a=pts[(i+n-3)%n], b=pts[i], c=pts[(i+3)%n];
    const u=Math.atan2(b.z-a.z,b.x-a.x), v=Math.atan2(c.z-b.z,c.x-b.x);
    return Math.atan2(Math.sin(v-u),Math.cos(v-u));
  };
  const turns=pts.map((_,i)=>turnAt(i));
  const bends=turns.map((_,i)=>i).filter(i=>Math.abs(turns[i])>.33 &&
    turns.every((v,j)=>Math.min(Math.abs(i-j),n-Math.abs(i-j))>14 ||
      Math.abs(v)<Math.abs(turns[i]) || (Math.abs(v)===Math.abs(turns[i]) && j>=i)));
  for(const metres of [100,50]) {
    const slots=[];
    for(const bend of bends) {
      const i=(bend+n-Math.round(metres/step))%n;
      if(Math.abs(turns[i])>.18) continue;
      const edge=turns[bend]>0?track.edgePoint(i,half+1):track.innerPoint(i,half+1);
      if(track._inBranch(edge.x,edge.z,3)) continue;
      dummy.position.set(edge.x,track.heights[i]+2.45,edge.z);
      dummy.rotation.y=track.poseAt(i).heading+Math.PI;
      dummy.updateMatrix(); slots.push(dummy.matrix.clone());
    }
    if(!slots.length) continue;
    const c=document.createElement('canvas'); c.width=128;c.height=80;
    const g=c.getContext('2d');
    g.fillStyle='#f8fbff';g.fillRect(0,0,128,80);
    g.fillStyle=metres===50?'#ff3656':'#1ddcff';g.fillRect(0,0,128,10);
    g.fillStyle='#081223';g.font='900 58px Arial';g.textAlign='center';g.fillText(String(metres),64,65);
    const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;
    const boards=new THREE.InstancedMesh(new THREE.PlaneGeometry(2.6,1.625),
      new THREE.MeshBasicMaterial({map:tex,side:THREE.DoubleSide}),slots.length);
    slots.forEach((matrix,i)=>boards.setMatrixAt(i,matrix));
    track.group.add(boards);
  }
  // Drift circuits use one continuous set of panels instead of individual signs.
  if (track.drift) driftPanels(track, turns);
  else for (let i = 8; i < track.waypoints.length; i += 12) {
    const a = track.waypoints[i - 4], b = track.waypoints[i], c = track.waypoints[(i + 4) % track.waypoints.length];
    const turn = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    if (Math.abs(turn) < 25) continue;
    const pose = track.poseAt(i), edge = turn > 0 ? track.edgePoint(i, half + 1) : track.innerPoint(i, half + 1);
    if (track.branches?.length && track._inBranch(edge.x, edge.z, 3)) continue;
    const tex = signTexture(turn > 0 ? '‹ ‹ ‹' : '› › ›', 'CORNER', track.accent);
    const mat = registerGlow(track._glows, new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.65, side: THREE.DoubleSide }), { floor: 0.22 });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.7), mat);
    sign.position.set(edge.x, 2.4 + (track.heights?.[i] || 0), edge.z); sign.rotation.y = pose.heading + Math.PI; track.group.add(sign);
  }
  // Starting grid boxes run along the track rather than assuming a straight origin.
  for (let i = 0; i < 4; i++) for (const lane of [-5, 5]) {
    const p = track.poseAt(-2 - i * 2, lane), g = new THREE.Group();
    g.position.set(p.x, 0.057, p.z); g.rotation.y = p.heading;
    for (const x of [-1.4, 1.4]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.015, 4.4), stripe); m.position.x = x; g.add(m);
    }
    const m = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.015, 0.10), stripe); m.position.z = 2.2; g.add(m); track.group.add(g);
  }
}

export function signTexture(title, subtitle, accent = 0x22e3ff) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 192;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#101923'; ctx.fillRect(0, 0, 1024, 192);
  ctx.fillStyle = '#' + accent.toString(16).padStart(6, '0'); ctx.fillRect(0, 0, 12, 192); ctx.fillRect(1012, 0, 12, 192);
  ctx.font = 'bold 66px Arial'; ctx.textAlign = 'center'; ctx.fillStyle = '#eaf1ed'; ctx.fillText(title.toUpperCase(), 512, 94, 930);
  ctx.font = '23px Arial'; ctx.fillStyle = '#92afb9'; ctx.fillText(subtitle, 512, 144, 930);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; return tex;
}
