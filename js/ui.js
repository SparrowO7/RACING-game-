// Menu / UI: the ESC pause menu (resume, restart, mode, laps, map, garage, info) and the
// finish panel. Everything is built from the same data the simulation uses — maps.js for
// circuits, cars.js for vehicles and customisation — so a menu entry can't exist for
// something the game doesn't actually have. Every button calls a real game method.

import { GaragePreview } from './garage-preview.js';
import { MAPS } from './maps.js';
import { CARS, PAINTS, GLOWS, WHEELS, carById, statBars } from './cars.js';
import { TIMES } from './timeofday.js';
import { QUALITY_LIST } from './quality.js';
import { CAMERA_MODES } from './camera.js';
import { AI_DIFFICULTY } from './ai.js';

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

export class UI {
  constructor(game) {
    this.game = game;
    this.menu = document.getElementById('menu');
    this.finish = document.getElementById('finish');
    this.infoPanel = document.getElementById('info-panel');
    this._build();
    this._wire();
    const previewHost = document.getElementById('garage-preview');
    if (previewHost && typeof WebGLRenderingContext !== 'undefined') {
      try { this.preview = new GaragePreview(previewHost, this.menu); }
      catch (e) { console.warn('Garage preview unavailable', e); }
    }
    this.refresh();
  }

  _build() {
    const mk = (parent, attr, value, label, extra = {}) => {
      const b = document.createElement('button');
      b.dataset[attr] = value;
      if (label !== null) b.textContent = label;
      Object.assign(b.style, extra);
      parent.appendChild(b);
      return b;
    };

    const maps = this.menu.querySelector('.maps');
    maps.innerHTML = '';
    MAPS.forEach((m, i) => mk(maps, 'map', String(i), m.name));

    const times = this.menu.querySelector('.times');
    times.innerHTML = '';
    // AUTO follows the device's light/dark theme; the named presets pin it.
    mk(times, 'time', 'auto', 'Auto');
    TIMES.forEach((t) => mk(times, 'time', t.id, t.name));

    const quality = this.menu.querySelector('.quality');
    quality.innerHTML = '';
    QUALITY_LIST.forEach((q) => mk(quality, 'quality', q.id, q.name));

    const cameras = this.menu.querySelector('.cameras');
    cameras.innerHTML = '';
    CAMERA_MODES.forEach(c => mk(cameras, 'camera', c.id, c.name));
    // AI DIFFICULTY row: one button per AI_DIFFICULTY preset (easy / normal / hard).
    const diff = this.menu.querySelector('.difficulty');
    if (diff) {
      diff.innerHTML = '';
      Object.keys(AI_DIFFICULTY).forEach((id) => mk(diff, 'difficulty', id, id.toUpperCase()));
    }
    // GEARBOX row: MANUAL (E to up-shift, down is automatic) or AUTO, shared by both human players.
    const gb = this.menu.querySelector('.gearbox');
    if (gb) {
      gb.innerHTML = '';
      mk(gb, 'gearbox', 'manual', 'MANUAL');
      mk(gb, 'gearbox', 'auto', 'AUTO');
    }

    const cars = this.menu.querySelector('.cars');
    cars.innerHTML = '';
    CARS.forEach((c) => mk(cars, 'car', c.id, c.name));

    const paints = this.menu.querySelector('.paints');
    paints.innerHTML = '';
    PAINTS.forEach((p) => {
      const b = mk(paints, 'paint', p.id, null, { background: hex(p.hex) });
      b.title = p.name;
    });

    const glows = this.menu.querySelector('.glows');
    glows.innerHTML = '';
    GLOWS.forEach((g) => {
      const b = mk(glows, 'glow', g.id, null, g.id === 'none' ? {} : { background: hex(g.hex) });
      if (g.id === 'none') b.classList.add('swatch-off');
      b.title = g.name;
    });

    const wheels = this.menu.querySelector('.wheels');
    wheels.innerHTML = '';
    WHEELS.forEach((w) => mk(wheels, 'wheels', w.id, w.name));
  }

