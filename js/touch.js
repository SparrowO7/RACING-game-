// Touch controls for phones and tablets.
//
// Exposes exactly the same interface as HumanController — throttle / brake / steer /
// handbrake / nos / slowmo plus the edge-triggered shift and reset flags — so physics.js
// and game.js never learn that a touch device is driving.
//
// Layout, for a phone held in landscape:
//   bottom-left   round steering wheel (drag, or tilt when gyro mode is on)
//   bottom-right  ACCEL, with BRAKE beside it
//   top-right     NITRO, where a thumb can reach it without leaving the wheel
//   top-right     small TILT and AUTO/MAN toggles, plus RESET
//
// Tilt mode reads deviceorientation. Which axis means "steer" depends on how the device
// is rotated, so the live screen orientation angle picks the axis and the neutral point is
// calibrated the moment the player enables it — nobody holds a phone perfectly flat.

import { haptic } from './haptics.js';

const TILT_RANGE = 26;      // degrees of tilt for full lock
const TILT_DEADZONE = 2.5;  // degrees ignored around the calibrated centre (hand shake)
const TILT_CENTRE_MS = 300; // average this long to find the centre, not one reading
const TILT_TIMEOUT = 1400;  // ms to wait for a first sensor reading before giving up

// Project gravity onto the screen before measuring roll. The Euler angles
// can flip at vertical while these components stay continuous.
export function lateralTilt(beta, gamma, angle) {
  if (![beta, gamma, angle].every(Number.isFinite)) return null;
  const toRad = Math.PI / 180;
  const b = beta * toRad, g = gamma * toRad, rad = normalizeAngle(angle) * toRad;
  const x = Math.cos(b) * Math.sin(g), y = Math.sin(b);
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const side = x * cos + y * sin;
  const down = Math.abs(y * cos - x * sin);
  const roll = Math.atan2(side, down);
  // Near flat, screen-down gravity is too weak for reliable wheel steering.
  // Fade into sideways lean, with zero slope at both ends of the blend.
  if (down >= 0.27) return roll / toRad;
  const lean = Math.asin(Math.max(-1, Math.min(1, side)));
  const t = Math.max(0, (down - 0.06) / (0.27 - 0.06));
  return (lean + (roll - lean) * t * t * (3 - 2 * t)) / toRad;
}

export function normalizeAngle(angle) { return ((angle + 180) % 360 + 360) % 360 - 180; }

export function tiltSteering(raw, zero, invert = false, range = TILT_RANGE) {
  if (![raw, zero].every(Number.isFinite)) return 0;
  let delta = normalizeAngle(raw - zero);
  delta = Math.sign(delta) * Math.max(0, Math.abs(delta) - TILT_DEADZONE);
  if (delta === 0) return 0;
  const value = Math.max(-1, Math.min(1, delta / (range - TILT_DEADZONE)));
  const response = Math.sign(value) * Math.abs(value) ** 1.1; // nearly linear: calm centre, full lock at range
  return invert ? response : -response; // physics: left positive, right negative; invert once
}

export function dragSteering(deltaX, wheelWidth) {
  const travel = Math.max(48, Math.min(90, wheelWidth * 0.42));
  if (Math.abs(deltaX) <= 3) return 0;
  const amount = Math.min(1, (Math.abs(deltaX)-3)/(travel-3));
  return -Math.sign(deltaX) * amount * (.72 + .28 * amount);
}

// The screen's rotation, preferring the modern API and falling back to the deprecated one.
export function screenAngle() {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  if (typeof window !== 'undefined' && typeof window.orientation === 'number') return window.orientation;
  return 0;
}

// Why tilt steering cannot run here, or null if it can. Device-motion sensors are gated
// behind a secure context in Chrome, so a LAN address like http://192.168.x.x silently
// delivers no events at all — the most likely reason tilt "does nothing" in testing.
export function tiltBlockedReason() {
  if (typeof window === 'undefined') return 'no window';
  if (!window.DeviceOrientationEvent) return 'sensor not supported';
  if (!window.isSecureContext) return 'needs HTTPS';
  return null;
}

// Phones ask for more lock than a keyboard, so a press or a tilt is felt at once.
const STEER_BOOST = 1.4;
const TILT_BOOST = 1.2; // tilt is already proportional, so it needs less than the arrows

