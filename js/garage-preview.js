import * as THREE from 'three';
import { Car } from './car.js';
import { carById } from './cars.js';

import { setHeroBody } from './hero-body.js';

// Small reflection studio, created only when the garage is first shown.
function studio() {
  const canvas=document.createElement('canvas');
  canvas.width=512; canvas.height=256;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#172442'; ctx.fillRect(0,0,512,256);
  ctx.fillStyle='#040712'; ctx.fillRect(0,135,512,121);
  for(let i=0;i<4;i++) {
    ctx.fillStyle=i%2?'#a4eaff':'#fff6ea';
    ctx.fillRect(128*i+8,36,100,32);
    ctx.fillRect(128*i+24,85,12,58);
    ctx.fillRect(128*i+39,85,3,58);
  }
  const t=new THREE.CanvasTexture(canvas);
  t.mapping=THREE.EquirectangularReflectionMapping;
  t.colorSpace=THREE.SRGBColorSpace;
  return t;
}

export class GaragePreview {
  constructor(host, menu) {
    this.host=host; this.menu=menu; this.last=0; this.running=false;
    this.renderer=new THREE.WebGLRenderer({alpha:true,antialias:true});
    this.renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio,1.5),2));
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-hidden','true');
    host.prepend(this.renderer.domElement);
    this.scene=new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xccefff,0x51506a,1.55));
    const key=new THREE.DirectionalLight(0xffffff,2.2); key.position.set(3,7,4); this.scene.add(key);
    this.camera=new THREE.PerspectiveCamera(34,1,.1,30);
    const rim=new THREE.DirectionalLight(0x73daff,3.1);
    rim.position.set(-4,3,-4); this.scene.add(rim);
    this.host.querySelector('span')?.remove();
    this.reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
    this.tick=this.tick.bind(this);
    this.observer=new IntersectionObserver(entries=>{
      this.visible=entries[0].isIntersecting;
      this.requestDraw();
    });
    this.observer.observe(host);
    this.resize = new ResizeObserver(()=>this.requestDraw());
    this.resize.observe(host);
  }
  // Share the same car, context and canvas with the pause screen.
  place(stage,still) {
    this.still = still;
    if (this.host.parentNode !== stage) stage.append(this.host);
    this.requestDraw();
  }
  requestDraw() {
    if (!this.visible || this.running) return;
    this.running = true;
    this.frame = requestAnimationFrame(this.tick);
  }
  select(id,style) {
    const key=JSON.stringify([id,style]); if(key===this.selection) return;
    this.selection=key;
    if(this.car){this.scene.remove(this.car.group);this.car.dispose();}
    this.car=new Car({spec:carById(id),style}); this.scene.add(this.car.group);
    this.car.group.rotation.y=-.28;
    this.car.isPlayer=true;
    this.pendingBody=true;
    this.requestDraw();
    this.host.setAttribute('aria-label',`${carById(id).name} preview`);
  }
  tick(now) {
    if(!this.visible||this.menu.classList.contains('hidden')){this.running=false;return;}
    this.running=false;
    if (now-this.last<33 || document.hidden) { this.requestDraw(); return; }
    const dt=Math.min((now-this.last)/1000,.05); this.last=now;
    const width=this.host.clientWidth,height=this.host.clientHeight;
    if(!width||!height||!this.car) return;
    if(this.pendingBody) {
      this.scene.environment ??= studio();
      setHeroBody(this.car,true);
      this.pendingBody=false;
    }
    if(width!==this.width||height!==this.height||this.lastStill!==this.still){
      this.lastStill=this.still;
      this.width=width;this.height=height;this.renderer.setSize(width,height,false);
      this.camera.aspect=width/height;
      const distance=this.still ? Math.max(5.05,9.5/this.camera.aspect) : Math.max(6.1,10/this.camera.aspect);
      this.camera.position.set(.65,this.still ? .19 : .285,.76).setLength(distance);
      this.camera.position.y+=.39;
      this.camera.lookAt(0,.39,0);
      this.camera.updateProjectionMatrix();
    }
    if (this.still) this.car.group.rotation.y=-.32;
    else if(!this.reduced.matches) this.car.group.rotation.y+=dt*.22;
    if ((!this.still && !this.reduced.matches) || this.car._heroLoading) this.requestDraw();
    this.renderer.render(this.scene,this.camera);
  }
  dispose(){cancelAnimationFrame(this.frame);this.observer.disconnect();this.resize.disconnect();this.car?.dispose();this.scene.environment?.dispose();this.renderer.dispose();this.renderer.domElement.remove();}
}