  _wire() {
    document.getElementById('pause-button').addEventListener('click', () => this.toggle());
    this.menu.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const g = this.game;
      if (b.dataset.sound === 'toggle') {
        g.audio.setEnabled(!g.audio.enabled);
        this.refresh(); return;
      }
      g.audio?.click();
      const d = b.dataset;

      if (d.act === 'resume') this.close();
      else if (d.act === 'restart') { g.mode === 'online' ? g.requestRematch() : g.restart(); this.close(); }
      else if (d.act === 'host') g.hostOnline();
      else if (d.act === 'join') g.joinOnline(document.getElementById('room-code').value);
      else if (d.act === 'leave') g.leaveOnline();
      else if (d.act === 'exit') g.exitToMenu();
      else if (d.act === 'info') this.infoPanel.classList.toggle('hidden');
      else if (d.mode) g.setGameMode(d.mode);
      else if (d.laps) g.setLaps(+d.laps);
      else if (d.difficulty) g.setAIDifficulty(d.difficulty);
      else if (d.gearbox) g.setGearbox(d.gearbox);
      else if (d.map !== undefined) g.loadMap(+d.map);
      else if (d.time) g.setTimeOfDay(d.time);
      else if (d.quality) g.setQuality(d.quality);
      else if (d.camera) g.setCameraMode(d.camera);
      else if (d.touch === 'invert') g.touch?.invertTilt();
      else if (d.touch === 'center') g.touch?.calibrateTilt();
      else if (d.haptics) g.setHapticsEnabled(d.haptics === 'on');
      else if (d.music) { g.soundscape.setMusic(d.music); this.refresh(); }
      else if (d.nature) { g.soundscape.setNature(d.nature === 'on'); this.refresh(); }
      else if (d.car) g.setCar(1, d.car);
      else if (d.paint) g.setStyle(1, { paint: PAINTS.find((p) => p.id === d.paint).hex });
      else if (d.glow) {
        const entry = GLOWS.find((x) => x.id === d.glow);
        g.setStyle(1, { glow: entry.id === 'none' ? 0 : entry.hex });
      } else if (d.wheels) g.setStyle(1, { wheels: d.wheels });
    });

    // The whole finish screen is the "play again" button; only MENU is separate.
    // A short guard stops the tap that was still on the throttle from restarting at once.
    this.finish.addEventListener('click', (e) => {
      if (performance.now() - (this._finishAt || 0) < 900) return;
      const b = e.target.closest?.('button');
      this.game.audio?.click();
      if (b && b.dataset.act === 'menu') { this.hideFinish(); this.open(); }
      else { this.game.mode === 'online' ? this.game.requestRematch() : this.game.restart(); this.hideFinish(); }
    });
  }

  open() {
    this.hideFinish(); this.menu.classList.remove('hidden');
    this.game.setPaused(true); this.refresh();
    document.getElementById('pause-button').setAttribute('aria-expanded', 'true');
  }
  close() {
    this.menu.classList.add('hidden'); this.game.inMainMenu = false;
    this.game.setPaused(false);
    document.getElementById('pause-button').setAttribute('aria-expanded', 'false');
    if (this.game.race.phase === 'finished') this.finish.classList.remove('hidden');
  }
  toggle() { this.menu.classList.contains('hidden') ? this.open() : this.close(); }

  showFinish(html) {
    this.finish.querySelector('.result').innerHTML = html;
    this.finish.classList.remove('hidden');
    this._finishAt = performance.now();
  }
  hideFinish() { this.finish.classList.add('hidden'); }

  // Mirror the live game state into the menu: active mode / laps / map / AI difficulty / car / style,
  // plus the selected car's stat bars.
  refresh() {
    const g = this.game;
    const soundToggle = this.menu.querySelector('[data-sound="toggle"]');
    if (soundToggle) {
      const enabled = g.audio?.enabled !== false;
      soundToggle.textContent = enabled ? 'SOUND: ON · MUTE ALL' : 'SOUND: OFF · UNMUTE';
      soundToggle.setAttribute('aria-pressed', String(enabled));
    }
    const mark = (sel, test) => this.menu.querySelectorAll(sel).forEach((b) => b.classList.toggle('active', test(b)));

    mark('[data-mode]', (b) => b.dataset.mode === g.mode);
    // Online lobby: status line, and which buttons make sense right now.
    const st = document.getElementById('net-status');
    if (st) {
      st.textContent = g.netStatus || 'Online 1v1: host a room and share the 5-letter code, or enter your friend’s code.';
      const busy = !!g.net?.active;
      this.menu.querySelector('[data-act="host"]').disabled = busy;
      this.menu.querySelector('[data-act="join"]').disabled = busy;
      this.menu.querySelector('[data-act="leave"]').classList.toggle('hidden', !busy);
      this.menu.querySelector('[data-act="host"]').classList.toggle('active', g.mode === 'online');
    }
    mark('[data-map]', (b) => Number(b.dataset.map) === g.mapIndex);
    mark('[data-laps]', (b) => Number(b.dataset.laps) === g.totalLaps);
    // AI difficulty: only SINGLE has AI rivals (coop = two humans, online = 1v1), so grey it out elsewhere.
    mark('[data-difficulty]', (b) => b.dataset.difficulty === g.aiDifficulty);
    const hasAI = g.mode === 'single';
    this.menu.querySelectorAll('[data-difficulty]').forEach((b) => {
      b.disabled = !hasAI;
      b.setAttribute('aria-pressed', String(b.dataset.difficulty === g.aiDifficulty));
    });
    const isAuto = (b) => (b.dataset.gearbox === 'auto') === (g.gearSettings?.autoShift === true);
    mark('[data-gearbox]', isAuto);
    this.menu.querySelectorAll('[data-gearbox]').forEach((b) => b.setAttribute('aria-pressed', String(isAuto(b))));
    const dTip = document.getElementById('difficulty-tip');
    if (dTip) {
      dTip.textContent = hasAI
        ? 'EASY: rivals slip often · NORMAL: the leader slips once, the back of the grid is sloppy · HARD: near-clean racing'
        : 'AI rivals only race in SINGLE mode.';
    }
    // AUTO is active while the game is still following the system theme
    mark('[data-time]', (b) => (b.dataset.time === 'auto' ? g.timeAuto : !g.timeAuto && b.dataset.time === g.timeId));
    mark('[data-quality]', (b) => b.dataset.quality === g.qualityId);
    mark('[data-music]', (b) => b.dataset.music === g.soundscape.music);
    mark('[data-nature]', (b) => (b.dataset.nature === 'on') === g.soundscape.nature);
    mark('[data-camera]', b => b.dataset.camera === g.cameraMode);
    this.menu.querySelector('[data-act="resume"]').textContent = g.inMainMenu ? '▶ START RACE' : g.race.phase === 'finished' ? '▶ RESULTS' : '▶ RESUME';
    document.getElementById('pause-status').textContent = g.inMainMenu ? 'Choose your settings, then start the race.' : 'Race paused · Resume continues; Exit discards this race.';

    // Only offer the vibration toggle where the device can actually vibrate, rather than
    // showing a switch that silently does nothing.
    const hapticsRow = document.getElementById('haptics-row');
    if (hapticsRow) {
      hapticsRow.hidden = !g.hapticsAvailable;
      mark('[data-haptics]', (b) => (b.dataset.haptics === 'on') === !!g.hapticsOn);
    }
    mark('[data-car]', (b) => b.dataset.car === g.p1Car);
    mark('[data-wheels]', (b) => b.dataset.wheels === (g.p1Style.wheels || 'split5'));
    mark('[data-paint]', (b) => {
      const p = PAINTS.find((x) => x.id === b.dataset.paint);
      return p && p.hex === g.p1Style.paint;
    });
    mark('[data-glow]', (b) => {
      const x = GLOWS.find((y) => y.id === b.dataset.glow);
      if (!x) return false;
      return x.id === 'none' ? !g.p1Style.glow : x.hex === g.p1Style.glow;
    });

    const spec = carById(g.p1Car);
    this.preview?.select(g.p1Car, g.p1Style);
    this.menu.querySelectorAll('[data-car]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.car === g.p1Car)));
    const blurb = document.getElementById('car-blurb');
    if (blurb) blurb.textContent = `${spec.class} · ${spec.topSpeedKmh} km/h — ${spec.blurb}`;

    const stats = document.getElementById('car-stats');
    if (stats) {
      stats.innerHTML = '';
      for (const [name, value] of Object.entries(statBars(spec))) {
        const row = document.createElement('div');
        row.className = 'stat';
        const label = document.createElement('span');
        label.className = 'stat-name';
        label.textContent = name;
        const pips = document.createElement('div');
        pips.className = 'pips';
        for (let i = 1; i <= 10; i++) {
          const pip = document.createElement('i');
          pip.className = 'pip' + (i <= value ? ' on' : '');
          pips.appendChild(pip);
        }
        row.append(label, pips);
        stats.appendChild(row);
      }
    }
  }
}