export class TouchControls {
  constructor(opts = {}) {
    this.autoShift = opts.autoShift !== false;
    this._onGear = opts.onGear;
    this._left = this._right = false;
    this._range = TILT_RANGE;
    this.tiltEnabled = false;

    this._steer = 0;
    this._dragSteer = 0;
    this._tiltSteer = 0;
    this._throttle = 0;
    this._brake = 0;
    this._handbrake = false;
    this._nos = false;
    this._resetEdge = false;
    this._shiftUpEdge = false;
    this._shiftDownEdge = false;

    this._steerPointer = null;
    this._steerOrigin = 0;
    this._buttons = new Map();
    this._tiltZero = null;
    this._tiltInvert = false;
    this._tiltSeen = false;
    this._tiltTimer = null;
    this._active = true;
    this._tiltPending = false;
    this._tiltGeneration = 0;
    this._lastTiltTime = 0;
    this._orientation = screenAngle();

    this._root = this._build();
    document.body.appendChild(this._root);
    this._bind();
    this.setAutoShift(this.autoShift);
    // Buttons are the default. The old 'nsr.touch' key was written at every
    // start-up, so it never recorded a real choice and is ignored.
    let arrows = true;
    try {
      arrows = localStorage.getItem('nsr.touchLayout') !== 'wheel';
      this._range = Number(localStorage.getItem('nsr.tiltRange')) || TILT_RANGE;
    } catch {}
    this.setArrows(arrows);
    this.setRange(this._range);
  }

  _build() {
    const root = document.createElement('div');
    root.id = 'touch-ui';
    root.innerHTML = `
      <div class="t-wheel" data-role="steer" aria-label="Steering wheel: drag left or right" title="Drag left or right to steer">
        <div class="t-wheel-dial">
          <div class="t-wheel-rim"></div>
          <div class="t-wheel-spoke"></div>
          <div class="t-wheel-hub"></div>
        </div>
      </div>

      <div class="t-arrows">
        <button class="t-btn t-left" data-btn="left" aria-label="Steer left"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M26 4 10 20l16 16h9L19 20 35 4Z"/><path opacity=".42" d="M14 5 0 20l14 15h5L5 20 19 5Z"/></svg></button>
        <button class="t-btn t-right" data-btn="right" aria-label="Steer right"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M26 4 10 20l16 16h9L19 20 35 4Z"/><path opacity=".42" d="M14 5 0 20l14 15h5L5 20 19 5Z"/></svg></button>
      </div>
      <button class="t-btn t-drift" data-btn="handbrake"><svg viewBox="0 0 40 40" aria-hidden="true"><g transform="rotate(-12 20 14)"><path fill-rule="evenodd" d="M7 11l4-8h18l4 8 4 4v9h-6v-3H9v3H3v-9Zm4 0h18l-2-5H13Zm-4 4v3h6v-3Zm20 0v3h6v-3Z"/></g><path d="M9 28q10 2 1 6l-4 3m23-12q-9 4 0 7l5 4" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg><span>HANDBRAKE</span></button>
      <button class="t-nitro" data-btn="nos"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M21 1h12L22 16h11L10 39l6-17H6Z"/><path d="M4 9h10l-2 3H4zm22 19h10v3H23Z" opacity=".55"/></svg><span>NITRO</span></button>

      <div class="t-toggles">
        <button class="t-mini t-tilt" data-btn="tilt">TILT</button>
        <button class="t-mini t-gear" data-btn="gearToggle">AUTO</button>
        <button class="t-mini" data-btn="reset">RESET</button>
        <button class="t-mini t-shift-up" data-btn="shiftUp" hidden>GEAR ▲</button>
      </div>

      <div class="t-pedals">
        <button class="t-btn t-brake" data-btn="brake" aria-label="Brake and reverse"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M6 7h28l4 5-3 19H5L2 12Zm3 5-1 3h24l-1-3Zm0 6v3h22v-3Zm1 6v3h20v-3Z" fill-rule="evenodd"/></svg><i>BRAKE</i></button>
        <button class="t-btn t-accel" data-btn="throttle" aria-label="Accelerate"><svg viewBox="0 0 40 40" aria-hidden="true"><path fill-rule="evenodd" d="M15 2h15l3 4-6 29-3 3H8L6 34l6-29Zm1 5-1 3h13l1-3Zm-1 6-1 3h13l1-3Zm-1 6-1 3h13l1-3Zm-1 6-1 3h13l1-3Zm-1 6-1 3h13l1-3Z"/></svg><i>GAS</i></button>
      </div>`;

    this._dial = root.querySelector('.t-wheel-dial');
    this._wheel = root.querySelector('.t-wheel');
    this._gearBtn = root.querySelector('.t-gear');
    this._tiltBtn = root.querySelector('.t-tilt');
    this._invertBtn = document.getElementById('invert-tilt');
    this._calibrateBtn = document.getElementById('center-tilt');
    this._shiftUpBtn = root.querySelector('.t-shift-up');
    return root;
  }

