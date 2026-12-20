import { dressBay } from './bay-street.js';
import * as T from 'three';
import { Car } from './car.js';
import { CARS } from './cars.js';
import { trafficGeometry } from './car-lod.js';
import { setHeroBody } from './hero-body.js';
import { Track } from './track.js';
import { asphaltTexture, signTexture } from './road-design.js';

// Each crossing is one shared surface. The same dimensions drive the radar,
// road markings, curb collision and traffic routes.
const step=144, limit=step*2, half=13, axes=[-limit,-step,0,step,limit];
const offset=v=>v-Math.max(-limit,Math.min(limit,Math.round(v/step)*step));
const color=new T.Color();
// Rendered body lengths differ from the legacy tuning dimensions.
const overhang={kestrel:2.29,vector:2.37,torrent:2.55,apex:2.42,drifter:2.36};

function batch(group, items, geo, basic=false) {
  const mat=basic?new T.MeshBasicMaterial():new T.MeshLambertMaterial();
  const mesh=new T.InstancedMesh(geo,mat,items.length), obj=new T.Object3D();
  items.forEach(([x,y,z,w,h,d,tint,angle=0],i)=>{
    obj.position.set(x,y,z);obj.scale.set(w,h,d);obj.rotation.y=angle;
    obj.updateMatrix();mesh.setMatrixAt(i,obj.matrix);mesh.setColorAt(i,color.set(tint));
  });
  group.add(mesh);
  return mesh;
}

export class FreeCity extends Track {
  constructor(quality={id:'medium'}){
    super({name:'Prism Bay',district:'downtown',width:half*2});
    this.traffic=new Traffic(this.group,quality);
    this.updateStreet=dressBay(this.group,this.props,this.traffic.pool);
  }
  dispose(){
    this.traffic.dispose();
    super.dispose();
  }
  setNightLevel(level,wet){
    super.setNightLevel(level,wet);
    if(this._puddles){
      this._puddles.repeat.set(.72,1.13);
      this._roadMat.roughness+=.075;
      this._roadMat.envMapIntensity*=.83;
    }
    for(const slot of this.traffic.pool)slot.car.nightLevel=level;
  }

