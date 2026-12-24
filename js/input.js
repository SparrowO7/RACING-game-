// Input: raw keyboard state + edge detection, two control schemes (so two players share
// one keyboard), and a controller that exposes clean driving axes, gear-shift edges, and
// the Most-Wanted extras — nitrous (held) and speedbreaker (held, single-player only).
//
// STEERING SIGN: the chase camera looks toward +Z, so world +X is screen-LEFT; a left
// turn needs heading to INCREASE, i.e. steer > 0. So left keys = +1, right keys = -1.

const RELEVANT = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyE', 'KeyQ', 'KeyC', 'Space', 'ShiftLeft',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'ShiftRight', 'ControlRight', 'Period', 'Comma', 'Numpad0',
  'Digit1', 'Digit2', 'Escape', 'KeyV', 'KeyG',
]);

export const SCHEMES = {
  wasd: {
    up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
    handbrake: 'Space', reset: 'KeyR', shiftUp: 'KeyE',
    nos: 'ShiftLeft', slowmo: 'KeyC',
  },
  arrows: {
    up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
    handbrake: 'ShiftRight', reset: 'ControlRight', shiftUp: 'Period',
    nos: 'Numpad0', slowmo: null,
  },
};

// A lone driver can mix both sets of direction keys. In split screen
// each player gets only their own scheme.
SCHEMES.solo = { ...SCHEMES.wasd, alternate: SCHEMES.arrows };

export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();
    this._queued = new Set();

    this._onDown = (e) => {
      // Typing in a text box (the room code): let the letters through and don't drive the car.
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (RELEVANT.has(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this._queued.add(e.code);
      this.keys.add(e.code);
    };
    this._onUp = (e) => { this.keys.delete(e.code); };
    this._onBlur = () => this.clear();

    window.addEventListener('keydown', this._onDown);
    window.addEventListener('keyup', this._onUp);
    window.addEventListener('blur', this._onBlur);
  }

  beginFrame() { this.pressed = this._queued; this._queued = new Set(); }
  down(code) { return !!code && this.keys.has(code); }
  justPressed(code) { return !!code && this.pressed.has(code); }
  clear() { this.keys.clear(); this.pressed.clear(); this._queued.clear(); }

  dispose() {
    window.removeEventListener('keydown', this._onDown);
    window.removeEventListener('keyup', this._onUp);
    window.removeEventListener('blur', this._onBlur);
  }
}

export class HumanController {
  // `gear` is a shared settings object ({ autoShift }) owned by Game, so the menu / G key
  // flips AUTO <-> MANUAL for every human controller at once. No object = automatic.
  constructor(input, scheme, gear = null) { this.input = input; this.scheme = scheme; this.gear = gear; }

  get autoShift() { return this.gear ? this.gear.autoShift !== false : true; }

  _held(axis) {
    const { alternate } = this.scheme;
    return this.input.down(this.scheme[axis]) || !!(alternate && this.input.down(alternate[axis]));
  }

  get throttle() { return this._held('up') ? 1 : 0; }
  get brake() { return this._held('down') ? 1 : 0; }
  get steer() {
    let s = 0;
    if (this._held('left')) s += 1;   // left = +1
    if (this._held('right')) s -= 1;  // right = -1
    return s;
  }
  get handbrake() { return this.input.down(this.scheme.handbrake); }
  get nos() { return this.input.down(this.scheme.nos); }
  get slowmo() { return this.input.down(this.scheme.slowmo); }
  get resetPressed() { return this.input.justPressed(this.scheme.reset); }
  get shiftUpPressed() { return this.input.justPressed(this.scheme.shiftUp); }
  get shiftDownPressed() { return false; } // down-shifts are always automatic
}
