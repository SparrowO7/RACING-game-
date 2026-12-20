// Rival-only visual LOD. The local car (including both split-screen drivers)
// never enters this path. Positions are in metres relative to the chase camera.
import * as THREE from 'three';
import { setHeroBody } from './hero-body.js';

// Half length, half width, axle, roof, nose, deck, wing height.
const shapes = {
  vector:  [2.37, 1.08, 1.37, 1.18, .51, .88, 1.12],
  kestrel: [2.29, 1.06, 1.38, 1.29, .64, .86, 1.34],
  torrent: [2.55, 1.10, 1.47, 1.39, .81, .98, 1.04],
  apex:    [2.42, 1.09, 1.41, 1.21, .43, .91, 1.17],
  drifter: [2.36, 1.06, 1.35, 1.36, .69, .98, 1.46],
};

// Batch the shell, glass, spoiler and wheels into one coloured mesh. Reuse
// the live lamp materials so brake signals keep working at both distances.
function proxy(car, far, material, traffic=false) {
  const [l,w,axle,roof,nose,deck,wing] = shapes[car.spec.id] || shapes.vector;
  const paint = car.paintMat.color, trim = new THREE.Color(0x111722);
  const accent = new THREE.Color(car.style.accent ?? car.spec.accent);
  const glass = new THREE.Color(0x17293c), alloy = new THREE.Color(0x9098a4);
  const group = new THREE.Group();
  const xyz = [], colors = [];
  function tri(c,a,b,d) {
    xyz.push(...a,...b,...d);
    for(let i=0;i<3;i++) colors.push(c.r,c.g,c.b);
  }
  function quad(c,a,b,d,e) { tri(c,a,b,d); tri(c,a,d,e); }
  function loft(rows, c, caps=true) {
    const n=rows[0].length;
    for(let i=1;i<rows.length;i++) {
      const a=rows[i-1], b=rows[i];
      for(let j=0;j<n;j++) {
        const k=(j+1)%n;
        quad(c,a[j],a[k],b[k],b[j]);
      }
    }
    if(caps) {
      const a=rows[0], b=rows[rows.length-1];
      for(let j=2;j<n;j++) {
        tri(c,a[0],a[j],a[j-1]);
        tri(c,b[0],b[j-1],b[j]);
      }
    }
  }
  function box(c,x,y,z,width,height,depth) {
    const a=width/2,b=height/2;
    loft([z-depth/2,z+depth/2].map(v=>[[x-a,y-b,v],[x+a,y-b,v],[x+a,y+b,v],[x-a,y+b,v]]),c);
  }
  function section(z,x,h) {
    return [[-x*.95,.15,z],[x*.95,.15,z],[x,h-.13,z],[x*.82,h,z],[-x*.82,h,z],[-x,h-.13,z]];
  }
  const belt=(deck+.9)/2;
  loft([section(-l,w*.89,deck),section(-axle,w,belt),section(axle,w,.86),section(l,w*.88,nose)],paint);
  const coupe=car.spec.id==='torrent'||car.spec.id==='drifter';
  const cabin=(y,x,a,b)=>[[-x,y,a],[x,y,a],[x,y,b],[-x,y,b]];
  loft([cabin(.77,.83,-1.68,coupe?.96:1.27),cabin(roof,.60,-.79,coupe?.18:.33)],glass,false);
  box(coupe?paint:glass,0,roof, -.29,1.21,.05,coupe?1:1.16);
  box(trim,0,wing,-l+.18,w*2,.075,.28);
  box(trim,0,.213,-l,1.79,.16,.06);
  const n=far?6:12, radius=car.spec.id==='torrent'?.41:.38;
  for(const s of [-1,1]) {
    box(trim,s*.52,(wing+deck)/2,-l+.18,.06,wing-deck,.09);
    if(!far) {
      box(accent,s*w,.19,0,.08,.07,1.9);
      box(trim,s*1.03,.95,.51,.19,.09,.16);
    }
    for(const z of [-axle,axle]) {
      const ring=(x,r)=>Array.from({length:n},(_,i)=>{
        const angle=2*Math.PI*i/n;
        return [s*x,radius+r*Math.cos(angle),z+r*Math.sin(angle)];
      });
      loft([ring(w-.26,radius),ring(w+.043,radius)],trim);
      if(!far) loft([ring(w+.045,.245),ring(w+.055,.245)],alloy);
    }
  }
  function mesh(mat, useColor=false) {
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
    if(useColor) geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    geo.computeVertexNormals();
    car._disposables.push(geo);
    const obj=new THREE.Mesh(geo,mat);
    obj.castShadow=useColor && !far;
    group.add(obj);
    xyz.length=colors.length=0;
  }
  if (traffic) {
    // One batch per silhouette and tier, including running lights.
    box(trim,0,.245,l,1.76,.18,.065);
    box(trim,0,deck-.18,-l,1.66,.176,.062);
    if(!far){
      box(trim,0,.32,l,.82,.16,.07);
      for(const s of [-1,1]){
        box(trim,s*.63,nose-.115,l,.58,.16,.061);
        box(trim,s*.67,.29,-l,.27,.09,.1);
        box(alloy,s*.67,.29,-l-.045,.20,.06,.04);
      }
    }
    const red=new THREE.Color(0xff1231), white=new THREE.Color(0xd2faff);
    for(const s of [-1,1]){
      box(red,s*.60,deck-.18,-l-.036,.61,.108,.03);
      box(white,s*.63,nose-.115,l+.036,.52,.104,.03);
    }
    box(alloy,0,.42,-l,.43,.16,.05);
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
    geo.computeVertexNormals();
    const normals=geo.attributes.normal;
    for(let i=0;i<normals.count-60;i++){
      const light=.24+.46*Math.max(0,normals.getY(i))+.16*Math.abs(normals.getX(i));
      for(let k=0;k<3;k++)colors[i*3+k]*=light;
    }
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    return geo;
  }
  mesh(material,true);
  for(const end of [-1,1]) {
    for(const s of [-1,1]) {
      const y=end<0?deck-.18:nose-.115;
      box(trim,s*.63,y,end*l,.51,.099,.046);
    }
    mesh(end<0?car.tailMat:car.headMat);
  }
  group.visible=false;
  car.group.add(group);
  return group;
}