  fitBayCar(car){
    car.bayRain={value:this._raining?1:0};
    const c=document.createElement('canvas');c.width=c.height=128;
    const ctx=c.getContext('2d');
    const g=ctx.createRadialGradient(64,64,0,64,64,64);
    g.addColorStop(0,'#000');g.addColorStop(.6,'#000d');g.addColorStop(1,'#0000');
    ctx.fillStyle=g;ctx.fillRect(0,0,128,128);
    const map=new T.CanvasTexture(c);
    const mat=new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,opacity:.78});
    const geo=new T.PlaneGeometry(3.35,6.45);
    const shadow=new T.Mesh(geo,mat);
    shadow.rotation.x=-Math.PI/2;shadow.position.y=.052;
    car.group.add(shadow);
    car._disposables.push(geo,map,mat);
  }

  _build(){
    this.free=true;this.props=[];
    this.extent={x:limit+half,z:limit+half};
    this.streets=[];this.waypoints=[];this._normals=[];
    const boxes=[],lit=[],leaves=[],pos=[],uv=[],idx=[];
    const slab=(x,z,w,d)=>{
      const j=pos.length/3;
      for(const [a,b] of [[x,z],[x,z+d],[x+w,z+d],[x+w,z]]){
        pos.push(a,.025,b);uv.push(a/24,b/24);
      }
      idx.push(j,j+1,j+2,j,j+2,j+3);
    };
    for(const v of axes){
      slab(v-half,-limit-half,half*2,limit*2+half*2);
      for(let i=0;i<4;i++)slab(axes[i]+half,v-half,step-2*half,half*2);
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    geo.setIndex(idx);geo.computeVertexNormals();
    this._roadMat=new T.MeshStandardMaterial({map:asphaltTexture(),color:0xa7b1c0});
    this._roadMats=[this._roadMat];
    const street=new T.Mesh(geo,this._roadMat);
    street.renderOrder=5;street.receiveShadow=true;this.group.add(street);
    for(const horizontal of [false,true])for(const a of axes){
      const point=(u,v)=>horizontal?{x:v,z:a+u}:{x:a+u,z:v};
      this.streets.push([point(0,-limit),point(0,limit)]);
      const put=(list,u,y,v,w,h,d,c)=>{
        const {x,z}=point(u,v);
        list.push([x,y,z,horizontal?d:w,h,horizontal?w:d,c]);
      };
      // End barriers sit beyond the turn, so the perpendicular avenue stays open.
      put(boxes,0,.65,limit+half+.5,26,1.3,1,0x243452);
      put(boxes,0,.65,-limit-half-.5,26,1.3,1,0x243452);
      for(const s of [-1,1])for(let j=-12;j<=12;j+=3)
        put(lit,j,1.29,s*(limit+half+.5),2,.16,1.05,0xff5260);
      for(let i=0;i<4;i++){
        const mid=axes[i]+step/2;
        for(const s of [-1,1]){
          put(lit,s*.19,.038,mid,.115,.012,98,0xf6bd54);
          for(let k=-45;k<=45;k+=10)put(lit,s*6.5,.038,mid+k,.15,.012,4,0xb0c2d4);
          put(boxes,s*17,.12,mid,8,.24,118,0x394459);
          // Staggered curb bollards and stop lines, in existing static batches.
          put(lit,s*6.4,.044,mid+48*s*(horizontal?-1:1),12,.01,.3,0xb4c1ce);
          for(const k of [-47,-43,-39,39,43,47]){
            put(boxes,13.48*s,.68,mid+k,.18,.91,.18,0x253346);
            put(lit,13.48*s,1.03,mid+k,.19,.115,.19,0xffb553);
          }
          put(lit,s*12.98,.22,mid,.14,.08,118,i%2?0x58d6ed:0xa08afe);
          for(const k of [-52,-16,20,52]){
            const v=mid+k;
            put(boxes,14.3*s,4,v,.22,8,.22,0x364358);
            put(boxes,12.5*s,8,v,3.8,.2,.3,0x586680);
            put(boxes,11.3*s,8,v,1.85,.26,.62,0x26354a);
            put(lit,11.3*s,7.82,v,1.65,.13,.5,0xffebba);
            put(boxes,14.3*s,.72,v,.44,1,.44,0x263549);
            put(lit,14.3*s,1.16,v,.45,.12,.45,0xffac53);
            put(lit,14.17*s,4.5,v,.06,5,.12,0x59f6ff);
          }
          const v=mid+(i%2?34:-34)*s;
          const phase=i+axes.indexOf(a)+(horizontal?1:0)+(s>0?1:0);
          const slot=(kind,u,t,angle=0)=>this.props.push({kind,...point(s*u,mid+t),
            angle:angle+(horizontal?(s===1?Math.PI:0):-s*Math.PI/2)});
          const side=v>mid?1:-1;
          slot('tree',16,v-mid,phase*.77);
          const central=a===0;
          if(phase%3!==0 || central)slot('market',16.56,-7*side);
          if(central){
            const t=-23*side;
            slot('tree',16,t,phase+.8);
            put(boxes,16*s,.46,mid+t,2.45,.44,4,0x23334c);
            put(lit,16*s,.58,mid+t,2.48,.048,4.03,0x57e4ca);
            put(boxes,16*s,2.12,mid+t,.32,3,.32,0x55413c);
            put(leaves,16*s,4.55,mid+t,1.55,1.4,1.5,0x236e61);
          }
          if(phase%2)slot('park',14.92,-32*side,Math.PI/2);
          // Expansion joints and short guard rails leave crossings clear.
          for(let k=-54;k<59;k+=9)put(boxes,16.9*s,.242,mid+k,7.71,.005,.037,0x283446);
          for(const edge of [-1,1]){
            put(boxes,13.48*s,.83,mid+edge*43,.13,.13,8.1,0x67798a);
            put(lit,13.48*s,.91,mid+edge*43,.14,.038,7.9,0x5198ac);
          }
          const blossom=(i+axes.indexOf(a)+(horizontal?1:0))%4===0;
          put(boxes,16*s,.46,v,2.45,.44,5,0x23334c);
          put(lit,16*s,.55,v,2.48,.06,5.03,blossom?0xfe83b1:0x46eddb);
          put(boxes,16*s,2.12,v,.32,3,.32,0x55413c);
          for(let k=0;k<8;k++){
            const angle=k*2.4+i, r=k<6?1.64:.58;
            put(leaves,16*s+r*Math.cos(angle),4.04+.28*k+Math.sin(angle)*.46,v+r*Math.sin(angle),
              1.08+.23*Math.cos(k),.84,1.12,
              (blossom?[0x94365a,0xe96091,0xff9fad]:[0x105b59,0x189981,0x54d6a2])[Math.floor(k/3)]);
          }
          for(let j=-11;j<=11;j+=1.45)put(lit,j,.04,mid+s*55,.73,.018,3.3,0x8393ae);
        }
        // One sample every third index feeds the shared retail facade builder.
        for(let j=-42;j<=42;j+=7){
          this.waypoints.push(point(0,mid+j));
          this._normals.push({nx:horizontal?0:1,nz:horizontal?1:0});
        }
      }
    }
    // Gateway beacons on the two main boulevards, readable from both directions.
    for(const horizontal of [false,true]){
      const tex=horizontal ? signTexture('A2    /    NIGHT MARKET','PRISM BAY     •     EAST–WEST LINE',0xff407a)
        : signTexture('A1    /    PRISM BAY','CENTRAL AVENUE     •     NORTH–SOUTH LINE',0x46efed);
      const signs=new T.InstancedMesh(new T.PlaneGeometry(11,2.06),new T.MeshBasicMaterial({map:tex}),4);
      const o=new T.Object3D();
      let index=0;
      for(const v of [-174,174]){
        const post=(x,y,w,h,d,c,list=boxes)=>list.push(horizontal?[v,y,x,d,h,w,c]:[x,y,v,w,h,d,c]);
        for(const s of [-1,1]){
          post(s*13.6,4,.25,8,.35,0x43516a);
          post(s*13.44,4,.07,6,.2,horizontal?0xff4285:0x65fcff,lit);
          o.position.set(horizontal?v+s*.23:0,7.5,horizontal?0:v+s*.23);
          o.rotation.y=(horizontal?Math.PI/2:0)+(s<0?Math.PI:0);
          o.updateMatrix();signs.setMatrixAt(index++,o.matrix);
        }
        post(0,7.88,27.4,.34,.39,0x36475d);
        post(0,7.5,11.15,2.15,.42,0x111828);
      }
      this.group.add(signs);
    }
    batch(this.group,boxes,new T.BoxGeometry());
    batch(this.group,lit,new T.BoxGeometry(),true);
    batch(this.group,leaves,new T.IcosahedronGeometry(1,0));

  }

  poseAt(){return {x:9.4,z:-222,heading:0};}
  distanceTo(x,z){return Math.min(Math.abs(offset(x)),Math.abs(offset(z)));}
  constrain(car){
    const {x,z}=car.position,dx=offset(x),dz=offset(z);
    const edge=half-1.2, end=limit+edge;
    let hit=0;
    const clamp=(nx,nz,lat,max)=>{hit=Math.max(hit,this._clampTo(car,{nx,nz},lat,max));};
    if(Math.abs(x)>end)clamp(1,0,x,end);
    if(Math.abs(z)>end)clamp(0,1,z,end);
    if(Math.min(Math.abs(dx),Math.abs(dz))>edge){
      if(Math.abs(dx)<Math.abs(dz))clamp(1,0,dx,edge);
      else clamp(0,1,dz,edge);
    }
    return hit;
  }
  skyline(world){
    for(let i=-3;i<3;i++)for(let j=-3;j<3;j++){
      const x=(i+.5)*step,z=(j+.5)*step;
      world._tower(x,z,31,55+Math.random()*92,31,.8);
      world._tower(x+29,z-29,19,26+Math.random()*45,20,.4);
      if((i+j)%2===0)world._tower(x-30,z+25,21,38+Math.random()*36,18,.6);
    }
  }
}

