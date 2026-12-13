// Four-seat star network. Only the host assigns slots and routes packets.
// First choice: a direct WebRTC link (PeerJS cloud signalling) — lowest latency.
// Fallback: a relay through public MQTT brokers over WSS, for networks that
// block direct links (mobile data / CGNAT). Same room code works for both.
import { BROKERS, MqttClient } from './relay.js';

const PEER_SRC = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'nsr4-';
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOPIC = 'nsr4k/'; // Separate from legacy 1v1 rooms.
const PROTOCOL = 'grid4-v2';
const P2P_TIMEOUT = 8000;    // then try the relay
const RELAY_PING = 2000;
const RELAY_LOST = 9000;     // silence this long = opponent gone

// Optional TURN servers (e.g. a free metered.ca / Cloudflare account) make the
// direct link work on more networks. Add { urls, username, credential } here.
export const EXTRA_ICE = [];

let loading = null;
function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (loading) return loading;
  loading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = PEER_SRC;
    s.async = true;
    s.onload = () => (window.Peer ? res(window.Peer) : rej(new Error('PeerJS missing')));
    s.onerror = () => { loading = null; rej(new Error('Could not load PeerJS (offline?)')); };
    document.head.appendChild(s);
  });
  return loading;
}

function randomCode() {
  let c = '';
  for (let i = 0; i < 5; i++) c += ALPHA[(Math.random() * ALPHA.length) | 0];
  return c;
}

function err(msg, code) { const e = new Error(msg); e.code = code; return e; }

export class Net {
  constructor() {
    this.peer = null;
    this.conn = null;
    this.role = null;        // 'host' | 'guest'
    this.code = '';
    this.connected = false;
    this.transport = null;   // 'p2p' | 'relay'
    this._rl = null;         // relay state
    this._h = Object.create(null);
    this.links = new Map();
    this.locked = false;
    // ?relay=1 skips the direct link (testing the relay on any network)
    this.forceRelay = typeof location !== 'undefined' && /[?&]relay=1\b/.test(location.search);
  }

  on(type, fn) { (this._h[type] ||= []).push(fn); return this; }
  _emit(type, data) { for (const fn of this._h[type] || []) { try { fn(data); } catch (e) { console.error(e); } } }

  get active() { return !!this.role; }
  get viaRelay() { return this.transport === 'relay' || [...this.links.values()].some(l=>l.broker); }
  // The relay adds latency and jitter: send a bit less often, buffer a bit more.
  get sendInterval() { return this.viaRelay ? 0.066 : 0.05; }
  get interpDelay() { return this.viaRelay ? 240 : 100; }

  async host() {
    this.close();
    this.role = 'host';
    const rl = this._relayInit('h', 'g');
    let code = null, p2pErr = null;
    if (!this.forceRelay) {
      try {
        const Peer = await loadPeer();
        if (this._rl !== rl) throw err('Cancelled','cancel');
        for (let attempt = 0; attempt < 4 && !code; attempt++) {
          const c = randomCode();
          try {
            await this._open(Peer, PREFIX + c);
            code = c;
          } catch (e) {
            if (String(e && e.type) !== 'unavailable-id') throw e;
          }
        }
        if (code && this._rl === rl) {
          this.peer.on('connection', (conn) => {
            if (this._rl === rl) this._acceptDirect(conn);
          });
        }
      } catch (e) { if (this._rl !== rl) throw e; p2pErr = e; this._destroyPeer(); }
    }
    if (this._rl !== rl) throw err('Cancelled', 'cancel');
    code = code || randomCode();
    this.code = rl.code = code;
    const relay = this._relayOpen(rl);
    const relayOk = this.peer ? true : await relay;
    if (this._rl === rl) rl.pingT = setInterval(() => {
      for (const link of this.links.values()) {
        if (!link.broker) continue;
        if (performance.now()-link.last > RELAY_LOST) this._drop(link);
        else this.sendTo(link.slot,{t:'_p'});
      }
    }, RELAY_PING);
    if (this._rl !== rl) throw err('Cancelled', 'cancel');
    if (!this.peer && !relayOk) {
      this.close();
      throw p2pErr || err('Could not reach the online servers — check your internet', 'net');
    }
    return code;
  }