export function trafficGeometry(car,far) { return proxy(car,far,null,true); }

// The two thresholds per tier prevent flicker during overtakes.
export function rivalLevel(distanceSquared, previous, reach=1) {
  const d=distanceSquared/(reach*reach);
  return d>(previous===2?72*72:85*85)?2:d>(previous===0?24*24:19*19)?1:0;
}

export function prepareRival(car, quality) {
  if(car.isPlayer || car._lod) return;
  const mat=new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide});
  car._disposables.push(mat);
  const mid=proxy(car,false,mat), far=proxy(car,true,mat);
  const effects=car.group.children.filter(o=>o.isMesh);
  car._lod={effects,level:0, mid, far, detailed:quality.heroBody, reach:quality.id==='low'? .7:1};
}

export function updateRival(car, cameraPosition) {
  const lod=car._lod;
  if(!lod || car._disposed || car.isPlayer) return;
  const level=rivalLevel(car.position.distanceToSquared(cameraPosition),lod.level,lod.reach);
  if(level!==lod.level) {
    lod.level=level;
    car.body.visible=level===0;
    lod.mid.visible=level===1;
    lod.far.visible=level===2;
    for(const obj of lod.effects) obj.visible=level===0;
    if(car.rearSpill) car.rearSpill.visible=level===0;
  }
  if(level===0) {
    if(lod.detailed && !lod.requested) {
      lod.requested=true;
      setHeroBody(car,true);
    }
  } else {
    (level===1?lod.mid:lod.far).quaternion.copy(car.body.quaternion);
  }
}
