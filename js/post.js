// Bloom post-processing for single-view rendering on medium/high quality, plus a
// cinematic grading pass on Ultra.
//
// The addons are loaded lazily (dynamic import) so a missing file, an old GPU without
// half-float targets, or the headless test stubs simply fall back to plain rendering —
// the game never depends on this module working.
//
// Bloom is tuned by night level: at night the lamps, headlights, tail lights and neon
// get a soft glow; by day it is barely there, only catching the brightest highlights.
//
// The cinematic pass runs after OutputPass, on display-ready (sRGB 0..1) colour: radial
// speed blur, light chromatic fringing, a cool-shadow / warm-highlight grade, a gentle
// S-curve, vignette and film grain. One full-screen pass, ~10 texture taps.

const CINEMATIC = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uSpeed: { value: 0 },
    uNos: { value: 0 },
    uNight: { value: 0 },
    uRes: { value: null },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime, uSpeed, uNos, uNight;
    uniform vec2 uRes;
    varying vec2 vUv;
    void main() {
      vec2 c = vUv - 0.5;
      float r = length(c);
      // radial blur: centre stays sharp, edges smear outward with speed
      vec2 dir = c * (uSpeed * 0.035 + uNos * 0.03) * smoothstep(0.12, 0.7, r);
      vec3 col = vec3(0.0);
      for (int i = 0; i < 8; i++) col += texture2D(tDiffuse, vUv - dir * (float(i) / 7.0)).rgb;
      col /= 8.0;
      // chromatic fringing toward the edges
      float ca = (0.0012 + uSpeed * 0.0035) * r;
      col.r = mix(col.r, texture2D(tDiffuse, vUv + c * ca).r, 0.65);
      col.b = mix(col.b, texture2D(tDiffuse, vUv - c * ca).b, 0.65);
      col = clamp(col, 0.0, 1.0);
      // split-tone grade: cool shadows, warm highlights, then a soft S-curve
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(vec3(0.9, 1.0, 1.1), vec3(1.07, 1.0, 0.9), smoothstep(0.12, 0.8, l));
      col = clamp(col, 0.0, 1.0);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.3);
      col = max(mix(vec3(l), col, 1.12 + 0.1 * uNight), 0.0);
      // vignette tightens a little with speed
      float v = smoothstep(0.9, 0.28, r * (1.0 + 0.2 * uSpeed));
      col *= mix(0.58, 1.0, v);
      // grain
      float g = fract(sin(dot(floor(vUv * uRes) + fract(uTime) * 97.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (g - 0.5) * (0.03 + 0.02 * uNight);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export async function createBloom(renderer, scene, opts = {}) {
  const base = '../vendor/addons/postprocessing/';
  const cinematic = !!opts.cinematic;
  const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, { ShaderPass }, THREE] = await Promise.all([
    import(base + 'EffectComposer.js'),
    import(base + 'RenderPass.js'),
    import(base + 'UnrealBloomPass.js'),
    import(base + 'OutputPass.js'),
    cinematic ? import(base + 'ShaderPass.js') : Promise.resolve({}),
    import('three'),
  ]);

  const size = renderer.getSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  const renderPass = new RenderPass(scene, null);
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.6, 0.5, 0.85);
  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let grade = null;
  if (cinematic) {
    CINEMATIC.uniforms.uRes.value = new THREE.Vector2(size.x, size.y);
    grade = new ShaderPass(CINEMATIC);   // clones the uniforms
    composer.addPass(grade);
  }
  const u = grade?.uniforms;
  let speed = 0, nos = 0;

  return {
    pass: bloom,
    cinematic,
    setSize(w, h) {
      const pr = renderer.getPixelRatio();
      composer.setPixelRatio(pr);
      composer.setSize(w, h);
      u?.uRes.value.set(w * pr, h * pr);
    },
    setNight(n) {
      bloom.strength = 0.2 + 0.4 * n + (u ? 0.12 * n : 0);
      bloom.radius = 0.35 + 0.15 * n;
      bloom.threshold = 1.0 - 0.12 * n;
      if (u) u.uNight.value = n;
    },
    // 0..1 speed factor and nitrous on/off from the player's car (Ultra blur/vignette)
    setSpeed(s, n) { speed = s; nos = n ? 1 : 0; },
    render(camera, dt = 1 / 60) {
      renderPass.camera = camera;
      if (u) {
        u.uTime.value = (u.uTime.value + dt) % 100;
        u.uSpeed.value += (speed - u.uSpeed.value) * Math.min(1, dt * 4);
        u.uNos.value += (nos - u.uNos.value) * Math.min(1, dt * 5);
      }
      composer.render(dt);
    },
    dispose() {
      composer.dispose?.();
      bloom.dispose?.();
      grade?.dispose?.();
      target.dispose();
    },
  };
}