  _setSteer(value) {
    this._steer = Math.max(-1, Math.min(1, value));
    // the dial turns the way the wheel would: steer is +1 for left, so negate for CSS
    this._dial.style.transform = `rotate(${-this._steer * 115}deg)`;
  }

  _bind() {
    // --- drag steering on the wheel ---
    const onDown = (e) => {
      if (!this._active || this._steerPointer !== null || e.button > 0) return;
      this._steerPointer = e.pointerId;
      this._steerOrigin = e.clientX;
      this._steerWidth = this._wheel.getBoundingClientRect().width;
      this._wheel.setPointerCapture(e.pointerId);
      this._wheel.classList.add('active');
      this._setSteer(0);
      e.preventDefault();
    };
    const onMove = (e) => {
      if (e.pointerId !== this._steerPointer) return;
      this._dragSteer = dragSteering(e.clientX - this._steerOrigin, this._steerWidth);
      this._setSteer(this._dragSteer);
      e.preventDefault();
    };
    const onUp = (e) => {
      if (e.pointerId !== this._steerPointer) return;
      this._steerPointer = null;
      if (this._wheel.hasPointerCapture(e.pointerId)) this._wheel.releasePointerCapture(e.pointerId);
      this._dragSteer = 0;
      this._setSteer(this._tiltSteer);
      this._wheel.classList.remove('active');
    };

    this._wheel.addEventListener('pointerdown', onDown);
    this._wheel.addEventListener('pointermove', onMove);
    this._wheel.addEventListener('pointerup', onUp);
    this._wheel.addEventListener('pointercancel', onUp);
    this._wheel.addEventListener('lostpointercapture', onUp);
    this._wheelHandlers = { onDown, onMove, onUp };

    // --- buttons ---
    // Pointer capture keeps a button held even when the thumb slides off it, which on a
    // phone happens constantly; losing throttle mid-corner because of that is miserable.
    this._btnHandlers = [];
    for (const btn of this._root.querySelectorAll('[data-btn]')) {
      const kind = btn.dataset.btn;
      const steering = kind === 'left' || kind === 'right';
      const slide = (e) => this._slideSteer(e);
      const down = (e) => {
        if (!this._active || e.button > 0) return;
        btn.setPointerCapture(e.pointerId);
        btn.classList.add('held');
        this._buttons.set(e.pointerId, btn);
        // Non-mouse activation starts on pointerup for permission prompts.
        if (kind !== 'tilt') this._press(kind, true);
        e.preventDefault();
      };
      const up = (e) => {
        const current = this._buttons.get(e.pointerId);
        if (current !== btn) {
          // The thumb slid to the other arrow while this one kept the capture.
          if (steering && current) this._releaseSteer(e.pointerId, current);
          return;
        }
        this._buttons.delete(e.pointerId);
        if (btn.hasPointerCapture(e.pointerId)) btn.releasePointerCapture(e.pointerId);
        if (![...this._buttons.values()].includes(btn)) {
          btn.classList.remove('held');
          if (kind === 'tilt' && e.type === 'pointerup') this.toggleTilt();
          else this._press(kind, false);
        }
      };
      btn.addEventListener('pointerdown', down);
      if (steering) btn.addEventListener('pointermove', slide);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
      btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
      this._btnHandlers.push({ btn, down, up, slide });
    }

    this._onTilt = (e) => this._handleTilt(e);
    this._onBlur = () => this.release();
    this._onVisibility = () => { if (document.hidden) this.release(); };
    this._onOrientation = () => { this._orientation = screenAngle(); this.release(); this.calibrateTilt(); };
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', this._onVisibility);
    window.addEventListener('orientationchange', this._onOrientation);
    screen.orientation?.addEventListener('change', this._onOrientation);
  }

