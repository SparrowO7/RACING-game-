// Automatic render resolution. Fed one FPS reading per second while driving.
// Pure logic (no DOM, no three.js) so tools/check-autores.mjs can test it.

const LOW = 48;        // under a 50 Hz display's own rate, so those never trigger it
const GOOD = 57;
const LOW_SECONDS = 3;   // one slow second (a loading hitch) is not a slow machine
const GOOD_SECONDS = 15; // climbing back is slow on purpose: visible flicker is worse
const MIN_GAIN = 1.08;

export class AutoResolution {
  constructor(steps) { this.steps = steps; this.reset(); }

  // A new quality or render mode changes the cost per frame: measure again from the top.
  reset() {
    this.level = 0;
    this.best = 0;        // highest step a climb may still try
    this.stopped = false;
    this.climbed = false;
    this.base = 0;        // FPS at full resolution, before the first drop
    this._clear();
  }

  _clear() { this.low = this.lowSum = this.good = 0; }

  get percent() { return this.steps[this.level]; }

  // Returns true when the resolution has to change.
  sample(fps) {
    if (this.stopped) return false;
    if (fps < LOW) {
      this.good = 0;
      this.low++;
      this.lowSum += fps;
      return this.low >= LOW_SECONDS && this._drop(this.lowSum / this.low);
    }
    this.low = this.lowSum = 0;
    this.good = fps >= GOOD ? this.good + 1 : 0;
    if (this.good < GOOD_SECONDS || this.level <= this.best) return false;
    this.level--;
    this.climbed = true;
    this._clear();
    return true;
  }

  _drop(average) {
    this._clear();
    if (this.level === this.steps.length - 1) {
      // Lowest step and still slow. If fewer pixels bought nothing, the limit is the CPU
      // or a browser frame cap, so give the sharp picture back and leave it alone.
      if (average >= this.base * MIN_GAIN) return false;
      this.level = 0;
      this.stopped = true;
      return true;
    }
    if (this.level === 0) this.base = average;
    // This step was already tried on the way up and was too heavy: never climb to it again.
    if (this.climbed) { this.best = this.level + 1; this.climbed = false; }
    this.level++;
    return true;
  }
}
