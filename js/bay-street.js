import * as T from 'three';
import {trafficGeometry} from './car-lod.js';

// Each prop is baked once, then shared by all the blocks that use it.
function model(draw){
  const p=[],c=[],tint=new T.Color();
  function part(g,color,x,y,z,angle=0){
    g.rotateZ(angle).translate(x,y,z);
    const {position:v,normal:n}=g.attributes;
    tint.set(color);
    for(let i=0;i<(g.index?.count??v.count);i++){
      const k=g.index?g.index.getX(i):i;
      const light=.41+.49*Math.max(0,n.getY(k))+.17*n.getX(k);
      p.push(v.getX(k),v.getY(k),v.getZ(k));
      c.push(tint.r*light,tint.g*light,tint.b*light);
    }
    g.dispose();
  }
  draw((x,y,z,w,h,d,col,r)=>part(new T.BoxGeometry(w,h,d),col,x,y,z,r),part);
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(p,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(c,3));
  return geo;
}

function kiosk(){
  return model((box,part)=>{
    box(0,.52,0,3.4,1.04,1.52,0x223148);
    box(0,1.07,0,3.65,.13,1.71,0xb77953);
    for(const s of [-1,1]){
      box(s*1.6,1.76,0,.09,1.45,.09,0x995441);
      box(0,.81,s*.77,3.3,.04,.04,0x4bfcfd);
      for(let j=-2;j<=2;j++)
        part(new T.CylinderGeometry(.12,.09,.19,7),0xffde9a,j*.52,1.22,s*.5);
    }
    for(const side of [-1,1]){
      box(0,2.37,side*.92,3.59,.08,.12,0xfff8ae);
      box(0,.49,side*.787,1.52,.37,.035,0xb52a38);
      for(let n=-2;n<=2;n++)box(n*.25,.49,side*.811,.14,.22,.02,0xffcd71);
    }
    for(let i=-4;i<=4;i++){
      box(i*.42,2.54,0,.421,.19,2.17,i%2?0xff643b:0xffc17e);
      if(i%2)part(new T.SphereGeometry(.175,7,5).scale(1,1.48,1),0xff883e,i*.42,2.18,.76);
    }
  });
}

function crown(){
  return model((box,part)=>{
    for(let i=0;i<9;i++){
      const a=i*2.4,h=3.1+i*.23;
      const x=1.32*Math.cos(a),z=1.3*Math.sin(a);
      const end=new T.Vector3(x,h,z),base=new T.Vector3(0,h-1.7,0);
      const axis=end.clone().sub(base),mid=base.lerp(end,.5);
      const limb=new T.CylinderGeometry(.046,.13,axis.length(),5);
      limb.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),axis.normalize()));
      part(limb,0x634945,mid.x,mid.y,mid.z);
      for(let j=0;j<5;j++){
        const b=j*2.4+a;
        const leaf=new T.IcosahedronGeometry(1,0).scale(.89,.57,.74).rotateY(b);
        part(leaf,[0x146658,0x20826b,0x41c695,0x2da388,0x74e5ae][j],
          x+.62*Math.cos(b),h+j*.19,z+.6*Math.sin(b),.32*Math.sin(b));
      }
    }
  });
}

// One batch per model. Keep distant pavement detail off the GPU.
export function dressBay(group,slots,pool){
  const material=new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide});
  const batches=[];
  function place(kind,geo,range){
    const items=slots.filter(p=>p.kind===kind);
    const mesh=new T.InstancedMesh(geo,material,items.length);
    mesh.frustumCulled=false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    for(const item of items){
      const m=new T.Matrix4().makeRotationY(item.angle);
      item.matrix=m.setPosition(item.x,.245,item.z);
      if(kind==='park')item.tint=new T.Color([0xc4d1ef,0xeb7041,0x57bcde,0x8699b4][Math.abs(Math.round(item.x/17+item.z/11))%4]);
    }
    mesh.count=0;group.add(mesh);
    batches.push({mesh,items,limit:range*range});
  }
  place('market',kiosk(),120);
  place('tree',crown(),155);
  place('park',trafficGeometry(pool[1].car,false),120);
  const animateLandmark=neonSparrow(group);
  let lastX=Infinity,lastZ=Infinity;
  return (eye,time)=>{
    animateLandmark(eye,time);
    const moved=(eye.x-lastX)**2+(eye.z-lastZ)**2>=9;
    if(!moved)return;
    lastX=eye.x;lastZ=eye.z;
    for(const {mesh,items,limit} of batches){
      mesh.count=0;
      for(const item of items){
        if((eye.x-item.x)**2+(eye.z-item.z)**2>=limit)continue;
        if(item.tint)mesh.setColorAt(mesh.count,item.tint);
        mesh.setMatrixAt(mesh.count++,item.matrix);
      }
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
      mesh.instanceMatrix.needsUpdate=true;
    }
  };
}