  _press(kind, isDown) {
    if (isDown && kind !== 'tilt') haptic('tap');
    switch (kind) {
      case 'left': case 'right':
        if (kind === 'left') this._left = isDown;
        else this._right = isDown;
        this._setSteer(this._left || this._right ? Number(this._left)-Number(this._right) : this._tiltSteer);
        break;
      case 'handbrake': this._handbrake = isDown; break;
      case 'throttle': this._throttle = isDown ? 1 : 0; break;
      case 'brake': this._brake = isDown ? 1 : 0; break;
      case 'nos': this._nos = isDown; if (isDown) haptic('nos'); break;
      case 'reset': if (isDown) this._resetEdge = true; break;
      case 'shiftUp': if (isDown) this._shiftUpEdge = true; break;
      case 'shiftDown': if (isDown) this._shiftDownEdge = true; break;
      case 'gearToggle':
        if (isDown) {
          this.setAutoShift(!this.autoShift);
          this._onGear?.(this.autoShift);
        }
        break;
      case 'tiltInvert':
        if (isDown) this.invertTilt();
        break;
      case 'calibrate': if (isDown) this.calibrateTilt(); break;
    }
  }

  // --- gyro steering ---
  async toggleTilt() {
    if (this.tiltEnabled) { this.setTilt(false); return; }
    if (this._tiltPending || !this._active) return;

    // Refuse up front for reasons we can know without waiting, and say which one.
    const blocked = tiltBlockedReason();
    // Local dev server only: port 8200 is plain http, where Chrome hides the motion
    // sensor. The same game is served over https on 8443, so go there instead.
    const here = window.location;
    if (blocked && !window.isSecureContext && here?.protocol === 'http:' && here.port === '8200') {
      here.href = `https://${here.hostname}:8443${here.pathname}`;
      return;
    }
    if (blocked) { this._tiltUnavailable(blocked); return; }

    // iOS 13+ gates motion data behind a permission prompt that must be triggered by a
    // user gesture — which this button press is.
    const DOE = window.DeviceOrientationEvent;
    const generation = this._tiltGeneration;
    if (typeof DOE.requestPermission === 'function') {
      this._tiltPending = true;
      try {
        if (await DOE.requestPermission() !== 'granted') {
          this._tiltUnavailable('permission denied');
          return;
        }
      } catch {
        this._tiltUnavailable('permission failed');
        return;
      } finally { this._tiltPending = false; }
    }
    if (!this._active || generation !== this._tiltGeneration) return;
    this.setTilt(true);
  }

  setTilt(on) {
    this.calibrateTilt();
    this.tiltEnabled = on;
    this._tiltBtn.classList.toggle('on', on);
    this._tiltBtn.classList.remove('unavailable');
    this._tiltBtn.title = on ? 'Turn off tilt steering' : 'Turn on tilt steering';
    this._tiltBtn.textContent = on ? 'TILT ON' : 'TILT';
    this._wheel.classList.toggle('tilt-mode', on);
    this._tiltZero = null;             // recalibrate on the next readings
    this._tiltCentre = null;
    this._invertBtn.hidden = !on;
    this._calibrateBtn.hidden = !on;
    clearTimeout(this._tiltTimer);

    if (on) {
      this._tiltSeen = false;
      window.addEventListener('deviceorientation', this._onTilt);
      haptic('shift');
      // Some devices register the listener happily and then never fire. Rather than
      // leaving the player tilting a phone that does nothing, give up and say so.
      this._waitForTilt();
    } else {
      window.removeEventListener('deviceorientation', this._onTilt);
      this._tiltSteer = 0;
      if (!this._manualSteering()) this._setSteer(0);
    }
  }

  // Tell the player why, on the button itself — "needs HTTPS" in particular is something
  // they can act on (open the deployed site instead of the LAN address).
  _tiltUnavailable(reason) {
    this._tiltBtn.textContent = reason === 'needs HTTPS' ? 'TILT: HTTPS' : 'NO TILT';
    this._tiltBtn.classList.add('unavailable');
    this._tiltBtn.classList.remove('on');
    this._tiltBtn.title = `Tilt steering unavailable: ${reason}`;
    this._invertBtn.hidden = true;
    this._calibrateBtn.hidden = true;
    // not disabled: the player may fix the cause (grant permission, reload over HTTPS)
  }

