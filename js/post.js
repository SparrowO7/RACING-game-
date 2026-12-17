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
// Mixed and Full Ultra combine glow, tone mapping and colour correction in one
// pass at the selected scene resolution. Only the glow textures are smaller.

const CINEMATIC = {
  uniforms: {
    tDiffuse: { value: null },
    tGlow: { value: null },
    uTime: { value: 0 },
    uSpeed: { value: 0 },
    tWideGlow: { value: null },
    uGlowGain: { value: 0 },
    uNight: { value: 0 },
    uRes: { value: null },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tGlow, tWideGlow;
    uniform float uTime, uSpeed, uGlowGain, uNight;
    uniform vec2 uRes;
    varying vec2 vUv;
    void main() {
      #ifdef MIXED
        vec3 glow = mix(texture2D(tGlow, vUv).rgb, texture2D(tWideGlow, vUv).rgb, 0.45) * uGlowGain;
      #else
        // Match UnrealBloomPass additive blending (SRC_ALPHA, ONE) before ACES.
        vec4 composite = texture2D(tGlow, vUv);
        vec3 glow = composite.rgb * composite.a;
      #endif
      gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb + glow, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #ifdef ULTRA_GRADE
      float r = length(vUv - 0.5);
      vec3 col = gl_FragColor.rgb;
      // split-tone grade: cool shadows, warm highlights, then a soft S-curve
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(vec3(0.9, 1.0, 1.1), vec3(1.07, 1.0, 0.9), smoothstep(0.12, 0.8, l));
      col = clamp(col, 0.0, 1.0);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.3);
      col = max(mix(vec3(l), col, 1.12 + 0.1 * uNight), 0.0);
      // vignette tightens a little with speed
      float v = smoothstep(0.9, 0.28, r * (1.0 + 0.2 * uSpeed));
      col *= mix(0.58, 1.0, v);
      #ifdef MIXED
      col = mix(gl_FragColor.rgb, col, 0.5);
      #else
      // grain
      float g = fract(sin(dot(floor(vUv * uRes) + fract(uTime) * 97.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (g - 0.5) * (0.03 + 0.02 * uNight);
      #endif
      gl_FragColor = vec4(col, 1.0);
      #endif
    }`,
};

// Full Ultra keeps the original five glow scales, but never writes glow or
// display colour back into a multisampled HDR buffer. Only the scene needs MSAA.
function sharpPipeline(renderer, scenePass, target, bloom, grade, BloomPass, mixed) {
  const quad = bloom.fsQuad;
  grade.renderToScreen = true;
  const levels = mixed ? 2 : bloom.nMips;
  if (mixed) {
    // Read just the first two blurred levels directly, skipping the composite pass.
    grade.material.defines.MIXED = 1;
    grade.uniforms.tGlow.value = bloom.renderTargetsVertical[0].texture;
    grade.uniforms.tWideGlow.value = bloom.renderTargetsVertical[1].texture;
  } else {
    grade.uniforms.tGlow.value = bloom.renderTargetsHorizontal[0].texture;
  }
  for (const rt of [bloom.renderTargetBright, ...bloom.renderTargetsHorizontal, ...bloom.renderTargetsVertical]) {
    rt.depthBuffer = false;
  }

  function draw(material, dest) {
    quad.material = material;
    renderer.setRenderTarget(dest);
    quad.render(renderer);
  }

  return {
    setSize(w, h) {
      target.setSize(w, h);
      bloom.setSize(w, h);
    },
    render() {
      const previous = renderer.getRenderTarget();
      const clear = renderer.autoClear;
      try {
        scenePass.render(renderer, null, target);
        renderer.autoClear = false; // each subsequent triangle covers its whole target
        bloom.highPassUniforms.tDiffuse.value = target.texture;
        bloom.highPassUniforms.luminosityThreshold.value = bloom.threshold;
        draw(bloom.materialHighPassFilter, bloom.renderTargetBright);
        let input = bloom.renderTargetBright;
        for (let i = 0; i < levels; i++) {
          const blur = bloom.separableBlurMaterials[i];
          const u = blur.uniforms;
          u.colorTexture.value = input.texture;
          u.direction.value = BloomPass.BlurDirectionX;
          draw(blur, bloom.renderTargetsHorizontal[i]);
          u.colorTexture.value = bloom.renderTargetsHorizontal[i].texture;
          u.direction.value = BloomPass.BlurDirectionY;
          input = bloom.renderTargetsVertical[i];
          draw(blur, input);
        }
        if (!mixed) {
          const composite = bloom.compositeMaterial;
          composite.uniforms.bloomStrength.value = bloom.strength;
          composite.uniforms.bloomRadius.value = bloom.radius;
          draw(composite, bloom.renderTargetsHorizontal[0]);
        }
        grade.material.depthTest = grade.material.depthWrite = false;
        grade.render(renderer, null, target);
      } finally {
        renderer.autoClear = clear;
        renderer.setRenderTarget(previous);
      }
    },
  };
}

export async function createBloom(renderer, scene, opts = {}) {
  const base = '../vendor/addons/postprocessing/';
  const cinematic = !!opts.cinematic, mixed = !!opts.mixed;
  const sharp = cinematic || mixed;
  const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, { ShaderPass }, THREE] = await Promise.all([
    import(base + 'EffectComposer.js'),
    import(base + 'RenderPass.js'),
    import(base + 'UnrealBloomPass.js'),
    import(base + 'OutputPass.js'),
    sharp ? import(base + 'ShaderPass.js') : Promise.resolve({}),
    import('three'),
  ]);

  const size = renderer.getSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: mixed ? 0 : 4 });
  const renderPass = new RenderPass(scene, null);
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.6, 0.5, 0.85);

  const grade = sharp ? new ShaderPass(CINEMATIC) : null;
  if (cinematic) {
    grade.material.defines.ULTRA_GRADE = 1;
    grade.uniforms.uRes.value = size.clone();
  }
  const composer = sharp ? sharpPipeline(renderer, renderPass, target, bloom, grade, UnrealBloomPass, mixed)
    : new EffectComposer(renderer, target);
  if (!sharp) {
    composer.addPass(renderPass);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }
  const u = grade?.uniforms;
  let speed = 0;

  return {
    pass: bloom, mixed,
    cinematic,
    setSize(w, h) {
      const pr = renderer.getPixelRatio();
      if (sharp) composer.setSize(renderer.domElement.width, renderer.domElement.height);
      else {
        composer.setPixelRatio(pr);
        composer.setSize(w, h);
      }
      if (cinematic) u.uRes.value.set(w * pr, h * pr);
    },
    setNight(n) {
      bloom.strength = 0.2 + 0.4 * n + (cinematic ? 0.12 * n : 0);
      bloom.radius = 0.35 + 0.15 * n;
      bloom.threshold = 1.0 - 0.12 * n;
      // Keep daylight and sunset reflections local. Preserve the neon night mix.
      if (n < 1) {
        bloom.strength *= .55;
        bloom.radius = .24;
        bloom.threshold = 1.18;
      }
      // Full combines weights totalling 3 and multiplies by the resulting alpha.
      // Apply half that total gain to the two-layer approximation.
      if (mixed) u.uGlowGain.value = 0.5 * (3 * bloom.strength) ** 2;
      if (cinematic) u.uNight.value = n;
    },
    // 0..1 speed factor for the Ultra vignette.
    setSpeed(s) { speed = s; },
    render(camera, dt = 1 / 60) {
      renderPass.camera = camera;
      if (cinematic) {
        u.uTime.value = (u.uTime.value + dt) % 100;
        u.uSpeed.value += (speed - u.uSpeed.value) * Math.min(1, dt * 4);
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
