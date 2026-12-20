import * as THREE from 'three';

// Pack active billboards into two draws, independent of pool size.
function makeBatch(scene, max, hot) {
  const geo = new THREE.InstancedBufferGeometry();
  const disk = new THREE.CircleGeometry(.5, 10);
  geo.setIndex(disk.index);
  geo.setAttribute('position', disk.attributes.position);
  const attr = name => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(max*4), 4);
    geo.setAttribute(name, a.setUsage(THREE.DynamicDrawUsage));
    return a;
  };
  const center = attr('centerSize'), tint = attr('tintAlpha'), motion = attr('motion');
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    blending: hot ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: `
      attribute vec4 centerSize, tintAlpha, motion;
      varying vec2 local;
      varying vec4 ink;
      void main(){
        vec4 p=modelViewMatrix*vec4(centerSize.xyz,1.);
        local=position.xy*2.;
        vec2 offset=position.xy;
        if(motion.w>0.){
          vec2 v=(mat3(modelViewMatrix)*motion.xyz).xy;
          vec2 dir=length(v)>.01?normalize(v):vec2(1.,0.);
          offset=mat2(dir,vec2(-dir.y,dir.x))*vec2(offset.x*1.55,offset.y*.26);
        }
        p.xy+=offset*min(centerSize.w,max(0.,-.35*p.z));
        ink=tintAlpha;
        ink.a*=smoothstep(.45,2.,-p.z);
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader: `
      varying vec2 local;
      varying vec4 ink;
      void main(){
        float a=max(0.,1.-dot(local,local));
        gl_FragColor=vec4(ink.rgb,ink.a*a*a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = hot ? 2 : 1;
  scene.add(mesh);
  return {mesh, center, tint, motion, count:0};
}

export class Particles {
  constructor(scene, max = 90) {
    this.batches = [makeBatch(scene,max,false), makeBatch(scene,max,true)];
    this.pool = Array.from({length:max}, () => ({color:new THREE.Color()}));
    this.active = [];
  }
  emit(x,y,z,o={}) {
    const s=this.pool.pop();
    if (!s) return;
    s.x=x; s.y=y; s.z=z;
    s.vx=o.vx??0; s.vy=o.vy??.6; s.vz=o.vz??0;
    s.life=s.duration=o.life??.7;
    s.base=o.opacity??.5; s.size=o.scale??.5; s.grow=o.grow??2;
    s.batch=this.batches[o.kind ? 1 : 0];
    s.spark=o.kind==='spark';
    s.color.setHex(o.color??0xcccccc).multiplyScalar(o.kind ? 2 : 1);
    this.active.push(s);
  }
  update(dt) {
    for (const b of this.batches) b.count=0;
    for (let i=this.active.length-1;i>=0;i--) {
      const s=this.active[i];
      s.life-=dt;
      if (s.life<=0) {
        this.active[i]=this.active[this.active.length-1];
        this.active.pop();
        this.pool.push(s);
        continue;
      }
      if (s.spark) s.vy-=dt*9.8;
      s.x+=s.vx*dt; s.y+=s.vy*dt; s.z+=s.vz*dt;
      const k=s.life/s.duration, b=s.batch, j=b.count++;
      b.center.setXYZW(j,s.x,s.y,s.z,s.size+(1-k)*s.grow);
      b.tint.setXYZW(j,s.color.r,s.color.g,s.color.b,s.base*k);
      b.motion.setXYZW(j,s.vx,s.vy,s.vz,s.spark?1:0);
    }
    for (const b of this.batches) {
      b.mesh.geometry.instanceCount=b.count;
      b.mesh.visible=b.count>0;
      if (b.count) b.center.needsUpdate=b.tint.needsUpdate=b.motion.needsUpdate=true;
    }
  }
  clear() {
    while(this.active.length) this.pool.push(this.active.pop());
    for (const b of this.batches) b.mesh.visible=false;
  }
  dispose() {
    this.clear();
    for (const {mesh} of this.batches) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.pool.length=0;
  }
}


export class SkidMarks {
  constructor(scene, max = 260) {
    this.max = max;
    this.idx = 0;
    const geo = new THREE.PlaneGeometry(0.34, 0.95);
    const mat = new THREE.MeshBasicMaterial({ color: 0x0b0b0f, transparent: true, opacity: 0.5, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.frustumCulled = false;
    const hide = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < max; i++) this.mesh.setMatrixAt(i, hide);
    this.mesh.instanceMatrix.needsUpdate = true;
    scene.add(this.mesh);

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    this._up = new THREE.Vector3(0, 1, 0);
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3(1, 1, 1);
  }

  add(x, z, heading, y = 0) {
    this._q.setFromAxisAngle(this._up, heading).multiply(this._flat);
    this._p.set(x, y + 0.04, z);
    this._m.compose(this._p, this._q, this._s);
    this.mesh.setMatrixAt(this.idx, this._m);
    this.idx = (this.idx + 1) % this.max;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    const hide = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.max; i++) this.mesh.setMatrixAt(i, hide);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.idx = 0;
  }

  dispose() {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
