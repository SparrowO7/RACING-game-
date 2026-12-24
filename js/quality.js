// Graphics quality presets.
//
// The cost on a phone is almost entirely rendering, not simulation — five cars of physics
// is nothing, but a 2048px shadow map at devicePixelRatio 3 on a 1080p phone is asking
// the GPU to shade ~7M pixels a frame. These presets scale the things that actually move
// that number: render resolution, shadow resolution (or shadows at all), how much distant
// scenery exists, and the particle budget.
//
// Everything here is read at build/apply time, so switching quality never touches the
// physics or the game state.

export const QUALITY = {
  low: {
    id: 'low',
    name: 'Low',
    pixelRatio: 1.5,      // 1 is a blur on a 3x phone; auto resolution steps in if this is too much
    shadows: false,
    shadowMap: 512,
    skyline: 22,          // distant silhouette buildings
    stars: 220,
    treeStep: 5,          // sample every Nth centerline point for trees (higher = fewer)
    towerStep: 11,
    particles: 36,
    skidMarks: 90,
    lampStep: 16,         // street lamps along the circuit
    fogScale: 0.65,
    bloom: false,         // post-processing glow on lights and neon       // pull the far plane in so less has to be drawn
  },
  medium: {
    id: 'medium',
    name: 'Medium',
    pixelRatio: 1.5,
    shadows: true,
    shadowMap: 1024,
    skyline: 48,
    stars: 450,
    treeStep: 3,
    towerStep: 8,
    particles: 64,
    skidMarks: 170,
    lampStep: 13,
    fogScale: 0.85,
    bloom: true,
  },
  high: {
    id: 'high',
    name: 'High',
    pixelRatio: 1.5,
    shadows: true,
    shadowMap: 2048,
    skyline: 80,
    stars: 700,
    treeStep: 2,
    towerStep: 7,
    particles: 90,
    skidMarks: 260,
    lampStep: 11,
    fogScale: 1,
    bloom: true,
    heroBody: true,
  },
  // Laptop/desktop only: everything in High plus the cinematic layer — a wet, reflective
  // road, a brighter reflection environment, colour grading, vignette and film grain.
  ultra: {
    id: 'ultra',
    name: 'Ultra',
    pixelRatio: 1.75,
    shadows: true,
    shadowMap: 2048,
    skyline: 100,
    stars: 900,
    treeStep: 2,
    towerStep: 6,
    particles: 120,
    skidMarks: 320,
    lampStep: 9,
    fogScale: 1,
    bloom: true,
    heroBody: true,
    ultra: true,
  },
};

export const RENDER_MODES = ['fast', 'mixed', 'full'];
export const RESOLUTION_STEPS = [100, 85, 70, 60];

// Scale from the preset's maximum buffer each time, never from the last selection.
export function renderSize(w, h, ratio, percent) {
  const size = n => Math.max(1, Math.round(Math.floor(n * ratio) * percent / 100));
  return [size(w), size(h)];
}

export const QUALITY_LIST = [QUALITY.low, QUALITY.medium, QUALITY.high, QUALITY.ultra];

export function qualityById(id) { return QUALITY[id] || QUALITY.high; }

// Desktop starts at Ultra. Touch devices keep a smaller pixel budget.
export function detectQuality() {
  if (!window.matchMedia('(pointer: coarse)').matches) return 'ultra';
  const cores = navigator.hardwareConcurrency || 4;
  const w = window.screen.width, h = window.screen.height;
  const shortSide = Math.min(w, h);
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const megapixels = (w * dpr * h * dpr) / 1e6;

  return shortSide <= 500 || cores <= 6 || megapixels > 4.8 ? 'low' : 'medium';
}