  async join(code) {
    this.close();
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) throw new Error('Enter the 5-letter room code');
    this.role = 'guest';
    this.code = code;
    const token = this._token = {};
    let p2pErr = null;
    if (!this.forceRelay) {
      try {
        const Peer = await loadPeer();
        if (this._token !== token) throw err('Cancelled', 'cancel');
        await this._open(Peer);
        await this._connect(code, P2P_TIMEOUT);
        return;
      } catch (e) {
        p2pErr = e;
        if (this._token !== token || e.code === 'cancel') throw e;   // LEAVE pressed meanwhile
        this._destroyPeer();
        if (e.code==='full' || e.code==='version') { this.close(); throw e; }
      }
    }
    try {
      await this._relayJoin(code);
    } catch (e) {
      if (this._token === token) this.close();   // a failed join must not leave anything half-open
      if (e.code === 'version' || e.code === 'full' || e.code === 'cancel') throw e;
      if (e.code === 'noanswer') {
        if (p2pErr && p2pErr.code === 'timeout') throw err('Found the room but could not connect, even through the relay. Check both internets and try again', 'timeout');
        throw err(`Room ${code} not found — check the code, and the host must keep the game open on the menu`, 'missing');
      }
      throw p2pErr || e;
    }
  }

  _connect(code, ms) {
    return new Promise((res, rej) => {
      const peer = this.peer;
      const conn = peer.connect(PREFIX + code, { reliable: true, metadata:{protocol:PROTOCOL} });
      let done = false;
      const finish = (e) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        peer.off('error', onErr);
        if (e) { if (this.conn === conn) this.conn = null; try { conn.close(); } catch (_) { /* ignore */ } rej(e); } else res();
      };
      const onErr = (e) => {
        if (e.type === 'peer-unavailable') finish(err(`Room ${code} not found`, 'missing'));
        else finish(err('Connection error: ' + (e.type || e.message || e), 'net'));
      };
      const t = setTimeout(() => finish(err('Found the room but could not connect — your networks block a direct link', 'timeout')), ms);
      this._bind(conn, finish);
      peer.on('error', onErr);
    });
  }

  _open(Peer, id) {
    return new Promise((res, rej) => {
      // several public STUN servers: more chances to punch through NAT
      const opts = {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:global.stun.twilio.com:3478' },
            { urls: 'stun:stun.cloudflare.com:3478' },
            ...EXTRA_ICE,
          ],
        },
      };
      const p = id ? new Peer(id, opts) : new Peer(opts);
      this.peer = p;
      const fail = (e) => { p.destroy(); if (this.peer === p) this.peer = null; rej(e); };
      p.once('open', () => { p.off('error', fail); res(); p.on('error', (e) => this._emit('error', e)); });
      p.once('error', fail);
      p.on('disconnected', () => { if (this.peer === p && !p.destroyed) p.reconnect(); });
    });
  }

  _destroyPeer() {
    if (this.peer) try { this.peer.destroy(); } catch (_) { /* ignore */ }
    this.peer = null;
  }

  _seat(link) {
    const slot = [1,2,3].find(i=>!this.links.has(i));
    if (!slot || this.locked) return false;
    link.slot=slot;
    this.links.set(slot,link);
    this.connected=true;
    return true;
  }

  _drop(link) {
    if (this.links.get(link.slot)!==link) return;
    this.links.delete(link.slot);
    this.connected=this.links.size>0;
    this._emit('depart',link.slot);
  }

  _acceptDirect(conn) {
    const room=this._rl, link={conn};
    conn.on('open',()=>{
      if (conn.metadata?.protocol!==PROTOCOL) {
        conn.send({t:'_version'}); setTimeout(()=>conn.close(),400); return;
      }
      if (this.role!=='host' || room!==this._rl || !this._seat(link)) {
        try { conn.send({t:'_full'}); } catch {}
        setTimeout(()=>conn.close(),400);
        return;
      }
      this.sendTo(link.slot,{t:'_ok',slot:link.slot});
    });
    conn.on('data',m=>{
      if (this.links.get(link.slot)===link) this._fromGuest(link,m);
    });
    const lost=()=>this._drop(link);
    conn.on('close',lost); conn.on('error',lost);
  }

  _fromGuest(link,m) {
    if (!m || !['hello','ready','state','lap','finish','again'].includes(m.t)) return;
    const { _i, to, ...packet } = m;
    this._emit(m.t,{...packet,from:link.slot});
  }

  sendTo(slot,msg) {
    const link=this.links.get(slot);
    if (!link) return;
    if (link.broker) this._relayPub(this._rl,{...msg,to:link.id},link.broker);
    else try { link.conn.send(msg); } catch { this._drop(link); }
  }

  _fromHost(m) {
    if (['lobby','prepare','sync','go','state','lap','finish','left','contacts'].includes(m?.t)) this._emit(m.t,m);
  }

  _bind(conn, onOpen) {
    this.conn = conn;
    conn.on('data',m=>{
      if (this.conn!==conn) return;
      if (!this.connected && m?.t==='_version') { onOpen(err('Update the game and reload','version')); return; }
      if (!this.connected && m?.t==='_full') { onOpen(err('Room full or race underway','full')); return; }
      if (!this.connected && m?.t==='_ok') {
        this.connected=true; this.transport='p2p'; this.slot=m.slot;
        this._emit('connect','guest'); onOpen(); return;
      }
      if (this.connected) this._fromHost(m);
    });
    const lost = () => {
      if (this.conn !== conn) return;
      this.conn = null;
      if (this.transport !== 'p2p') return;   // a stale attempt; the relay may be in use
      this.connected = false;
      this.transport = null;
      this._emit('disconnect');
    };
    conn.on('close', lost);
    conn.on('error', lost);
  }

  // ---------- relay (MQTT over WSS) ----------
  _relayInit(inbox, outbox) {
    const rl = {
      id: Math.random().toString(36).slice(2, 10),
      role: this.role, inbox, outbox, code: this.code,
      clients: [], client: null, peerId: null,
      last: 0, pingT: null, closed: false,
    };
    this._rl = rl;
    return rl;
  }

  _topic(rl, side) { return `${TOPIC}${rl.code}/${side}`; }

  // Connect to every broker at once; resolves true as soon as one is ready.
  _relayOpen(rl) {
    return new Promise((res) => {
      let pending = BROKERS.length, ok = false;
      for (const url of BROKERS) {
        const c = new MqttClient(url);
        c.connect({
          clientId: 'nsr' + rl.id + Math.random().toString(36).slice(2, 6),
          will: { topic: this._topic(rl, rl.outbox), msg: { t: '_bye', _i: rl.id } },
        }).then(() => {
          if (this._rl !== rl || rl.closed || (rl.client && rl.client !== c)) { c.close(true); return; }
          rl.clients.push(c);
          c.onmessage = (topic, msg) => this._relayMsg(rl, c, msg);
          c.onclose = () => this._relayDrop(rl, c);
          c.subscribe(this._topic(rl, rl.inbox));
          ok = true;
          if (rl.onBroker) rl.onBroker(c);
        }).catch(() => { /* this broker is unreachable */ })
          .finally(() => { if (--pending === 0 || ok) res(ok); });
      }
    });
  }

  _relayLock(rl, c, peerId) {
    rl.peerId = peerId;
    rl.client = c;
    for (const o of rl.clients) if (o !== c) o.close(true);
    rl.clients = [c];
    if (this.conn) { const p = this.conn; this.conn = null; try { p.close(); } catch (_) { /* ignore */ } }
    this.transport = 'relay';
    this.connected = true;
    rl.last = performance.now();
    clearInterval(rl.pingT);
    rl.pingT = setInterval(() => {
      if (performance.now() - rl.last > RELAY_LOST) this._relayLost(rl);
      else this._relayPub(rl, { t: '_p' });
    }, RELAY_PING);
  }

  _relayPub(rl, msg, c = rl.client) {
    if (c) c.publish(this._topic(rl, rl.outbox), { ...msg, _i:rl.id });
  }

  _relayMsg(rl, c, msg) {
    if (this._rl !== rl || !msg || typeof msg.t !== 'string') return;
    const from = msg._i;
    if (!from || from === rl.id) return;
    if (rl.role==='host') {
      let link=[...this.links.values()].find(l=>l.id===from);
      if (msg.t==='_hi') {
        if (msg.protocol!==PROTOCOL) { this._relayPub(rl,{t:'_version',to:from},c); return; }
        if (!link) {
          link={id:from,broker:c,last:performance.now()};
          if (!this._seat(link)) { this._relayPub(rl,{t:'_full',to:from},c); return; }
        }
        if (link.broker===c) this.sendTo(link.slot,{t:'_ok',slot:link.slot});
        return;
      }
      if (!link || link.broker!==c) return;
      link.last=performance.now();
      if (msg.t==='_bye') this._drop(link);
      else this._fromGuest(link,msg);
      return;
    }
    if (msg.to && msg.to!==rl.id) return;
    if (rl.role === 'guest' && !rl.peerId) {
      if (msg.to !== rl.id) return;
      if (msg.t === '_ok') { this.slot=msg.slot; this._relayLock(rl, c, from); if (rl.joined) rl.joined(); }
      else if (msg.t==='_version' && rl.fail) rl.fail(err('Update the game and reload','version'));
      else if (msg.t === '_full' && rl.fail) rl.fail(err('Room full or race underway', 'full'));
      return;
    }
    if (from !== rl.peerId || c !== rl.client) return;
    rl.last = performance.now();
    if (msg.t === '_bye') { this._relayLost(rl); return; }
    if (msg.t[0] === '_') return;   // ping, repeated _ok, ...
    this._fromHost(msg);
  }

  _relayLost(rl) {
    if (this._rl !== rl || !rl.peerId) return;
    clearInterval(rl.pingT);
    rl.peerId = null;
    rl.client = null;
    if (this.transport === 'relay') {
      this.connected = false;
      this.transport = null;
      this._emit('disconnect');
    }
  }

  _relayDrop(rl, c) {
    if (this._rl !== rl) return;
    for (const link of this.links.values()) if (link.broker===c) this._drop(link);
    rl.clients = rl.clients.filter((o) => o !== c);
    if (c === rl.client) this._relayLost(rl);
    // the host keeps listening: reconnect if every broker dropped us
    if (rl.role === 'host' && !rl.clients.length && !rl.closed) {
      setTimeout(() => { if (this._rl === rl && !rl.clients.length) this._relayOpen(rl); }, 2000);
    }
  }

  _relayJoin(code) {
    const rl = this._relayInit('g', 'h');
    rl.code = code;
    return new Promise((res, rej) => {
      let hiT = null, t = null, over = false;
      const end = (e) => {
        if (over) return;
        over = true;
        clearInterval(hiT); clearTimeout(t);
        rl.joined = rl.fail = rl.onBroker = rl.cancel = null;
        if (e) rej(e); else res();
      };
      const hi = (c) => this._relayPub(rl, { t: '_hi', protocol:PROTOCOL }, c);
      rl.onBroker = hi;
      rl.joined = () => { this._emit('connect', 'guest'); end(); };
      rl.fail = end;
      rl.cancel = () => end(err('Cancelled', 'cancel'));
      hiT = setInterval(() => { for (const c of rl.clients) hi(c); }, 1000);
      t = setTimeout(() => end(err('No answer from the room', 'noanswer')), 7000);
      this._relayOpen(rl).then((ok) => {
        if (!ok && this._rl === rl) end(err('Could not reach the online servers — check your internet', 'net'));
      });
    });
  }

  // ---------- common ----------
  send(msg, except = -1) {
    if (this.role==='host') {
      for (const slot of this.links.keys()) if (slot!==except) this.sendTo(slot,msg);
      return;
    }
    if (!this.connected) return;
    if (this.transport === 'relay') { if (this._rl) this._relayPub(this._rl, msg); return; }
    if (this.conn) { try { this.conn.send(msg); } catch (_) { /* ignore */ } }
  }

  close() {
    const old=[...this.links.values()];
    this.links.clear();
    for (const link of old) {
      if (link.broker) this._relayPub(this._rl,{t:'_bye',to:link.id},link.broker);
      else link.conn.close();
    }
    this.locked=false; this.slot=0;
    const rl = this._rl;
    this._rl = null;
    this._token = null;
    if (rl) {
      rl.closed = true;
      clearInterval(rl.pingT);
      if (rl.cancel) rl.cancel();
      if (rl.peerId) this._relayPub(rl, { t: '_bye' });
      for (const c of rl.clients) c.close(true);
      rl.clients = [];
      rl.client = null;
    }
    const conn = this.conn;
    this.conn = null;
    if (conn) { try { conn.close(); } catch (_) { /* ignore */ } }
    this._destroyPeer();
    this.connected = false;
    this.transport = null;
    this.role = null;
    this.code = '';
  }
}