// Two unlit, HDR vertex-colour batches. The normal city bloom handles the halo.
// Local +X points towards the beak. Keep the silhouette legible on all avenues.
function neonSparrow(group){
  const gate=new T.Group();
  gate.name='Neon Sparrow';
  gate.position.set(0,19,0);
  group.add(gate);
  const pos=[],rgb=[],index=[],hinges=[];
  function append(geo,tint,hinge=0){
    const start=pos.length/3,vertices=geo.attributes.position;
    for(let i=0;i<vertices.count;i++){
      pos.push(vertices.getX(i),vertices.getY(i),vertices.getZ(i));
      rgb.push(...tint);
      hinges.push(hinge);
    }
    for(let j=0;j<(geo.index?.count??vertices.count);j++)
      index.push(start+(geo.index?geo.index.getX(j):j));
    geo.dispose();
  }
  function batch(name){
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    geometry.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
    geometry.setIndex(index.slice());
    const mesh=new T.Mesh(geometry,new T.MeshBasicMaterial({vertexColors:true}));
    mesh.name=name;
    gate.add(mesh);
    pos.length=rgb.length=index.length=0;
    return mesh;
  }
  for(const s of [-1,1]){
    const ring=new T.TorusGeometry(11,.19,5,48);
    ring.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(.68,s*.77,s*.4)));
    append(ring,s>0?[.025,.91,.79]:[1.22,.045,.26]);
  }
  const rings=batch('Teal and pink orbits');
  hinges.length=0;
  const amber=[1.9,.37,.023],cyan=[.018,.96,1.45];
  // Round each angular tube junction with a small faceted joint.
  function tube(points,z,r,color,wing=0){
    const up=new T.Vector3(0,1,0);
    let prev;
    for(const [x,y] of points){
      const v=new T.Vector3(x,y,z);
      if(prev){
        const axis=v.clone().sub(prev),mid=prev.clone().lerp(v,.5);
        const tube=new T.CylinderGeometry(r,r,axis.length(),5,1,true);
        tube.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,axis.normalize()));
        append(tube.translate(mid.x,mid.y,mid.z),color,wing);
      }
      append(new T.OctahedronGeometry(r*1.12).translate(x,y,z),color,wing);
      prev=v;
    }
  }
  // Compact, deep breast and a domed head. Two short tail feathers
  // share a shallow central notch, with a darker copper line on the back.
  const chestnut=[1.14,.235,.046],cream=[1.16,.81,.45];
  tube([[1.46,1.59],[1.9,2.52],[2.76,3.22],[3.82,3.44],[4.84,3.16],
    [5.59,2.45],[5.91,1.52],[5.77,.58],[5.09,-.23],[4.76,-1.46],
    [3.84,-2.65],[2.42,-3.44],[.73,-3.76],[-1.05,-3.42],[-2.62,-2.56],
    [-3.76,-1.49]],0,.235,amber);
  tube([[-3.76,-1.49],[-6.29,-2.08],[-5.87,-1.17],[-6.62,-.47],
    [-3.97,-.38],[-3.07,.39]],0,.212,chestnut);
  // Short triangular bill, cream cheek loop and dark mask behind the eye.
  tube([[5.75,2.01],[7.03,1.46],[5.81,.91]],.08,.189,[1.79,.55,.07]);
  tube([[5.02,1.22],[4.37,1.56],[3.16,1.39],[2.69,.71],[3.17,.01],
    [4.17,-.08],[4.91,.44],[5.02,1.22]],.17,.176,cream);
  tube([[2.61,1.88],[3.94,2.11],[5.42,1.97]],.14,.314,[.041,.013,.009]);
  append(new T.SphereGeometry(.275,8,5).translate(4.49,2.04,.47),[1.42,1.42,1.42]);
  // Two swept wings, staggered in depth and in the beat.
  tube([[1.6,1.06],[1.09,3.46],[-.53,5.13],[-2.75,6.5],[-1.75,4.59]],
    -.32,.173,[.02,.65,1.15],2);
  tube([[1.63,1.08],[-.36,3.25],[-3.62,4.55],[-6.35,5.16],
    [-4.89,3.08],[-5.97,2.96],[-4.3,1.29],[-5.05,1.1],[-2.44,-.36],
    [-.27,-1.05],[1.63,1.08]],.28,.213,cyan,1);
  tube([[-4.89,3.08],[-2.86,2.61],[-.55,1.32]],.28,.135,cyan,1);
  tube([[-4.3,1.29],[-2.18,.89],[-.93,.21]],.28,.13,cyan,1);
  const bird=batch('Sparrow tubes');
  bird.geometry.setAttribute('wing',new T.Float32BufferAttribute(hinges,1));
  const beat={value:new T.Vector2()};
  bird.material.onBeforeCompile=shader=>{
    shader.uniforms.beat=beat;
    shader.vertexShader='attribute float wing; uniform vec2 beat;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>',`
        #include <begin_vertex>
        if(wing>0.5){
          float angle=wing<1.5?beat.x:beat.y;
          vec2 root=vec2(1.63,1.08);
          float c=cos(angle),s=sin(angle);
          transformed.xy=root+mat2(c,s,-s,c)*(position.xy-root);
        }`);
  };
  // Allow for moving wing tips even at the edge of the frustum.
  bird.geometry.boundingSphere=new T.Sphere(new T.Vector3(),10);
  return (eye,time)=>{
    rings.rotation.y=time*.19;
    gate.position.y=19+Math.sin(time*.8)*.65;
    bird.lookAt(eye.x,eye.y??0,eye.z);
    const phase=time*2*Math.PI/3;
    beat.value.set(.105*Math.sin(phase),.125*Math.sin(phase-.36));
  };
}
