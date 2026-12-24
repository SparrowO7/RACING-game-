// Race state machine: 3-2-1 countdown, lap counting via ordered checkpoints (so you
// can't cheat the line), a shared timer, live positions, and a winner. Tracks every car
// (players + AI). The race ENDS when a human finishes all laps, but positions are ranked
// by FINISH ORDER — so an AI that crossed the line before you ranks ahead of you in the
// result instead of you always reading "1st".

export function formatTime(t) {
  const m = Math.floor(t / 60);
  const s = t % 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

// Best lap per circuit, kept between sessions. Storage can be unavailable (Node checks,
// private browsing), in which case records simply don't persist.
const bestKey = (map) => `nsr.bestLap.${map}`;
export function loadBest(map) {
  try { return Number(localStorage.getItem(bestKey(map))) || 0; } catch { return 0; }
}
export function saveBest(map, t) {
  try { localStorage.setItem(bestKey(map), String(t)); } catch {}
}

// Optional local skill challenge. Timing, race position and network results
// are independent of drift points. A brief straight lets the driver transition.
export class DriftChain {
  constructor() { this.best = 0; this.end(); }

  end() {
    this.score = 0;
    this.multiplier = 1;
    this.grace = this.hold = this.side = 0;
  }

  update(car, dt) {
    if (car.fwdSpeed < 5) { this.end(); return; }
    if (!car.drifting) {
      this.hold = 0;
      this.grace -= dt;
      if (this.grace <= 0) this.end();
      return;
    }
    this.grace = 1.35;
    const side = Math.sign(car.latSpeed);
    // Require a sustained slide on each side to avoid scoring steering jitter.
    if (side === this.side) this.hold = 0;
    else if ((this.hold += dt) >= .22) {
      if (this.side) this.multiplier = Math.min(5, this.multiplier + 1);
      this.side = side;
      this.hold = 0;
    }
    this.score += Math.min(car.slipAngle,1) * car.speed * dt * 6 * this.multiplier;
    this.best = Math.max(this.best, Math.round(this.score));
  }
}

export class Race {
  constructor() {
    this.phase = 'countdown';
    this.countdown = 3.0;
    this.time = 0;
    this.totalLaps = 3;
    this.entries = [];
    this.winner = null;
    this.n = 1;
    this.finishedCount = 0;
  }

  setup(track, totalLaps, cars, { knockout = false } = {}) {
    this.track = track;
    this.knockout = knockout; // last car of every lap is out, last car left wins
    this.round = 1;
    this.totalLaps = knockout ? cars.length - 1 : totalLaps;
    this.n = track.waypoints.length;
    const n = this.n;
    this.gates = [Math.floor(n * 0.25), Math.floor(n * 0.5), Math.floor(n * 0.75)];
    this.entries = cars.map((car) => ({ car, lap: 0, stage: 0, wpIndex: 0, finished: false, time: 0, finishOrder: 0, out: false, place: 0, lapStart: 0, lastLap: 0, bestLap: 0 }));
    this.phase = 'countdown';
    this.countdown = 3.0;
    this.time = 0;
    this.winner = null;
    this.finishedCount = 0;
  }

  update(dt) {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) this.phase = 'racing';
      return;
    }
    if (this.phase === 'finished') return;

    this.time += dt;
    const wp = this.track.waypoints, n = this.n;

    for (const e of this.entries) {
      if (e.out) continue;
      e.wpIndex = this.track.progressIndex ? this.track.progressIndex(e.car) : this._nearest(e.car, wp, n);
      if (e.finished) continue;

      const targetIdx = e.stage < this.gates.length ? this.gates[e.stage] : 0;
      // a gate on a stretch a shortcut bypasses also has a twin on the shortcut
      const pts = this.track.gatePoints ? this.track.gatePoints(targetIdx) : [wp[targetIdx]];
      let d = Infinity;
      for (const t of pts) d = Math.min(d, Math.hypot(t.x - e.car.position.x, t.z - e.car.position.z));
      if (d < 16) {
        if (e.stage < this.gates.length) {
          e.stage++;
        } else {
          e.stage = 0;
          e.lap++;
          e.lastLap = this.time - e.lapStart;
          e.lapStart = this.time;
          if (!e.bestLap || e.lastLap < e.bestLap) e.bestLap = e.lastLap;
          if (e.car.isPlayer) this.onLap?.(e);
          if (!this.knockout && e.lap >= this.totalLaps) {
            e.finished = true;
            e.time = this.time;
            e.finishOrder = ++this.finishedCount; // 1 = first to finish
            if (e.car.isPlayer && !this.winner) { this.winner = e; this.phase = 'finished'; }
          }
        }
      }
    }
    if (this.knockout) this._knockoutCheck();
  }

  /** Knockout: once only one car has still to finish this round's lap, it is out. */
  _knockoutCheck() {
    const alive = this.entries.filter((e) => !e.out);
    if (alive.length < 2) return;
    const behind = alive.filter((e) => e.lap < this.round);
    if (behind.length > 1) return;
    const loser = behind[0] ?? alive.reduce((a, b) => (this._progress(b) < this._progress(a) ? b : a));
    loser.out = true; loser.place = alive.length; loser.time = this.time;
    this.round++;
    this.onKnockout?.(loser, alive.length - 1);
    if (loser.car.isPlayer) { this.winner = loser; this.phase = 'finished'; return; }
    if (alive.length > 2) return;
    const last = alive.find((e) => e !== loser);
    last.finished = true; last.place = 1; last.finishOrder = ++this.finishedCount; last.time = this.time;
    if (last.car.isPlayer) this.winner = last;
    this.phase = 'finished';
  }

  _nearest(car, wp, n) {
    let best = 0, bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = wp[i].x - car.position.x, dz = wp[i].z - car.position.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // Ranking score. Any finished car scores far above every unfinished car, and among
  // finished cars an earlier finish (smaller finishOrder) scores higher.
  _progress(e) {
    if (e.out) return -1e6 * e.place;
    if (e.finished) return 1e9 - e.finishOrder;
    return e.lap * this.n + e.wpIndex;
  }

  positionOf(car) {
    const sorted = [...this.entries].sort((x, y) => this._progress(y) - this._progress(x));
    return sorted.findIndex((e) => e.car === car) + 1;
  }

  entryOf(car) { return this.entries.find((e) => e.car === car); }
}
