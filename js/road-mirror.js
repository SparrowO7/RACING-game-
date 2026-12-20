import * as THREE from 'three';

// An unlit proxy scene shares GPU buffers with the city. It has no cars,
// shadow maps or post passes, and needs at most four batches per view.
export class RoadMirror {
  constructor(city, track, ultra) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x11192b);
    this.scene.fog = new THREE.Fog(0x11192b, 55, 230);
    this.camera = new THREE.PerspectiveCamera();
    this.matrix = new THREE.Matrix4();
    this.look = new THREE.Vector3();
    this.lastRotation = new THREE.Quaternion();
    this.reused = 12;
    this.up = new THREE.Vector3(0,1,0);
    this.strength = {value:0};
    this.target = new THREE.WebGLRenderTarget(ultra ? 512 : 384, ultra ? 288 : 216);
    this.materials = [];
    for(const mesh of city.children) {
      if(!mesh.userData.reflectCity) continue;
      const mat = mesh.material;
      let proxy = mat;
      if(mat.emissiveMap) {
        proxy = new THREE.MeshBasicMaterial({map:mat.emissiveMap, color:0xb6c2df});
        this.materials.push(proxy);
      }
      this.scene.add(new THREE.Mesh(mesh.geometry,proxy));
    }
    for(const mat of track._roadMats) {
      mat.customProgramCacheKey = () => 'wetCity1';
      mat.onBeforeCompile = shader => {
        shader.uniforms.streetVP={value:this.matrix};
        shader.uniforms.streetMap={value:this.target.texture};
        shader.uniforms.wetAmount=this.strength;
        shader.vertexShader = 'uniform mat4 streetVP; varying vec4 streetClip;\n'+shader.vertexShader.replace(
          '#include <project_vertex>',
          '#include <project_vertex>\n streetClip=streetVP*modelMatrix*vec4(transformed,1.0);');
        shader.fragmentShader = 'uniform sampler2D streetMap; uniform float wetAmount; varying vec4 streetClip;\n'+shader.fragmentShader.replace(
          '#include <opaque_fragment>', `
          #ifdef USE_ROUGHNESSMAP
            if(wetAmount>0. && streetClip.w>0.1){
              vec2 coord=streetClip.xy/streetClip.w*.5+.5;
              vec2 border=min(coord,1.-coord);
              float mask=smoothstep(.0,.065,min(border.x,border.y));
              float pool=1.-smoothstep(.15,.64,roughnessFactor);
              // Stretch glints along the view and break their edges with road grain.
              // Reuse full-resolution asphalt grain instead of filtering a
              // second, heavily tiled roughness sample at grazing angles.
              float grain=clamp((sampledDiffuseColor.g-.09)*5.,-.45,.40);
              coord+=vec2(grain*.009,grain*.028+(pool-.5)*.013);
              vec2 smear=vec2(.001,.005+.013*(1.-pool));
              vec3 neon=texture2D(streetMap,coord).rgb*.50+
                .25*(texture2D(streetMap,coord+smear).rgb+texture2D(streetMap,coord-smear).rgb);
              float grazing=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
              float film=mask*wetAmount*(.16+.49*pool+.18*grazing);
              outgoingLight=outgoingLight*(1.-.38*film)+neon*film;
            }
          #endif
          #include <opaque_fragment>`);
      };
    }
  }
  capture(renderer,cam,y,amount) {
    this.strength.value=amount;
    if(!amount)return;
    const m=this.camera;
    // The mirror contains static facades only. Reuse the matching VP and texture.
    if (this.reused < 12 && m.position.x === cam.position.x &&
        m.position.z === cam.position.z && m.position.y === 2*y-cam.position.y &&
        this.lastRotation.equals(cam.quaternion) && m.projectionMatrix.equals(cam.projectionMatrix)) {
      this.reused++;
      return;
    }
    this.reused=0;
    this.lastRotation.copy(cam.quaternion);
    m.position.copy(cam.position);
    m.position.y=2*y-cam.position.y;
    cam.getWorldDirection(this.look);
    this.look.y*=-1;
    m.up.copy(this.up).applyQuaternion(cam.quaternion);
    m.up.y*=-1;
    m.lookAt(this.look.add(m.position));
    m.projectionMatrix.copy(cam.projectionMatrix);
    m.updateMatrixWorld();
    this.matrix.multiplyMatrices(m.projectionMatrix,m.matrixWorldInverse);
    const old=renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(this.target);
      renderer.render(this.scene,m);
    } finally { renderer.setRenderTarget(old); }
  }
  dispose(){
    this.target.dispose();
    for(const mat of this.materials) mat.dispose();
    this.scene.clear();
  }
}
