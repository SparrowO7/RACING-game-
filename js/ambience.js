// Soundscape: background music, nature ambience and speed wind, all synthesized with Web
// Audio (no files, so nothing to download or license). It shares GameAudio's context and
// master gain, and is driven once per frame from the game loop.
//
//   music   'auto' = calm pads in menus, a gentle beat while racing
//           'chill' | 'race' = always that one, 'off' = none
//   nature  per-district beds (waves, wind, city) plus birds, gulls, crickets by time of day

export const MUSIC_MODES = ['auto', 'chill', 'race', 'off'];

// Two bars each: Fmaj7, Em7, Dm9, Cmaj9. Values are MIDI note numbers.
const CHORDS = [
  { root: 41, notes: [57, 60, 64, 69] },
  { root: 40, notes: [55, 59, 62, 67] },
  { root: 38, notes: [53, 57, 60, 64] },
  { root: 36, notes: [52, 55, 59, 62] },
];
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const rand = (a, b) => a + Math.random() * (b - a);

// Bed levels per district.
const DISTRICTS = {
  harbor:   { waves: 0.10, wind: 0.025, city: 0.05, gulls: true,  birds: 0.4 },
  marina:   { waves: 0.17, wind: 0.020, city: 0.00, gulls: true,  birds: 0.7 },
  canyon:   { waves: 0.00, wind: 0.090, city: 0.00, gulls: false, birds: 0.8, hawk: true },
  downtown: { waves: 0.00, wind: 0.020, city: 0.14, gulls: false, birds: 0.25 },
  airport:  { waves: 0.00, wind: 0.055, city: 0.05, gulls: false, birds: 0.5, jets: true },
};

