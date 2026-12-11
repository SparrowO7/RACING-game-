// Online 1v1 multiplayer.
// First choice: a direct WebRTC link (PeerJS cloud signalling) — lowest latency.
// Fallback: a relay through public MQTT brokers over WSS, for networks that
// block direct links (mobile data / CGNAT). Same room code works for both.
import { BROKERS, MqttClient } from './relay.js';

const PEER_SRC = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'nsr-';
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOPIC = 'nsr7k/';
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
    this._h = {};
    // ?relay=1 skips the direct link (testing the relay on any network)
    this.forceRelay = typeof location !== 'undefined' && /[?&]relay=1\b/.test(location.search);
  }

  on(type, fn) { (this._h[type] ||= []).push(fn); return this; }
  _emit(type, data) { for (const fn of this._h[type] || []) { try { fn(data); } catch (e) { console.error(e); } } }

  get active() { return !!(this.peer || this._rl); }
  get viaRelay() { return this.connected && this.transport === 'relay'; }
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
        for (let attempt = 0; attempt < 4 && !code; attempt++) {
          const c = randomCode();
          try {
            await this._open(Peer, PREFIX + c);
            code = c;
          } catch (e) {
            if (String(e && e.type) !== 'unavailable-id') throw e;
          }
        }
        if (code) {
          this.peer.on('connection', (conn) => {
            if (this.connected) { conn.on('open', () => conn.close()); return; }
            this._bind(conn);
          });
        }
      } catch (e) { p2pErr = e; this._destroyPeer(); }
    }
    if (this._rl !== rl) throw err('Cancelled', 'cancel');
    code = code || randomCode();
    this.code = rl.code = code;
    const relayOk = await this._relayOpen(rl);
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
      }
    }
    try {
      await this._relayJoin(code);
    } catch (e) {
      if (this._token === token) this.close();   // a failed join must not leave anything half-open
      if (e.code === 'full' || e.code === 'cancel') throw e;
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
      const conn = peer.connect(PREFIX + code, { reliable: true });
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
      this._bind(conn, () => finish());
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

  _bind(conn, onOpen) {
    this.conn = conn;
    conn.on('open', () => {
      if (this.conn !== conn || this.connected) { try { conn.close(); } catch (_) { /* ignore */ } return; }
      this.connected = true;
      this.transport = 'p2p';
      this._emit('connect', this.role);
      onOpen && onOpen();
    });
    conn.on('data', (msg) => { if (msg && msg.t) this._emit(msg.t, msg); });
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
    if (c) c.publish(this._topic(rl, rl.outbox), Object.assign({ _i: rl.id }, msg));
  }

  _relayMsg(rl, c, msg) {
    if (this._rl !== rl || !msg || typeof msg.t !== 'string') return;
    const from = msg._i;
    if (!from || from === rl.id) return;
    if (rl.role === 'host' && msg.t === '_hi') {
      if (!rl.peerId && !this.connected) {
        this._relayLock(rl, c, from);
        this._relayPub(rl, { t: '_ok', to: from });
        this._emit('connect', 'host');
      } else if (from === rl.peerId) {
        if (c === rl.client) this._relayPub(rl, { t: '_ok', to: from });   // our _ok got lost
      } else {
        this._relayPub(rl, { t: '_full', to: from }, c);
      }
      return;
    }
    if (rl.role === 'guest' && !rl.peerId) {
      if (msg.to !== rl.id) return;
      if (msg.t === '_ok') { this._relayLock(rl, c, from); if (rl.joined) rl.joined(); }
      else if (msg.t === '_full' && rl.fail) rl.fail(err('Room is full — someone else already joined', 'full'));
      return;
    }
    if (from !== rl.peerId || c !== rl.client) return;
    rl.last = performance.now();
    if (msg.t === '_bye') { this._relayLost(rl); return; }
    if (msg.t[0] === '_') return;   // ping, repeated _ok, ...
    this._emit(msg.t, msg);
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
      const hi = (c) => this._relayPub(rl, { t: '_hi' }, c);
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
  send(msg) {
    if (!this.connected) return;
    if (this.transport === 'relay') { if (this._rl) this._relayPub(this._rl, msg); return; }
    if (this.conn) { try { this.conn.send(msg); } catch (_) { /* ignore */ } }
  }

  close() {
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
    if (this.conn) { try { this.conn.close(); } catch (_) { /* ignore */ } }
    this.conn = null;
    this._destroyPeer();
    this.connected = false;
    this.transport = null;
    this.role = null;
    this.code = '';
  }
}
