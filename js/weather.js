// GPU rain: one LineSegments draw call. Drops live in a box that wraps around whichever
// camera is rendering (onBeforeRender), so split-screen gets rain for both views and the
// CPU does nothing per drop.
import * as THREE from 'three';

const BOX = new THREE.Vector3(70, 36, 70);
const VEL = new THREE.Vector3(1.6, -26, 0.9);

export class Rain {
  constructor(scene, count = 2400) {
    const pos = new Float32Array(count * 2 * 3), end = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const x = Math.random() * BOX.x, y = Math.random() * BOX.y, z = Math.random() * BOX.z;
      pos.set([x, y, z, x, y, z], i * 6);
      end[i * 2] = 0; end[i * 2 + 1] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    this.offset = new THREE.Vector3();
    this.uniforms = {
      uOffset: { value: this.offset },
      uCam: { value: new THREE.Vector3() },
      uBox: { value: BOX.clone() },
      uDir: { value: VEL.clone().normalize() },
      uLen: { value: 0.9 },
      uColor: { value: new THREE.Color(0xaabbdd) },
      uOpacity: { value: 0.0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        uniform vec3 uOffset, uCam, uBox, uDir;
        uniform float uLen;
        attribute float aEnd;
        varying float vA;
        void main() {
          vec3 w = uCam + mod(position + uOffset - uCam, uBox) - uBox * 0.5;
          w -= uDir * uLen * aEnd;
          float d = length(w - uCam);
          vA = (1.0 - aEnd) * smoothstep(34.0, 6.0, d) * smoothstep(0.6, 2.5, d);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vA;
        void main() { gl_FragColor = vec4(uColor, vA * uOpacity); }`,
    });
    this.mesh = new THREE.LineSegments(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
    this.mesh.onBeforeRender = (_r, _s, camera) => this.uniforms.uCam.value.copy(camera.position);
    this.target = 0;
    scene.add(this.mesh);
  }

  // intensity 0..1; fades in/out smoothly in update().
  setIntensity(v) { this.target = v; }

  update(dt, speed = 0) {
    this.uniforms.uLen.value = .9 + 1.45 * Math.min(1, speed / 70);
    const u = this.uniforms.uOpacity;
    u.value += (this.target - u.value) * Math.min(1, dt * 1.5);
    this.mesh.visible = u.value > 0.01;
    if (!this.mesh.visible) return;
    this.offset.addScaledVector(VEL, dt);
    this.offset.set(
      ((this.offset.x % BOX.x) + BOX.x) % BOX.x,
      ((this.offset.y % BOX.y) + BOX.y) % BOX.y,
      ((this.offset.z % BOX.z) + BOX.z) % BOX.z,
    );
  }

  dispose() {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
