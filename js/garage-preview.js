import * as THREE from 'three';
import { Car } from './car.js';
import { carById } from './cars.js';

// One context for the garage, only rendering while visible. Selection uses the
// same Car builder as racing; previews never load the optional Ultra GLB.
export class GaragePreview {
  constructor(host, menu) {
    this.host=host; this.menu=menu; this.last=0; this.running=false;
    this.renderer=new THREE.WebGLRenderer({alpha:true,antialias:true});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.5));
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-hidden','true');
    host.prepend(this.renderer.domElement);
    this.scene=new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xccefff,0x51506a,3));
    const key=new THREE.DirectionalLight(0xffffff,4); key.position.set(3,7,4); this.scene.add(key);
    this.camera=new THREE.PerspectiveCamera(34,1,.1,30);
    this.camera.position.set(4.5,2.7,5.5); this.camera.lookAt(0,.8,0);
    this.reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
    this.tick=this.tick.bind(this);
    this.observer=new IntersectionObserver(entries=>{
      this.visible=entries[0].isIntersecting;
      if(this.visible&&!this.running){this.running=true;this.frame=requestAnimationFrame(this.tick);}
    });
    this.observer.observe(host);
  }
  select(id,style) {
    const key=JSON.stringify([id,style]); if(key===this.selection) return;
    this.selection=key;
    if(this.car){this.scene.remove(this.car.group);this.car.dispose();}
    this.car=new Car({spec:carById(id),style}); this.scene.add(this.car.group);
    this.car.group.rotation.y=-.4;
    this.host.setAttribute('aria-label',`${carById(id).name} rotating preview`);
  }
  tick(now) {
    if(!this.visible||this.menu.classList.contains('hidden')){this.running=false;return;}
    this.frame=requestAnimationFrame(this.tick);
    if(now-this.last<33||document.hidden) return;
    const dt=Math.min((now-this.last)/1000,.05); this.last=now;
    const width=this.host.clientWidth,height=this.host.clientHeight;
    if(!width||!height||!this.car) return;
    if(width!==this.width||height!==this.height){
      this.width=width;this.height=height;this.renderer.setSize(width,height,false);
      this.camera.aspect=width/height;this.camera.updateProjectionMatrix();
    }
    if(!this.reduced.matches)this.car.group.rotation.y+=dt*.35;
    this.renderer.render(this.scene,this.camera);
  }
  dispose(){cancelAnimationFrame(this.frame);this.observer.disconnect();this.car?.dispose();this.renderer.dispose();this.renderer.domElement.remove();}
}