// Both meshes use the same screen-space noise and complementary masks.
// The overlapping surfaces still write depth, even through glass and wheels.
function trafficFade(material,uniform){
  material.customProgramCacheKey=()=>uniform?'bay-body':'bay-batch';
  material.onBeforeCompile=shader=>{
    if(uniform) shader.uniforms.bayCover=uniform;
    else shader.vertexShader='attribute float bayWeight; varying float bayCover;\n'+
      shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n bayCover=bayWeight;');
    shader.fragmentShader=(uniform?'uniform':'varying')+' float bayCover;\n'+
      shader.fragmentShader.replace('#include <clipping_planes_fragment>',`#include <clipping_planes_fragment>
        if(abs(bayCover)<1.0){
          float mask=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
          if(bayCover>0.0 ? mask>=bayCover : mask<1.0+bayCover) discard;
        }`);
  };
  material.needsUpdate=true;
  return material;
}

function prepareBody(slot){
  const {car,coverage}=slot;
  // Never patch a cached GLB material shared with the player's car.
  const local=new Map();
  function patch(m){
    if(local.has(m))return local.get(m);
    let owned=m;
    if(!car._disposables.includes(m)){
      owned=m.clone();
      car._disposables.push(owned);
    }
    local.set(m,trafficFade(owned,coverage));
    return owned;
  }
  car.group.traverse(obj=>{
    if(obj.material)obj.material=Array.isArray(obj.material)?obj.material.map(patch):patch(obj.material);
  });
  slot.ready=true;
}