  _handleTilt(e) {
    if (!this.tiltEnabled || !this._active) return;
    const orientation = screenAngle();
    if (orientation !== this._orientation) { this._orientation = orientation; this.calibrateTilt(); }
    const raw = lateralTilt(e.beta, e.gamma, orientation);
    if (raw === null) return;
    const now = performance.now();
    const elapsed = now - this._lastTiltTime;
    this._lastTiltTime = now;

    if (!this._tiltSeen) {
      this._tiltSeen = true;
      clearTimeout(this._tiltTimer);
      this._tiltBtn.classList.remove('unavailable');
    }

    if (this._tiltZero === null) {     // however they were holding it
      this._tiltZero = raw;
      this._tiltCentre = { first: raw, sum: 0, n: 0, at: now };
    }
    // Steer from the first reading, but settle the centre on the average of the still ones.
    const c = this._tiltCentre;
    if (c) {
      const off = normalizeAngle(raw - c.first);
      if (now - c.at > TILT_CENTRE_MS || Math.abs(off) > TILT_DEADZONE) this._tiltCentre = null;
      else {
        c.sum += off;
        c.n++;
        this._tiltZero = normalizeAngle(c.first + c.sum / c.n);
      }
    }
    const target = tiltSteering(raw, this._tiltZero, this._tiltInvert, this._range);
    // Small changes are mostly hand shake: smooth them. A real tilt goes straight through.
    const change = Math.min(1, Math.abs(target - this._tiltSteer) / .25);
    const gain = 1 - Math.exp(-Math.max(4,elapsed) / (55 - 40 * change));
    this._tiltSteer += (target - this._tiltSteer) * gain;
    if (!target && Math.abs(this._tiltSteer)<.008) this._tiltSteer=0;
    if (!this._manualSteering()) this._setSteer(this._tiltSteer);
  }

  _manualSteering() { return this._steerPointer !== null || this._left || this._right; }

  /** Slide a held thumb between ◀ and ▶ without lifting it. */
  _slideSteer(e) {
    const from = this._buttons.get(e.pointerId);
    if (!from) return;
    const box = this._root.querySelector('.t-arrows').getBoundingClientRect();
    const side = e.clientX < box.left + box.width / 2 ? 'left' : 'right';
    if (from.dataset.btn === side) return;
    const to = this._root.querySelector(`[data-btn="${side}"]`);
    this._releaseSteer(e.pointerId, from);
    this._buttons.set(e.pointerId, to);
    to.classList.add('held');
    this._press(side, true);
  }

  _releaseSteer(pointerId, btn) {
    this._buttons.delete(pointerId);
    if ([...this._buttons.values()].includes(btn)) return;
    btn.classList.remove('held');
    this._press(btn.dataset.btn, false);
  }

  setArrows(on) {
    this._root.classList.toggle('arrow-mode', on);
    for (const b of document.querySelectorAll?.('[data-steering]') || []) {
      const selected = (b.dataset.steering === 'arrows') === on;
      b.classList.toggle('active', selected);
      b.setAttribute('aria-pressed', String(selected));
    }
    try { localStorage.setItem('nsr.touchLayout', on ? 'arrows' : 'wheel'); } catch {}
  }

  setRange(range) {
    this._range = [18,26,36].includes(range) ? range : TILT_RANGE;
    for (const b of document.querySelectorAll?.('[data-range]') || []) {
      const selected = Number(b.dataset.range) === this._range;
      b.classList.toggle('active', selected);
      b.setAttribute('aria-pressed', String(selected));
    }
    try { localStorage.setItem('nsr.tiltRange', String(this._range)); } catch {}
  }

  setAutoShift(on) {
    this.autoShift = on;
    this._gearBtn.textContent = on ? 'AUTO' : 'MAN';
    this._gearBtn.classList.toggle('manual', !on);
    this._shiftUpBtn.hidden = on;
  }

