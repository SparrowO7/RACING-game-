// Menu / UI: the ESC pause menu (resume, restart, mode, laps, map, garage, info) and the
// finish panel. Everything is built from the same data the simulation uses — maps.js for
// circuits, cars.js for vehicles and customisation — so a menu entry can't exist for
// something the game doesn't actually have. Every button calls a real game method.

import { GaragePreview } from './garage-preview.js';
import { formatTime } from './race.js';
import { MAPS } from './maps.js';
import { CARS, PAINTS, GLOWS, WHEELS, carById, statBars } from './cars.js';
import { TIMES } from './timeofday.js';
import { QUALITY_LIST, RENDER_MODES, RESOLUTION_STEPS } from './quality.js';
import { CAMERA_MODES } from './camera.js';
import { AI_DIFFICULTY } from './ai.js';

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

import { controlPoints, splineLoop, loopBounds, loopNormals } from './trackgeom.js';
import { branchPath, shortcutIndices } from './shortcut-geom.js';

// Use the race centreline and its branch samples. The three colours divide
// the drawing into equal thirds, independent of lap timing.
function circuitDiagram(map) {
  const {points, length} = splineLoop(controlPoints(map.shape, map.rx, map.rz), 6);
  const {minX,maxX,minZ,maxZ} = loopBounds(points);
  const scale = Math.min(266/(maxX-minX), 154/(maxZ-minZ));
  const xy = p => [160+(p.x-(maxX+minX)/2)*scale, 96+(p.z-(maxZ+minZ)/2)*scale];
  const path = pts => 'M'+pts.map(p=>xy(p).map(v=>v.toFixed(1)).join(',')).join('L');
  const n = points.length, loop = [...points,points[0]];
  const forks = map.shortcuts || [];
  const branches = shortcutIndices(forks,n).map(({a,b},i)=>
    branchPath(points,loopNormals(points),null,a,b,{k:forks[i].k ?? .5})).filter(Boolean);
  // At Drift Docks the last sector goes under both of the earlier ones.
  // Stroke each deck in height order so the gaps read as bridges.
  const sectors = ['#ff527f','#ffce54','#40e5fa'].map((color,i)=>{
    const d = path(loop.slice(Math.round(n*i/3),Math.round(n*(i+1)/3)+1));
    const edge = map.flyovers ? '<path d="'+d+'" fill="none" stroke="#020714" stroke-width="15" stroke-linejoin="round"/>' : '';
    return edge+'<path d="'+d+'" fill="none" stroke="'+color+'" stroke-width="10" stroke-linejoin="round"/>';
  });
  if (map.flyovers) sectors.unshift(sectors.pop());
  const markers = (map.flyovers ? [0,.135,.397,.717] : [0,.13,.45,.8]).map(f=>{
    const k=Math.round(f*n), [x,y]=xy(points[k]), [u,v]=xy(loop[k+1]);
    const angle=Math.atan2(v-y,u-x)*180/Math.PI;
    const symbol=k ? '<path fill="#081223" d="M-5 -4L5 0L-5 4L-2 0Z"/>' :
      '<rect x="-5" y="-10" width="10" height="20" fill="white" stroke="#081223" stroke-width="2"/><path fill="#081223" d="M-4 -9h4v5h-4zM0 -4h4v4H0zM-4 0h4v4h-4zM0 4h4v5H0z"/>';
    return '<g transform="translate('+x+' '+y+') rotate('+angle+')">'+symbol+'</g>';
  });
  const svg = '<svg role="img" aria-label="'+map.name+' circuit layout" viewBox="0 0 320 192">'+
    branches.map(b=>'<path d="'+path(b.points)+'" fill="none" stroke="#c1cce0" stroke-dasharray="5 4" stroke-width="2.6"/>').join('')+
    '<path d="'+path(points)+'Z" stroke="#020714" fill="none" stroke-width="15" stroke-linejoin="round"/>'+
    sectors.join('')+
    markers.join('')+'</svg>';
  return {svg, distance:(length/1000).toFixed(2)+' km'};
}