// Six vehicles per avenue. Crossing traffic runs half a block out of phase.
// Smooth U-turns at the waterfront keep the vehicles in the world at all times.
function stopCar(car){
  car.vel.x=car.vel.z=car.speed=car.speedKmh=car.fwdSpeed=car.latSpeed=car.yawRate=0;
  car.drifting=car.nosActive=false;
  car._braking=true;
}

class Traffic {
  constructor(group,quality){
    this.cars=[];
    this.reach=quality.id==='low'?.7:quality.heroBody?1.32:1;
    const paint=[0x39c9e4,0xeaf1ff,0xe85721,0x9974fb,0xffbe31];
    const material=trafficFade(new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide}));
    // One reusable detailed vehicle per model. Axis-specific fleets ensure
    // crossing traffic never competes for the same near model.
    this.pool=CARS.map((spec,i)=>{
      const car=new Car({spec,style:{paint:paint[i],glow:0}});
      car._lod={detailed:!!quality.heroBody};
      car.group.visible=false;
      group.add(car.group);
      const batches=[false,true].map(far=>{
        const mesh=new T.InstancedMesh(trafficGeometry(car,far),material,18);
        mesh.geometry.setAttribute('bayWeight',new T.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count),1).setUsage(T.DynamicDrawUsage));
        mesh.frustumCulled=false;
        mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
        mesh.count=0;
        group.add(mesh);
        return mesh;
      });
      return {car,batches,coverage:{value:1}};
    });
    for(const horizontal of [false,true])for(const a of axes)for(const i of [0,1,3,4,5,7]){
      const id=this.cars.length;
      const model=horizontal?3+(id+axes.indexOf(a))%2:(id+axes.indexOf(a))%3;
      this.cars.push({horizontal,a,model,detail:null,phase:i*step+(horizontal?85:13)+((id*11+axes.indexOf(a)*7)%23)-11,position:new T.Vector3()});
    }
    this.matrix=new T.Matrix4();
    this.view=new T.Frustum();
    this.bounds=new T.Sphere(new T.Vector3(),3.5);
    this.reset();
  }
  dispose(){
    // Hero meshes share GLB resources with the player. Keep them out of
    // Track.dispose's recursive geometry/material disposal.
    for(const {car} of this.pool){car.group.removeFromParent();car.dispose();}
  }
  reset(){
    for(const c of this.cars){
      c.detail=null;c.hold=0;c.progress=c.phase;c.pace=14;
    }
    this.time=0;this.elapsed=0;this.advance(0);
  }
  advance(dt){
    this.elapsed+=dt;
    this.time+=dt;
    // Six vehicles per avenue in route order. Queue only behind a stopped
    // vehicle on the same loop, without freezing the rest of the city.
    const loop=4*limit;
    for(let i=0;i<this.cars.length;i++){
      const c=this.cars[i],next=this.cars[i%6===5?i-5:i+1];
      const gap=(next.progress-c.progress+loop)%loop;
      c.hold=Math.max(0,c.hold-dt);
      c.pace=c.hold>0?0:Math.min(14,c.pace+dt*7,Math.max(0,(gap-5.6)*2));
      const u=c.progress=(c.progress+dt*c.pace)%loop;
      const s=u<2*limit?1:-1;
      const t=u%(2*limit),bend=Math.max(0,t-2*limit+12)*Math.PI/12;
      const v=s*(Math.min(t,2*limit-12)-limit+6+3.6*Math.sin(bend));
      const lane=s*3.6*Math.cos(bend);
      c.heading=(c.horizontal?Math.PI/2:0)+(s<0?Math.PI:0)-bend;
      c.position.set(c.horizontal?v:c.a+lane,0,c.horizontal?c.a-lane:v);
      c.sin=Math.sin(c.heading);c.cos=Math.cos(c.heading);
      c.turning=bend>0;
      c.speed=c.pace*(bend?13.2/14:1);
    }
  }
  draw(eye,far,camera){
    if(camera){
      camera.updateWorldMatrix(true,false);
      this.view.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    for(const slot of this.pool){
      slot.car.group.visible=false;
      for(const mesh of slot.batches)mesh.count=0;
    }
    for(const c of this.cars){
      const distance=c.position.distanceToSquared(eye);
      if(distance>(far+5)**2){c.detail=null;continue;}
      const slot=this.pool[c.model], {car,batches}=slot;
      if(distance<74*74 && car._lod.detailed && !car._lod.requested){
        car._lod.requested=true;
        setHeroBody(car,true);
      }
      this.bounds.center.copy(c.position);
      if(camera && !this.view.intersectsSphere(this.bounds)){c.detail=null;continue;}
      // Spatial easing keeps the blend stable when parked or reversing.
      // Limit sudden steps when a model finishes loading at close range.
      const d=Math.sqrt(distance)/this.reach;
      const target=1-T.MathUtils.smoothstep(d,64,108)+
        (car._heroLoading?0:1-T.MathUtils.smoothstep(d,17,34));
      const step=this.elapsed*4;
      c.detail=c.detail===null ? target : c.detail+T.MathUtils.clamp(target-c.detail,-step,step);
      if(c.detail>1 && car.group.visible)c.detail=1;
      if(c.detail>1){
        if(!slot.ready)prepareBody(slot);
        slot.coverage.value=c.detail-1;
        car.group.visible=true;
        car.position.copy(c.position);
        car.heading=c.heading;
        car.fwdSpeed=car.speed=c.speed;
        car.steer=c.turning?-.47:0;
        car._braking=c.pace<12;
        car.syncVisuals(this.elapsed);
      }
      if(c.detail<2){
        this.matrix.makeRotationY(c.heading).setPosition(c.position);
        if(c.detail<1)this.addInstance(batches[1],c.detail-1);
        if(c.detail>0)this.addInstance(batches[0],c.detail<=1?c.detail:c.detail-2);
      }
    }
    for(const slot of this.pool)for(const mesh of slot.batches){
      mesh.visible=mesh.count>0;
      if(mesh.visible){
        mesh.instanceMatrix.needsUpdate=true;
        mesh.geometry.attributes.bayWeight.needsUpdate=true;
      }
    }
    this.elapsed=0;
  }
  addInstance(mesh,weight){
    mesh.geometry.attributes.bayWeight.setX(mesh.count,weight);
    mesh.setMatrixAt(mesh.count++,this.matrix);
  }
  contact(car){
    let hit=0;
    const reach=(overhang[car.spec?.id]??2.3)-1.07;
    const sx=Math.sin(car.heading||0)*reach,sz=Math.cos(car.heading||0)*reach;
    for(const c of this.cars){
      const dx=car.position.x-c.position.x,dz=car.position.z-c.position.z;
      if(dx*dx+dz*dz>26)continue;
      // Check both bumpers and the middle against the traffic capsule.
      let x=0,z=0,min=2.13**2;
      for(let i=-1;i<=1;i++){
        const px=dx+sx*i,pz=dz+sz*i;
        const along=T.MathUtils.clamp(px*c.sin+pz*c.cos,-1.35,1.35);
        const ax=px-c.sin*along,az=pz-c.cos*along;
        if(ax*ax+az*az<min){min=ax*ax+az*az;x=ax;z=az;}
      }
      if(min>=2.13**2)continue;
      // A bumper that penetrated the other centreline has no unique
      // closest-point normal. Separate along the cars' centre difference.
      const l=Math.sqrt(min),centres=l<1e-5?Math.hypot(dx,dz):0;
      const nx=l>=1e-5?x/l:centres?dx/centres:c.cos;
      const nz=l>=1e-5?z/l:centres?dz/centres:-c.sin;
      const closing=-(car.vel.x*nx+car.vel.z*nz);
      const impact=c.speed*(c.sin*nx+c.cos*nz)+closing;
      car.position.x+=nx*(2.13-l);car.position.z+=nz*(2.13-l);
      if(impact>0){
        c.hold=1.35;c.pace=c.speed=0;
        if(closing>=0)stopCar(car);
        hit=Math.max(hit,impact);
      }
    }
    return hit;
  }
}