  calibrateTilt() { this._tiltZero = null; this._tiltCentre = null; this._tiltSteer = 0; if (!this._manualSteering()) this._setSteer(0); }
  _waitForTilt() {
    clearTimeout(this._tiltTimer);
    this._tiltTimer = setTimeout(() => {
      if (this._active && this.tiltEnabled && !this._tiltSeen) {
        this.setTilt(false); this._tiltUnavailable('no sensor data');
      }
    }, TILT_TIMEOUT);
  }
  invertTilt() {
    this._tiltInvert = !this._tiltInvert;
    this._invertBtn.classList.toggle('active', this._tiltInvert);
    this._invertBtn.setAttribute('aria-pressed', String(this._tiltInvert));
    this.calibrateTilt();
  }

  release() {
    const wheelPointer = this._steerPointer;
    this._steerPointer = null;
    if (wheelPointer !== null && this._wheel.hasPointerCapture(wheelPointer)) this._wheel.releasePointerCapture(wheelPointer);
    const held = [...this._buttons]; this._buttons.clear();
    for (const [id, btn] of held) {
      btn.classList.remove('held');
      if (btn.hasPointerCapture(id)) btn.releasePointerCapture(id);
    }
    this._wheel.classList.remove('active');
    this._throttle = this._brake = this._dragSteer = this._tiltSteer = 0;
    this._left = this._right = this._handbrake = this._nos = false;
    this._resetEdge = this._shiftUpEdge = this._shiftDownEdge = false;
    this._setSteer(0);
  }

  setVisible(on) {
    this._active = on;
    this.release(); this.calibrateTilt();
    if (!on) this._tiltGeneration++;
    clearTimeout(this._tiltTimer);
    if (on && this.tiltEnabled) { this._tiltSeen = false; this._lastTiltTime = 0; this._waitForTilt(); }
    this._root.style.display = on ? '' : 'none';
  }

  // --- controller interface (identical to HumanController) ---
  get throttle() { return this._throttle; }
  get brake() { return this._brake; }
  get steer() { return !this._active || (this.tiltEnabled && !this._manualSteering() && performance.now() - this._lastTiltTime > 300) ? 0 : this._steer * this._steerBoost(); }

  // Dragging the wheel and handbrake drifts keep the normal lock.
  // Phones need a turn you can see from a tap; handbrake drifts keep stock grip.
  get gripAssist() { return this._handbrake ? 1 : 1.3; }
  _steerBoost() {
    if (this._steerPointer !== null || this._handbrake) return 1;
    return this.tiltEnabled && !this._manualSteering() ? TILT_BOOST : STEER_BOOST;
  }
  get handbrake() { return this._handbrake; }
  get nos() { return this._nos; }
  get slowmo() { return false; }

  // Edge flags are consumed on read, the same way Input.justPressed clears each frame.
  get resetPressed() { const v = this._resetEdge; this._resetEdge = false; return v; }
  get shiftUpPressed() { const v = this._shiftUpEdge; this._shiftUpEdge = false; return v; }
  get shiftDownPressed() { const v = this._shiftDownEdge; this._shiftDownEdge = false; return v; }

  dispose() {
    this.setVisible(false);
    const h = this._wheelHandlers;
    this._wheel.removeEventListener('pointerdown', h.onDown);
    this._wheel.removeEventListener('pointermove', h.onMove);
    this._wheel.removeEventListener('pointerup', h.onUp);
    this._wheel.removeEventListener('pointercancel', h.onUp);
    this._wheel.removeEventListener('lostpointercapture', h.onUp);
    for (const { btn, down, up, slide } of this._btnHandlers) {
      btn.removeEventListener('pointerdown', down);
      btn.removeEventListener('pointerup', up);
      btn.removeEventListener('pointercancel', up);
      btn.removeEventListener('lostpointercapture', up);
      btn.removeEventListener('pointermove', slide);
    }
    window.removeEventListener('deviceorientation', this._onTilt);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('visibilitychange', this._onVisibility);
    window.removeEventListener('orientationchange', this._onOrientation);
    screen.orientation?.removeEventListener('change', this._onOrientation);
    clearTimeout(this._tiltTimer);
    this._root.remove();
  }
}

// Coarse pointer + no hover is the reliable signal for a touch device; a narrow window on
// a desktop is not one, and a large tablet is.
export function isTouchDevice() {
  return window.matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
}