function load(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

export class Soundscape {
  constructor(audio) {
    this.audio = audio;
    const music = load('nsr.music', 'auto');
    this.music = MUSIC_MODES.includes(music) ? music : 'auto';
    this.nature = load('nsr.nature', 'on') !== 'off';
    this.built = false;
    this.step = 0;
    this.nextStep = 0;
    this.nextCall = 0;
    this.nextCricket = 0;
    this.nextJet = 0;

    document.addEventListener('visibilitychange', () => {
      const ctx = this.audio.ctx;
      if (!ctx) return;
      if (document.hidden) ctx.suspend(); else ctx.resume();
    });
  }

  setMusic(mode) {
    if (!MUSIC_MODES.includes(mode)) return;
    this.music = mode; save('nsr.music', mode);
  }
  setNature(on) { this.nature = !!on; save('nsr.nature', on ? 'on' : 'off'); }

  _build() {
    const ctx = this.ctx = this.audio.ctx;
    const gain = (value, to) => { const g = ctx.createGain(); g.gain.value = value; g.connect(to); return g; };

    this.musicBus = gain(0, this.audio.master);
    this.natureBus = gain(0, this.audio.master);

    // Soft echo on the melody: cheap sense of space.
    this.echo = ctx.createDelay(1);
    this.echo.delayTime.value = 0.38;
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2200;
    const feedback = gain(0.34, this.echo);
    this.echo.connect(tone); tone.connect(feedback); tone.connect(this.musicBus);

    // Smoothed noise: less hiss than white noise, loops without an audible seam.
    const len = ctx.sampleRate * 4;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = last * 0.86 + (Math.random() * 2 - 1) * 0.14; d[i] = last * 2.6; }
    const fade = 2000;
    for (let i = 0; i < fade; i++) { const k = i / fade; d[i] = d[i] * k + d[len - fade + i] * (1 - k); }

    const bed = (type, freq, q, offset, to) => {
      const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
      src.loopEnd = (len - fade) / ctx.sampleRate;
      const filter = ctx.createBiquadFilter(); filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
      const level = gain(0, to);
      src.connect(filter); filter.connect(level); src.start(0, offset);
      return { filter, level };
    };
    this.waves = bed('lowpass', 700, 0.4, 0, this.natureBus);
    this.wind = bed('bandpass', 420, 0.9, 1.1, this.natureBus);
    this.city = bed('lowpass', 170, 0.7, 2.3, this.natureBus);
    this.rush = bed('bandpass', 900, 0.5, 3.1, this.audio.master); // speed wind, not part of nature
    this.built = true;
  }

  // One enveloped oscillator note.
  _note(freq, at, { dur = 0.4, vol = 0.1, type = 'sine', attack = 0.01, to = null, bus = this.musicBus, echo = false, detune = 0 } = {}) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.detune.value = detune;
    o.frequency.setValueAtTime(freq, at);
    if (to) o.frequency.exponentialRampToValueAtTime(to, at + dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(vol, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(bus);
    if (echo) g.connect(this.echo);
    o.start(at); o.stop(at + dur + 0.05);
  }

  _hat(at, vol) {
    const ctx = this.ctx, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    f.type = 'highpass'; f.frequency.value = 6500;
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
    src.connect(f); f.connect(g); g.connect(this.musicBus);
    src.start(at, rand(0, 3), 0.06);
  }

  // 16th-note step sequencer, scheduled a little ahead of the audio clock.
  _sequence(now, racing) {
    const len = 60 / (racing ? 108 : 76) / 4;
    if (this.nextStep < now) this.nextStep = now + 0.05; // first run, or we stalled
    while (this.nextStep < now + 0.25) {
      const t = this.nextStep, s = this.step % 16;
      const chord = CHORDS[Math.floor(this.step / 32) % CHORDS.length];

      if (this.step % 32 === 0) {
        for (const n of chord.notes) {
          for (const detune of [-7, 7]) {
            this._note(hz(n), t, { dur: len * 36, attack: len * 8, vol: 0.026, type: 'triangle', detune });
          }
        }
      }

      if (racing) {
        if (s % 4 === 0) this._note(110, t, { dur: 0.2, vol: 0.2, to: 42 });        // soft kick
        if (s % 4 === 2) this._hat(t, 0.09);
        if (s % 2 === 0) this._note(hz(chord.root + (s % 8 === 6 ? 12 : 0)), t, { dur: len * 1.7, vol: 0.09, type: 'triangle' });
        if (s % 2 === 1) this._note(hz(chord.notes[(s >> 1) % 4] + 12), t, { dur: len * 2, vol: 0.034, type: 'triangle', echo: true });
      } else {
        if (s === 0) this._note(hz(chord.root), t, { dur: len * 14, attack: 0.08, vol: 0.09 });
        if (s % 4 === 2 && Math.random() < 0.55) {                                    // wandering bells
          const n = chord.notes[Math.floor(Math.random() * 4)] + 12;
          this._note(hz(n), t, { dur: 1.6, vol: 0.045, echo: true });
        }
      }
      this.step++;
      this.nextStep += len;
    }
  }

  _bird(now) {
    const base = rand(2400, 4200), count = 2 + Math.floor(rand(0, 4));
    for (let i = 0; i < count; i++) {
      this._note(base * rand(0.9, 1.1), now + i * rand(0.09, 0.14),
        { dur: 0.09, vol: 0.035, to: base * rand(1.15, 1.45), bus: this.natureBus });
    }
  }

  _gull(now) {
    for (let i = 0; i < 3; i++) {
      this._note(rand(1150, 1300), now + i * 0.34,
        { dur: 0.28, vol: 0.022, attack: 0.07, to: 780, type: 'sawtooth', bus: this.natureBus });
    }
  }

  _hawk(now) {
    this._note(2100, now, { dur: 1.1, vol: 0.03, attack: 0.12, to: 1200, type: 'triangle', bus: this.natureBus });
  }

  _cricket(now) {
    const f = rand(4100, 4500), vol = rand(0.008, 0.018);
    for (let i = 0; i < 4; i++) this._note(f, now + i * 0.055, { dur: 0.04, vol, bus: this.natureBus });
  }

  // state: { district, time, racing, speed (km/h) }
  update(state) {
    if (!this.audio.ready || !this.audio.enabled) return;
    if (!this.built) this._build();
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const place = DISTRICTS[state.district] || DISTRICTS.harbor;
    const { racing, time } = state;

    const beat = this.music === 'race' || (this.music === 'auto' && racing);
    // Pull the beds back while driving so the engine stays in front.
    this.musicBus.gain.setTargetAtTime(this.music === 'off' ? 0 : racing ? 0.85 : 1.4, now, 0.6);
    this.natureBus.gain.setTargetAtTime(!this.nature ? 0 : racing ? 0.7 : 1.3, now, 0.8);
    if (this.music !== 'off') this._sequence(now, beat);

    const speed = Math.min(Math.max((state.speed || 0) / 260, 0), 1);
    this.rush.level.gain.setTargetAtTime(speed * speed * 0.22, now, 0.15);
    this.rush.filter.frequency.setTargetAtTime(500 + speed * 1700, now, 0.2);

    if (!this.nature) return;
    const swell = 0.55 + 0.45 * Math.sin(now * 0.7) * Math.sin(now * 0.23 + 1);
    this.waves.level.gain.setTargetAtTime(place.waves * swell, now, 0.25);
    this.waves.filter.frequency.setTargetAtTime(380 + swell * 650, now, 0.25);
    this.wind.level.gain.setTargetAtTime(place.wind * (0.7 + 0.3 * Math.sin(now * 0.31)), now, 0.4);
    this.wind.filter.frequency.setTargetAtTime(380 + 190 * Math.sin(now * 0.17), now, 0.4);
    this.city.level.gain.setTargetAtTime(place.city, now, 0.5);

    if (now >= this.nextCall) {
      this.nextCall = now + rand(2.5, 7) / Math.max(place.birds, 0.2);
      if (time !== 'night') {
        if (place.gulls && Math.random() < 0.35) this._gull(now);
        else if (place.hawk && Math.random() < 0.2) this._hawk(now);
        else this._bird(now);
      }
    }
    if (time !== 'day' && now >= this.nextCricket) {
      this.nextCricket = now + rand(0.35, time === 'night' ? 0.8 : 1.8);
      this._cricket(now);
    }
    if (place.jets && now >= this.nextJet) { // a distant plane passing over
      this.nextJet = now + rand(18, 35);
      this._note(190, now, { dur: 7, attack: 3, vol: 0.03, to: 95, type: 'triangle', bus: this.natureBus });
    }
  }
}
