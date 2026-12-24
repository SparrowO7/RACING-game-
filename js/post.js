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
    uBay: { value: 0 },
    uLines: { value: 0 }, uHit: { value: 0 }, uBoost: { value: 0 },
    uRes: { value: null },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tGlow, tWideGlow;
    uniform float uTime, uSpeed, uGlowGain, uNight, uBay, uLines, uHit, uBoost;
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
  // true blacks at night, so the lights have something to stand against
  col = max(col - 0.02 * uNight, 0.0) / (1.0 - 0.02 * uNight);
      // split-tone grade: cool shadows, warm highlights, then a soft S-curve
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(vec3(0.9, 1.0, 1.1), vec3(1.07, 1.0, 0.9), smoothstep(0.12, 0.8, l));
      col = clamp(col, 0.0, 1.0);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.3);
      col = max(mix(vec3(l), col, 1.12 + 0.1 * uNight - .23*uBay), 0.0);
      // vignette tightens a little with speed
      float v = 1.0 - smoothstep(0.28, 0.9, r * (1.0 + 0.2 * uSpeed));
      col *= mix(0.58, 1.0, v);
      col += (1.-v)*(uHit*vec3(.095,.028,.012)+uBoost*vec3(.01,.07,.1));
      if (uLines>0. && r>.34) {
        vec2 d=vUv-.5;
        float ray=atan(d.y,d.x)*37.;
        float trail=fract(r*3.-uTime*2.7+sin(floor(ray)*137.));
        float line=1.-smoothstep(.0,.09,abs(fract(ray)-.5));
        col+=vec3(.45,.83,1.)*uLines*line*trail*trail*smoothstep(.34,.68,r)*.31;
      }
      #ifdef MIXED
      col = mix(gl_FragColor.rgb, col, 0.5);
      #else
      // grain
      float g = fract(sin(dot(floor(vUv * uRes) + fract(uTime) * 97.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (g - 0.5) * (0.03 + 0.02 * uNight - .032*uBay);
      #endif
      gl_FragColor = vec4(col, 1.0);
      #endif
    }`,
};

// The bright texture already contains only low-frequency glow. Bound its
// area independently of the scene, including ultrawide and high-DPI displays.
function sizeGlow(bloom, w, h, compact) {
  const budget = compact ? 960 * 540 : 1440 * 810;
  const scale = Math.min(1, Math.sqrt(budget / (w*h)));
  bloom.setSize(Math.max(2, Math.round(w*scale)), Math.max(2, Math.round(h*scale)));
}

// Each pair of adjacent Gaussian taps can share a bilinear fetch at
// texel centres. Downsampling horizontal passes still need the full kernel.
function pairedBlur(blur) {
  const weights = blur.uniforms.gaussianCoefficients.value;
  const sum = weights.reduce((a,b) => a + 2*b, -weights[0]);
  const taps = [];
  for (let i=1; i<weights.length; i+=2) {
    const far = weights[i+1] || 0, pair = weights[i]+far;
    taps.push(`d = invSize * direction * ${(i+far/pair).toFixed(9)};
      color += (texture2D(colorTexture, vUv+d).rgb + texture2D(colorTexture, vUv-d).rgb) * ${(pair/sum).toFixed(9)};`);
  }
  blur.fragmentShader = `
    varying vec2 vUv;
    uniform sampler2D colorTexture;
    uniform vec2 invSize, direction;
    void main() {
      vec2 d;
      vec3 color = texture2D(colorTexture, vUv).rgb * ${(weights[0]/sum).toFixed(9)};
      ${taps.join('\n')}
      gl_FragColor = vec4(color, 1.);
    }`;
  return blur;
}

// Full Ultra keeps the original five glow scales, but never writes glow or
// display colour back into a multisampled HDR buffer. Only the scene needs MSAA.
function sharpPipeline(renderer, scenePass, target, bloom, grade, BloomPass, mixed, compact) {
  const quad = bloom.fsQuad;
  grade.renderToScreen = true;
  const levels = mixed ? 2 : bloom.nMips;
  const vertical = bloom.separableBlurMaterials.slice(0, levels).map((blur, i) => {
    if (!i) return pairedBlur(blur);
    const copy = pairedBlur(blur.clone());
    copy.uniforms = blur.uniforms; // includes invSize after resize
    return copy;
  });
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
    dispose() {
      for (let i=1; i<levels; i++) vertical[i].dispose();
    },
    setSize(w, h) {
      target.setSize(w, h);
      sizeGlow(bloom,w,h,compact);
    },
    render(probe) {
      const previous = renderer.getRenderTarget();
      const clear = renderer.autoClear;
      try {
        // Three r160 resolves a multisampled depth buffer by default.
        // Keep depth testing during the scene, discard depth before resolve:
        // every subsequent pass samples only colour. Resize resets properties.
        if (target.samples && renderer.capabilities?.isWebGL2 && renderer.properties) {
          renderer.properties.get(target).__ignoreDepthValues = true;
        }
        scenePass.render(renderer, null, target);
        probe?.section('bloom');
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
          draw(vertical[i], input);
        }
        if (!mixed) {
          const composite = bloom.compositeMaterial;
          composite.uniforms.bloomStrength.value = bloom.strength;
          composite.uniforms.bloomRadius.value = bloom.radius;
          draw(composite, bloom.renderTargetsHorizontal[0]);
        }
        probe?.section('grade');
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
  const compact = mixed || (cinematic && !!opts.compactGlow);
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
  // Soft threshold on the brightest channel, so coloured neon glows as evenly
  // as white signs do and nothing pops in and out of the glow.
  bloom.highPassUniforms.smoothWidth.value = 0.3;
  const highPass = bloom.materialHighPassFilter;
  highPass.fragmentShader = highPass.fragmentShader.replace(
    'dot( texel.xyz, luma )', 'max( texel.r, max( texel.g, texel.b ) )');

  const grade = sharp ? new ShaderPass(CINEMATIC) : null;
  if (cinematic) {
    grade.material.defines.ULTRA_GRADE = 1;
    grade.uniforms.uRes.value = size.clone();
  }
  const composer = sharp ? sharpPipeline(renderer, renderPass, target, bloom, grade, UnrealBloomPass, mixed, compact)
    : new EffectComposer(renderer, target);
  if (!sharp) {
    composer.addPass(renderPass);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }
  const u = grade?.uniforms;
  let speed = 0;

  return {
    pass: bloom, mixed, compact,
    cinematic,
    setSize(w, h) {
      const pr = renderer.getPixelRatio();
      if (sharp) composer.setSize(renderer.domElement.width, renderer.domElement.height);
      else {
        composer.setPixelRatio(pr);
        composer.setSize(w, h);
        sizeGlow(bloom, w*pr, h*pr, false);
      }
      if (cinematic) u.uRes.value.set(w * pr, h * pr);
    },
    setNight(n,bay=false) {
      if(u) {
        u.uBay.value=bay?n:0;
        u.uLines.value=u.uHit.value=u.uBoost.value=0;
      }
      // The glow added to the frame is (3 * strength) squared: 0.26 gives 0.6x.
      bloom.strength = 0.26;
      bloom.radius = 0.35;
      bloom.threshold = 1.0;
      // Keep daylight and sunset reflections local. Preserve the neon night mix.
      if (n < 1) {
        bloom.strength = .55 * (0.2 + 0.4 * n);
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
    setLines(s) { if (u) u.uLines.value=s; },
    pulse(kind,level) {
      if (u) (kind==='hit'?u.uHit:u.uBoost).value=level;
    },
    render(camera, dt = 1 / 60, probe) {
      renderPass.camera = camera;
      if (cinematic) {
        u.uHit.value *= Math.exp(-dt*10);
        u.uBoost.value *= Math.exp(-dt*6);
        u.uTime.value = (u.uTime.value + dt) % 100;
        u.uSpeed.value += (speed - u.uSpeed.value) * Math.min(1, dt * 4);
      }
      if (sharp) composer.render(probe);
      else composer.render(dt);
    },
    dispose() {
      composer.dispose?.();
      bloom.materialHighPassFilter.dispose();
      bloom.dispose?.();
      grade?.dispose?.();
      target.dispose();
    },
  };
}