export class UI {
  constructor(game) {
    this.game = game;
    this.menu = document.getElementById('menu');
    this.finish = document.getElementById('finish');
    this.infoPanel = document.getElementById('info-panel');
    this._build();
    this._wire();
    this.home = this.menu.querySelector('.pit-home');
    this.backButton = this.menu.querySelector('[data-back]');
    this.links = [...this.menu.querySelectorAll('[data-page]')].sort((a,b)=>a.dataset.page-b.dataset.page);
    this.resume = this.menu.querySelector('[data-act="resume"]');
    this.heading = this.menu.querySelector('#pit-title span');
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
    const atlas = document.createElement('div');
    atlas.className = 'atlas';
    maps.before(atlas);
    atlas.append(maps);
    const chart = document.createElement('div');
    chart.className = 'route-chart';
    chart.innerHTML = '<div class="route-title" aria-live="polite"></div><div class="route-svg"></div>'+
      '<div class="route-key"><span>▦ Start / finish</span><span>┄ Shortcut</span></div>'+
      '<button type="button" data-use-track>USE CIRCUIT</button>';
    atlas.append(chart);
    const diagrams = new Map();
    this.previewMap = i => {
      this.viewedMap = i;
      if (!diagrams.has(i)) diagrams.set(i,circuitDiagram(MAPS[i]));
      const diagram = diagrams.get(i);
      chart.querySelector('.route-title').textContent = MAPS[i].name+' · '+diagram.distance;
      chart.querySelector('.route-svg').innerHTML = diagram.svg;
      chart.querySelector('.route-key span:last-child').textContent = MAPS[i].drift
        ? 'Link drifts up to 5x' : '┄ Shortcut';
      maps.querySelectorAll('[data-map]').forEach((b,k)=>{
        b.classList.toggle('active',k===i);
        b.setAttribute('aria-pressed',String(k===i));
      });
      const apply = chart.querySelector('[data-use-track]');
      apply.disabled = (this.game.mode!=='free' && i===this.game.mapIndex) || this.game.mode==='online' || this.game.net.role==='guest';
      apply.textContent = this.game.mode!=='free' && i===this.game.mapIndex ? '✓ CURRENT CIRCUIT' : 'USE CIRCUIT';
    };

    const times = this.menu.querySelector('.times');
    times.innerHTML = '';
    // AUTO follows the device's light/dark theme; the named presets pin it.
    mk(times, 'time', 'auto', 'Auto');
    TIMES.forEach((t) => mk(times, 'time', t.id, t.name));

    const quality = this.menu.querySelector('.quality');
    quality.innerHTML = '';
    QUALITY_LIST.forEach((q) => mk(quality, 'quality', q.id, q.name));

    const perf = document.createElement('div');
    perf.innerHTML = '<h2>RENDERING</h2><div class="row perf-row"></div>'+
      '<p class="tip">Fast skips extra effects. Mixed adds soft neon glow. Full adds shadows and 4× anti-aliasing. Low quality skips these effects.</p>'+
      '<div class="row perf-info"><button data-fps>FPS</button><span>Resume to measure FPS</span></div>';
    perf.insertAdjacentHTML('afterbegin', '<h2>RESOLUTION <span class="render-size"></span></h2><div class="row perf-row resolution"></div>');
    this.renderSize = perf.querySelector('.render-size');
    const scales = perf.querySelector('.resolution');
    for (const value of RESOLUTION_STEPS) mk(scales,'resolution',value,value === 100 ? 'Max' : value+'%');
    quality.after(perf);
    const modes=perf.querySelector('.perf-row:not(.resolution)');
    for (const id of RENDER_MODES) mk(modes,'renderMode',id,id.toUpperCase());
    this.lastRate=perf.querySelector('.perf-info span');
    this.meter=document.createElement('span');
    this.meter.id='fps-meter';
    document.getElementById('hud').appendChild(this.meter);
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
      b.title = p.name; b.setAttribute('aria-label','Paint '+p.name);
    });

    const glows = this.menu.querySelector('.glows');
    glows.innerHTML = '';
    GLOWS.forEach((g) => {
      const b = mk(glows, 'glow', g.id, null, g.id === 'none' ? {} : { background: hex(g.hex) });
      if (g.id === 'none') b.classList.add('swatch-off');
      b.title = g.name; b.setAttribute('aria-label','Glow '+g.name);
    });

    const wheels = this.menu.querySelector('.wheels');
    wheels.innerHTML = '';
    WHEELS.forEach((w) => mk(wheels, 'wheels', w.id, w.name));
  }

  _wire() {
    document.getElementById('pause-button').addEventListener('click', () => this.toggle());
    this.menu.addEventListener('keydown', e => {
      // Let buttons handle Space and Enter natively, without driving in the background.
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!e.repeat) this.page === null ? this.close() : this.showPage();
      } else if (e.key === 'Tab') {
        const group = [...this.menu.querySelectorAll('button:enabled, input:enabled')]
          .filter(el => el.getClientRects().length);
        const first = group[0], last = group.at(-1);
        if (e.shiftKey ? e.target === first : e.target === last) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      } else if (e.key === 'Enter' && e.target.id === 'room-code') {
        this.menu.querySelector('[data-act=join]').click();
      }
    });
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

      if (d.page !== undefined) return this.showPage(Number(d.page));
      if (d.back !== undefined) return this.showPage();
      if (d.act==='bay-options') return this.showPage(9);
      if (d.bay || d.act==='bay-restore') {
        if (g.net?.active || g.mode==='online') return;
        g.driveBay(d.bay==='max');
        if (d.bay) this.close();
        return;
      }
      if (d.act==='launch') {
        if (g.mode==='online') g.returnLobby(); else g.startOnline();
        return;
      }
      if (d.act === 'resume' || d.act === 'close') this.close();
      else if (d.act === 'bay') {
        if (g.net?.active || g.mode==='online') return;
        g.setGameMode('free');
        this.close();
      }
      else if (d.act === 'restart') { if (g.mode==='online') g.requestRematch(); else { g.restart(); this.close(); } }
      else if (d.act === 'host') g.hostOnline();
      else if (d.act === 'join') g.joinOnline(document.getElementById('room-code').value);
      else if (d.act === 'leave') g.leaveOnline();
      else if (d.act === 'exit') { if (g.net.active) g.leaveOnline(); g.exitToMenu(); }

      else if (d.mode) g.setGameMode(d.mode);
      else if (d.laps) g.setLaps(+d.laps);
      else if (d.difficulty) g.setAIDifficulty(d.difficulty);
      else if (d.gearbox) g.setGearbox(d.gearbox);
      else if (d.map !== undefined) this.previewMap(+d.map);
      else if (d.useTrack !== undefined) {
        if(g.mode==='free') g.mode='single';
        g.loadMap(this.viewedMap);
      }
      else if (d.time) g.setTimeOfDay(d.time);
      else if (d.resolution) g.setResolution(Number(d.resolution));
      else if (d.renderMode) g.setRenderMode(d.renderMode);
      else if (d.fps !== undefined) {
        g.showFps=!g.showFps;
        try { localStorage.setItem('nsr-fps',g.showFps?'on':'off'); } catch {}
        this.refresh();
      }
      else if (d.quality) g.setQuality(d.quality);
      else if (d.camera) g.setCameraMode(d.camera);
      else if (d.steering) g.touch?.setArrows(d.steering === 'arrows');
      else if (d.range) g.touch?.setRange(Number(d.range));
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

  showPage(index = null, focus = true) {
    const previous = this.page;
    this.page = index;
    if (index === 3) this.previewMap(this.game.mapIndex);
    this.menu.dataset.page = index ?? 'home';
    this.heading.textContent = index === null ? 'NEON STREET RUN' : index===9 ? 'Prism Bay' : this.links[index].querySelector('b').textContent;
    this.home.hidden = index !== null;
    if (index === 1 || index === null) {
      const stage = this.menu.querySelector(index === null ? '#pit-car' : '.garage-stage');
      this.preview?.place(stage,index === null);
    }
    this.backButton.hidden = index === null;
    this.menu.querySelectorAll('.pit-page').forEach((page, i) => page.hidden = i !== index);
    this.menu.querySelector('.panel').scrollTop = 0;
    if (focus) (index === null ? (previous===9 ? this.menu.querySelector('[data-act=bay-options]') : this.links[previous]) : this.backButton)?.focus({preventScroll:true});
  }

  open() {
    if (this.home) this.showPage(null, false);
    this.hideFinish(); this.menu.classList.remove('hidden');
    this.game.setPaused(true); this.refresh();
    document.getElementById('pause-button').setAttribute('aria-expanded', 'true');
    if (this.home) {
      this.menu.querySelector('.pit-head').insertBefore(document.getElementById('game-actions'),this.menu.querySelector('[data-act=close]'));
      this.resume.focus({ preventScroll:true });
    }
  }
  close() {
    if (this.game.preparing || (this.game.net?.active && this.game.mode!=='online')) {
      this.showPage(8); return;
    }
    if (this.home) this.menu.before(document.getElementById('game-actions'));
    this.menu.classList.add('hidden'); this.game.inMainMenu = false;
    this.game.setPaused(false);
    const pause = document.getElementById('pause-button');
    pause.setAttribute('aria-expanded', 'false');
    if (this.home) pause.focus({ preventScroll:true });
    if (this.game.race.phase === 'finished') this.finish.classList.remove('hidden');
  }
  toggle() { this.menu.classList.contains('hidden') ? this.open() : this.close(); }

  showFinish(html) {
    this.finish.querySelector('.result').innerHTML = html;
    this.finish.classList.remove('hidden');
    this._finishAt = performance.now();
  }
  hideFinish() { this.finish.classList.add('hidden'); }

  _roomUI() {
    const g=this.game, net=g.net, active=!!(net.active || g.connecting);
    const racing=g.mode==='online', host=net.role==='host';
    const el=id=>document.getElementById(id);
    const action=name=>this.menu.querySelector('[data-act="'+name+'"]');
    el('room-entry').hidden=active;
    el('room-card').hidden=!g.room;
    action('leave').hidden=!active;
    action('leave').textContent=g.connecting?'CANCEL':'LEAVE ROOM';
    const start=action('launch');
    start.hidden=!g.room || !host;
    start.disabled=g.preparing || (!racing && (g.roster.length<2 || g.roster.length!==net.links.size+1));
    start.textContent=g.preparing?'LOADING…':racing?'RETURN ALL TO LOBBY':'START RACE';
    el('net-status').textContent=g.netStatus || 'Create a room for 2–4 drivers or enter a friend’s five-character code.';
    if (g.room) {
      el('room-id').textContent=net.code;
      el('room-count').textContent=g.roster.length+' / 4 DRIVERS';
      el('room-settings').textContent=MAPS[g.room.mapIndex].name+' · '+g.room.laps+' laps · '+g.room.timeId;
      const list=el('room-seats');
      list.replaceChildren();
      for (let i=0;i<4;i++) {
        const driver=g.roster.find(d=>d.slot===i);
        const row=document.createElement('li'), model=document.createElement('small');
        row.textContent='P'+(i+1)+(driver ? (i===0?' · HOST':'')+(i===net.slot?' · YOU':'') : ' · Open seat');
        if (!driver) row.className='empty';
        else model.textContent=carById(driver.car).name;
        row.append(model); list.append(row);
      }
    }
    action('restart').disabled=active;
    action('exit').disabled=active;
    this.menu.querySelectorAll('[data-mode]').forEach(b=>b.disabled=active);
    this.menu.querySelectorAll('[data-car],[data-glow],[data-wheels],[data-paint],[data-quality]').forEach(b=>b.disabled=racing);
    this.menu.querySelectorAll('[data-time],[data-laps]').forEach(b=>b.disabled=((g.mode==='free' || g.mode==='knockout') && b.hasAttribute('data-laps')) || racing || (active && !host));
    this.menu.querySelector('[data-use-track]').disabled=racing || (active && !host) || (g.mode!=='free' && this.viewedMap===g.mapIndex);
  }

  _raceSummary() {
    const g = this.game, race = g.race;
    const online = g.mode === 'online', lobby = g.net?.active && !online;
    const free = g.mode==='free';
    const finished = race.phase === 'finished';
    const bay = this.menu.querySelector('[data-act=bay]');
    if (bay) {
      const max = !!g.bayOriginal;
      const profile = g.bayOriginal || g;
      bay.disabled = !!lobby || online;
      this.menu.querySelector('[data-act=bay-options]').disabled = bay.disabled;
      bay.querySelector('small').textContent = max ? 'Prism Bay · Max Quality' : 'Prism Bay · Traffic';
      this.menu.querySelector('[data-bay=current] small').textContent =
        [profile.qualityId,profile.renderMode,profile.resolution+'%'].join(' · ');
      for (const option of this.menu.querySelectorAll('[data-bay]')) {
        option.setAttribute('aria-pressed', String((option.dataset.bay==='max')===max));
      }
      this.menu.querySelector('#pit-9 .tip').textContent =
        'Choose a setting to drive. Max uses full bloom and shadows and may lower FPS. ' +
        (free && profile.qualityId!=='ultra' ? 'Switching presets restarts Free Drive.' : 'Circuit settings stay the same.');
      this.menu.querySelector('[data-act=bay-restore]').hidden = !max;
      this.menu.querySelectorAll('[data-resolution],[data-render-mode]').forEach(b=>b.disabled=max);
      if (max) this.menu.querySelectorAll('[data-quality]').forEach(b=>b.disabled=true);
      bay.querySelector('b').textContent = free ? 'Resume drive' : 'Free Drive';
    }
    this.resume.textContent = lobby ? 'Open lobby' : free ? 'Drive' : g.inMainMenu ? 'Start race' : finished ? 'Results' : 'Resume';
    document.getElementById('pause-status').textContent = lobby ? 'In lobby' : finished ? 'Finished' :
      free ? 'Drive paused' : online ? 'Race continues' : g.inMainMenu ? 'Main menu' : 'Race paused';
    this.menu.classList.toggle('live',online && !finished);
    this.menu.querySelector('[data-act=restart]').hidden = g.inMainMenu || lobby || online;
    this.menu.querySelector('[data-act=exit]').hidden = g.inMainMenu || lobby || online;
    this.menu.querySelector('.pit-track strong').textContent = g.mode==='free' ? 'Prism Bay' : MAPS[g.mapIndex]?.name || '';
    const mode = free ? 'Free drive' : lobby || online ? 'Online' : g.mode === 'coop' ? 'Split screen' : g.mode === 'knockout' ? 'Knockout' : 'Single player';
    this.menu.querySelector('.pit-track small').textContent = mode + '  /  ' + g.timeId;
    const entry = g.players?.[0] && race.entryOf(g.players[0].car);
    const lap = document.getElementById('pit-lap'), time = document.getElementById('pit-time');
    // Online play keeps moving. Never present a frozen timer as a live reading.
    lap.previousElementSibling.textContent = free ? 'Traffic' : online || lobby ? 'Laps' : 'Lap';
    lap.textContent = free ? g.track.traffic.cars.length : online || lobby ? g.totalLaps : Math.min((entry?.lap || 0)+1,g.totalLaps)+' / '+g.totalLaps;
    time.previousElementSibling.textContent = online || lobby ? 'Drivers' : 'Time';
    time.textContent = online || lobby ? g.roster.length : formatTime(race.time);
    const best=document.getElementById('pit-best');
    best.previousElementSibling.textContent=free ? 'Junctions' : 'Best lap';
    best.textContent = free ? '25' : g.bestLap ? formatTime(g.bestLap) : '--:--.-';
  }

  // Mirror the live game state into the menu: active mode / laps / map / AI difficulty / car / style,
  // plus the selected car's stat bars.
  showResolution(width, height) {
    if (!this.renderSize) return;
    this.renderSize.textContent = width + '×' + height;
    this.lastRate.textContent = 'Resume to measure FPS';
    this.meter.textContent = width + '×' + height;
  }

  refresh() {
    const g = this.game;
    const soundToggle = this.menu.querySelector('[data-sound="toggle"]');
    if (soundToggle) {
      const enabled = g.audio?.enabled !== false;
      soundToggle.textContent = enabled ? 'SOUND: ON · MUTE ALL' : 'SOUND: OFF · UNMUTE';
      soundToggle.setAttribute('aria-pressed', String(enabled));
    }
    const mark = (sel, test) => this.menu.querySelectorAll(sel).forEach(b => {
      const active = !!test(b);
      b.classList.toggle('active',active);
      b.setAttribute('aria-pressed',String(active));
    });

    mark('[data-mode]', (b) => b.dataset.mode === g.mode);
    if (this.page === 3) this.previewMap(this.viewedMap ?? g.mapIndex);
    if (document.getElementById('room-card')) this._roomUI();
    mark('[data-laps]', (b) => Number(b.dataset.laps) === g.totalLaps);
    // AI difficulty: only SINGLE has AI rivals (coop = two humans, online = humans), so grey it out elsewhere.
    mark('[data-difficulty]', (b) => b.dataset.difficulty === g.aiDifficulty);
    const hasAI = g.mode === 'single' || g.mode === 'knockout';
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
        ? { easy: 'Rivals make frequent mistakes. Watch for openings in corners.',
            normal: 'Expect a consistent leader and more mistakes further back.',
            hard: 'Rivals rarely slip up. Make every overtake count.' }[g.aiDifficulty]
        : 'AI rivals only race in single player.';
    }
    // AUTO is active while the game is still following the system theme
    mark('[data-time]', (b) => (b.dataset.time === 'auto' ? g.timeAuto : !g.timeAuto && b.dataset.time === g.timeId));
    if (this.meter) {
      this.meter.hidden=!g.showFps;
      const toggle=this.menu.querySelector('[data-fps]');
      toggle.textContent=g.showFps?'FPS ON':'FPS OFF';
      toggle.setAttribute('aria-pressed',String(g.showFps));
      this.menu.querySelectorAll('[data-resolution]').forEach(b => {
        const active = Number(b.dataset.resolution) === g.resolution;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      mark('[data-render-mode]',b=>b.dataset.renderMode===g.renderMode);
    }
    mark('[data-quality]', (b) => b.dataset.quality === g.qualityId);
    mark('[data-music]', (b) => b.dataset.music === g.soundscape.music);
    mark('[data-nature]', (b) => (b.dataset.nature === 'on') === g.soundscape.nature);
    mark('[data-camera]', b => b.dataset.camera === g.cameraMode);
    this._raceSummary();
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
    const current = key => this.menu.querySelector('[data-' + key + '].active')?.textContent || '';
    const mode = g.mode==='free' ? 'Free drive' : g.mode === 'single' ? '3 AI / '+g.aiDifficulty : g.mode === 'knockout' ? 'Knockout / '+g.aiDifficulty : g.mode === 'coop' ? 'Split screen' : 'Online';
    const values = [current('camera'), spec.name, mode,
      g.mode==='free' ? 'Prism Bay' : MAPS[g.mapIndex]?.name, current('quality'), g.audio?.enabled ? current('music') : 'Muted',
      current('gearbox'), 'How to play',g.room ? g.net.code+' · '+g.roster.length+'/4' : '2–4 drivers'];
    this.links?.forEach((button,i) => button.querySelector('small').textContent = values[i]);
    this.preview?.select(g.p1Car, g.p1Style);
    this.menu.querySelectorAll('[data-car]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.car === g.p1Car)));
    document.getElementById('car-title').textContent = spec.name;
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
        const rating = document.createElement('b');
        rating.textContent = value;
        rating.setAttribute('aria-label',value+' out of 10');
        row.append(label, pips, rating);
        stats.appendChild(row);
      }
    }
  }
}
